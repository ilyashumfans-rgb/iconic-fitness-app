import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, enquiryCallTasksTable, leadsTable, notificationsTable, pool } from "@workspace/db";
import { logger } from "./logger";
import { listBranches, resolveScope, type Scope } from "./aiBrain";
import { buildClientRenewalsDashboard } from "./clientRenewalStore";
import { insertLeadAssignmentEvent, LeadAssignmentError, updateLeadAndNotifyAssignment } from "./leadAssignmentNotifications";
import { getMessagingConfig, messagingReady, renderTemplate, sendAutomatedMessage } from "./messaging";
import { toRenewalGym } from "../routes/branchPulse";
import { ensureCheckinsTable } from "../routes/staffMemberCheckins";
import { isOptedOutForAutomation } from "./aiActivationReadiness";
import {
  AI360_OPERATIONAL_BRANCHES,
  AI360_OPERATIONAL_MAX_PER_RUN,
  ai360OperationalActionBlock,
  ai360OperationalDailyContactCap,
} from "./ai360OperationalPilot";

/**
 * Iconic AI Brain — automatic actions (phase 2).
 *
 * Four automations, each behind an admin switch that is OFF by default:
 *   lead_distribution  – route new unassigned leads to a branch and assign a Sales expert
 *   whatsapp_followups – follow up new enquiries and missed scheduled calls
 *   retention          – nudge inactive members and create a branch call task
 *   renewal            – renewal outreach plus a Sales "Renewal Call" task (never charges)
 *
 * Every action is claimed in ai_automation_actions under a stable per-target
 * key before it runs, so repeated or concurrent runs never act twice. Messages
 * respect IST quiet hours and a per-member daily cap; deferred or capped
 * messages are not claimed and are retried by a later run. Automatic runs are
 * triggered opportunistically from existing request paths (no background jobs).
 */

export const AUTOMATIONS = ["lead_distribution", "whatsapp_followups", "retention", "renewal"] as const;
export type Automation = (typeof AUTOMATIONS)[number];
export type Trigger = "auto" | "manual" | "assistant";

export type AutomationSettings = {
  switches: Record<Automation, boolean>;
  quietHours: { start: number; end: number };
  dailyCapPerMember: number;
  newEnquiryDelayHours: number;
  missedCallGraceHours: number;
  retentionDays: number;
  renewalDays: number;
  maxActionsPerRun: number;
  templates: { newEnquiry: string; missedCall: string; renewal: string; inactive: string };
};

export const DEFAULT_AUTOMATION_SETTINGS: AutomationSettings = {
  switches: { lead_distribution: false, whatsapp_followups: false, retention: false, renewal: false },
  quietHours: { start: 21, end: 9 },
  dailyCapPerMember: 1,
  newEnquiryDelayHours: 2,
  missedCallGraceHours: 1,
  retentionDays: 14,
  renewalDays: 7,
  maxActionsPerRun: 25,
  templates: {
    newEnquiry: "Hi {{name}}, thanks for your enquiry with Iconic Fitness {{branch}}. Would you like to book a free visit? Reply here and our team will set it up.",
    missedCall: "Hi {{name}}, we tried to reach you from Iconic Fitness {{branch}}. Reply with a convenient time and we will call you back.",
    renewal: "Hi {{name}}, your {{plan}} membership at Iconic Fitness {{branch}} ends on {{expiryDate}}. Renew before it expires to keep training without a break. Reply here for options.",
    inactive: "Hi {{name}}, we have missed you at Iconic Fitness {{branch}}. Your next workout is waiting. Reply here if you would like help getting back on track.",
  },
};

export const isAutomation = (value: unknown): value is Automation =>
  typeof value === "string" && (AUTOMATIONS as readonly string[]).includes(value);

// ── Tables ──────────────────────────────────────────────────────────────────
let tablesReady: Promise<void> | null = null;
export function ensureAutomationTables(): Promise<void> {
  tablesReady ??= (async () => {
    await pool.query(`CREATE TABLE IF NOT EXISTS ai_automation_settings (
      id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      settings jsonb NOT NULL DEFAULT '{}'::jsonb,
      updated_by_admin_id integer,
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS ai_automation_actions (
      id serial PRIMARY KEY,
      idem_key text NOT NULL UNIQUE,
      automation text NOT NULL,
      action text NOT NULL,
      trigger text NOT NULL,
      admin_id integer,
      gym_id integer,
      target_type text NOT NULL,
      target_id text NOT NULL,
      target_label text NOT NULL DEFAULT '',
      phone_last10 text,
      result text NOT NULL,
      detail text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS ai_automation_actions_created_idx ON ai_automation_actions (created_at DESC)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS ai_automation_actions_phone_idx ON ai_automation_actions (phone_last10, created_at)`);
  })().catch((error) => {
    tablesReady = null;
    throw error;
  });
  return tablesReady;
}

// ── Settings ────────────────────────────────────────────────────────────────
const clampInt = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
const cleanTemplate = (v: unknown, fallback: string) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, 1000) : fallback;

/** Merge an untrusted settings object over a base, keeping every value in range. */
export function sanitizeSettings(input: unknown, base: AutomationSettings = DEFAULT_AUTOMATION_SETTINGS): AutomationSettings {
  const raw = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Record<string, any>;
  const sw = (raw.switches && typeof raw.switches === "object" ? raw.switches : {}) as Record<string, unknown>;
  const qh = (raw.quietHours && typeof raw.quietHours === "object" ? raw.quietHours : {}) as Record<string, unknown>;
  const tpl = (raw.templates && typeof raw.templates === "object" ? raw.templates : {}) as Record<string, unknown>;
  return {
    switches: Object.fromEntries(
      AUTOMATIONS.map((a) => [a, typeof sw[a] === "boolean" ? (sw[a] as boolean) : base.switches[a]]),
    ) as Record<Automation, boolean>,
    quietHours: {
      start: clampInt(qh.start, 0, 23, base.quietHours.start),
      end: clampInt(qh.end, 0, 23, base.quietHours.end),
    },
    dailyCapPerMember: clampInt(raw.dailyCapPerMember, 1, 5, base.dailyCapPerMember),
    newEnquiryDelayHours: clampInt(raw.newEnquiryDelayHours, 0, 72, base.newEnquiryDelayHours),
    missedCallGraceHours: clampInt(raw.missedCallGraceHours, 0, 48, base.missedCallGraceHours),
    retentionDays: clampInt(raw.retentionDays, 3, 90, base.retentionDays),
    renewalDays: clampInt(raw.renewalDays, 0, 30, base.renewalDays),
    maxActionsPerRun: clampInt(raw.maxActionsPerRun, 1, 200, base.maxActionsPerRun),
    templates: {
      newEnquiry: cleanTemplate(tpl.newEnquiry, base.templates.newEnquiry),
      missedCall: cleanTemplate(tpl.missedCall, base.templates.missedCall),
      renewal: cleanTemplate(tpl.renewal, base.templates.renewal),
      inactive: cleanTemplate(tpl.inactive, base.templates.inactive),
    },
  };
}

export async function getAutomationSettings(): Promise<AutomationSettings & { updatedAt: string | null }> {
  await ensureAutomationTables();
  const { rows } = await pool.query<{ settings: unknown; updated_at: Date }>(`SELECT settings, updated_at FROM ai_automation_settings WHERE id = 1`);
  return { ...sanitizeSettings(rows[0]?.settings), updatedAt: rows[0]?.updated_at?.toISOString() ?? null };
}

export async function saveAutomationSettings(patch: unknown, adminId: number | null) {
  const current = await getAutomationSettings();
  const next = sanitizeSettings(patch, current);
  await pool.query(
    `INSERT INTO ai_automation_settings (id, settings, updated_by_admin_id, updated_at) VALUES (1, $1::jsonb, $2, now())
     ON CONFLICT (id) DO UPDATE SET settings = EXCLUDED.settings, updated_by_admin_id = EXCLUDED.updated_by_admin_id, updated_at = now()`,
    [JSON.stringify(next), adminId],
  );
  return getAutomationSettings();
}

// ── Time helpers (IST) ──────────────────────────────────────────────────────
const istDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
export const istHour = (d: Date) =>
  Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(d));
export const istDayStart = (d: Date) => new Date(`${istDate(d)}T00:00:00+05:30`);

export function inQuietHours(now: Date, quiet: { start: number; end: number }): boolean {
  if (quiet.start === quiet.end) return false;
  const h = istHour(now);
  return quiet.start > quiet.end ? h >= quiet.start || h < quiet.end : h >= quiet.start && h < quiet.end;
}

/** Schedule a call task inside working hours: in 1 hour, or at quiet-hours end (IST). */
function nextCallTime(now: Date, quiet: { start: number; end: number }): Date {
  const candidate = new Date(now.getTime() + 60 * 60_000);
  if (!inQuietHours(candidate, quiet)) return candidate;
  const endToday = new Date(`${istDate(candidate)}T${String(quiet.end).padStart(2, "0")}:00:00+05:30`);
  return endToday.getTime() > candidate.getTime() ? endToday : new Date(endToday.getTime() + 86_400_000);
}

const last10 = (phone: string) => phone.replace(/\D/g, "").slice(-10);
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name.trim();
const prettyDate = (iso: string) =>
  new Date(`${iso}T12:00:00+05:30`).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });

// ── Planning ────────────────────────────────────────────────────────────────
type ExecResult = { result: "done" | "sent" | "failed" | "skipped"; detail: string };
type Planned = {
  key: string;
  automation: Automation;
  action: "assign" | "message" | "call_task";
  gymId: number | null;
  branch: string;
  targetType: "lead" | "call_task" | "member";
  targetId: string;
  targetLabel: string;
  phone?: string;
  description: string;
  exec: () => Promise<ExecResult>;
};

type RunContext = {
  settings: AutomationSettings;
  scope: Scope;
  now: Date;
  trigger: Trigger;
  adminId: number | null;
  send: (opts: { leadId: number | null; phone: string; body: string; messageType: string }) => Promise<{ ok: boolean; error?: string }>;
};

type SalesStaff = { id: number; name: string; gymId: number; open: number; convRate: number };

async function loadSalesStaff(gymIds: number[], now: Date): Promise<Map<number, SalesStaff[]>> {
  const { rows } = await pool.query<{ id: number; name: string; gym_id: number; open: number; assigned: number; converted: number }>(
    `SELECT s.id, s.name, s.gym_id,
            (SELECT count(*)::int FROM leads l WHERE l.assigned_staff_id = s.id AND l.status = ANY('{new,contacted,qualified}'::text[])) AS open,
            (SELECT count(*)::int FROM leads l WHERE l.assigned_staff_id = s.id AND COALESCE(l.assigned_at, l.created_at) >= $2) AS assigned,
            (SELECT count(*)::int FROM leads l WHERE l.assigned_staff_id = s.id AND l.status = 'converted' AND COALESCE(l.assigned_at, l.created_at) >= $2) AS converted
       FROM staff s
      WHERE s.is_active AND s.archived_at IS NULL AND s.staff_category = 'sales_experts' AND s.gym_id = ANY($1::int[])`,
    [gymIds, new Date(now.getTime() - 30 * 86_400_000)],
  );
  const byGym = new Map<number, SalesStaff[]>();
  for (const r of rows) {
    const list = byGym.get(r.gym_id) ?? [];
    list.push({ id: r.id, name: r.name, gymId: r.gym_id, open: r.open, convRate: r.assigned > 0 ? r.converted / r.assigned : 0 });
    byGym.set(r.gym_id, list);
  }
  return byGym;
}

/**
 * Pick the Sales expert with the lightest open workload, adjusted for recent
 * conversion (each 20% of 30-day conversion offsets one open lead). Mutates
 * the chosen person's workload so one run spreads leads across the team.
 */
export function pickSalesStaff(team: SalesStaff[] | undefined): SalesStaff | null {
  if (!team?.length) return null;
  const score = (s: SalesStaff) => s.open - s.convRate * 5;
  const chosen = [...team].sort((a, b) => score(a) - score(b) || a.open - b.open || a.id - b.id)[0]!;
  chosen.open += 1;
  return chosen;
}

async function planLeadDistribution(ctx: RunContext): Promise<Planned[]> {
  const gyms = await listBranches();
  const inScope = new Set(ctx.scope.gymIds);
  const { rows } = await pool.query<{ id: number; name: string; gym_id: number | null; gym_name: string }>(
    `SELECT id, name, gym_id, gym_name FROM leads
      WHERE status = 'new' AND kind <> 'class'
        AND assigned_staff_id IS NULL AND COALESCE(assigned_to, '') = ''
        AND COALESCE(NULLIF(trim(partner_enquiry->>'assignee'), ''), '') = ''
        AND COALESCE(partner_enquiry->>'historicalImport', 'false') <> 'true'
        AND created_at > $1
        AND (
          gym_id = ANY($2::int[])
          OR (
            gym_id IS NULL AND trim(gym_name) <> ''
            AND (
              SELECT count(*) FROM gyms matched
               WHERE strpos(lower(trim(matched.name)), lower(trim(leads.gym_name))) > 0
                  OR strpos(lower(trim(leads.gym_name)), lower(trim(matched.name))) > 0
            ) = 1
            AND EXISTS (
              SELECT 1 FROM gyms g
               WHERE g.id = ANY($2::int[])
                 AND (
                   strpos(lower(trim(g.name)), lower(trim(leads.gym_name))) > 0
                   OR strpos(lower(trim(leads.gym_name)), lower(trim(g.name))) > 0
                 )
            )
          )
        )
      ORDER BY created_at ASC LIMIT 500`,
    [new Date(ctx.now.getTime() - 30 * 86_400_000), ctx.scope.gymIds],
  );
  const team = await loadSalesStaff(ctx.scope.gymIds, ctx.now);
  const planned: Planned[] = [];
  for (const lead of rows) {
    let gymId = lead.gym_id;
    let routed = false;
    if (gymId === null) {
      const needle = lead.gym_name.trim().toLowerCase();
      const matches = needle ? gyms.filter((g) => g.name.toLowerCase() === needle || g.name.toLowerCase().includes(needle) || needle.includes(g.name.toLowerCase())) : [];
      if (matches.length !== 1) continue;
      gymId = matches[0]!.id;
      routed = true;
    }
    if (!inScope.has(gymId)) continue;
    const gym = gyms.find((g) => g.id === gymId);
    const staff = pickSalesStaff(team.get(gymId));
    if (!staff) continue;
    const targetGym = gymId;
    planned.push({
      key: `lead_distribution:lead:${lead.id}`,
      automation: "lead_distribution",
      action: "assign",
      gymId: targetGym,
      branch: gym?.name ?? "",
      targetType: "lead",
      targetId: String(lead.id),
      targetLabel: lead.name,
      description: `${routed ? `Route to ${gym?.name} and assign` : "Assign"} to ${staff.name}`,
      exec: async () => {
        try {
          const row = await updateLeadAndNotifyAssignment(
            lead.id,
            { assignedStaffId: staff.id, updatedAt: new Date(), ...(routed ? { gymId: targetGym, gymName: gym?.name ?? "" } : {}) },
            and(isNull(leadsTable.assignedStaffId), eq(leadsTable.assignedTo, ""), eq(leadsTable.status, "new")),
            (err) => logger.warn({ err }, "AI lead assignment notification failed"),
            { type: "ai_brain", id: ctx.adminId, name: "Iconic AI" },
          );
          return row
            ? { result: "done", detail: `${routed ? `Routed to ${gym?.name}; assigned` : "Assigned"} to ${staff.name}` }
            : { result: "skipped", detail: "Lead was already assigned or closed" };
        } catch (err) {
          if (err instanceof LeadAssignmentError) return { result: "skipped", detail: err.message };
          throw err;
        }
      },
    });
  }
  return planned;
}

function messagePlan(ctx: RunContext, base: Omit<Planned, "action" | "exec" | "description">, opts: { leadId: number | null; body: string; messageType: string; description: string }): Planned {
  return {
    ...base,
    action: "message",
    description: opts.description,
    exec: async () => {
      const out = await ctx.send({ leadId: opts.leadId, phone: base.phone!, body: opts.body, messageType: opts.messageType });
      return out.ok ? { result: "sent", detail: opts.description } : { result: "failed", detail: out.error ?? "Send failed" };
    },
  };
}

async function planWhatsappFollowups(ctx: RunContext): Promise<Planned[]> {
  const { settings: s, now } = ctx;
  const branchName = new Map(ctx.scope.gyms.map((g) => [g.id, g.name]));
  const [newLeads, missed] = await Promise.all([
    pool.query<{ id: number; name: string; phone: string; gym_id: number }>(
      `SELECT id, name, phone, gym_id FROM leads
        WHERE status = 'new' AND kind <> 'class' AND gym_id = ANY($1::int[])
          AND created_at <= $2 AND created_at > $3
        ORDER BY created_at ASC LIMIT 500`,
      [ctx.scope.gymIds, new Date(now.getTime() - s.newEnquiryDelayHours * 3_600_000), new Date(now.getTime() - 3 * 86_400_000)],
    ),
    pool.query<{ id: number; lead_id: number; name: string; phone: string; gym_id: number; call_type: string }>(
      `SELECT t.id, t.lead_id, l.name, l.phone, l.gym_id, t.call_type FROM enquiry_call_tasks t JOIN leads l ON l.id = t.lead_id
        WHERE t.status = 'scheduled' AND l.gym_id = ANY($1::int[]) AND t.scheduled_at <= $2 AND t.scheduled_at > $3
        ORDER BY t.scheduled_at ASC LIMIT 500`,
      [ctx.scope.gymIds, new Date(now.getTime() - s.missedCallGraceHours * 3_600_000), new Date(now.getTime() - 3 * 86_400_000)],
    ),
  ]);
  const plans: Planned[] = [];
  for (const l of newLeads.rows) {
    if (last10(l.phone).length !== 10) continue;
    const branch = branchName.get(l.gym_id) ?? "";
    plans.push(messagePlan(ctx, {
      key: `whatsapp_followups:new_enquiry:lead:${l.id}`, automation: "whatsapp_followups", gymId: l.gym_id, branch,
      targetType: "lead", targetId: String(l.id), targetLabel: l.name, phone: l.phone,
    }, { leadId: l.id, messageType: "ai_new_enquiry", description: "New-enquiry follow-up message",
      body: renderTemplate(s.templates.newEnquiry, { name: firstName(l.name), branch }) }));
  }
  for (const t of missed.rows) {
    if (last10(t.phone).length !== 10) continue;
    const branch = branchName.get(t.gym_id) ?? "";
    plans.push(messagePlan(ctx, {
      key: `whatsapp_followups:missed_call:task:${t.id}`, automation: "whatsapp_followups", gymId: t.gym_id, branch,
      targetType: "call_task", targetId: String(t.id), targetLabel: t.name, phone: t.phone,
    }, { leadId: t.lead_id, messageType: "ai_missed_call", description: `Missed ${t.call_type.toLowerCase()} follow-up message`,
      body: renderTemplate(s.templates.missedCall, { name: firstName(t.name), branch }) }));
  }
  return plans;
}

/** Find the member's latest lead at the branch, or create an assigned member lead, then add a call task. */
async function createMemberCallTask(ctx: RunContext, opts: {
  key: string; gymId: number; branch: string; name: string; phone: string; staff: SalesStaff; callType: string; notes: string; source: string;
}): Promise<ExecResult> {
  return db.transaction(async (tx) => {
    const found = await tx.execute(sql`SELECT id FROM leads WHERE gym_id = ${opts.gymId}
      AND right(regexp_replace(phone, '[^0-9]', '', 'g'), 10) = ${last10(opts.phone)} ORDER BY created_at DESC LIMIT 1`);
    const rows = found.rows as { id: number }[];
    let leadId = rows[0] ? Number(rows[0].id) : undefined;
    if (!leadId) {
      const [created] = await tx.insert(leadsTable).values({
        kind: "general", name: opts.name, phone: opts.phone, gymId: opts.gymId, gymName: opts.branch,
        source: opts.source, status: "converted", message: "Existing member (created by Iconic AI for a call task)",
        assignedTo: opts.staff.name, assignedStaffId: opts.staff.id, assignedAt: new Date(),
      }).returning({ id: leadsTable.id });
      leadId = created!.id;
      await insertLeadAssignmentEvent(tx, {
        leadId, eventType: "assigned", toAssigneeType: "central_staff", toAssigneeId: opts.staff.id, toAssigneeName: opts.staff.name,
        actorType: "ai_brain", actorId: ctx.adminId, actorName: "Iconic AI",
      });
    }
    const [task] = await tx.insert(enquiryCallTasksTable).values({
      leadId, scheduledAt: nextCallTime(ctx.now, ctx.settings.quietHours), callType: opts.callType,
      assignedTo: opts.staff.name, notes: opts.notes, createdByRole: "ai_brain", createdById: ctx.adminId,
    }).returning({ id: enquiryCallTasksTable.id });
    await tx.insert(notificationsTable).values({
      recipientType: "staff", recipientId: opts.staff.id, title: opts.callType,
      body: `Iconic AI scheduled a ${opts.callType.toLowerCase()} with ${opts.name}.`,
      link: "/staff/enquiries", batchId: `ai:${opts.key}:${randomUUID()}`,
    });
    return { result: "done", detail: `${opts.callType} task #${task!.id} for ${opts.staff.name}` };
  });
}

type MemberRow = { gymId: number; gymName: string; name: string; mobile: string; planName: string; startDate: string | null; expiryDate: string | null; daysRemaining: number | null; renewalStatus: string; paymentStatus: string; lastFollowupAt: string | null };

async function currentMembers(scope: Scope): Promise<MemberRow[]> {
  const data = await buildClientRenewalsDashboard({ gyms: scope.gyms.map(toRenewalGym), status: "all", view: "current", page: 1, pageSize: 50_000 });
  return data.rows.map((r) => ({
    gymId: r.gymId, gymName: r.gymName, name: r.name, mobile: r.mobile, planName: r.membership.planName,
    startDate: r.membership.startDate, expiryDate: r.membership.expiryDate, daysRemaining: r.daysRemaining,
    renewalStatus: r.renewalStatus, paymentStatus: r.paymentStatus,
    lastFollowupAt: r.lastFollowupAt ? new Date(r.lastFollowupAt as unknown as string).toISOString() : null,
  }));
}

const CURRENT = ["active", "expiring_today", "expiring_1_7", "expiring_8_15", "expiring_16_30"];

async function planRetention(ctx: RunContext): Promise<Planned[]> {
  const { settings: s, now } = ctx;
  await ensureCheckinsTable();
  const [members, seen, active] = await Promise.all([
    currentMembers(ctx.scope),
    pool.query<{ gym_id: number; mobile: string; at: Date }>(
      `SELECT gym_id, mobile, max(at) AS at FROM (
         SELECT gym_id, mobile, checked_in_at AS at FROM staff_member_checkins WHERE gym_id = ANY($1::int[])
         UNION ALL
         SELECT c.gym_id, right(regexp_replace(COALESCE(u.mobile, ''), '[^0-9]', '', 'g'), 10), c.checked_in_at
           FROM checkins c JOIN users u ON u.id = c.user_id WHERE c.gym_id = ANY($1::int[])
       ) x WHERE length(mobile) = 10 GROUP BY gym_id, mobile`,
      [ctx.scope.gymIds],
    ),
    // Branches that actually record check-ins; others would flag every member.
    pool.query<{ gym_id: number }>(
      `SELECT DISTINCT gym_id FROM (
         SELECT gym_id FROM staff_member_checkins WHERE gym_id = ANY($1::int[]) AND checked_in_at > $2
         UNION SELECT gym_id FROM checkins WHERE gym_id = ANY($1::int[]) AND checked_in_at > $2) x`,
      [ctx.scope.gymIds, new Date(now.getTime() - 30 * 86_400_000)],
    ),
  ]);
  const tracking = new Set(active.rows.map((r) => r.gym_id));
  const lastSeen = new Map(seen.rows.map((r) => [`${r.gym_id}:${r.mobile}`, r.at]));
  const cutoff = now.getTime() - s.retentionDays * 86_400_000;
  const team = await loadSalesStaff(ctx.scope.gymIds, now);
  const plans: Planned[] = [];
  for (const m of members) {
    const phone = last10(m.mobile);
    if (!tracking.has(m.gymId) || phone.length !== 10 || !CURRENT.includes(m.renewalStatus)) continue;
    if (m.startDate && new Date(`${m.startDate}T00:00:00+05:30`).getTime() > cutoff) continue; // too new to judge
    const at = lastSeen.get(`${m.gymId}:${phone}`) ?? null;
    if (at && at.getTime() >= cutoff) continue;
    const episode = at ? istDate(at) : "never";
    const base = { automation: "retention" as const, gymId: m.gymId, branch: m.gymName, targetType: "member" as const, targetId: `${m.gymId}:${phone}`, targetLabel: m.name, phone: m.mobile };
    const lastLabel = at ? `last check-in ${prettyDate(istDate(at))}` : "no check-in recorded";
    plans.push(messagePlan(ctx, { ...base, key: `retention:message:${m.gymId}:${phone}:${episode}` }, {
      leadId: null, messageType: "ai_inactive", description: `Inactive-member nudge (${lastLabel})`,
      body: renderTemplate(s.templates.inactive, { name: firstName(m.name), branch: m.gymName }),
    }));
    const staff = pickSalesStaff(team.get(m.gymId));
    if (!staff) continue;
    const key = `retention:call_task:${m.gymId}:${phone}:${episode}`;
    plans.push({
      ...base, key, action: "call_task", description: `Follow-up Call task for ${staff.name} (${lastLabel})`,
      exec: () => createMemberCallTask(ctx, {
        key, gymId: m.gymId, branch: m.gymName, name: m.name, phone: m.mobile, staff, callType: "Follow-up Call", source: "ai_brain_retention",
        notes: `Iconic AI: member inactive (${lastLabel}). Check in and help them restart.`,
      }),
    });
  }
  return plans;
}

async function planRenewal(ctx: RunContext): Promise<Planned[]> {
  const { settings: s, now } = ctx;
  const members = await currentMembers(ctx.scope);
  const team = await loadSalesStaff(ctx.scope.gymIds, now);
  const recentFollowup = now.getTime() - 7 * 86_400_000;
  const plans: Planned[] = [];
  for (const m of members) {
    const phone = last10(m.mobile);
    if (phone.length !== 10 || !m.expiryDate || m.daysRemaining === null) continue;
    if (m.daysRemaining < 0 || m.daysRemaining > s.renewalDays || m.renewalStatus === "renewed" || m.paymentStatus === "paid") continue;
    const base = { automation: "renewal" as const, gymId: m.gymId, branch: m.gymName, targetType: "member" as const, targetId: `${m.gymId}:${phone}`, targetLabel: m.name, phone: m.mobile };
    const when = `${m.planName} expires ${prettyDate(m.expiryDate)}`;
    plans.push(messagePlan(ctx, { ...base, key: `renewal:message:${m.gymId}:${phone}:${m.expiryDate}` }, {
      leadId: null, messageType: "ai_renewal", description: `Renewal reminder (${when})`,
      body: renderTemplate(s.templates.renewal, {
        name: firstName(m.name), branch: m.gymName, plan: m.planName, expiryDate: prettyDate(m.expiryDate), daysLeft: String(m.daysRemaining),
      }),
    }));
    if (m.lastFollowupAt && new Date(m.lastFollowupAt).getTime() > recentFollowup) continue; // Sales already on it
    const staff = pickSalesStaff(team.get(m.gymId));
    if (!staff) continue;
    const key = `renewal:call_task:${m.gymId}:${phone}:${m.expiryDate}`;
    plans.push({
      ...base, key, action: "call_task", description: `Renewal Call task for ${staff.name} (${when})`,
      exec: () => createMemberCallTask(ctx, {
        key, gymId: m.gymId, branch: m.gymName, name: m.name, phone: m.mobile, staff, callType: "Renewal Call", source: "ai_brain_renewal",
        notes: `Iconic AI: ${when}. Offer renewal; suggest an upgrade to a longer plan if it suits the member. Never charge without the member's consent.`,
      }),
    });
  }
  return plans;
}

const PLANNERS: Record<Automation, (ctx: RunContext) => Promise<Planned[]>> = {
  lead_distribution: planLeadDistribution,
  whatsapp_followups: planWhatsappFollowups,
  retention: planRetention,
  renewal: planRenewal,
};

// ── Execution ───────────────────────────────────────────────────────────────
export type RunOutcome = {
  automation: Automation;
  dryRun: boolean;
  branch: string;
  enabled: boolean;
  quietHours: boolean;
  messagingConfigured: boolean;
  counts: { planned: number; done: number; sent: number; failed: number; skipped: number; deferred: number; capped: number };
  actions: { action: string; branch: string; target: string; description: string; status: string }[];
};

async function claim(p: Planned, ctx: RunContext): Promise<number | "taken" | "capped"> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const phone = p.phone ? last10(p.phone) : null;
    if (p.action === "message" && phone) {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`ai-automation-cap:${phone}`]);
      const { rows } = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM ai_automation_actions WHERE phone_last10 = $1 AND action = 'message' AND result IN ('pending', 'sent', 'failed') AND created_at >= $2`,
        [phone, istDayStart(ctx.now)],
      );
      const dailyCap = ai360OperationalDailyContactCap(p.gymId, ctx.settings.dailyCapPerMember);
      if ((rows[0]?.n ?? 0) >= dailyCap) {
        await client.query("ROLLBACK");
        return "capped";
      }
    }
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO ai_automation_actions (idem_key, automation, action, trigger, admin_id, gym_id, target_type, target_id, target_label, phone_last10, result, detail, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending', $11, $12, $12)
       ON CONFLICT (idem_key) DO NOTHING RETURNING id`,
      [p.key, p.automation, p.action, ctx.trigger, ctx.adminId, p.gymId, p.targetType, p.targetId, p.targetLabel, phone, p.description, ctx.now],
    );
    await client.query("COMMIT");
    return rows[0]?.id ?? "taken";
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

const running = new Set<Automation>();

export async function runAutomation(
  automation: Automation,
  opts: {
    gymId?: number | null;
    branch?: string | null;
    dryRun: boolean;
    trigger: Trigger;
    adminId?: number | null;
    now?: Date;
    send?: RunContext["send"];
    messagingConfigured?: boolean;
    settings?: AutomationSettings;
  },
): Promise<RunOutcome | { error: string }> {
  await ensureAutomationTables();
  const scope = await resolveScope(opts.gymId ?? null, opts.branch ?? null);
  if (!scope) return { error: "Unknown branch" };
  const settings = opts.settings ?? (await getAutomationSettings());
  const now = opts.now ?? new Date();
  const ctx: RunContext = {
    settings, scope, now, trigger: opts.trigger, adminId: opts.adminId ?? null,
    send: opts.send ?? sendAutomatedMessage,
  };
  const configured = opts.messagingConfigured ?? messagingReady(await getMessagingConfig());
  const quiet = inQuietHours(now, settings.quietHours);
  const outcome: RunOutcome = {
    automation, dryRun: opts.dryRun, branch: scope.branch, enabled: settings.switches[automation], quietHours: quiet, messagingConfigured: configured,
    counts: { planned: 0, done: 0, sent: 0, failed: 0, skipped: 0, deferred: 0, capped: 0 }, actions: [],
  };
  if (!opts.dryRun && running.has(automation)) return { error: "This automation is already running. Try again in a moment." };
  if (!opts.dryRun) running.add(automation);
  try {
    const plans = await PLANNERS[automation](ctx);
    const existing = plans.length
      ? new Set((await pool.query<{ idem_key: string }>(`SELECT idem_key FROM ai_automation_actions WHERE idem_key = ANY($1::text[])`, [plans.map((p) => p.key)])).rows.map((r) => r.idem_key))
      : new Set<string>();
    const todo = plans.filter((p) => !existing.has(p.key));
    // Limit by distinct target so a member's message and call task stay together.
    const targets = new Set<string>();
    const operationalTargets = new Set<string>();
    const limited = todo.filter((p) => {
      const t = `${p.targetType}:${p.targetId}`;
      if (targets.has(t)) return true;
      const isOperationalPilotBranch = AI360_OPERATIONAL_BRANCHES.some((branch) => branch.gymId === p.gymId);
      if (isOperationalPilotBranch && !operationalTargets.has(t)) {
        if (operationalTargets.size >= AI360_OPERATIONAL_MAX_PER_RUN) return false;
        operationalTargets.add(t);
      }
      if (targets.size >= settings.maxActionsPerRun) return false;
      targets.add(t);
      return true;
    });
    outcome.counts.planned = limited.length;
    for (const p of limited) {
      const row = { action: p.action, branch: p.branch, target: p.targetLabel, description: p.description, status: "would run" };
      outcome.actions.push(row);
      const pilotBlock = ai360OperationalActionBlock(p.gymId, p.action);
      if (pilotBlock) {
        row.status = pilotBlock;
        if (p.action === "message") outcome.counts.deferred++;
        else outcome.counts.skipped++;
        continue;
      }
      if (p.action === "message" && p.phone) {
        const consent = await isOptedOutForAutomation(p.phone, "whatsapp");
        if (consent.optedOut) {
          row.status = `skipped: ${consent.reason}`;
          outcome.counts.skipped++;
          continue;
        }
      }
      if (p.action === "message" && (quiet || !configured)) {
        row.status = quiet ? "deferred: quiet hours" : "deferred: messaging not configured";
        outcome.counts.deferred++;
        continue;
      }
      if (opts.dryRun) continue;
      const claimed = await claim(p, ctx);
      if (claimed === "taken") { row.status = "already done"; outcome.counts.skipped++; continue; }
      if (claimed === "capped") { row.status = "deferred: daily cap reached"; outcome.counts.capped++; continue; }
      let res: ExecResult;
      try {
        res = await p.exec();
      } catch (err) {
        logger.warn({ err, automation, key: p.key }, "AI automation action failed");
        res = { result: "failed", detail: err instanceof Error ? err.message.slice(0, 300) : "Action failed" };
      }
      await pool.query(`UPDATE ai_automation_actions SET result = $2, detail = $3, updated_at = now() WHERE id = $1`, [claimed, res.result, res.detail]);
      row.status = res.result;
      outcome.counts[res.result]++;
    }
    outcome.actions = outcome.actions.slice(0, 200);
    return outcome;
  } finally {
    if (!opts.dryRun) running.delete(automation);
  }
}

export async function listAutomationActions(opts: { automation?: Automation | null; gymId?: number | null; limit?: number }) {
  await ensureAutomationTables();
  const { rows } = await pool.query<{
    id: number; automation: string; action: string; trigger: string; admin_id: number | null; gym_id: number | null; target_type: string;
    target_label: string; result: string; detail: string; created_at: Date; gym_name: string | null; admin_name: string | null;
  }>(
    `SELECT a.id, a.automation, a.action, a.trigger, a.admin_id, a.gym_id, a.target_type, a.target_label, a.result, a.detail, a.created_at,
            g.name AS gym_name, ad.name AS admin_name
       FROM ai_automation_actions a
       LEFT JOIN gyms g ON g.id = a.gym_id
       LEFT JOIN admins ad ON ad.id = a.admin_id
      WHERE ($1::text IS NULL OR a.automation = $1) AND ($2::int IS NULL OR a.gym_id = $2)
      ORDER BY a.created_at DESC, a.id DESC LIMIT $3`,
    [opts.automation ?? null, opts.gymId ?? null, Math.min(500, Math.max(1, opts.limit ?? 100))],
  );
  return rows.map((r) => ({
    id: r.id, automation: r.automation, action: r.action, trigger: r.trigger,
    by: r.trigger === "auto" ? "Iconic AI (automatic)" : r.admin_name ? `${r.admin_name}${r.trigger === "assistant" ? " via Ask Iconic AI" : ""}` : "Admin",
    branch: r.gym_name?.trim() ?? "", target: r.target_label, targetType: r.target_type, result: r.result, detail: r.detail, createdAt: r.created_at.toISOString(),
  }));
}

// ── Automatic trigger (no background jobs) ──────────────────────────────────
const AUTO_INTERVAL_MS = 5 * 60_000;
let lastAutoRunAt = 0;
let autoRunning = false;

/** Run every switched-on automation at most once per 5 minutes per process. Never throws. */
export async function maybeRunAutomations(): Promise<void> {
  const now = Date.now();
  if (autoRunning || now - lastAutoRunAt < AUTO_INTERVAL_MS) return;
  autoRunning = true;
  lastAutoRunAt = now;
  try {
    const settings = await getAutomationSettings();
    for (const automation of AUTOMATIONS) {
      if (!settings.switches[automation]) continue;
      try {
        await runAutomation(automation, { dryRun: false, trigger: "auto", settings });
      } catch (err) {
        logger.warn({ err, automation }, "AI automation run failed");
      }
    }
  } catch (err) {
    logger.warn({ err }, "AI automation trigger failed");
  } finally {
    autoRunning = false;
  }
}
