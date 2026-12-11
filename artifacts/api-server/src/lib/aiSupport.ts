import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, gymsTable, pool, usersTable } from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { logger } from "./logger";
import { getKnowledge, knowledgeText } from "./aiKnowledge";
import { fetchMemberSyncProfile } from "./memberSyncProfile";
import { pickCurrentMembership } from "./yoactiv";
import { createTicket } from "../routes/tickets";

/**
 * Iconic AI customer support (text). Answers branch, timing, plan and renewal
 * questions from live CRM and website data, and raises a support ticket when
 * it cannot help. Conversation text is not stored; only a usage record is kept
 * (questions asked, whether it escalated, and the ticket id).
 */

// Same model as Ask Iconic AI: gpt-6.1-sol rejects function tools in chat completions.
const MODEL = "gpt-5.4";
type ChatMsg = Parameters<typeof openai.chat.completions.create>[0]["messages"][number];
export type SupportMessage = { role: "user" | "assistant"; content: string };
export type SupportActor = { kind: "member"; userId: number } | { kind: "admin_test"; adminId: number };

let ready: Promise<void> | null = null;
export function ensureSupportTables(): Promise<void> {
  ready ??= pool.query(`
    CREATE TABLE IF NOT EXISTS ai_support_sessions (
      id text PRIMARY KEY,
      actor_kind text NOT NULL,
      actor_id integer NOT NULL,
      questions integer NOT NULL DEFAULT 0,
      tools text[] NOT NULL DEFAULT '{}',
      ticket_id integer,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS ai_support_sessions_created_idx ON ai_support_sessions (created_at);
  `).then(() => undefined).catch((error) => { ready = null; throw error; });
  return ready;
}

/** Cleans the chat history sent by the browser: roles, length and count. */
export function sanitizeSupportMessages(input: unknown): SupportMessage[] | null {
  if (!Array.isArray(input) || input.length === 0 || input.length > 30) return null;
  const out: SupportMessage[] = [];
  for (const m of input) {
    if (!m || typeof m !== "object") return null;
    const role = (m as { role?: unknown }).role;
    const content = (m as { content?: unknown }).content;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return null;
    const text = content.trim().slice(0, 2000);
    if (!text) return null;
    out.push({ role, content: text });
  }
  return out[out.length - 1]!.role === "user" ? out.slice(-16) : null;
}

const TOOLS = [
  {
    type: "function",
    function: {
      name: "my_membership",
      description: "The signed-in member's current Iconic Fitness membership: plan, branch, start and expiry dates, days left and status. Use for renewal and expiry questions.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "raise_ticket",
      description: "Raise a support ticket for the team when you cannot resolve the request (billing disputes, refunds, freezes, transfers, complaints, account problems, anything needing a person). Ask the member to confirm before raising.",
      parameters: {
        type: "object",
        properties: {
          subject: { type: "string", description: "Short subject, under 100 characters." },
          description: { type: "string", description: "What the member needs, with relevant details from the chat." },
          category: { type: "string", enum: ["general", "billing", "technical", "account", "gym", "booking", "other"] },
          priority: { type: "string", enum: ["low", "medium", "high"] },
        },
        required: ["subject", "description", "category", "priority"],
        additionalProperties: false,
      },
    },
  },
] as const;

const todayIst = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

async function memberMembership(userId: number) {
  const [user] = await db.select({ mobile: usersTable.mobile, name: usersTable.name }).from(usersTable).where(eq(usersTable.id, userId));
  if (!user?.mobile) return { found: false, reason: "No mobile number is saved on this account, so the membership cannot be looked up. Ask them to add it in Profile." };
  const profile = await fetchMemberSyncProfile(user.mobile);
  const current = profile ? pickCurrentMembership(profile) : null;
  const m = current?.membership;
  if (!m) return { found: false, reason: "No membership is linked to this account's mobile number." };
  const [gym] = await db.select({ name: gymsTable.name }).from(gymsTable).where(eq(gymsTable.yoactivBranchId, m.branchId));
  const today = todayIst();
  return {
    found: true, plan: m.planName, branch: gym?.name?.trim() || m.branchName, status: current!.notStarted ? "not started yet" : m.status,
    startDate: m.startDate, expiryDate: m.expiryDate, daysLeft: m.expiryDate ? daysBetween(today, m.expiryDate) : null,
    renewal: "Members can renew before expiry from the Membership card (Renew now) in the Iconic Fitness app or website, or at the branch desk. Renewal reminders start 10 days before expiry.",
  };
}

function systemPrompt(knowledge: string, actor: SupportActor): string {
  return `You are Iconic AI, the customer support assistant for Iconic Fitness, a gym chain in India. You are chatting with ${actor.kind === "member" ? "a signed-in member" : "an admin testing you as if they were a member"}.
Rules:
- Answer only from the branch, timing and plan information below and from tool results. Never invent prices, offers, timings or policies.
- For their own plan, expiry or renewal, call my_membership first.
- You cannot take payments, issue refunds, freeze, transfer or change memberships, or book on their behalf. For those, or complaints, or anything you cannot answer, offer to raise a support ticket; when they agree, call raise_ticket and tell them the ticket number.
- Keep replies short and friendly: 1-4 sentences or a few "-" bullets, plain text, no markdown headings, no emojis. Money in rupees with Indian grouping, e.g. Rs 3,540. Dates like 9 Dec 2026.
- Reply in the language the member writes in.
Today in India: ${todayIst()}.

${knowledge}`;
}

export type SupportReply = { reply: string; sessionId: string; ticketId: number | null; toolsUsed: string[] };

export async function supportReply(opts: { messages: SupportMessage[]; actor: SupportActor; sessionId?: string | null }): Promise<SupportReply> {
  await ensureSupportTables();
  const sessionId = opts.sessionId && /^[0-9a-f-]{36}$/.test(opts.sessionId) ? opts.sessionId : randomUUID();
  const knowledge = knowledgeText(await getKnowledge());
  const msgs: ChatMsg[] = [
    { role: "system", content: systemPrompt(knowledge, opts.actor) },
    ...opts.messages.map((m) => ({ role: m.role, content: m.content })),
  ];
  const toolsUsed: string[] = [];
  let ticketId: number | null = null;
  let reply = "";
  for (let step = 0; step < 4; step += 1) {
    const res = await openai.chat.completions.create({ model: MODEL, max_completion_tokens: 8192, messages: msgs,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      tools: TOOLS as any });
    const message = res.choices[0]?.message;
    if (!message) break;
    const calls = message.tool_calls ?? [];
    if (!calls.length) { reply = message.content?.trim() ?? ""; break; }
    msgs.push({ role: "assistant", content: message.content ?? null, tool_calls: calls });
    for (const call of calls) {
      if (call.type !== "function") continue;
      toolsUsed.push(call.function.name);
      let result: unknown;
      try {
        result = await runTool(call.function.name, call.function.arguments, opts.actor, (id) => { ticketId = id; });
      } catch (err) {
        logger.warn({ err, tool: call.function.name }, "AI support tool failed");
        result = { error: "This information is unavailable right now." };
      }
      msgs.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
    }
  }
  if (!reply) reply = "Sorry, I could not answer that just now. Please try again, or raise a ticket below and our team will help.";

  const questions = opts.messages.filter((m) => m.role === "user").length;
  await pool.query(
    `INSERT INTO ai_support_sessions (id, actor_kind, actor_id, questions, tools, ticket_id) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (id) DO UPDATE SET questions = GREATEST(ai_support_sessions.questions, EXCLUDED.questions),
       tools = (SELECT array(SELECT DISTINCT unnest(ai_support_sessions.tools || EXCLUDED.tools))),
       ticket_id = COALESCE(EXCLUDED.ticket_id, ai_support_sessions.ticket_id), updated_at = now()
     WHERE ai_support_sessions.actor_kind = EXCLUDED.actor_kind AND ai_support_sessions.actor_id = EXCLUDED.actor_id`,
    [sessionId, opts.actor.kind, opts.actor.kind === "member" ? opts.actor.userId : opts.actor.adminId, questions, toolsUsed, ticketId],
  ).catch((err) => logger.warn({ err }, "AI support usage record failed"));
  return { reply, sessionId, ticketId, toolsUsed };
}

async function runTool(name: string, rawArgs: string, actor: SupportActor, onTicket: (id: number) => void): Promise<unknown> {
  if (name === "my_membership") {
    if (actor.kind !== "member") return { found: true, plan: "Multiclub 3 Months (test data)", branch: "HSR Layout", status: "active", startDate: "2026-10-01", expiryDate: "2026-12-31", daysLeft: 21, note: "Admin test mode: sample membership, not a real member." };
    return memberMembership(actor.userId);
  }
  if (name === "raise_ticket") {
    let args: Record<string, unknown> = {};
    try { args = JSON.parse(rawArgs || "{}"); } catch { args = {}; }
    const subject = String(args.subject ?? "").slice(0, 200);
    const description = `${String(args.description ?? "").slice(0, 4500)}\n\n(Raised by Iconic AI support chat.)`;
    if (actor.kind !== "member") return { ticketId: 0, note: "Admin test mode: no ticket was created. In a member chat this would raise a real ticket.", subject };
    const created = await createTicket({ role: "user", id: actor.userId }, { subject, description, category: args.category, priority: args.priority });
    if ("error" in created) return { error: created.error };
    onTicket(created.ticket.id);
    return { ticketId: created.ticket.id, status: "open", message: "Ticket raised. The team replies on the Support page." };
  }
  return { error: `Unknown tool ${name}` };
}

export async function supportStats(days = 30) {
  await ensureSupportTables();
  const { rows } = await pool.query(
    `SELECT count(*) FILTER (WHERE actor_kind = 'member')::int AS chats,
            COALESCE(sum(questions) FILTER (WHERE actor_kind = 'member'), 0)::int AS questions,
            count(*) FILTER (WHERE actor_kind = 'member' AND ticket_id IS NOT NULL)::int AS escalated,
            count(*) FILTER (WHERE actor_kind = 'admin_test')::int AS test_chats
       FROM ai_support_sessions WHERE created_at >= now() - ($1::int * interval '1 day')`, [days]);
  const recent = await pool.query(
    `SELECT s.id, s.questions, s.tools, s.ticket_id, s.updated_at, t.subject, t.status
       FROM ai_support_sessions s LEFT JOIN tickets t ON t.id = s.ticket_id
      WHERE s.actor_kind = 'member' AND s.ticket_id IS NOT NULL ORDER BY s.updated_at DESC LIMIT 20`);
  const r = rows[0];
  return {
    chats: r.chats, questions: r.questions, escalated: r.escalated, testChats: r.test_chats,
    resolvedRate: r.chats ? Math.round(((r.chats - r.escalated) / r.chats) * 100) : null,
    recentEscalations: recent.rows.map((e) => ({ ticketId: e.ticket_id, subject: e.subject ?? "", status: e.status ?? "", at: e.updated_at.toISOString(), questions: e.questions })),
  };
}
