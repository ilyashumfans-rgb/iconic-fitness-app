import { Router, type IRouter, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import { adminsTable, db, pool } from "@workspace/db";
import { requireAdminRole } from "../lib/adminAuth";
import {
  AI_BRAIN_MODULES,
  MODULE_STATUS,
  describeRange,
  istMonth,
  leadDistribution,
  leadOverview,
  listBranches,
  mdSummary,
  membershipRenewals,
  messagingDelivery,
  moduleData,
  parseMonth,
  parseRange,
  resolveScope,
  retention,
  salesTargets,
  staffPerformance,
  type AiBrainModule,
} from "../lib/aiBrain";
import {
  AUTOMATIONS,
  getAutomationSettings,
  isAutomation,
  listAutomationActions,
  runAutomation,
  saveAutomationSettings,
} from "../lib/aiAutomations";
import { getMessagingConfig, messagingReady } from "../lib/messaging";

/**
 * Iconic AI Brain (Admin / MD only). Read-only module data, AI insight summaries
 * and the "Ask Iconic AI" assistant, which answers only through the read-only
 * tools in lib/aiBrain.ts (no raw SQL from the model). Every AI request writes
 * one audit row (actor, tools used, outcome) — never the prompt text.
 */
const router: IRouter = Router();

const loadAdminRole = async (id: number): Promise<string | undefined> => {
  const [row] = await db.select({ role: adminsTable.role }).from(adminsTable).where(eq(adminsTable.id, id)).limit(1);
  return row?.role;
};
const adminOnly = requireAdminRole(loadAdminRole);

let auditReady: Promise<void> | null = null;
function ensureAuditTable(): Promise<void> {
  auditReady ??= pool.query(`CREATE TABLE IF NOT EXISTS ai_brain_audit (
      id serial PRIMARY KEY,
      admin_id integer NOT NULL,
      kind text NOT NULL,
      module text,
      tools text[] NOT NULL DEFAULT '{}',
      outcome text NOT NULL,
      duration_ms integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now()
    )`).then(() => undefined).catch((error) => { auditReady = null; throw error; });
  return auditReady;
}

async function audit(req: Request, entry: { kind: "ask" | "insight"; module?: string; tools: string[]; outcome: string; startedAt: number }) {
  try {
    await ensureAuditTable();
    await pool.query(
      `INSERT INTO ai_brain_audit (admin_id, kind, module, tools, outcome, duration_ms) VALUES ($1, $2, $3, $4, $5, $6)`,
      [req.session.adminId, entry.kind, entry.module ?? null, entry.tools, entry.outcome, Date.now() - entry.startedAt],
    );
  } catch (err) {
    req.log.warn({ err }, "AI Brain audit write failed");
  }
}

const aiConfigured = () => !!process.env.AI_INTEGRATIONS_OPENAI_BASE_URL && !!process.env.AI_INTEGRATIONS_OPENAI_API_KEY;

function isModule(value: string): value is AiBrainModule {
  return (AI_BRAIN_MODULES as readonly string[]).includes(value);
}

function parseGymId(value: unknown): number | null | "invalid" {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : "invalid";
}

router.get("/admin/ai-brain/branches", adminOnly, async (_req, res): Promise<void> => {
  const gyms = await listBranches();
  res.json({ branches: gyms.map((g) => ({ gymId: g.id, name: g.name, city: g.city })), aiAvailable: aiConfigured() });
});

async function loadModule(req: Request, res: Response, source: Record<string, unknown>) {
  const module = String(req.params.module);
  if (!isModule(module)) {
    res.status(404).json({ error: "Unknown module" });
    return null;
  }
  const gymId = parseGymId(source.gymId);
  if (gymId === "invalid") {
    res.status(400).json({ error: "Invalid branch" });
    return null;
  }
  const scope = await resolveScope(gymId);
  if (!scope) {
    res.status(400).json({ error: "Unknown branch" });
    return null;
  }
  const range = parseRange(source.range);
  const month = parseMonth(source.month);
  return { module, range, month, scope, data: await moduleData(module, { range, month, scope }) };
}

router.get("/admin/ai-brain/modules/:module", adminOnly, async (req, res): Promise<void> => {
  const loaded = await loadModule(req, res, req.query as Record<string, unknown>);
  if (!loaded) return;
  res.json({ module: loaded.module, status: MODULE_STATUS[loaded.module], data: loaded.data, generatedAt: new Date().toISOString() });
});

const BASE_RULES = `You are Iconic AI, the internal business analyst for Iconic Fitness (a Bengaluru gym chain), speaking to the Admin / MD.
Rules:
- Use ONLY numbers present in the tool results or data given to you. Never invent, estimate or extrapolate figures.
- If the data needed is missing, empty or null, say so plainly (e.g. "No target is set for Koramangala this month").
- Always name the branch scope and the date range the numbers cover (the "branch" and "period" fields).
- Money in Indian rupees with Indian digit grouping, e.g. ₹1,25,000. Dates in IST, written like 9 Dec 2026.
- Be concise and practical: short paragraphs or simple "-" bullet lists, plain text, no markdown headings, no tables, no emojis.
- You cannot place calls or take payments/refunds yourself. AI voice calls are started by the admin from the AI Calling module.`;

router.post("/admin/ai-brain/modules/:module/insights", adminOnly, async (req, res): Promise<void> => {
  const startedAt = Date.now();
  const loaded = await loadModule(req, res, (req.body ?? {}) as Record<string, unknown>);
  if (!loaded) return;
  if (loaded.data === null) {
    res.json({ insight: null });
    return;
  }
  if (!aiConfigured()) {
    res.status(503).json({ error: "The AI service is not configured." });
    return;
  }
  try {
    const { openai } = await import("@workspace/integrations-openai-ai-server");
    const completion = await openai.chat.completions.create({
      model: "gpt-5.4",
      max_completion_tokens: 2048,
      messages: [
        { role: "system", content: `${BASE_RULES}\nToday is ${describeRange("today")}.` },
        {
          role: "user",
          content: `Module: ${loaded.module.replace(/_/g, " ")}.\nGive 3 to 5 short insight bullets an MD should act on, then one line starting "Next step:". Data (JSON):\n${JSON.stringify(loaded.data).slice(0, 30_000)}`,
        },
      ],
    });
    const insight = completion.choices[0]?.message?.content?.trim() || null;
    await audit(req, { kind: "insight", module: loaded.module, tools: [loaded.module], outcome: insight ? "ok" : "empty", startedAt });
    res.json({ insight });
  } catch (err) {
    req.log.error({ err }, "AI Brain insight failed");
    await audit(req, { kind: "insight", module: loaded.module, tools: [loaded.module], outcome: "error", startedAt });
    res.status(502).json({ error: "Could not generate insights right now. Please retry." });
  }
});

// ── Automations (phase 2) ───────────────────────────────────────────────────
router.get("/admin/ai-brain/automations", adminOnly, async (_req, res): Promise<void> => {
  const [settings, cfg] = await Promise.all([getAutomationSettings(), getMessagingConfig()]);
  res.json({ settings, automations: AUTOMATIONS, messagingConfigured: messagingReady(cfg) });
});

router.put("/admin/ai-brain/automations/settings", adminOnly, async (req, res): Promise<void> => {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    res.status(400).json({ error: "Invalid settings" });
    return;
  }
  res.json({ settings: await saveAutomationSettings(req.body, req.session.adminId ?? null) });
});

router.post("/admin/ai-brain/automations/:automation/run", adminOnly, async (req, res): Promise<void> => {
  const automation = String(req.params.automation);
  if (!isAutomation(automation)) {
    res.status(404).json({ error: "Unknown automation" });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const gymId = parseGymId(body.gymId);
  if (gymId === "invalid") {
    res.status(400).json({ error: "Invalid branch" });
    return;
  }
  const result = await runAutomation(automation, {
    gymId, dryRun: body.dryRun !== false, trigger: "manual", adminId: req.session.adminId ?? null,
  });
  if ("error" in result) {
    res.status(result.error === "Unknown branch" ? 400 : 409).json(result);
    return;
  }
  res.json(result);
});

router.get("/admin/ai-brain/automations/log", adminOnly, async (req, res): Promise<void> => {
  const automation = typeof req.query.automation === "string" && isAutomation(req.query.automation) ? req.query.automation : null;
  const gymId = parseGymId(req.query.gymId);
  if (gymId === "invalid") {
    res.status(400).json({ error: "Invalid branch" });
    return;
  }
  const limit = Number(req.query.limit);
  res.json({ actions: await listAutomationActions({ automation, gymId, limit: Number.isFinite(limit) ? limit : 100 }) });
});

// ── Ask Iconic AI ───────────────────────────────────────────────────────────
const branchArg = { type: "string", description: "Optional branch name or fragment (e.g. 'Electronic City'). Omit for all branches." };
const monthArg = { type: "string", description: "Optional month YYYY-MM (IST). Defaults to the current month." };
const rangeArg = { type: "string", enum: ["today", "week", "month", "all_time"], description: "IST date range. Defaults to month (this calendar month)." };

export const AI_BRAIN_TOOLS = [
  { type: "function", function: { name: "list_branches", description: "List all Iconic Fitness branches.", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "lead_overview", description: "Lead volumes, statuses, sources and conversion by branch for a date range.", parameters: { type: "object", properties: { branch: branchArg, range: rangeArg } } } },
  { type: "function", function: { name: "lead_distribution", description: "Open, unassigned and stale leads by branch, plus the oldest unassigned leads.", parameters: { type: "object", properties: { branch: branchArg, staleDays: { type: "number", description: "Days without update to count as stale (default 3)." } } } } },
  { type: "function", function: { name: "sales_targets", description: "Branch sales vs monthly target, achievement %, gap, pace, and lead conversion.", parameters: { type: "object", properties: { branch: branchArg, month: monthArg } } } },
  { type: "function", function: { name: "staff_performance", description: "Per-staff sales, target achievement, Incentives Lab slab and lead conversion for a month, sorted by sales.", parameters: { type: "object", properties: { branch: branchArg, month: monthArg, limit: { type: "number", description: "Max staff rows (default 25)." } } } } },
  { type: "function", function: { name: "membership_renewals", description: "Memberships due/expired, renewal conversion by branch, and members expiring in the next 7 days.", parameters: { type: "object", properties: { branch: branchArg } } } },
  { type: "function", function: { name: "inactive_members", description: "Current members with no check-in for N days, by branch, plus today's check-ins.", parameters: { type: "object", properties: { branch: branchArg, days: { type: "number", description: "Inactivity threshold in days (default 14)." } } } } },
  { type: "function", function: { name: "messaging_delivery", description: "WhatsApp/SMS message delivery counts and failures for a date range (all branches).", parameters: { type: "object", properties: { range: rangeArg } } } },
  { type: "function", function: { name: "run_automation", description: "Preview or perform an Iconic AI automation for a branch scope. lead_distribution = assign unassigned leads to Sales staff; whatsapp_followups = follow-up messages for new enquiries and missed calls; retention = nudge inactive members and create call tasks; renewal = renewal reminders and Sales renewal call tasks. Use dryRun=true to preview; use dryRun=false only when the admin has clearly asked you to perform the action.", parameters: { type: "object", properties: { automation: { type: "string", enum: [...AUTOMATIONS] }, branch: branchArg, dryRun: { type: "boolean", description: "true = preview only (default)." } }, required: ["automation"] } } },
  { type: "function", function: { name: "automation_log", description: "Recent automatic actions taken by Iconic AI (what, who, when, result).", parameters: { type: "object", properties: { automation: { type: "string", enum: [...AUTOMATIONS] }, limit: { type: "number", description: "Max rows (default 20)." } } } } },
  { type: "function", function: { name: "md_summary", description: "Consolidated MD summary across all branches: leads, sales vs target, pipeline, renewals, retention.", parameters: { type: "object", properties: { range: rangeArg } } } },
] as const;

export async function runAiBrainTool(name: string, rawArgs: string, ctx: { adminId?: number | null } = {}): Promise<unknown> {
  let args: Record<string, unknown> = {};
  try {
    const parsed: unknown = rawArgs ? JSON.parse(rawArgs) : {};
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return { error: "Invalid tool arguments." };
    args = parsed as Record<string, unknown>;
  } catch {
    return { error: "Invalid tool arguments." };
  }
  const branch = typeof args.branch === "string" ? args.branch : null;
  const needsScope = !["list_branches", "messaging_delivery", "md_summary", "run_automation", "automation_log"].includes(name);
  const scope = needsScope ? await resolveScope(null, branch) : null;
  if (needsScope && !scope) return { error: `No branch matches "${branch}". Call list_branches to see valid names.` };
  const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
  switch (name) {
    case "list_branches": return { branches: (await listBranches()).map((g) => ({ name: g.name, city: g.city })) };
    case "lead_overview": return leadOverview(scope!, parseRange(args.range));
    case "lead_distribution": return leadDistribution(scope!, num(args.staleDays, 3));
    case "sales_targets": return salesTargets(scope!, parseMonth(args.month));
    case "staff_performance": return staffPerformance(scope!, parseMonth(args.month), num(args.limit, 25));
    case "membership_renewals": return membershipRenewals(scope!);
    case "inactive_members": return retention(scope!, num(args.days, 14));
    case "messaging_delivery": return messagingDelivery(parseRange(args.range));
    case "md_summary": return mdSummary(parseRange(args.range));
    case "run_automation": {
      if (!isAutomation(args.automation)) return { error: "Unknown automation." };
      const result = await runAutomation(args.automation, {
        branch, dryRun: args.dryRun !== false, trigger: "assistant", adminId: ctx.adminId ?? null,
      });
      if ("error" in result) return result;
      return { ...result, actions: result.actions.slice(0, 30), note: result.dryRun ? "Preview only; nothing was changed." : "Actions were performed and recorded in the AI Brain action log." };
    }
    case "automation_log":
      return { actions: await listAutomationActions({ automation: isAutomation(args.automation) ? args.automation : null, limit: num(args.limit, 20) }) };
    default: return { error: `Unknown tool ${name}` };
  }
}

type ChatMessage = { role: "user" | "assistant"; content: string };
function parseMessages(body: unknown): ChatMessage[] | null {
  const raw = (body as { messages?: unknown })?.messages;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  if (raw.some((m) => m === null || typeof m !== "object" || Array.isArray(m))) return null;
  const messages = raw.slice(-12).map((m) => {
    const r = m as Record<string, unknown>;
    return { role: r.role === "assistant" ? "assistant" : "user", content: typeof r.content === "string" ? r.content.slice(0, 4000) : "" } as ChatMessage;
  });
  if (messages.some((m) => !m.content.trim()) || messages[messages.length - 1]!.role !== "user") return null;
  return messages;
}

router.post("/admin/ai-brain/ask", adminOnly, async (req, res): Promise<void> => {
  const startedAt = Date.now();
  const messages = parseMessages(req.body);
  if (!messages) {
    res.status(400).json({ error: "Please type a question." });
    return;
  }
  if (!aiConfigured()) {
    res.status(503).json({ error: "The AI service is not configured." });
    return;
  }
  const toolsUsed: string[] = [];
  try {
    const { openai } = await import("@workspace/integrations-openai-ai-server");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const convo: any[] = [
      {
        role: "system",
        content: `${BASE_RULES}
- Answer every data question by calling the tools; never answer from memory. Call several tools if needed.
- "This month" = current IST calendar month (${istMonth()}). Today is ${describeRange("today")}.
- When ranking (top / furthest behind), state the metric you ranked by.
- For actions (assign leads, send follow-ups, retention, renewal outreach) use run_automation. If the admin clearly asks you to do it, run with dryRun=false and report the counts; otherwise preview with dryRun=true and ask for confirmation. Never claim an action happened unless the tool result says so.`,
      },
      ...messages,
    ];
    let reply = "";
    for (let turn = 0; turn < 6; turn++) {
      const completion = await openai.chat.completions.create({
        model: "gpt-5.4",
        max_completion_tokens: 4096,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        tools: AI_BRAIN_TOOLS as any,
        messages: convo,
      });
      const message = completion.choices[0]?.message;
      if (!message) break;
      convo.push(message);
      const calls = message.tool_calls ?? [];
      if (calls.length === 0) {
        reply = message.content?.trim() ?? "";
        break;
      }
      for (const call of calls) {
        if (call.type !== "function") continue;
        toolsUsed.push(call.function.name);
        let result: unknown;
        try {
          result = await runAiBrainTool(call.function.name, call.function.arguments, { adminId: req.session.adminId ?? null });
        } catch (err) {
          req.log.warn({ err, tool: call.function.name }, "AI Brain tool failed");
          result = { error: "This data source failed to load. Tell the user it is unavailable right now." };
        }
        convo.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result).slice(0, 40_000) });
      }
    }
    if (!reply) {
      await audit(req, { kind: "ask", tools: toolsUsed, outcome: "empty", startedAt });
      res.status(502).json({ error: "I couldn't complete that answer. Please try rephrasing." });
      return;
    }
    await audit(req, { kind: "ask", tools: toolsUsed, outcome: "ok", startedAt });
    res.json({ reply, toolsUsed: [...new Set(toolsUsed)] });
  } catch (err) {
    req.log.error({ err }, "AI Brain ask failed");
    await audit(req, { kind: "ask", tools: toolsUsed, outcome: "error", startedAt });
    res.status(502).json({ error: "Iconic AI is unavailable right now. Please retry." });
  }
});

export default router;
