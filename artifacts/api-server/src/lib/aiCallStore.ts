import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { SipClient } from "livekit-server-sdk";
import { logger } from "./logger";
import { livekitConfig } from "./networkCall";
import { AI360_OPERATIONAL_BRANCHES } from "./ai360OperationalPilot";
import {
  DEFAULT_AI_CALL_SETTINGS,
  callEligibility,
  followUpTaskFor,
  inCallingWindow,
  nextCallingSlot,
  nextRetryAt,
  phoneKey,
  sanitizeCallSettings,
  type AiCallSettings,
  type CallResult,
} from "./aiCallRules";

/**
 * Storage for Iconic AI Calling: settings, the call queue and log, opt-outs and
 * the CRM write-back (lead note, Sales follow-up task, retry). Tables are
 * additive raw SQL (never db push).
 */

let ready: Promise<void> | null = null;
export function ensureAiCallTables(): Promise<void> {
  ready ??= pool.query(`
    CREATE TABLE IF NOT EXISTS ai_call_settings (
      id integer PRIMARY KEY DEFAULT 1,
      data jsonb NOT NULL DEFAULT '{}'::jsonb,
      updated_by integer,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS ai_calls (
      id serial PRIMARY KEY,
      lead_id integer,
      gym_id integer,
      lead_name text NOT NULL DEFAULT '',
      phone text NOT NULL DEFAULT '',
      mode text NOT NULL DEFAULT 'phone',
      trigger text NOT NULL DEFAULT 'manual',
      attempt integer NOT NULL DEFAULT 1,
      parent_call_id integer,
      status text NOT NULL DEFAULT 'queued',
      next_attempt_at timestamptz NOT NULL DEFAULT now(),
      room_name text,
      started_at timestamptz,
      answered_at timestamptz,
      ended_at timestamptz,
      duration_sec integer,
      outcome text,
      summary text,
      next_step text,
      qualification jsonb,
      transcript text,
      follow_up_task_id integer,
      error text,
      created_by integer,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ai_calls_one_active_per_lead ON ai_calls (lead_id)
      WHERE status IN ('queued','dialing','in_progress') AND lead_id IS NOT NULL AND mode = 'phone';
    CREATE INDEX IF NOT EXISTS ai_calls_queue_idx ON ai_calls (status, next_attempt_at);
    CREATE INDEX IF NOT EXISTS ai_calls_lead_idx ON ai_calls (lead_id, created_at);
    CREATE TABLE IF NOT EXISTS ai_call_optouts (
      phone_key text PRIMARY KEY,
      source text NOT NULL DEFAULT 'call',
      note text NOT NULL DEFAULT '',
      created_by integer,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `).then(() => undefined).catch((error) => { ready = null; throw error; });
  return ready;
}

// ── Settings ────────────────────────────────────────────────────────────────
export async function getCallSettings(): Promise<AiCallSettings & { updatedAt: string | null }> {
  await ensureAiCallTables();
  const { rows } = await pool.query<{ data: unknown; updated_at: Date }>(`SELECT data, updated_at FROM ai_call_settings WHERE id = 1`);
  return { ...sanitizeCallSettings(rows[0]?.data ?? {}), updatedAt: rows[0]?.updated_at?.toISOString() ?? null };
}

export async function saveCallSettings(patch: unknown, adminId: number | null) {
  const current = await getCallSettings();
  const next = sanitizeCallSettings(patch, current);
  await pool.query(
    `INSERT INTO ai_call_settings (id, data, updated_by, updated_at) VALUES (1, $1, $2, now())
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [JSON.stringify(next), adminId]);
  return getCallSettings();
}

// ── Phone line (LiveKit SIP outbound trunk) ─────────────────────────────────
const TRUNK_NAME = "iconic-ai-outbound";

/** Which phone-line details are present. Values are never returned. */
export function phoneLineConfig() {
  const lk = livekitConfig();
  const trunkId = (process.env.LIVEKIT_SIP_TRUNK_ID ?? "").trim();
  const address = (process.env.SIP_TRUNK_ADDRESS ?? "").trim();
  const username = (process.env.SIP_TRUNK_USERNAME ?? "").trim();
  const password = (process.env.SIP_TRUNK_PASSWORD ?? "").trim();
  const number = (process.env.SIP_CALLER_NUMBER ?? "").trim();
  const viaProvider = !!(address && username && password && number);
  return { livekit: !!lk, trunkId: trunkId || null, provider: viaProvider ? { address, username, password, number } : null, ready: !!lk && (!!trunkId || viaProvider) };
}

let trunkPromise: Promise<string> | null = null;
/** The outbound trunk id: configured directly, or created once from the provider's SIP details. */
export function resolveTrunkId(): Promise<string> {
  const cfg = phoneLineConfig();
  if (!cfg.ready) return Promise.reject(new Error("Phone line is not connected."));
  if (cfg.trunkId) return Promise.resolve(cfg.trunkId);
  trunkPromise ??= (async () => {
    const lk = livekitConfig()!;
    const sip = new SipClient(lk.url.replace(/^wss?:/, "https:"), lk.apiKey, lk.apiSecret);
    const existing = (await sip.listSipOutboundTrunk()).find((t) => t.name === TRUNK_NAME);
    if (existing) return existing.sipTrunkId;
    const p = cfg.provider!;
    const created = await sip.createSipOutboundTrunk(TRUNK_NAME, p.address, [p.number], {
      // 0 = SIP_TRANSPORT_AUTO (the enum is not re-exported by livekit-server-sdk).
      transport: 0 as never, authUsername: p.username, authPassword: p.password, destinationCountry: "IN",
    });
    return created.sipTrunkId;
  })().catch((err) => { trunkPromise = null; throw err; });
  return trunkPromise;
}

// ── Opt-outs ────────────────────────────────────────────────────────────────
export async function isOptedOut(phone: string): Promise<boolean> {
  await ensureAiCallTables();
  const key = phoneKey(phone);
  if (!key) return false;
  const { rows } = await pool.query(`SELECT 1 FROM ai_call_optouts WHERE phone_key = $1`, [key]);
  return rows.length > 0;
}

export async function addOptOut(phone: string, source: "call" | "admin", note: string, adminId: number | null) {
  await ensureAiCallTables();
  const key = phoneKey(phone);
  if (key.length !== 10) throw new Error("Enter a 10-digit mobile number.");
  await pool.query(
    `INSERT INTO ai_call_optouts (phone_key, source, note, created_by) VALUES ($1, $2, $3, $4) ON CONFLICT (phone_key) DO NOTHING`,
    [key, source, note.slice(0, 200), adminId]);
  // Cancel anything still waiting for this number.
  await pool.query(
    `UPDATE ai_calls SET status = 'cancelled', error = 'Opted out', updated_at = now()
      WHERE status = 'queued' AND right(regexp_replace(phone, '[^0-9]', '', 'g'), 10) = $1`, [key]);
}

export async function removeOptOut(phone: string) {
  await ensureAiCallTables();
  await pool.query(`DELETE FROM ai_call_optouts WHERE phone_key = $1`, [phoneKey(phone)]);
}

export async function listOptOuts() {
  await ensureAiCallTables();
  const { rows } = await pool.query<{ phone_key: string; source: string; note: string; created_at: Date }>(
    `SELECT phone_key, source, note, created_at FROM ai_call_optouts ORDER BY created_at DESC LIMIT 200`);
  return rows.map((r) => ({ phone: `${r.phone_key.slice(0, 2)}xxxxxx${r.phone_key.slice(-2)}`, phoneKey: r.phone_key, source: r.source, note: r.note, createdAt: r.created_at.toISOString() }));
}

// ── Calls ───────────────────────────────────────────────────────────────────
export type LeadForCall = { id: number; name: string; phone: string; status: string; gymId: number | null; gymName: string; kind: string; message: string; assignedTo: string; assignedStaffId: number | null };

export async function loadLead(leadId: number): Promise<LeadForCall | null> {
  const { rows } = await pool.query(
    `SELECT id, name, phone, status, gym_id, gym_name, kind, message, assigned_to, assigned_staff_id FROM leads WHERE id = $1`, [leadId]);
  const r = rows[0];
  return r ? { id: r.id, name: r.name, phone: r.phone, status: r.status, gymId: r.gym_id, gymName: r.gym_name, kind: r.kind, message: r.message, assignedTo: r.assigned_to, assignedStaffId: r.assigned_staff_id } : null;
}

export class AiCallError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export type CallRow = {
  id: number; leadId: number | null; gymId: number | null; leadName: string; phone: string; mode: "phone" | "browser_test";
  trigger: string; attempt: number; status: string; roomName: string | null; startedAt: Date | null;
};

/** Creates a call record for a lead after the consent checks. Test calls skip the phone-number checks. */
export async function createCall(opts: {
  leadId: number | null; mode: "phone" | "browser_test"; trigger: "auto" | "manual" | "retry"; adminId: number | null;
  attempt?: number; parentCallId?: number | null; notBefore?: Date;
}): Promise<CallRow> {
  await ensureAiCallTables();
  let lead: LeadForCall | null = null;
  if (opts.leadId !== null) {
    lead = await loadLead(opts.leadId);
    if (!lead) throw new AiCallError(404, "Enquiry not found.");
    if (opts.mode === "phone") {
      const eligible = callEligibility(lead, await isOptedOut(lead.phone));
      if (!eligible.ok) throw new AiCallError(409, eligible.reason);
    }
  } else if (opts.mode === "phone") {
    throw new AiCallError(400, "Choose an enquiry to call.");
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO ai_calls (lead_id, gym_id, lead_name, phone, mode, trigger, attempt, parent_call_id, status, next_attempt_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'queued',$9,$10) RETURNING id`,
      [lead?.id ?? null, lead?.gymId ?? null, lead?.name ?? "Test caller", lead?.phone ?? "", opts.mode, opts.trigger,
        opts.attempt ?? 1, opts.parentCallId ?? null, opts.notBefore ?? new Date(), opts.adminId]);
    return { id: rows[0].id, leadId: lead?.id ?? null, gymId: lead?.gymId ?? null, leadName: lead?.name ?? "Test caller", phone: lead?.phone ?? "",
      mode: opts.mode, trigger: opts.trigger, attempt: opts.attempt ?? 1, status: "queued", roomName: null, startedAt: null };
  } catch (err) {
    if ((err as { code?: string }).code === "23505") throw new AiCallError(409, "A call to this enquiry is already queued or in progress.");
    throw err;
  }
}

/** Atomically moves one queued call to dialing (or a specific call when id is given). */
export async function claimCall(callId?: number): Promise<CallRow | null> {
  await ensureAiCallTables();
  const room = `ai-call-${randomUUID()}`;
  const operationalBranchIds = AI360_OPERATIONAL_BRANCHES.map((branch) => branch.gymId);
  const claimPredicate = callId
    ? "id = $1"
    : `next_attempt_at <= now() AND mode = 'phone' AND gym_id <> ALL($3::int[]) AND $1::int IS NULL`;
  const { rows } = await pool.query(
    `UPDATE ai_calls SET status = 'dialing', room_name = $2, started_at = now(), updated_at = now()
      WHERE id = (
        SELECT id FROM ai_calls WHERE status = 'queued' AND ${claimPredicate}
        ORDER BY next_attempt_at FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING id, lead_id, gym_id, lead_name, phone, mode, trigger, attempt, status, room_name, started_at`,
    callId ? [callId, room] : [null, room, operationalBranchIds]);
  const r = rows[0];
  return r ? { id: r.id, leadId: r.lead_id, gymId: r.gym_id, leadName: r.lead_name, phone: r.phone, mode: r.mode, trigger: r.trigger,
    attempt: r.attempt, status: r.status, roomName: r.room_name, startedAt: r.started_at } : null;
}

export async function markAnswered(callId: number) {
  await pool.query(`UPDATE ai_calls SET status = 'in_progress', answered_at = now(), updated_at = now() WHERE id = $1 AND status = 'dialing'`, [callId]);
}

/** Ends a call that never became a conversation (no answer, busy, failure) and schedules a retry if allowed. */
export async function failCall(call: CallRow, status: "no_answer" | "busy" | "failed" | "cancelled", error: string) {
  const { rowCount } = await pool.query(
    `UPDATE ai_calls SET status = $2, error = $3, ended_at = now(), updated_at = now() WHERE id = $1 AND status IN ('queued','dialing','in_progress')`,
    [call.id, status, error.slice(0, 300)]);
  if (!rowCount || call.mode !== "phone" || call.leadId === null) return null;
  const settings = await getCallSettings();
  const retryAt = nextRetryAt(call.attempt, status, new Date(), settings);
  if (!retryAt) {
    await appendLeadNote(call.leadId, `Iconic AI could not reach this enquiry after ${call.attempt} attempt${call.attempt === 1 ? "" : "s"} (${status.replace("_", " ")}).`);
    return null;
  }
  try {
    return await createCall({ leadId: call.leadId, mode: "phone", trigger: "retry", adminId: null, attempt: call.attempt + 1, parentCallId: call.id, notBefore: retryAt });
  } catch (err) {
    logger.warn({ err, callId: call.id }, "AI call retry not scheduled");
    return null;
  }
}

async function appendLeadNote(leadId: number, text: string) {
  const stamp = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  await pool.query(
    `UPDATE leads SET notes = CASE WHEN notes = '' THEN $2 ELSE notes || E'\\n' || $2 END, updated_at = now() WHERE id = $1`,
    [leadId, `[${stamp} IST] ${text}`.slice(0, 1500)]);
}

async function pickTaskOwner(lead: LeadForCall): Promise<{ id: number | null; name: string }> {
  if (lead.assignedStaffId) return { id: lead.assignedStaffId, name: lead.assignedTo };
  if (lead.assignedTo) return { id: null, name: lead.assignedTo };
  if (!lead.gymId) return { id: null, name: "" };
  const { rows } = await pool.query<{ id: number; name: string }>(
    `SELECT s.id, s.name FROM staff s
      WHERE s.is_active AND s.archived_at IS NULL AND s.staff_category = 'sales_experts' AND s.gym_id = $1
      ORDER BY (SELECT count(*) FROM enquiry_call_tasks t JOIN leads l ON l.id = t.lead_id
                 WHERE t.status = 'scheduled' AND t.assigned_to = s.name AND l.gym_id = s.gym_id), s.id
      LIMIT 1`, [lead.gymId]);
  return rows[0] ?? { id: null, name: "" };
}

/**
 * Saves a finished conversation: call record, lead note, opt-out, and the
 * Sales follow-up task. Idempotent: only the first finish for a call writes.
 */
export async function finishCall(call: CallRow, result: CallResult, opts: { transcript: string | null; durationSec: number }) {
  const settings = await getCallSettings();
  const client = await pool.connect();
  let taskId: number | null = null;
  try {
    await client.query("BEGIN");
    const updated = await client.query(
      `UPDATE ai_calls SET status = 'completed', outcome = $2, summary = $3, next_step = $4, qualification = $5,
              transcript = $6, duration_sec = $7, ended_at = now(), updated_at = now()
        WHERE id = $1 AND status IN ('dialing','in_progress') RETURNING id`,
      [call.id, result.outcome, result.summary, result.nextStep,
        JSON.stringify({ goal: result.goal, preferredBranch: result.preferredBranch, preferredTime: result.preferredTime, budget: result.budget, appointmentAt: result.appointmentAt }),
        settings.saveTranscripts ? opts.transcript : null, opts.durationSec]);
    if (!updated.rowCount) { await client.query("ROLLBACK"); return { taskId: null, saved: false, preview: null }; }
    const preview = followUpTaskFor(result, new Date(), settings);

    // Test calls are practice: they never touch the enquiry, opt-outs or Sales tasks.
    if (call.mode === "browser_test") {
      await client.query("COMMIT");
      return { taskId: null, saved: true, preview };
    }

    if (result.outcome === "opted_out" && call.phone) {
      await client.query(
        `INSERT INTO ai_call_optouts (phone_key, source, note) VALUES ($1, 'call', $2) ON CONFLICT (phone_key) DO NOTHING`,
        [phoneKey(call.phone), `Asked not to be called during AI call #${call.id}`]);
    }

    const lead = call.leadId !== null ? await loadLead(call.leadId) : null;
    if (lead) {
      const label = result.outcome.replace(/_/g, " ");
      await client.query(
        `UPDATE leads SET notes = CASE WHEN notes = '' THEN $2 ELSE notes || E'\\n' || $2 END, updated_at = now() WHERE id = $1`,
        [lead.id, `[${new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} IST] Iconic AI call (${label}): ${result.summary}${result.nextStep ? ` Next step: ${result.nextStep}` : ""}`.slice(0, 1500)]);
      const task = preview;
      if (task) {
        const owner = await pickTaskOwner(lead);
        const inserted = await client.query<{ id: number }>(
          `INSERT INTO enquiry_call_tasks (lead_id, scheduled_at, call_type, assigned_to, notes, created_by_role, created_by_id)
           VALUES ($1, $2, $3, $4, $5, 'ai_brain', NULL) RETURNING id`,
          [lead.id, task.scheduledAt, task.callType, owner.name, task.notes.slice(0, 2000)]);
        taskId = inserted.rows[0]!.id;
        await client.query(`UPDATE ai_calls SET follow_up_task_id = $2 WHERE id = $1`, [call.id, taskId]);
        if (owner.id) {
          await client.query(
            `INSERT INTO notifications (recipient_type, recipient_id, title, body, link, batch_id)
             VALUES ('staff', $1, $2, $3, '/staff/enquiries', $4)`,
            [owner.id, task.callType, `Iconic AI spoke with ${lead.name}: ${result.summary}`.slice(0, 400), `ai-call:${call.id}`]);
        }
      }
    }
    await client.query("COMMIT");
    return { taskId, saved: true, preview };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// ── Automatic enqueue ───────────────────────────────────────────────────────
/** Queues the first call for each new, never-called enquiry inside the consent rules. */
export async function enqueueNewEnquiries(
  settings: AiCallSettings,
  now = new Date(),
  limit = 20,
  gymId?: number,
): Promise<number> {
  await ensureAiCallTables();
  const { rows } = await pool.query<{ id: number }>(
    `SELECT l.id FROM leads l
      WHERE l.status = 'new' AND l.kind <> 'class'
        AND COALESCE(l.partner_enquiry->>'historicalImport', 'false') <> 'true'
        AND l.gym_id <> ALL($5::int[])
        AND ($4::int IS NULL OR l.gym_id = $4)
        AND l.created_at >= $1 AND l.created_at <= $2
        AND NOT EXISTS (SELECT 1 FROM ai_calls c WHERE c.lead_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM ai_call_optouts o WHERE o.phone_key = right(regexp_replace(l.phone, '[^0-9]', '', 'g'), 10))
      ORDER BY l.created_at LIMIT $3`,
    [new Date(now.getTime() - settings.maxLeadAgeHours * 3600_000), new Date(now.getTime() - settings.newEnquiryDelayMinutes * 60_000), limit, gymId ?? null, AI360_OPERATIONAL_BRANCHES.map((branch) => branch.gymId)]);
  let queued = 0;
  for (const r of rows) {
    try {
      await createCall({ leadId: r.id, mode: "phone", trigger: "auto", adminId: null, notBefore: nextCallingSlot(now, settings) });
      queued += 1;
    } catch (err) {
      // Ineligible numbers get a cancelled record so they are not re-checked every run.
      if (err instanceof AiCallError) {
        await pool.query(
          `INSERT INTO ai_calls (lead_id, status, mode, trigger, error, ended_at) VALUES ($1, 'skipped', 'phone', 'auto', $2, now())`,
          [r.id, err.message]).catch(() => undefined);
      }
    }
  }
  return queued;
}

export async function activeCallCount(): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_calls WHERE status IN ('dialing','in_progress') AND mode = 'phone'`);
  return rows[0]?.n ?? 0;
}

/** Calls stuck in dialing/in progress after a server restart are closed as failed. */
export async function closeStaleCalls() {
  await ensureAiCallTables();
  await pool.query(
    `UPDATE ai_calls SET status = 'failed', error = 'The call was interrupted (server restart).', ended_at = now(), updated_at = now()
      WHERE status IN ('dialing','in_progress') AND started_at < now() - interval '15 minutes'`);
  // Phone calls that waited too long (e.g. the line was disconnected) are dropped, not dialled late.
  await pool.query(
    `UPDATE ai_calls SET status = 'cancelled', error = 'Not dialled within 2 days.', ended_at = now(), updated_at = now()
      WHERE status = 'queued' AND mode = 'phone' AND next_attempt_at < now() - interval '2 days'`);
}

// ── Reads for the AI Brain ──────────────────────────────────────────────────
export async function listCalls(opts: { gymId?: number | null; leadId?: number | null; limit?: number }) {
  await ensureAiCallTables();
  const { rows } = await pool.query(
    `SELECT c.*, g.name AS gym_name FROM ai_calls c LEFT JOIN gyms g ON g.id = c.gym_id
      WHERE ($1::int IS NULL OR c.gym_id = $1) AND ($2::int IS NULL OR c.lead_id = $2) AND c.status <> 'skipped'
      ORDER BY c.created_at DESC LIMIT $3`,
    [opts.gymId ?? null, opts.leadId ?? null, Math.min(200, Math.max(1, opts.limit ?? 50))]);
  return rows.map((r) => ({
    id: r.id, leadId: r.lead_id, leadName: r.lead_name, branch: r.gym_name ?? "", mode: r.mode, trigger: r.trigger, attempt: r.attempt,
    status: r.status, outcome: r.outcome, summary: r.summary, nextStep: r.next_step, qualification: r.qualification,
    transcript: r.transcript, followUpTaskId: r.follow_up_task_id, error: r.error, durationSec: r.duration_sec,
    scheduledFor: r.next_attempt_at?.toISOString() ?? null, startedAt: r.started_at?.toISOString() ?? null,
    endedAt: r.ended_at?.toISOString() ?? null, createdAt: r.created_at.toISOString(),
  }));
}

export async function getCall(id: number) {
  await ensureAiCallTables();
  const { rows } = await pool.query(`SELECT id FROM ai_calls WHERE id = $1`, [id]);
  if (!rows[0]) return null;
  const all = await pool.query(
    `SELECT c.*, g.name AS gym_name FROM ai_calls c LEFT JOIN gyms g ON g.id = c.gym_id WHERE c.id = $1`, [id]);
  const r = all.rows[0];
  return {
    id: r.id, leadId: r.lead_id, leadName: r.lead_name, branch: r.gym_name ?? "", mode: r.mode, status: r.status, outcome: r.outcome,
    summary: r.summary, nextStep: r.next_step, qualification: r.qualification, followUpTaskId: r.follow_up_task_id, error: r.error,
    durationSec: r.duration_sec, transcript: r.transcript,
  };
}

export async function callStats(gymIds: number[] | null) {
  await ensureAiCallTables();
  const { rows } = await pool.query(
    `SELECT
       count(*) FILTER (WHERE mode = 'phone' AND status NOT IN ('skipped','queued','cancelled'))::int AS placed,
       count(*) FILTER (WHERE mode = 'phone' AND status = 'completed')::int AS connected,
       count(*) FILTER (WHERE mode = 'phone' AND status IN ('no_answer','busy'))::int AS unanswered,
       count(*) FILTER (WHERE mode = 'phone' AND status = 'queued')::int AS queued,
       count(*) FILTER (WHERE outcome IN ('visit_booked','trial_booked'))::int AS booked,
       count(*) FILTER (WHERE outcome = 'callback_requested')::int AS callbacks,
       count(*) FILTER (WHERE outcome = 'opted_out')::int AS opted_out,
       count(*) FILTER (WHERE mode = 'browser_test')::int AS test_calls
       FROM ai_calls WHERE created_at >= now() - interval '30 days' AND ($1::int[] IS NULL OR gym_id = ANY($1))`, [gymIds]);
  return rows[0];
}

export const callingWindowOpen = (settings: AiCallSettings, now = new Date()) => inCallingWindow(now, settings);
export { DEFAULT_AI_CALL_SETTINGS };
