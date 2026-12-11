import type { Request, Response } from "express";
import { pool } from "@workspace/db";
import { logger } from "./logger";
import { ensureBiometricDeliverySchema } from "./biometricDeliverySchema";

export type BiometricDestination = "yoactiv" | "crm";
export type BiometricDeliveryTarget = {
  destination: BiometricDestination;
  url: string;
};

const DELIVERY_INTERVAL_MS = 5_000;
const DELIVERY_BATCH_SIZE = 25;
const DELIVERY_LEASE_MS = 30_000;
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_RETRY_DELAY_MS = 5 * 60_000;
let schemaReady: Promise<void> | undefined;
let workerStarted = false;

export function biometricDeliveryTargets(
  env: NodeJS.ProcessEnv = process.env,
): BiometricDeliveryTarget[] {
  const targets: BiometricDeliveryTarget[] = [];
  for (const [destination, key] of [
    ["yoactiv", "BIOMETRIC_YOACTIV_DELIVERY_URL"],
    ["crm", "BIOMETRIC_CRM_DELIVERY_URL"],
  ] as const) {
    const value = env[key]?.trim();
    if (!value) continue;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error(`${key} must be an absolute HTTP(S) URL.`);
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error(`${key} must be an HTTP(S) URL without embedded credentials, query, or fragment.`);
    }
    targets.push({ destination, url: url.toString() });
  }
  return targets;
}

function validatedAdmsUpstream(value: string | undefined): URL | null {
  const raw = value?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("BIOMETRIC_YOACTIV_ADMS_BASE_URL must be an absolute HTTP(S) URL.");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("BIOMETRIC_YOACTIV_ADMS_BASE_URL must be an HTTP(S) base URL without credentials, query, or fragment.");
  }
  return url;
}

export function biometricAdmsUpstreamConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return validatedAdmsUpstream(env.BIOMETRIC_YOACTIV_ADMS_BASE_URL) !== null;
}

export async function forwardAdmsRequest(
  req: Request,
  res: Response,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const base = validatedAdmsUpstream(env.BIOMETRIC_YOACTIV_ADMS_BASE_URL);
  if (!base) return false;

  const routePath = req.path.replace(/^\/biometric\/adms\/[^/]+/i, "");
  const suffix = routePath.startsWith("/") ? routePath : `/${routePath}`;
  const search = req.url.slice(req.path.length);
  const basePath = base.pathname.replace(/\/+$/, "");
  const target = new URL(`${basePath}${suffix}${search}`, base.origin);
  const headers = new Headers();
  const contentType = req.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  const userAgent = req.get("user-agent");
  if (userAgent) headers.set("user-agent", userAgent);

  const init: RequestInit = {
    method: req.method,
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  };
  if (req.method !== "GET" && req.method !== "HEAD") {
    init.body = typeof req.body === "string"
      ? req.body
      : Buffer.isBuffer(req.body) ? req.body : undefined;
  }

  try {
    const upstream = await fetchImpl(target, init);
    const body = Buffer.from(await upstream.arrayBuffer());
    const hopByHop = new Set([
      "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
      "te", "trailer", "transfer-encoding", "upgrade", "content-encoding",
      "content-length",
    ]);
    upstream.headers.forEach((value, name) => {
      if (!hopByHop.has(name.toLowerCase())) res.setHeader(name, value);
    });
    res.status(upstream.status).end(body);
    return true;
  } catch {
    res.status(502).type("text/plain").send("Upstream device service unavailable.");
    return true;
  }
}

type ClaimedDelivery = {
  id: number;
  destination: string;
  target_url: string;
  dedup_key: string;
  payload: unknown;
  attempts: number;
};

async function claimReadyDeliveries(now: Date, limit: number): Promise<ClaimedDelivery[]> {
  const result = await pool.query<ClaimedDelivery>(`
    WITH ready AS (
      SELECT id
      FROM biometric_delivery_outbox
      WHERE (status = 'pending' AND next_attempt_at <= $1)
         OR (status = 'sending' AND lease_until <= $1)
      ORDER BY next_attempt_at, id
      FOR UPDATE SKIP LOCKED
      LIMIT $2
    )
    UPDATE biometric_delivery_outbox AS delivery
    SET status = 'sending',
        attempts = delivery.attempts + 1,
        lease_until = $1::timestamptz + ($3 * interval '1 millisecond')
    FROM ready
    WHERE delivery.id = ready.id
    RETURNING delivery.id, delivery.destination, delivery.target_url,
      delivery.dedup_key, delivery.payload, delivery.attempts
  `, [now, limit, DELIVERY_LEASE_MS]);
  return result.rows;
}

function retryDelayMs(attempt: number): number {
  return Math.min(1_000 * 2 ** Math.min(attempt - 1, 8), MAX_RETRY_DELAY_MS);
}

async function deliverOne(
  delivery: ClaimedDelivery,
  fetchImpl: typeof fetch,
): Promise<void> {
  const response = await fetchImpl(delivery.target_url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "idempotency-key": delivery.dedup_key,
      "x-biometric-destination": delivery.destination,
    },
    body: JSON.stringify(delivery.payload),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Destination returned HTTP ${response.status}.`);
}

/**
 * Deliver due outbox rows. Each destination has an independent row and retry
 * schedule; idempotency keys make retries safe when a remote response is lost.
 */
export async function drainBiometricDeliveryQueue(options: {
  now?: Date;
  limit?: number;
  fetchImpl?: typeof fetch;
} = {}): Promise<{ claimed: number; delivered: number; retried: number }> {
  await ensureReady();
  const now = options.now ?? new Date();
  const batch = await claimReadyDeliveries(now, options.limit ?? DELIVERY_BATCH_SIZE);
  const fetchImpl = options.fetchImpl ?? fetch;
  let delivered = 0;
  let retried = 0;

  await Promise.all(batch.map(async (delivery) => {
    try {
      await deliverOne(delivery, fetchImpl);
      await pool.query(`
        UPDATE biometric_delivery_outbox
        SET status = 'delivered', delivered_at = $2, lease_until = NULL, last_error = NULL
        WHERE id = $1
      `, [delivery.id, now]);
      delivered++;
    } catch (error) {
      const delay = retryDelayMs(delivery.attempts);
      const message = error instanceof Error ? error.message.slice(0, 500) : "Delivery failed.";
      await pool.query(`
        UPDATE biometric_delivery_outbox
        SET status = 'pending', next_attempt_at = $2::timestamptz + ($3 * interval '1 millisecond'),
            lease_until = NULL, last_error = $4
        WHERE id = $1
      `, [delivery.id, now, delay, message]);
      retried++;
    }
  }));

  return { claimed: batch.length, delivered, retried };
}

async function ensureReady(): Promise<void> {
  schemaReady ??= ensureBiometricDeliverySchema(pool).catch((error) => {
    schemaReady = undefined;
    throw error;
  });
  await schemaReady;
}

export async function ensureBiometricDeliveryReady(): Promise<void> {
  await ensureReady();
}

export async function startBiometricDeliveryWorker(): Promise<void> {
  if (workerStarted) return;
  await ensureReady();
  workerStarted = true;
  const tick = () => {
    void drainBiometricDeliveryQueue().catch((error) => {
      logger.error({ err: error }, "biometric delivery worker failed");
    });
  };
  tick();
  setInterval(tick, DELIVERY_INTERVAL_MS).unref();
}
