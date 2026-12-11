import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { pool } from "@workspace/db";
import { renderInvoicePdf, type InvoicePdfData } from "./memberBillInvoicePdf";

const DOCUMENT_TOKEN_TTL_MS = 30 * 60_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let ensurePromise: Promise<void> | null = null;

function documentTokenSecret(): string {
  const secret = process.env.SESSION_SECRET?.trim();
  if (!secret) throw new Error("Invoice document links are not configured.");
  return createHmac("sha256", secret).update("iconic-invoice-document-v1").digest("hex");
}

export async function ensureInvoiceDocumentSnapshotsTable(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = pool
      .query(`
        CREATE TABLE IF NOT EXISTS invoice_document_snapshots (
          id uuid PRIMARY KEY,
          snapshot jsonb NOT NULL,
          expires_at timestamptz NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now()
        )
      `)
      .then(() =>
        pool.query(`
          CREATE INDEX IF NOT EXISTS invoice_document_snapshots_expiry_idx
            ON invoice_document_snapshots (expires_at)
        `),
      )
      .then(() => undefined)
      .catch((error: unknown) => {
        ensurePromise = null;
        throw error;
      });
  }
  await ensurePromise;
}

export function createInvoiceDocumentToken(snapshotId: string, expiresAt: number): string {
  const payload = Buffer.from(JSON.stringify({ snapshotId, expiresAt })).toString("base64url");
  const signature = createHmac("sha256", documentTokenSecret()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyInvoiceDocumentToken(token: string, now = Date.now()): string | null {
  const [payload, encodedSignature, ...extra] = token.split(".");
  if (!payload || !encodedSignature || extra.length) return null;
  let expected: Buffer;
  let received: Buffer;
  try {
    expected = createHmac("sha256", documentTokenSecret()).update(payload).digest();
    received = Buffer.from(encodedSignature, "base64url");
  } catch {
    return null;
  }
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      snapshotId?: unknown;
      expiresAt?: unknown;
    };
    if (
      typeof parsed.snapshotId !== "string" ||
      !UUID_PATTERN.test(parsed.snapshotId) ||
      typeof parsed.expiresAt !== "number" ||
      parsed.expiresAt <= now ||
      parsed.expiresAt > now + DOCUMENT_TOKEN_TTL_MS
    ) {
      return null;
    }
    return parsed.snapshotId;
  } catch {
    return null;
  }
}

export async function createInvoiceDocumentUrl(
  snapshot: InvoicePdfData,
  publicOrigin: string,
): Promise<string> {
  await ensureInvoiceDocumentSnapshotsTable();
  const snapshotId = randomUUID();
  const expiresAt = Date.now() + DOCUMENT_TOKEN_TTL_MS;
  await pool.query(`DELETE FROM invoice_document_snapshots WHERE expires_at <= now()`);
  await pool.query(
    `INSERT INTO invoice_document_snapshots (id, snapshot, expires_at)
     VALUES ($1, $2::jsonb, $3)`,
    [snapshotId, JSON.stringify(snapshot), new Date(expiresAt)],
  );
  const url = new URL("/api/member-bills/invoice-document", publicOrigin);
  url.searchParams.set("token", createInvoiceDocumentToken(snapshotId, expiresAt));
  return url.toString();
}

export async function getInvoicePdfByToken(token: string): Promise<Buffer | null> {
  const snapshotId = verifyInvoiceDocumentToken(token);
  if (!snapshotId) return null;
  await ensureInvoiceDocumentSnapshotsTable();
  const result = await pool.query<{ snapshot: InvoicePdfData }>(
    `SELECT snapshot FROM invoice_document_snapshots
      WHERE id = $1 AND expires_at > now()`,
    [snapshotId],
  );
  const snapshot = result.rows[0]?.snapshot;
  return snapshot ? renderInvoicePdf(snapshot) : null;
}
