import { createDecipheriv, createHmac, timingSafeEqual } from "node:crypto";

/**
 * eSSL eBioServer-New webhook support (Utilities > Web Hook in eBioServer).
 *
 * eBioServer is Windows/IIS middleware that collects punches from eSSL devices
 * and POSTs each log as JSON to one webhook URL. Payloads are either the plain
 * log object(s) or `{ "data": "<base64>" }` encrypted with AES-256-CBC, a
 * zero IV, and the webhook password right-padded with "1" to 32 characters
 * (verified against the sample in eSSL's Web Hook manual v1.2).
 *
 * The URL path secret and the encryption password are derived from
 * SESSION_SECRET so no extra secret has to be provisioned; rotating
 * SESSION_SECRET changes both and eBioServer must be reconfigured.
 */

export type EbioLog = {
  EmployeeCode?: unknown;
  LogDate?: unknown;
  SerialNumber?: unknown;
  Direction?: unknown;
  VerificationType?: unknown;
  DeviceName?: unknown;
};

export type EbioPunch = {
  serialNumber: string;
  memberCode: string;
  occurredAt: string;
  punchCode: string;
  verificationMethod?: string;
};

function derive(label: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not configured");
  return createHmac("sha256", secret).update(`ebioserver:${label}`).digest("hex");
}

export function ebioWebhookToken(): string {
  return derive("webhook-path");
}

/** 32-character password to type into eBioServer's Web Hook settings. */
export function ebioWebhookPassword(): string {
  return derive("webhook-password").slice(0, 32);
}

export function validEbioToken(token: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  return timingSafeEqual(Buffer.from(token, "hex"), Buffer.from(ebioWebhookToken(), "hex"));
}

export function ebioKey(password: string): Buffer {
  return Buffer.from(password.padEnd(32, "1").slice(0, 32), "utf8");
}

export function decryptEbioPayload(data: string, password: string): unknown {
  const decipher = createDecipheriv("aes-256-cbc", ebioKey(password), Buffer.alloc(16));
  const plain = Buffer.concat([decipher.update(Buffer.from(data.replace(/\s+/g, ""), "base64")), decipher.final()]).toString("utf8");
  return parseLooseJson(plain);
}

/**
 * eSSL samples contain curly quotes and raw line breaks inside values;
 * normalise both (line breaks are plain whitespace outside strings anyway).
 */
export function parseLooseJson(text: string): unknown {
  return JSON.parse(text.replace(/[\u201C\u201D]/g, '"').replace(/[\r\n\t]+/g, " ").trim());
}

/** Flatten any supported body shape into raw log objects. */
export function ebioLogs(body: unknown, password: string): EbioLog[] {
  let value = body;
  if (typeof value === "string") value = value.trim() ? parseLooseJson(value) : [];
  if (Buffer.isBuffer(value)) value = parseLooseJson(value.toString("utf8"));
  if (value && typeof value === "object" && !Array.isArray(value) && typeof (value as { data?: unknown }).data === "string") {
    value = decryptEbioPayload((value as { data: string }).data, password);
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const inner = (value as Record<string, unknown>).data ?? (value as Record<string, unknown>).Logs ?? (value as Record<string, unknown>).logs;
    if (Array.isArray(inner)) value = inner;
  }
  const list = Array.isArray(value) ? value : [value];
  return list.filter((item): item is EbioLog => !!item && typeof item === "object");
}

const LOG_DATE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;

/**
 * Convert one eBioServer log to the shared punch shape. LogDate is device
 * local time without an offset; these branches are in India, so it is IST.
 * Direction IN/OUT maps to the ADMS 0/1 punch codes; anything else is kept
 * verbatim so the receiver records it as "unknown" rather than guessing.
 */
export function ebioPunch(log: EbioLog): EbioPunch | null {
  const serialNumber = typeof log.SerialNumber === "string" ? log.SerialNumber.trim() : "";
  const memberCode = typeof log.EmployeeCode === "string" || typeof log.EmployeeCode === "number" ? String(log.EmployeeCode).trim() : "";
  const date = typeof log.LogDate === "string" ? log.LogDate.trim().match(LOG_DATE) : null;
  if (!serialNumber || !memberCode || !date) return null;
  const [, y, mo, d, h, mi, s] = date;
  const occurredAt = `${y}-${mo}-${d}T${h}:${mi}:${s ?? "00"}+05:30`;
  if (Number.isNaN(new Date(occurredAt).getTime())) return null;
  const direction = typeof log.Direction === "string" ? log.Direction.trim().toUpperCase() : "";
  const punchCode = direction === "IN" ? "0" : direction === "OUT" ? "1" : (direction || "unknown").slice(0, 20);
  const verification = typeof log.VerificationType === "string" ? log.VerificationType.trim().slice(0, 40) : "";
  return { serialNumber, memberCode, occurredAt, punchCode, ...(verification ? { verificationMethod: verification } : {}) };
}
