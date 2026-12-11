import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { KioskError, type KioskSubjectType } from "./kiosk";

/**
 * Pure rules for kiosk face recognition. Face detection and the 128-number
 * face embedding run in the kiosk browser (open-source face-api model); the
 * server only ever sees embeddings, never images. Everything here is
 * deterministic so thresholds, templates and liveness gates are unit tested.
 */

export const FACE_DESCRIPTOR_LENGTH = 128;
/** Best distance must be at or below this to record attendance. */
export const FACE_MATCH_MAX_DISTANCE = 0.45;
/** Above this, nobody enrolled looks like the person ("no match"). */
export const FACE_NO_MATCH_DISTANCE = 0.6;
/** The next-closest different person must be at least this much further away. */
export const FACE_MIN_MARGIN = 0.08;
/** All frames from one liveness challenge must be the same face. */
export const FACE_PROBE_CONSISTENCY = 0.45;
/** Enrolment angles must be the same person. */
export const FACE_ENROL_CONSISTENCY = 0.55;
/** Enrolment refuses a face this close to someone else already enrolled at the branch. */
export const FACE_ENROL_DUPLICATE_DISTANCE = 0.4;
export const FACE_ENROL_MIN_SAMPLES = 3;
export const FACE_ENROL_MAX_SAMPLES = 8;
export const FACE_CHALLENGE_TTL_MS = 45_000;
export const FACE_CONSENT_VERSION = "face-consent-v1";

export const FACE_CONSENT_TEXT =
  "Iconic Fitness can recognise your face at this branch's attendance kiosk so you can check in and out hands-free. " +
  "We capture a few pictures of your face on this device, turn them into a numeric face template and store only that encrypted template. " +
  "The pictures themselves are not saved or sent to any third party. The template is used only for attendance at Iconic Fitness kiosks. " +
  "You can say no and keep using your QR code, and you can ask staff to delete your face template at any time.";

export type Descriptor = number[];

export function parseDescriptor(value: unknown): Descriptor {
  if (!Array.isArray(value) || value.length !== FACE_DESCRIPTOR_LENGTH) {
    throw new KioskError(400, "Invalid face data.", "invalid_face_data");
  }
  const out = value.map((v) => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 2 ? v : Number.NaN));
  if (out.some((v) => Number.isNaN(v))) throw new KioskError(400, "Invalid face data.", "invalid_face_data");
  const norm = Math.sqrt(out.reduce((s, v) => s + v * v, 0));
  if (norm < 0.2 || norm > 4) throw new KioskError(400, "Invalid face data.", "invalid_face_data");
  return out;
}

export function faceDistance(a: Descriptor, b: Descriptor): number {
  let sum = 0;
  for (let i = 0; i < FACE_DESCRIPTOR_LENGTH; i += 1) {
    const d = a[i]! - b[i]!;
    sum += d * d;
  }
  return Math.sqrt(sum);
}

export function maxPairwiseDistance(list: Descriptor[]): number {
  let max = 0;
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) max = Math.max(max, faceDistance(list[i]!, list[j]!));
  }
  return max;
}

export function meanDescriptor(list: Descriptor[]): Descriptor {
  const out = new Array<number>(FACE_DESCRIPTOR_LENGTH).fill(0);
  for (const d of list) for (let i = 0; i < FACE_DESCRIPTOR_LENGTH; i += 1) out[i]! += d[i]! / list.length;
  return out;
}

/** "crm" = a CRM member (no app account) enrolled from their CRM profile photo. */
export type FaceSubjectType = KioskSubjectType | "crm";
export type FaceCandidate = { subjectType: FaceSubjectType; subjectId: number; descriptors: Descriptor[] };
export type FaceDecision =
  | { kind: "match"; subjectType: FaceSubjectType; subjectId: number; distance: number; margin: number | null }
  | { kind: "low_confidence"; distance: number; margin: number | null }
  | { kind: "no_match"; distance: number | null };

/**
 * Identification against everyone enrolled at the branch. A person's score is
 * their closest enrolled angle. Attendance needs a confident best match AND a
 * clear gap to the next different person, so look-alikes are never guessed.
 */
export function decideFaceMatch(probes: Descriptor[], candidates: FaceCandidate[]): FaceDecision {
  if (!probes.length) return { kind: "no_match", distance: null };
  const scored = candidates
    .filter((c) => c.descriptors.length > 0)
    .map((c) => ({
      c,
      // Average over probe frames of the best enrolled angle: one lucky frame cannot carry a match.
      distance: probes.reduce((sum, p) => sum + Math.min(...c.descriptors.map((d) => faceDistance(p, d))), 0) / probes.length,
    }))
    .sort((a, b) => a.distance - b.distance);
  const best = scored[0];
  if (!best) return { kind: "no_match", distance: null };
  const runnerUp = scored[1];
  const margin = runnerUp ? runnerUp.distance - best.distance : null;
  const round = (n: number) => Math.round(n * 1000) / 1000;
  if (best.distance > FACE_NO_MATCH_DISTANCE) return { kind: "no_match", distance: round(best.distance) };
  if (best.distance > FACE_MATCH_MAX_DISTANCE || (margin !== null && margin < FACE_MIN_MARGIN)) {
    return { kind: "low_confidence", distance: round(best.distance), margin: margin === null ? null : round(margin) };
  }
  return { kind: "match", subjectType: best.c.subjectType, subjectId: best.c.subjectId, distance: round(best.distance), margin: margin === null ? null : round(margin) };
}

// ── Encrypted templates ─────────────────────────────────────────────────────
export const FACE_TEMPLATE_KEY_VERSION = 1;

/** Server-held key: FACE_TEMPLATE_KEY when set, otherwise derived from SESSION_SECRET. */
export function faceTemplateKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const root = env.FACE_TEMPLATE_KEY || env.SESSION_SECRET;
  if (!root) throw new KioskError(503, "Face templates are not configured on the server.", "not_configured");
  return Buffer.from(hkdfSync("sha256", root, "iconic-face-templates", "face-template-aes-256-gcm-v1", 32));
}

/** AES-256-GCM; the owner is bound as associated data so rows cannot be swapped. */
export function encryptTemplate(descriptors: Descriptor[], owner: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(owner));
  const plain = Buffer.from(new Float32Array(descriptors.flat()).buffer);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return `v${FACE_TEMPLATE_KEY_VERSION}.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${body.toString("base64url")}`;
}

export function decryptTemplate(blob: string, owner: string, key: Buffer): Descriptor[] {
  const [version, iv, tag, body] = blob.split(".");
  if (version !== `v${FACE_TEMPLATE_KEY_VERSION}` || !iv || !tag || !body) throw new Error("Unsupported face template format");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(owner));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  const plain = Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]);
  const floats = new Float32Array(plain.buffer, plain.byteOffset, plain.byteLength / 4);
  const out: Descriptor[] = [];
  for (let i = 0; i < floats.length; i += FACE_DESCRIPTOR_LENGTH) out.push(Array.from(floats.subarray(i, i + FACE_DESCRIPTOR_LENGTH)));
  return out;
}

export const templateOwner = (subjectType: FaceSubjectType, subjectId: number) => `${subjectType}:${subjectId}`;

// ── Enrolment quality ───────────────────────────────────────────────────────
export type CaptureQuality = { brightness: number; sharpness: number; faceRatio: number; centerOffset: number; yaw: number };

export const QUALITY_LIMITS = {
  minBrightness: 70, maxBrightness: 215, minSharpness: 40, minFaceRatio: 0.22, maxFaceRatio: 0.75, maxCenterOffset: 0.18,
  /** Turned heads shift the face box sideways, so turned angles get a wider allowance. */
  turnedYaw: 0.12, maxTurnedCenterOffset: 0.35,
} as const;

/** Server-side re-check of the quality numbers reported for each enrolment angle. */
export function qualityProblem(q: CaptureQuality): string | null {
  if (q.brightness < QUALITY_LIMITS.minBrightness) return "too_dark";
  if (q.brightness > QUALITY_LIMITS.maxBrightness) return "too_bright";
  if (q.sharpness < QUALITY_LIMITS.minSharpness) return "blurry";
  if (q.faceRatio < QUALITY_LIMITS.minFaceRatio) return "too_far";
  if (q.faceRatio > QUALITY_LIMITS.maxFaceRatio) return "too_close";
  const maxOffset = Math.abs(q.yaw) > QUALITY_LIMITS.turnedYaw ? QUALITY_LIMITS.maxTurnedCenterOffset : QUALITY_LIMITS.maxCenterOffset;
  if (q.centerOffset > maxOffset) return "off_center";
  return null;
}

/** Enrolment needs a frontal angle plus at least one turned angle each way. */
export function enrolmentAnglesProblem(qualities: CaptureQuality[]): string | null {
  const frontal = qualities.some((q) => Math.abs(q.yaw) <= 0.12);
  const left = qualities.some((q) => q.yaw <= -0.12);
  const right = qualities.some((q) => q.yaw >= 0.12);
  return frontal && left && right ? null : "angles_missing";
}

// ── Liveness challenge ──────────────────────────────────────────────────────
export type LivenessStep = "blink" | "turn";
const STEP_ORDERS: LivenessStep[][] = [["blink", "turn"], ["turn", "blink"]];

function challengeSig(payload: string, secret: string) {
  if (!secret) throw new KioskError(503, "Face recognition is not configured.", "not_configured");
  return createHmac("sha256", secret).update(`iconic-face-challenge:${payload}`).digest("base64url");
}

/** Random, device-bound, short-lived, single-use (nonce is consumed on use). */
export function issueFaceChallenge(deviceId: number, now: Date, secret: string, pick = Math.random()) {
  const steps = STEP_ORDERS[pick < 0.5 ? 0 : 1]!;
  const nonce = randomBytes(16).toString("base64url");
  const expiresAt = now.getTime() + FACE_CHALLENGE_TTL_MS;
  const payload = `FC1.${deviceId}.${expiresAt}.${steps.join("-")}.${nonce}`;
  return { token: `${payload}.${challengeSig(payload, secret)}`, steps, nonce, expiresAt: new Date(expiresAt).toISOString() };
}

export function verifyFaceChallenge(token: string, deviceId: number, now: Date, secret: string) {
  const m = /^FC1\.(\d{1,10})\.(\d{13})\.((?:blink|turn)-(?:blink|turn))\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) throw new KioskError(400, "Liveness check expired. Please try again.", "face_liveness_failed");
  const payload = token.slice(0, token.lastIndexOf("."));
  const expected = Buffer.from(challengeSig(payload, secret));
  const supplied = Buffer.from(m[5]!);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied) || Number(m[1]) !== deviceId) {
    throw new KioskError(400, "Liveness check is not valid for this kiosk.", "face_liveness_failed");
  }
  if (Number(m[2]) < now.getTime()) throw new KioskError(400, "Liveness check expired. Please try again.", "face_liveness_failed");
  return { steps: m[3]!.split("-") as LivenessStep[], nonce: m[4]! };
}

export type LivenessReport = {
  completed: LivenessStep[];
  earBaseline: number;
  earMin: number;
  yawMin: number;
  yawMax: number;
  frames: number;
  durationMs: number;
  /** Fraction of clipped specular pixels on the face (screens and glossy prints glare). */
  glare: number;
  /** Non-rigid landmark change during the challenge; a flat picture stays near zero. */
  deformation: number;
};

export const LIVENESS_LIMITS = {
  maxBlinkRatio: 0.72, minTurnYaw: 0.18, minFrames: 8, minDurationMs: 500, maxDurationMs: 30_000,
  maxGlare: 0.08, minDeformation: 0.025,
} as const;

/** Re-checks the kiosk's liveness evidence. Returns a reason when it does not pass. */
export function livenessProblem(report: LivenessReport, steps: LivenessStep[]): string | null {
  const L = LIVENESS_LIMITS;
  if (steps.some((s, i) => report.completed[i] !== s)) return "challenge_incomplete";
  if (report.frames < L.minFrames || report.durationMs < L.minDurationMs || report.durationMs > L.maxDurationMs) return "challenge_timing";
  if (steps.includes("blink") && !(report.earBaseline > 0.15 && report.earMin / report.earBaseline <= L.maxBlinkRatio)) return "no_blink";
  // Turning a flat photo keeps the nose on the eye line; a real head turn moves it.
  if (steps.includes("turn") && Math.max(Math.abs(report.yawMin), Math.abs(report.yawMax)) < L.minTurnYaw) return "no_head_turn";
  if (report.glare > L.maxGlare) return "screen_glare";
  if (report.deformation < L.minDeformation) return "flat_image";
  return null;
}
