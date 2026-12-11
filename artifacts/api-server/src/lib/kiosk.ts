import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Pure rules for the Smart Attendance Kiosk. Everything here is deterministic
 * and database-free so the check-in/check-out policy can be unit tested.
 */

export type KioskSubjectType = "member" | "staff";
export const KIOSK_DUPLICATE_WINDOW_MS = 60_000;
/** Offline scans older than this are refused on replay. */
export const KIOSK_OFFLINE_MAX_AGE_MS = 72 * 3600_000;
/** Allowed tablet clock drift into the future for offline scans. */
export const KIOSK_CLOCK_SKEW_MS = 2 * 60_000;
export const KIOSK_PAIRING_TTL_MS = 15 * 60_000;
export const KIOSK_ONLINE_WINDOW_MS = 3 * 60_000;

export class KioskError extends Error {
  constructor(public status: number, message: string, public code = "rejected") { super(message); }
}

function qrSecret(secret: string): string {
  if (!secret) throw new KioskError(503, "Kiosk QR signing is not configured.", "not_configured");
  return secret;
}

/** Random, non-identifying nonce stored server-side for each issued QR. */
export function newQrNonce(): string {
  return randomBytes(18).toString("base64url");
}

/**
 * The personal QR string. It carries no personal details: only a random nonce
 * and a server signature. Only the server can mint or verify it.
 */
export function personalQrToken(nonce: string, secret: string): string {
  const sig = createHmac("sha256", qrSecret(secret)).update(`iconic-kiosk-qr:${nonce}`).digest("base64url").slice(0, 22);
  return `IFQ1.${nonce}.${sig}`;
}

/** Returns the nonce when the signature is valid; throws otherwise. */
export function verifyPersonalQrToken(token: string, secret: string): string {
  const match = /^IFQ1\.([A-Za-z0-9_-]{24})\.([A-Za-z0-9_-]{22})$/.exec(token.trim());
  if (!match) throw new KioskError(400, "This is not an Iconic Fitness attendance QR.", "invalid_qr");
  const expected = Buffer.from(personalQrToken(match[1]!, secret));
  const supplied = Buffer.from(token.trim());
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    throw new KioskError(400, "This QR code could not be verified.", "invalid_qr");
  }
  return match[1]!;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function newDeviceToken(): string {
  return `kd_${randomBytes(32).toString("base64url")}`;
}

/** Human-friendly one-time pairing code (no ambiguous characters). */
export function newPairingCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(8);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export function parseDeviceCredential(header: unknown): { deviceId: number; token: string } | null {
  if (typeof header !== "string") return null;
  const match = /^([1-9]\d{0,9})\.(kd_[A-Za-z0-9_-]{43})$/.exec(header.trim());
  if (!match) return null;
  return { deviceId: Number(match[1]), token: match[2]! };
}

export function offlineSignaturePayload(item: {
  deviceId: number; localId: string; mode: KioskSubjectType; scannedAt: string; token: string;
}): string {
  return [item.deviceId, item.localId, item.mode, item.scannedAt, item.token].join("|");
}

/**
 * Offline queue entries are signed on the tablet with a key derived from the
 * device credential (sha256 of the token). The server stores the same hash,
 * so a queue copied to another device, or edited in storage, fails this check.
 */
export function verifyOfflineSignature(item: {
  deviceId: number; localId: string; mode: KioskSubjectType; scannedAt: string; token: string; signature: string;
}, deviceTokenHash: string): boolean {
  const expected = Buffer.from(createHmac("sha256", deviceTokenHash).update(offlineSignaturePayload(item)).digest("hex"));
  const supplied = Buffer.from(item.signature);
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

export function validateOfflineTime(scannedAt: Date, now: Date, pairedAt: Date): string | null {
  if (Number.isNaN(scannedAt.getTime())) return "The offline scan time is invalid.";
  if (scannedAt.getTime() > now.getTime() + KIOSK_CLOCK_SKEW_MS) return "The offline scan time is in the future.";
  if (now.getTime() - scannedAt.getTime() > KIOSK_OFFLINE_MAX_AGE_MS) return "The offline scan is too old to apply.";
  if (scannedAt.getTime() < pairedAt.getTime() - KIOSK_CLOCK_SKEW_MS) return "The offline scan predates this kiosk's pairing.";
  return null;
}

export function istDay(d: Date): string {
  return new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

export type OpenSession = { id: number; gymId: number; checkedInAt: Date };

export type KioskDecision =
  | { kind: "check_in" }
  | { kind: "check_out"; session: OpenSession }
  | { kind: "duplicate" }
  | { kind: "reject"; code: string; message: string };

/**
 * One scan toggles attendance: no open session -> check in, open session ->
 * check out. A repeat scan inside the duplicate window is ignored.
 */
export function decideKioskScan(input: {
  gymId: number;
  at: Date;
  open: OpenSession | null;
  lastAcceptedAt: Date | null;
  /** Members are limited to one visit per branch per IST day (existing rule). */
  completedVisitToday: boolean;
}): KioskDecision {
  const { gymId, at, open, lastAcceptedAt } = input;
  if (lastAcceptedAt && Math.abs(at.getTime() - lastAcceptedAt.getTime()) < KIOSK_DUPLICATE_WINDOW_MS) {
    return { kind: "duplicate" };
  }
  if (open) {
    if (open.gymId !== gymId) {
      return { kind: "reject", code: "other_branch", message: "Already checked in at another branch. Check out there first." };
    }
    if (at.getTime() < open.checkedInAt.getTime()) {
      return { kind: "reject", code: "out_of_order", message: "This scan is older than the current check-in." };
    }
    return { kind: "check_out", session: open };
  }
  if (input.completedVisitToday) {
    return { kind: "reject", code: "visit_completed", message: "Today's visit at this branch is already complete." };
  }
  return { kind: "check_in" };
}

export type ShiftRule = { shiftStart: string; graceMinutes: number };
export const DEFAULT_SHIFT_RULE: ShiftRule = { shiftStart: "09:30", graceMinutes: 15 };

/** Late when the first check-in of the IST day is after shift start + grace. */
export function isLateArrival(firstCheckIn: Date, rule: ShiftRule): boolean {
  const day = istDay(firstCheckIn);
  const [h, m] = rule.shiftStart.split(":").map(Number);
  const limit = new Date(`${day}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+05:30`).getTime() + rule.graceMinutes * 60_000;
  return firstCheckIn.getTime() > limit;
}

export function deviceHealth(lastSeenAt: Date | null, revokedAt: Date | null, now: Date): "revoked" | "online" | "offline" | "never_seen" {
  if (revokedAt) return "revoked";
  if (!lastSeenAt) return "never_seen";
  return now.getTime() - lastSeenAt.getTime() <= KIOSK_ONLINE_WINDOW_MS ? "online" : "offline";
}
