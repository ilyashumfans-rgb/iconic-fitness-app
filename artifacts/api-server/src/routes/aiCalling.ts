import { Router, type IRouter, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import { adminsTable, db, pool } from "@workspace/db";
import { requireAdminRole } from "../lib/adminAuth";
import { requireUser } from "../lib/currentUser";
import {
  AiCallError,
  addOptOut,
  claimCall,
  createCall,
  ensureAiCallTables,
  getCall,
  getCallSettings,
  listCalls,
  listOptOuts,
  phoneLineConfig,
  removeOptOut,
  saveCallSettings,
} from "../lib/aiCallStore";
import { inCallingWindow, nextCallingSlot, phoneKey } from "../lib/aiCallRules";
import { sanitizeSupportMessages, supportReply } from "../lib/aiSupport";
import { triggerAiCalls } from "../lib/aiCallTrigger";

/**
 * Iconic AI Calling and Customer Support. Admin / MD only, except the member
 * support chat. The voice agent module is loaded lazily so this router does
 * not pull the native audio library into unrelated code paths.
 */
const router: IRouter = Router();
const loadAdminRole = async (id: number): Promise<string | undefined> => {
  const [row] = await db.select({ role: adminsTable.role }).from(adminsTable).where(eq(adminsTable.id, id)).limit(1);
  return row?.role;
};
const adminOnly = requireAdminRole(loadAdminRole);
const agent = () => import("../lib/aiCallAgent");
const aiAvailable = () => !!process.env.AI_INTEGRATIONS_OPENAI_BASE_URL && !!process.env.AI_INTEGRATIONS_OPENAI_API_KEY;

const intParam = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

function sendError(res: Response, err: unknown, req: Request) {
  if (err instanceof AiCallError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  req.log.error({ err }, "AI calling request failed");
  res.status(500).json({ error: "Something went wrong. Please try again." });
}

router.get("/admin/ai-brain/calling", adminOnly, async (req, res): Promise<void> => {
  try {
    const settings = await getCallSettings();
    const line = phoneLineConfig();
    const now = new Date();
    triggerAiCalls();
    res.json({
      settings,
      phoneLine: { connected: line.ready, liveAudio: line.livekit, method: line.trunkId ? "trunk" : line.provider ? "provider" : null },
      aiAvailable: aiAvailable(),
      callingWindowOpen: inCallingWindow(now, settings),
      nextWindowAt: nextCallingSlot(now, settings).toISOString(),
    });
  } catch (err) { sendError(res, err, req); }
});

router.put("/admin/ai-brain/calling/settings", adminOnly, async (req, res): Promise<void> => {
  try {
    res.json({ settings: await saveCallSettings(req.body, req.session.adminId ?? null) });
  } catch (err) { sendError(res, err, req); }
});

/** Recent enquiries to call or role-play, with their last AI call. */
router.get("/admin/ai-brain/calling/leads", adminOnly, async (req, res): Promise<void> => {
  try {
    await ensureAiCallTables();
    const q = String(req.query.q ?? "").trim().slice(0, 60);
    const gymId = intParam(req.query.gymId);
    const digits = q.replace(/\D/g, "");
    const { rows } = await pool.query(
      `SELECT l.id, l.name, l.phone, l.status, l.kind, l.gym_name, l.created_at,
              c.status AS call_status, c.outcome AS call_outcome, c.created_at AS call_at,
              EXISTS (SELECT 1 FROM ai_call_optouts o WHERE o.phone_key = right(regexp_replace(l.phone, '[^0-9]', '', 'g'), 10)) AS opted_out
         FROM leads l
         LEFT JOIN LATERAL (SELECT status, outcome, created_at FROM ai_calls WHERE lead_id = l.id AND mode = 'phone' AND status <> 'skipped' ORDER BY created_at DESC LIMIT 1) c ON true
        WHERE l.kind <> 'class' AND ($1::int IS NULL OR l.gym_id = $1)
          AND ($2 = '' OR l.name ILIKE '%' || $2 || '%' OR ($3 <> '' AND regexp_replace(l.phone, '[^0-9]', '', 'g') LIKE '%' || $3 || '%'))
        ORDER BY l.created_at DESC LIMIT 25`,
      [gymId, q, digits.length >= 4 ? digits : ""]);
    res.json({
      leads: rows.map((r) => ({
        id: r.id, name: r.name, phone: `${phoneKey(r.phone).slice(0, 2)}xxxxxx${phoneKey(r.phone).slice(-2)}`, status: r.status, kind: r.kind,
        branch: r.gym_name ?? "", createdAt: r.created_at.toISOString(), optedOut: r.opted_out,
        lastCall: r.call_status ? { status: r.call_status, outcome: r.call_outcome, at: r.call_at.toISOString() } : null,
      })),
    });
  } catch (err) { sendError(res, err, req); }
});

/** Call an enquiry by phone now (or at the next calling-window slot). */
router.post("/admin/ai-brain/calling/calls", adminOnly, async (req, res): Promise<void> => {
  try {
    const leadId = intParam(req.body?.leadId);
    if (!leadId) { res.status(400).json({ error: "Choose an enquiry to call." }); return; }
    if (!phoneLineConfig().ready) {
      res.status(409).json({ error: "The phone line is not connected yet. Use Test call to try the AI caller from your browser." });
      return;
    }
    const settings = await getCallSettings();
    const now = new Date();
    const open = inCallingWindow(now, settings);
    const call = await createCall({ leadId, mode: "phone", trigger: "manual", adminId: req.session.adminId ?? null, notBefore: open ? now : nextCallingSlot(now, settings) });
    if (open) {
      const claimed = await claimCall(call.id);
      if (claimed) await (await agent()).startCallSession(claimed);
      res.status(201).json({ callId: call.id, status: "dialing", scheduledFor: null });
      return;
    }
    res.status(201).json({ callId: call.id, status: "queued", scheduledFor: nextCallingSlot(now, settings).toISOString() });
  } catch (err) { sendError(res, err, req); }
});

/** Browser test call: the admin talks to the AI caller through their microphone. Nothing is written to the CRM. */
router.post("/admin/ai-brain/calling/test", adminOnly, async (req, res): Promise<void> => {
  try {
    if (!phoneLineConfig().livekit) { res.status(409).json({ error: "Live audio is not configured." }); return; }
    if (!aiAvailable()) { res.status(409).json({ error: "The AI service is not configured." }); return; }
    const leadId = req.body?.leadId == null || req.body?.leadId === "" ? null : intParam(req.body.leadId);
    const call = await createCall({ leadId, mode: "browser_test", trigger: "manual", adminId: req.session.adminId ?? null });
    const claimed = await claimCall(call.id);
    if (!claimed?.roomName) throw new AiCallError(409, "The test call could not start.");
    const m = await agent();
    await m.startCallSession(claimed);
    res.status(201).json({ callId: call.id, ...(await m.callerToken(claimed.roomName)) });
  } catch (err) { sendError(res, err, req); }
});

router.get("/admin/ai-brain/calling/calls", adminOnly, async (req, res): Promise<void> => {
  try {
    res.json({ calls: await listCalls({ gymId: intParam(req.query.gymId), leadId: intParam(req.query.leadId), limit: intParam(req.query.limit) ?? 50 }) });
  } catch (err) { sendError(res, err, req); }
});

/** Live transcript and state while a call runs; the saved record afterwards. */
router.get("/admin/ai-brain/calling/calls/:id/live", adminOnly, async (req, res): Promise<void> => {
  try {
    const id = intParam(req.params.id);
    if (!id) { res.status(400).json({ error: "Invalid call" }); return; }
    const liveState = (await agent()).liveCall(id);
    const saved = await getCall(id);
    if (!saved) { res.status(404).json({ error: "Call not found" }); return; }
    res.json({ live: liveState, call: saved });
  } catch (err) { sendError(res, err, req); }
});

router.post("/admin/ai-brain/calling/calls/:id/hangup", adminOnly, async (req, res): Promise<void> => {
  try {
    const id = intParam(req.params.id);
    if (!id) { res.status(400).json({ error: "Invalid call" }); return; }
    const hung = (await agent()).hangUpCall(id);
    if (!hung) {
      await pool.query(`UPDATE ai_calls SET status = 'cancelled', error = 'Cancelled by admin', ended_at = now(), updated_at = now() WHERE id = $1 AND status = 'queued'`, [id]);
    }
    res.json({ ok: true });
  } catch (err) { sendError(res, err, req); }
});

router.get("/admin/ai-brain/calling/optouts", adminOnly, async (req, res): Promise<void> => {
  try { res.json({ optOuts: await listOptOuts() }); } catch (err) { sendError(res, err, req); }
});

router.post("/admin/ai-brain/calling/optouts", adminOnly, async (req, res): Promise<void> => {
  try {
    await addOptOut(String(req.body?.phone ?? ""), "admin", String(req.body?.note ?? ""), req.session.adminId ?? null);
    res.status(201).json({ ok: true });
  } catch (err) {
    if (err instanceof Error && /10-digit/.test(err.message)) { res.status(400).json({ error: err.message }); return; }
    sendError(res, err, req);
  }
});

router.delete("/admin/ai-brain/calling/optouts/:phoneKey", adminOnly, async (req, res): Promise<void> => {
  try {
    const key = String(req.params.phoneKey).replace(/\D/g, "");
    if (key.length !== 10) { res.status(400).json({ error: "Invalid number" }); return; }
    await removeOptOut(key);
    res.json({ ok: true });
  } catch (err) { sendError(res, err, req); }
});

// ── Customer support agent ──────────────────────────────────────────────────
router.post("/admin/ai-brain/support/test-chat", adminOnly, async (req, res): Promise<void> => {
  const messages = sanitizeSupportMessages(req.body?.messages);
  if (!messages) { res.status(400).json({ error: "Send the chat as a list of messages ending with a question." }); return; }
  if (!aiAvailable()) { res.status(409).json({ error: "The AI service is not configured." }); return; }
  try {
    res.json(await supportReply({ messages, actor: { kind: "admin_test", adminId: req.session.adminId! }, sessionId: req.body?.sessionId }));
  } catch (err) { sendError(res, err, req); }
});

const memberHits = new Map<number, number[]>();
/** At most 30 support questions per member per 10 minutes. */
export function allowSupportQuestion(userId: number, now = Date.now()): boolean {
  const recent = (memberHits.get(userId) ?? []).filter((t) => now - t < 10 * 60_000);
  if (recent.length >= 30) { memberHits.set(userId, recent); return false; }
  recent.push(now);
  memberHits.set(userId, recent);
  return true;
}

router.post("/support/ai/chat", requireUser, async (req, res): Promise<void> => {
  const messages = sanitizeSupportMessages(req.body?.messages);
  if (!messages) { res.status(400).json({ error: "Please type a question." }); return; }
  if (!aiAvailable()) { res.status(503).json({ error: "The support assistant is unavailable right now. Please raise a ticket." }); return; }
  if (!allowSupportQuestion(req.userId!)) { res.status(429).json({ error: "Too many questions in a short time. Please wait a few minutes or raise a ticket." }); return; }
  try {
    res.json(await supportReply({ messages, actor: { kind: "member", userId: req.userId! }, sessionId: req.body?.sessionId }));
  } catch (err) { sendError(res, err, req); }
});

export default router;
