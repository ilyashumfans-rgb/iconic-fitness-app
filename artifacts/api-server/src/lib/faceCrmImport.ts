import { createHash } from "node:crypto";
import { pool } from "@workspace/db";
import { logger } from "./logger";
import {
  FACE_ENROL_DUPLICATE_DISTANCE, FACE_TEMPLATE_KEY_VERSION, encryptTemplate, faceDistance, faceTemplateKey, templateOwner,
  type Descriptor,
} from "./faceMatch";
import { branchCandidates, ensureFaceTables } from "./faceStore";
import { embedPhotoUrl } from "./facePhotoEmbed";

/**
 * Default face check-in from CRM profile photos (user decision 2026-12-10:
 * "on for everyone by default", staff can turn it off per member).
 *
 * Active CRM members with a profile photo get a one-sample encrypted face
 * template at their branch. Members who were turned off are never re-added.
 * The photo itself is never stored; only the outcome per photo URL is kept so
 * unchanged photos are not reprocessed.
 */
export const CRM_PHOTO_BASIS_VERSION = "crm-photo-default-v1";
const BASIS_TEXT = "Face check-in enabled by default from the member's CRM profile photo. Staff can turn it off at any time.";
const basisHash = createHash("sha256").update(BASIS_TEXT).digest("hex");

let ready: Promise<void> | null = null;
function ensureImportTable(): Promise<void> {
  ready ??= ensureFaceTables().then(() => pool.query(`
    CREATE TABLE IF NOT EXISTS kiosk_face_photo_imports (
      directory_id bigint PRIMARY KEY,
      gym_id integer NOT NULL,
      photo_url text NOT NULL,
      outcome text NOT NULL,
      processed_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS kiosk_face_photo_imports_gym ON kiosk_face_photo_imports (gym_id, outcome);
  `)).then(() => undefined).catch((error) => { ready = null; throw error; });
  return ready;
}

export type ImportRun = {
  running: boolean; gymId: number | null; startedAt: string | null; finishedAt: string | null;
  total: number; processed: number; added: number; error: string | null;
};
let run: ImportRun = { running: false, gymId: null, startedAt: null, finishedAt: null, total: 0, processed: 0, added: 0, error: null };

type Pending = { id: number; gymId: number; photoUrl: string; name: string };

/** Members still to process: active plan, photo present, not opted out, photo not yet processed. */
async function pendingRows(gymId: number | null, limit: number): Promise<Pending[]> {
  const { rows } = await pool.query<Pending>(
    `SELECT d.id::int AS id, g.id AS "gymId", d.photo_url AS "photoUrl", d.name
       FROM branch_member_directory d
       JOIN gyms g ON g.yoactiv_branch_id = d.branch_id
       LEFT JOIN kiosk_face_photo_imports i ON i.directory_id = d.id
      WHERE coalesce(d.photo_url, '') LIKE 'http%'
        AND ($1::int IS NULL OR g.id = $1)
        AND (i.directory_id IS NULL OR i.photo_url <> d.photo_url
             OR (i.outcome IN ('download_failed', 'error') AND i.processed_at < now() - interval '1 day'))
        AND (CASE WHEN jsonb_typeof(d.memberships) = 'array' AND jsonb_array_length(d.memberships) > 0
               THEN EXISTS (SELECT 1 FROM jsonb_array_elements(d.memberships) m
                             WHERE lower(m->>'status') = 'active' AND (m->>'expiryDate') >= to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD'))
               ELSE lower(d.status) = 'active' END)
        AND NOT EXISTS (SELECT 1 FROM (SELECT decision FROM kiosk_face_consents c
                                        WHERE c.subject_type = 'crm' AND c.subject_id = d.id ORDER BY c.created_at DESC, c.id DESC LIMIT 1) last
                         WHERE last.decision IN ('declined', 'withdrawn'))
        AND NOT EXISTS (SELECT 1 FROM kiosk_face_templates t
                         WHERE t.subject_type = 'crm' AND t.subject_id = d.id AND t.enrolled_by_kind <> 'crm_photo')
      ORDER BY g.id, d.id
      LIMIT $2`, [gymId, limit]);
  return rows;
}

async function countPending(gymId: number | null): Promise<number> {
  return (await pendingRows(gymId, 1_000_000)).length;
}

async function recordOutcome(row: Pending, outcome: string) {
  await pool.query(
    `INSERT INTO kiosk_face_photo_imports (directory_id, gym_id, photo_url, outcome) VALUES ($1,$2,$3,$4)
     ON CONFLICT (directory_id) DO UPDATE SET gym_id = EXCLUDED.gym_id, photo_url = EXCLUDED.photo_url, outcome = EXCLUDED.outcome, processed_at = now()`,
    [row.id, row.gymId, row.photoUrl, outcome]);
}

/** Saves the template unless the member was turned off meanwhile. Returns false when skipped. */
async function saveTemplate(row: Pending, descriptor: Descriptor): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`face-subject:crm:${row.id}`]);
    const last = await client.query<{ decision: string }>(
      `SELECT decision FROM kiosk_face_consents WHERE subject_type = 'crm' AND subject_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [row.id]);
    if (last.rows[0] && last.rows[0].decision !== "granted") { await client.query("ROLLBACK"); return false; }
    const basis = await client.query<{ id: number }>(
      `INSERT INTO kiosk_face_consents (subject_type, subject_id, gym_id, decision, consent_version, consent_text_sha256, recorded_by_kind, recorded_by_id)
       VALUES ('crm', $1, $2, 'granted', $3, $4, 'system_default', NULL) RETURNING id`,
      [row.id, row.gymId, CRM_PHOTO_BASIS_VERSION, basisHash]);
    const blob = encryptTemplate([descriptor], templateOwner("crm", row.id), faceTemplateKey());
    const saved = await client.query<{ inserted: boolean }>(
      `INSERT INTO kiosk_face_templates (subject_type, subject_id, gym_id, template_enc, key_version, sample_count, consent_id, enrolled_by_kind, enrolled_by_id)
       VALUES ('crm', $1, $2, $3, $4, 1, $5, 'crm_photo', NULL)
       ON CONFLICT (subject_type, subject_id) DO UPDATE SET gym_id = EXCLUDED.gym_id, template_enc = EXCLUDED.template_enc,
         key_version = EXCLUDED.key_version, sample_count = 1, consent_id = EXCLUDED.consent_id, updated_at = now()
         WHERE kiosk_face_templates.enrolled_by_kind = 'crm_photo'
       RETURNING (xmax = 0) AS inserted`,
      [row.id, row.gymId, blob, FACE_TEMPLATE_KEY_VERSION, basis.rows[0]!.id]);
    await client.query(
      `INSERT INTO kiosk_face_events (action, subject_type, subject_id, gym_id, actor_kind, actor_id, detail) VALUES ($1,'crm',$2,$3,'system',NULL,'CRM profile photo')`,
      [saved.rows[0]?.inserted === false ? "re_enrolled_from_crm_photo" : "enrolled_from_crm_photo", row.id, row.gymId]);
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function processRow(row: Pending, cache: Map<number, { key: string; descriptors: Descriptor[] }[]>): Promise<boolean> {
  const result = await embedPhotoUrl(row.photoUrl);
  if (result.kind !== "ok") { await recordOutcome(row, result.kind); return false; }
  if (!cache.has(row.gymId)) {
    cache.set(row.gymId, (await branchCandidates(row.gymId)).map((c) => ({ key: `${c.subjectType}:${c.subjectId}`, descriptors: c.descriptors })));
  }
  const others = cache.get(row.gymId)!.filter((c) => c.key !== `crm:${row.id}`);
  // A face that already belongs to someone else at this branch (live enrolment or another CRM record) is skipped, never guessed.
  if (others.some((o) => o.descriptors.some((d) => faceDistance(d, result.descriptor) < FACE_ENROL_DUPLICATE_DISTANCE))) {
    await recordOutcome(row, "duplicate");
    return false;
  }
  if (!(await saveTemplate(row, result.descriptor))) { await recordOutcome(row, "turned_off"); return false; }
  cache.get(row.gymId)!.push({ key: `crm:${row.id}`, descriptors: [result.descriptor] });
  await recordOutcome(row, "added");
  return true;
}

/** Starts a background import (one at a time per server, and one across servers via an advisory lock). */
export async function startCrmPhotoImport(gymId: number | null): Promise<ImportRun> {
  await ensureImportTable();
  if (run.running) return run;
  run = { running: true, gymId, startedAt: new Date().toISOString(), finishedAt: null, total: 0, processed: 0, added: 0, error: null };
  void (async () => {
    const lockClient = await pool.connect();
    let locked = false;
    try {
      locked = (await lockClient.query<{ ok: boolean }>(`SELECT pg_try_advisory_lock(hashtext('kiosk-crm-photo-import')) AS ok`)).rows[0]!.ok;
      if (!locked) { run.error = "Another server is already importing photos."; return; }
      run.total = await countPending(gymId);
      const cache = new Map<number, { key: string; descriptors: Descriptor[] }[]>();
      for (;;) {
        const batch = await pendingRows(gymId, 50);
        if (!batch.length) break;
        for (const row of batch) {
          try {
            if (await processRow(row, cache)) run.added += 1;
          } catch (err) {
            logger.warn({ err, directoryId: row.id }, "crm photo face import failed for one member");
            await recordOutcome(row, "error").catch(() => undefined);
          }
          run.processed += 1;
          // Leave room for request handling between photos.
          await new Promise((r) => setTimeout(r, 50));
        }
      }
    } catch (err) {
      logger.error({ err }, "crm photo face import stopped");
      run.error = "The import stopped unexpectedly. Start it again to resume.";
    } finally {
      if (locked) await lockClient.query(`SELECT pg_advisory_unlock(hashtext('kiosk-crm-photo-import'))`).catch(() => undefined);
      lockClient.release();
      run.running = false;
      run.finishedAt = new Date().toISOString();
    }
  })();
  return run;
}

/** Progress plus per-branch outcome counts. */
export async function crmPhotoImportStatus(gymIds: number[] | null) {
  await ensureImportTable();
  const [outcomes, remaining] = await Promise.all([
    pool.query<{ gymId: number; outcome: string; n: number }>(
      `SELECT gym_id AS "gymId", outcome, count(*)::int AS n FROM kiosk_face_photo_imports
        WHERE ($1::int[] IS NULL OR gym_id = ANY($1::int[])) GROUP BY gym_id, outcome`, [gymIds]),
    gymIds && gymIds.length === 1 ? countPending(gymIds[0]!) : gymIds ? Promise.resolve(null) : countPending(null),
  ]);
  return { run, outcomes: outcomes.rows, remaining };
}

/** Background schedule: shortly after start, then every 6 hours, picks up new members and changed photos. */
export function scheduleCrmPhotoImport() {
  if (process.env.KIOSK_CRM_PHOTO_IMPORT === "off") return;
  const kick = () => void startCrmPhotoImport(null).catch((err) => logger.warn({ err }, "crm photo face import could not start"));
  setTimeout(kick, 90_000).unref();
  setInterval(kick, 6 * 60 * 60_000).unref();
}
