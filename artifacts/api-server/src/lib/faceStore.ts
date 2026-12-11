import { createHash } from "node:crypto";
import { pool } from "@workspace/db";
import { logger } from "./logger";
import { KioskError, type KioskSubjectType } from "./kiosk";
import {
  FACE_CONSENT_TEXT, FACE_CONSENT_VERSION, FACE_ENROL_CONSISTENCY, FACE_ENROL_DUPLICATE_DISTANCE,
  FACE_ENROL_MAX_SAMPLES, FACE_ENROL_MIN_SAMPLES, FACE_PROBE_CONSISTENCY, FACE_TEMPLATE_KEY_VERSION,
  decideFaceMatch, decryptTemplate, encryptTemplate, enrolmentAnglesProblem, faceDistance, faceTemplateKey,
  livenessProblem, maxPairwiseDistance, parseDescriptor, qualityProblem, templateOwner, verifyFaceChallenge,
  type CaptureQuality, type Descriptor, type FaceCandidate, type FaceSubjectType, type LivenessReport,
} from "./faceMatch";
import {
  defaultEligibility, ensureKioskTables, processCrmFaceScan, processKioskScan, recordKioskRejection,
  type Eligibility, type KioskDevice, type ScanResult,
} from "./kioskStore";

/**
 * Consent, encrypted face templates and face identification for the kiosk.
 * Templates never leave this module: no function returns template data, and
 * revoking deletes the row. Every consent and template change is audited.
 */

let ready: Promise<void> | null = null;
export function ensureFaceTables(): Promise<void> {
  ready ??= ensureKioskTables().then(() => pool.query(`
    CREATE TABLE IF NOT EXISTS kiosk_face_consents (
      id serial PRIMARY KEY,
      subject_type text NOT NULL,
      subject_id integer NOT NULL,
      gym_id integer NOT NULL,
      decision text NOT NULL CHECK (decision IN ('granted', 'declined', 'withdrawn')),
      consent_version text NOT NULL,
      consent_text_sha256 text NOT NULL,
      recorded_by_kind text NOT NULL,
      recorded_by_id integer,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS kiosk_face_consents_subject ON kiosk_face_consents (subject_type, subject_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS kiosk_face_templates (
      id serial PRIMARY KEY,
      subject_type text NOT NULL,
      subject_id integer NOT NULL,
      gym_id integer NOT NULL,
      template_enc text NOT NULL,
      key_version integer NOT NULL,
      sample_count integer NOT NULL,
      consent_id integer NOT NULL,
      enrolled_by_kind text NOT NULL,
      enrolled_by_id integer,
      enrolled_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS kiosk_face_templates_subject ON kiosk_face_templates (subject_type, subject_id);
    CREATE INDEX IF NOT EXISTS kiosk_face_templates_gym ON kiosk_face_templates (gym_id);
    CREATE TABLE IF NOT EXISTS kiosk_face_events (
      id serial PRIMARY KEY,
      action text NOT NULL,
      subject_type text NOT NULL,
      subject_id integer NOT NULL,
      gym_id integer,
      actor_kind text NOT NULL,
      actor_id integer,
      detail text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS kiosk_face_events_subject ON kiosk_face_events (subject_type, subject_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS kiosk_face_challenge_nonces (
      nonce text PRIMARY KEY,
      device_id integer NOT NULL,
      used_at timestamptz NOT NULL DEFAULT now()
    );
  `)).then(() => undefined).catch((error) => { ready = null; throw error; });
  return ready;
}

export type FaceActor = { kind: "admin" | "staff"; id: number | null };
/** Enrolment must follow a granted consent recorded within this window. */
export const CONSENT_FRESH_MS = 30 * 60_000;
const consentHash = createHash("sha256").update(FACE_CONSENT_TEXT).digest("hex");

async function logEvent(action: string, subjectType: FaceSubjectType, subjectId: number, gymId: number | null, actor: FaceActor, detail: string | null = null) {
  await pool.query(
    `INSERT INTO kiosk_face_events (action, subject_type, subject_id, gym_id, actor_kind, actor_id, detail) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [action, subjectType, subjectId, gymId, actor.kind, actor.id, detail]);
}

/** Branch-scoped staff may not change a template enrolled at a branch outside their scope. */
async function assertTemplateInScope(subjectType: FaceSubjectType, subjectId: number, gymScope: number[] | null | undefined) {
  if (!gymScope) return;
  const row = await pool.query<{ gym_id: number }>(`SELECT gym_id FROM kiosk_face_templates WHERE subject_type = $1 AND subject_id = $2`, [subjectType, subjectId]);
  const gymId = row.rows[0]?.gym_id;
  if (gymId !== undefined && !gymScope.includes(gymId)) throw new KioskError(403, "This person is enrolled at another branch.", "out_of_scope");
}

export async function recordConsent(input: {
  subjectType: KioskSubjectType; subjectId: number; gymId: number; decision: "granted" | "declined"; actor: FaceActor; gymScope?: number[] | null;
}) {
  await ensureFaceTables();
  if (input.gymScope && !input.gymScope.includes(input.gymId)) throw new KioskError(403, "You can only record consent for your branch.", "out_of_scope");
  await assertTemplateInScope(input.subjectType, input.subjectId, input.gymScope);
  const { rows } = await pool.query<{ id: number; created_at: Date }>(
    `INSERT INTO kiosk_face_consents (subject_type, subject_id, gym_id, decision, consent_version, consent_text_sha256, recorded_by_kind, recorded_by_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, created_at`,
    [input.subjectType, input.subjectId, input.gymId, input.decision, FACE_CONSENT_VERSION, consentHash, input.actor.kind, input.actor.id]);
  await logEvent(input.decision === "granted" ? "consent_granted" : "consent_declined", input.subjectType, input.subjectId, input.gymId, input.actor);
  // Declining also removes any existing template: the person chose QR.
  if (input.decision === "declined") await deleteTemplate(input.subjectType, input.subjectId);
  return { consentId: rows[0]!.id, decision: input.decision, at: rows[0]!.created_at.toISOString() };
}

async function deleteTemplate(subjectType: FaceSubjectType, subjectId: number): Promise<boolean> {
  const del = await pool.query(`DELETE FROM kiosk_face_templates WHERE subject_type = $1 AND subject_id = $2`, [subjectType, subjectId]);
  return (del.rowCount ?? 0) > 0;
}

export type EnrolSample = { descriptor: unknown; quality: CaptureQuality };

/** Validates and stores the encrypted template. Throws KioskError with a person-friendly message. */
export async function enrolFace(input: {
  subjectType: KioskSubjectType; subjectId: number; gymId: number; samples: EnrolSample[]; actor: FaceActor; now?: Date; gymScope?: number[] | null;
}) {
  await ensureFaceTables();
  if (input.gymScope && !input.gymScope.includes(input.gymId)) throw new KioskError(403, "You can only enrol faces for your branch.", "out_of_scope");
  await assertTemplateInScope(input.subjectType, input.subjectId, input.gymScope);
  const now = input.now ?? new Date();
  const consent = await pool.query<{ id: number; decision: string; consent_version: string; created_at: Date; gym_id: number }>(
    `SELECT id, decision, consent_version, created_at, gym_id FROM kiosk_face_consents
      WHERE subject_type = $1 AND subject_id = $2 ORDER BY created_at DESC, id DESC LIMIT 1`, [input.subjectType, input.subjectId]);
  const c = consent.rows[0];
  if (!c || c.decision !== "granted" || c.consent_version !== FACE_CONSENT_VERSION || c.gym_id !== input.gymId
    || now.getTime() - c.created_at.getTime() > CONSENT_FRESH_MS) {
    throw new KioskError(409, "Record the person's consent before capturing their face.", "consent_required");
  }
  if (input.samples.length < FACE_ENROL_MIN_SAMPLES || input.samples.length > FACE_ENROL_MAX_SAMPLES) {
    throw new KioskError(400, `Capture between ${FACE_ENROL_MIN_SAMPLES} and ${FACE_ENROL_MAX_SAMPLES} face angles.`, "invalid_face_data");
  }
  const descriptors: Descriptor[] = [];
  for (const s of input.samples) {
    const problem = qualityProblem(s.quality);
    if (problem) {
      await logEvent("enrol_rejected", input.subjectType, input.subjectId, input.gymId, input.actor, problem);
      throw new KioskError(400, `One capture did not pass the quality check (${problem.replace("_", " ")}). Capture again.`, "face_quality");
    }
    descriptors.push(parseDescriptor(s.descriptor));
  }
  const angles = enrolmentAnglesProblem(input.samples.map((s) => s.quality));
  if (angles) throw new KioskError(400, "Capture the face looking straight, slightly left and slightly right.", "face_quality");
  if (maxPairwiseDistance(descriptors) > FACE_ENROL_CONSISTENCY) {
    await logEvent("enrol_rejected", input.subjectType, input.subjectId, input.gymId, input.actor, "inconsistent_samples");
    throw new KioskError(400, "The captures do not look like the same person. Make sure only this person is in front of the camera and try again.", "face_inconsistent");
  }
  // Refuse a face that already belongs to someone else at this branch.
  const others = (await branchCandidates(input.gymId)).filter((o) => !(o.subjectType === input.subjectType && o.subjectId === input.subjectId));
  for (const o of others) {
    const closest = Math.min(...descriptors.flatMap((d) => o.descriptors.map((e) => faceDistance(d, e))));
    if (closest < FACE_ENROL_DUPLICATE_DISTANCE) {
      await logEvent("enrol_rejected", input.subjectType, input.subjectId, input.gymId, input.actor, "duplicate_face");
      throw new KioskError(409, "This face is very close to someone already enrolled at this branch. Ask an admin to check before enrolling.", "face_duplicate");
    }
  }
  const blob = encryptTemplate(descriptors, templateOwner(input.subjectType, input.subjectId), faceTemplateKey());
  const saved = await pool.query<{ inserted: boolean }>(
    `INSERT INTO kiosk_face_templates (subject_type, subject_id, gym_id, template_enc, key_version, sample_count, consent_id, enrolled_by_kind, enrolled_by_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (subject_type, subject_id) DO UPDATE SET gym_id = EXCLUDED.gym_id, template_enc = EXCLUDED.template_enc,
       key_version = EXCLUDED.key_version, sample_count = EXCLUDED.sample_count, consent_id = EXCLUDED.consent_id,
       enrolled_by_kind = EXCLUDED.enrolled_by_kind, enrolled_by_id = EXCLUDED.enrolled_by_id, updated_at = now()
     RETURNING (xmax = 0) AS inserted`,
    [input.subjectType, input.subjectId, input.gymId, blob, FACE_TEMPLATE_KEY_VERSION, descriptors.length, c.id, input.actor.kind, input.actor.id]);
  const action = saved.rows[0]?.inserted ? "enrolled" : "re_enrolled";
  await logEvent(action, input.subjectType, input.subjectId, input.gymId, input.actor, `${descriptors.length} angles`);
  return { enrolled: true, reEnrolled: action === "re_enrolled", sampleCount: descriptors.length };
}

/** Revoking deletes the template and records the withdrawal. */
export async function revokeFace(subjectType: FaceSubjectType, subjectId: number, actor: FaceActor, gymScope: number[] | null) {
  await ensureFaceTables();
  if (subjectType === "crm") return turnOffCrmFace(subjectId, actor, gymScope);
  const row = await pool.query<{ gym_id: number }>(`SELECT gym_id FROM kiosk_face_templates WHERE subject_type = $1 AND subject_id = $2`, [subjectType, subjectId]);
  const gymId = row.rows[0]?.gym_id ?? null;
  if (gymId === null) throw new KioskError(404, "No face template is enrolled for this person.", "not_found");
  if (gymScope && !gymScope.includes(gymId)) throw new KioskError(403, "This person is enrolled at another branch.", "out_of_scope");
  await deleteTemplate(subjectType, subjectId);
  await pool.query(
    `INSERT INTO kiosk_face_consents (subject_type, subject_id, gym_id, decision, consent_version, consent_text_sha256, recorded_by_kind, recorded_by_id)
     VALUES ($1,$2,$3,'withdrawn',$4,$5,$6,$7)`, [subjectType, subjectId, gymId, FACE_CONSENT_VERSION, consentHash, actor.kind, actor.id]);
  await logEvent("revoked", subjectType, subjectId, gymId, actor);
  return { revoked: true };
}

/**
 * Turns off default face check-in for a CRM member: deletes any photo template
 * and records the opt-out so the photo import never adds them back.
 */
export async function turnOffCrmFace(directoryId: number, actor: FaceActor, gymScope: number[] | null) {
  await ensureFaceTables();
  const m = await pool.query<{ gym_id: number }>(
    `SELECT g.id AS gym_id FROM branch_member_directory d JOIN gyms g ON g.yoactiv_branch_id = d.branch_id WHERE d.id = $1 ORDER BY g.id LIMIT 1`, [directoryId]);
  const gymId = m.rows[0]?.gym_id;
  if (gymId === undefined) throw new KioskError(404, "Member not found at a mapped branch.", "not_found");
  if (gymScope && !gymScope.includes(gymId)) throw new KioskError(403, "This member belongs to another branch.", "out_of_scope");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`face-subject:crm:${directoryId}`]);
    await client.query(`DELETE FROM kiosk_face_templates WHERE subject_type = 'crm' AND subject_id = $1`, [directoryId]);
    await client.query(
      `INSERT INTO kiosk_face_consents (subject_type, subject_id, gym_id, decision, consent_version, consent_text_sha256, recorded_by_kind, recorded_by_id)
       VALUES ('crm',$1,$2,'withdrawn',$3,$4,$5,$6)`, [directoryId, gymId, FACE_CONSENT_VERSION, consentHash, actor.kind, actor.id]);
    await client.query(
      `INSERT INTO kiosk_face_events (action, subject_type, subject_id, gym_id, actor_kind, actor_id) VALUES ('turned_off','crm',$1,$2,$3,$4)`,
      [directoryId, gymId, actor.kind, actor.id]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return { revoked: true };
}

export type FaceStatus = {
  enrolled: boolean; gymId: number | null; sampleCount: number | null; enrolledAt: string | null; updatedAt: string | null;
  consent: { decision: string; at: string } | null;
};

/** Enrolment status only. Never includes template data. */
export async function faceStatuses(subjectType: FaceSubjectType, subjectIds: number[]): Promise<Map<number, FaceStatus>> {
  await ensureFaceTables();
  const out = new Map<number, FaceStatus>();
  if (!subjectIds.length) return out;
  const [t, c] = await Promise.all([
    pool.query<{ subject_id: number; gym_id: number; sample_count: number; enrolled_at: Date; updated_at: Date }>(
      `SELECT subject_id, gym_id, sample_count, enrolled_at, updated_at FROM kiosk_face_templates WHERE subject_type = $1 AND subject_id = ANY($2::int[])`,
      [subjectType, subjectIds]),
    pool.query<{ subject_id: number; decision: string; created_at: Date }>(
      `SELECT DISTINCT ON (subject_id) subject_id, decision, created_at FROM kiosk_face_consents
        WHERE subject_type = $1 AND subject_id = ANY($2::int[]) ORDER BY subject_id, created_at DESC, id DESC`, [subjectType, subjectIds]),
  ]);
  for (const id of subjectIds) out.set(id, { enrolled: false, gymId: null, sampleCount: null, enrolledAt: null, updatedAt: null, consent: null });
  for (const r of t.rows) Object.assign(out.get(r.subject_id)!, { enrolled: true, gymId: r.gym_id, sampleCount: r.sample_count, enrolledAt: r.enrolled_at.toISOString(), updatedAt: r.updated_at.toISOString() });
  for (const r of c.rows) out.get(r.subject_id)!.consent = { decision: r.decision, at: r.created_at.toISOString() };
  return out;
}

export async function branchCandidates(gymId: number): Promise<FaceCandidate[]> {
  const { rows } = await pool.query<{ subject_type: FaceSubjectType; subject_id: number; template_enc: string }>(
    `SELECT subject_type, subject_id, template_enc FROM kiosk_face_templates WHERE gym_id = $1`, [gymId]);
  const key = faceTemplateKey();
  const out: FaceCandidate[] = [];
  for (const r of rows) {
    try {
      out.push({ subjectType: r.subject_type, subjectId: r.subject_id, descriptors: decryptTemplate(r.template_enc, templateOwner(r.subject_type, r.subject_id), key) });
    } catch (err) {
      logger.warn({ err, subjectType: r.subject_type, subjectId: r.subject_id }, "face template could not be decrypted");
    }
  }
  return out;
}

export function challengeSecret(env: NodeJS.ProcessEnv = process.env): string {
  return env.FACE_TEMPLATE_KEY || env.SESSION_SECRET || "";
}

const FAIL_MESSAGES: Record<string, string> = {
  face_liveness_failed: "We could not confirm a live face. Look at the camera and follow the prompt, or scan your QR.",
  face_no_match: "Face not recognised. Scan your QR, or ask the desk to enrol your face.",
  face_low_confidence: "Not sure it's you. Move closer, face the camera in good light and try again, or scan your QR.",
  face_multiple: "One person at a time, please.",
};
export const faceFailMessage = (code: string) => FAIL_MESSAGES[code] ?? "Face check failed. Please scan your QR.";

export type IdentifyInput = { challenge: string; probes: unknown[]; liveness: LivenessReport };

/**
 * Live-only (never offline): checks the single-use liveness challenge, the
 * liveness evidence and probe consistency, then identifies against templates
 * enrolled at the kiosk's branch and hands a confident match to the central
 * attendance service.
 */
export async function identifyFace(device: KioskDevice, input: IdentifyInput, eligibility: Eligibility = defaultEligibility, now = new Date()): Promise<ScanResult & { matchDistance?: number | null }> {
  await ensureFaceTables();
  const base = { device, token: "face", mode: "member" as KioskSubjectType, localId: null, at: now, offline: false, method: "face" as const };
  const reject = (code: string, detail?: number | null) =>
    recordKioskRejection({ ...base, matchDistance: detail ?? null }, code, faceFailMessage(code));

  let steps;
  try {
    steps = verifyFaceChallenge(input.challenge, device.id, now, challengeSecret()).steps;
  } catch (error) {
    if (error instanceof KioskError) return reject("face_liveness_failed");
    throw error;
  }
  const nonce = input.challenge.split(".")[4]!;
  const used = await pool.query(`INSERT INTO kiosk_face_challenge_nonces (nonce, device_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [nonce, device.id]);
  if (!used.rowCount) return reject("face_liveness_failed");
  // Nonces only need to outlive the challenge TTL.
  void pool.query(`DELETE FROM kiosk_face_challenge_nonces WHERE used_at < now() - interval '1 day'`).catch(() => undefined);

  const problem = livenessProblem(input.liveness, steps);
  if (problem) {
    logger.info({ deviceId: device.id, problem }, "kiosk face liveness rejected");
    return reject("face_liveness_failed");
  }
  if (!Array.isArray(input.probes) || input.probes.length < 2 || input.probes.length > 6) {
    throw new KioskError(400, "Invalid face data.", "invalid_face_data");
  }
  const probes = input.probes.map(parseDescriptor);
  if (maxPairwiseDistance(probes) > FACE_PROBE_CONSISTENCY) return reject("face_liveness_failed");

  const decision = decideFaceMatch(probes, await branchCandidates(device.gymId));
  if (decision.kind === "no_match") return reject("face_no_match", decision.distance);
  if (decision.kind === "low_confidence") return reject("face_low_confidence", decision.distance);
  if (decision.subjectType === "crm") {
    return processCrmFaceScan({ ...base, directoryId: decision.subjectId, matchDistance: decision.distance });
  }
  const result = await processKioskScan({
    ...base, mode: decision.subjectType, subject: { subjectType: decision.subjectType, subjectId: decision.subjectId }, matchDistance: decision.distance,
  }, eligibility);
  return result;
}

/** Client-side detection failures (e.g. several faces) that never reached matching. */
export async function recordFaceFailure(device: KioskDevice, code: "face_multiple" | "face_liveness_failed", now = new Date()) {
  return recordKioskRejection({ device, token: "face", mode: "member", localId: null, at: now, offline: false, method: "face" }, code, faceFailMessage(code));
}

/** Admin/staff people search with enrolment status. Staff scope: exact mobile for members, own-branch staff only. */
export async function searchFacePeople(input: { type: FaceSubjectType; q: string; gymIds: number[] | null; exactMobileOnly: boolean }) {
  await ensureFaceTables();
  const q = input.q.trim().slice(0, 60);
  const digits = q.replace(/\D/g, "");
  let rows: { id: number; name: string; detail: string; gymId: number | null }[] = [];
  if (input.type === "crm") {
    if (input.exactMobileOnly ? digits.length < 10 : q.length < 2) return [];
    const r = await pool.query<{ id: number; name: string; mobile: string; gym_id: number; gym_name: string }>(
      `SELECT d.id::int AS id, d.name, d.normalized_mobile AS mobile, g.id AS gym_id, g.name AS gym_name
         FROM branch_member_directory d JOIN gyms g ON g.yoactiv_branch_id = d.branch_id
        WHERE ($1::int[] IS NULL OR g.id = ANY($1::int[]))
          AND (${input.exactMobileOnly ? "d.normalized_mobile = right($2, 10)" : "(d.name ILIKE '%' || $3 || '%' OR ($2 <> '' AND d.normalized_mobile LIKE '%' || $2 || '%'))"})
        ORDER BY d.name LIMIT 25`,
      input.exactMobileOnly ? [input.gymIds, digits] : [input.gymIds, digits.length >= 4 ? digits : "", q]);
    rows = r.rows.map((m) => ({ id: m.id, name: m.name, gymId: m.gym_id, detail: [m.mobile ? `Mobile ${m.mobile.slice(0, 2)}xxxxxx${m.mobile.slice(-2)}` : "", m.gym_name].filter(Boolean).join(" · ") }));
  } else if (input.type === "member") {
    if (input.exactMobileOnly ? digits.length < 10 : q.length < 2) return [];
    const r = await pool.query<{ id: number; name: string; mobile: string | null; email: string | null }>(
      input.exactMobileOnly
        ? `SELECT id, name, mobile, email FROM users WHERE right(regexp_replace(coalesce(mobile, ''), '[^0-9]', '', 'g'), 10) = right($1, 10) ORDER BY id LIMIT 5`
        : `SELECT id, name, mobile, email FROM users
            WHERE name ILIKE '%' || $1 || '%' OR ($2 <> '' AND regexp_replace(coalesce(mobile, ''), '[^0-9]', '', 'g') LIKE '%' || $2 || '%')
            ORDER BY name LIMIT 25`,
      input.exactMobileOnly ? [digits] : [q, digits.length >= 4 ? digits : ""]);
    rows = r.rows.map((u) => {
      const m = (u.mobile ?? "").replace(/\D/g, "").slice(-10);
      return { id: u.id, name: u.name, gymId: null, detail: m ? `Mobile ${m.slice(0, 2)}xxxxxx${m.slice(-2)}` : (u.email ? "No mobile saved" : "") };
    });
  } else {
    const r = await pool.query<{ id: number; name: string; staff_category: string | null; gym_name: string | null; gym_id: number | null }>(
      `SELECT s.id, s.name, s.staff_category, s.gym_id, g.name AS gym_name FROM staff s LEFT JOIN gyms g ON g.id = s.gym_id
        WHERE s.is_active AND s.archived_at IS NULL AND ($1::int[] IS NULL OR s.gym_id = ANY($1::int[]))
          AND ($2 = '' OR s.name ILIKE '%' || $2 || '%') ORDER BY s.name LIMIT 40`, [input.gymIds, q]);
    rows = r.rows.map((s) => ({ id: s.id, name: s.name, gymId: s.gym_id, detail: [s.staff_category, s.gym_name].filter(Boolean).join(" · ") }));
  }
  const status = await faceStatuses(input.type, rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, type: input.type, face: status.get(r.id)! }));
}

/** Staff enrolment target check: staff must belong to the branch; members must exist. */
export async function assertEnrolTarget(type: KioskSubjectType, id: number, gymId: number) {
  if (type === "staff") {
    const s = await pool.query<{ gym_id: number | null; is_active: boolean }>(`SELECT gym_id, is_active FROM staff WHERE id = $1 AND archived_at IS NULL`, [id]);
    if (!s.rows[0]?.is_active) throw new KioskError(404, "Staff member not found.", "not_found");
    if (s.rows[0].gym_id !== gymId) throw new KioskError(400, "Staff can only be enrolled at their assigned branch.", "wrong_branch");
  } else {
    const u = await pool.query(`SELECT 1 FROM users WHERE id = $1`, [id]);
    if (!u.rowCount) throw new KioskError(404, "Member not found.", "not_found");
  }
  const g = await pool.query(`SELECT 1 FROM gyms WHERE id = $1`, [gymId]);
  if (!g.rowCount) throw new KioskError(404, "Branch not found.", "not_found");
}

/** Face vs QR and face failure counts for the dashboard (today, per branch and device). */
export async function faceDashboard(scope: number[], dayStartSql: string, today: string) {
  await ensureFaceTables();
  const [byDevice, enrolled] = await Promise.all([
    pool.query<{ gymId: number; deviceId: number; deviceName: string | null; faceAccepted: number; qrAccepted: number; noMatch: number; lowConfidence: number; liveness: number; multiple: number }>(
      `SELECT a.gym_id AS "gymId", a.device_id AS "deviceId", d.name AS "deviceName",
              count(*) FILTER (WHERE a.method = 'face' AND a.result = 'accepted')::int AS "faceAccepted",
              count(*) FILTER (WHERE a.method = 'qr' AND a.result = 'accepted')::int AS "qrAccepted",
              count(*) FILTER (WHERE a.reason_code = 'face_no_match')::int AS "noMatch",
              count(*) FILTER (WHERE a.reason_code = 'face_low_confidence')::int AS "lowConfidence",
              count(*) FILTER (WHERE a.reason_code = 'face_liveness_failed')::int AS liveness,
              count(*) FILTER (WHERE a.reason_code = 'face_multiple')::int AS multiple
         FROM kiosk_attendance_audit a LEFT JOIN kiosk_devices d ON d.id = a.device_id
        WHERE a.gym_id = ANY($1::int[]) AND a.scanned_at >= ${dayStartSql}
        GROUP BY a.gym_id, a.device_id, d.name ORDER BY d.name`, [scope, today]),
    pool.query<{ gymId: number; members: number; staff: number }>(
      `SELECT gym_id AS "gymId", count(*) FILTER (WHERE subject_type IN ('member', 'crm'))::int AS members,
              count(*) FILTER (WHERE subject_type = 'staff')::int AS staff
         FROM kiosk_face_templates WHERE gym_id = ANY($1::int[]) GROUP BY gym_id`, [scope]),
  ]);
  const sum = (k: keyof (typeof byDevice.rows)[number]) => byDevice.rows.reduce((n, r) => n + (Number(r[k]) || 0), 0);
  return {
    totals: {
      faceAccepted: sum("faceAccepted"), qrAccepted: sum("qrAccepted"), noMatch: sum("noMatch"),
      lowConfidence: sum("lowConfidence"), liveness: sum("liveness"), multiple: sum("multiple"),
    },
    byDevice: byDevice.rows,
    enrolled: enrolled.rows,
  };
}
