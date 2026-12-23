import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { inArray } from "drizzle-orm";
import { db, gymsTable, leadAssignmentEventsTable, leadsTable, notificationsTable, pool, staffTable } from "@workspace/db";
import {
  DEFAULT_AUTOMATION_SETTINGS,
  inQuietHours,
  istHour,
  maybeRunAutomations,
  pickSalesStaff,
  runAutomation,
  sanitizeSettings,
  type AutomationSettings,
} from "./aiAutomations";

const skip = !process.env.DATABASE_URL || process.env.NODE_ENV === "production";
const tag = randomUUID().slice(0, 8);
const gymIds: number[] = [];
const staffIds: number[] = [];
const leadIds: number[] = [];

after(async () => {
  if (skip) return;
  if (gymIds.length) await pool.query(`DELETE FROM ai_automation_actions WHERE gym_id = ANY($1::int[])`, [gymIds]);
  if (leadIds.length) {
    await db.delete(leadAssignmentEventsTable).where(inArray(leadAssignmentEventsTable.leadId, leadIds));
    await db.delete(leadsTable).where(inArray(leadsTable.id, leadIds));
  }
  if (staffIds.length) {
    await db.delete(notificationsTable).where(inArray(notificationsTable.recipientId, staffIds));
    await db.delete(staffTable).where(inArray(staffTable.id, staffIds));
  }
  if (gymIds.length) await db.delete(gymsTable).where(inArray(gymsTable.id, gymIds));
  await pool.end();
});

async function makeGym(label: string) {
  const name = `AI Test ${label} ${tag}`;
  const [gym] = await db.insert(gymsTable).values({
    name, slug: `ai-test-${label}-${tag}`.toLowerCase(), city: "Bengaluru", area: name, address: "", heroImage: "",
    rating: 0, reviewsCount: 0, priceFrom: 0, distanceKm: 0, about: "", hours: "", lat: 0, lng: 0,
  }).returning({ id: gymsTable.id, name: gymsTable.name });
  gymIds.push(gym!.id);
  return gym!;
}

async function makeSales(gymId: number, label: string) {
  const [row] = await db.insert(staffTable).values({
    name: `AI Sales ${label} ${tag}`, email: `ai-sales-${label}-${tag}@example.invalid`, passwordHash: "disabled", gymId, staffCategory: "sales_experts", isActive: true,
  }).returning({ id: staffTable.id });
  staffIds.push(row!.id);
  return row!.id;
}

async function makeLead(values: Partial<typeof leadsTable.$inferInsert>) {
  const [row] = await db.insert(leadsTable).values({ kind: "general", name: "Test Lead", phone: "9000000000", status: "new", ...values }).returning();
  leadIds.push(row!.id);
  return row!;
}

const openSettings = (patch: Partial<AutomationSettings> = {}): AutomationSettings => ({
  ...DEFAULT_AUTOMATION_SETTINGS,
  quietHours: { start: 0, end: 0 },
  newEnquiryDelayHours: 0,
  ...patch,
});

test("settings default every automation off and clamp untrusted values", () => {
  const defaults = sanitizeSettings(undefined);
  assert.deepEqual(Object.values(defaults.switches), [false, false, false, false]);
  const s = sanitizeSettings({ switches: { retention: true, bogus: true }, dailyCapPerMember: 99, retentionDays: -4, templates: { renewal: "  " }, quietHours: { start: "x" } });
  assert.equal(s.switches.retention, true);
  assert.equal(s.dailyCapPerMember, 5);
  assert.equal(s.retentionDays, 3);
  assert.equal(s.templates.renewal, DEFAULT_AUTOMATION_SETTINGS.templates.renewal);
  assert.equal(s.quietHours.start, 21);
});

test("quiet hours wrap past midnight in IST", () => {
  const at = (hhmm: string) => new Date(`2026-12-09T${hhmm}:00+05:30`);
  const q = { start: 21, end: 9 };
  assert.equal(inQuietHours(at("22:30"), q), true);
  assert.equal(inQuietHours(at("08:59"), q), true);
  assert.equal(inQuietHours(at("09:00"), q), false);
  assert.equal(inQuietHours(at("14:00"), q), false);
  assert.equal(inQuietHours(at("14:00"), { start: 5, end: 5 }), false);
});

test("staff picker spreads load and favours recent converters", () => {
  const team = [
    { id: 1, name: "A", gymId: 1, open: 2, convRate: 0 },
    { id: 2, name: "B", gymId: 1, open: 2, convRate: 0.4 },
  ];
  assert.deepEqual([pickSalesStaff(team)?.id, pickSalesStaff(team)?.id, pickSalesStaff(team)?.id], [2, 2, 1]);
  assert.equal(pickSalesStaff([]), null);
});

test("lead distribution is branch-scoped, previews without changes and never assigns twice", { skip }, async () => {
  const gymA = await makeGym("a");
  const gymB = await makeGym("b");
  const salesA1 = await makeSales(gymA.id, "a1");
  const salesA2 = await makeSales(gymA.id, "a2");
  await makeSales(gymB.id, "b1");
  const a1 = await makeLead({ gymId: gymA.id, name: "Lead A1" });
  const a2 = await makeLead({ gymId: gymA.id, name: "Lead A2" });
  const routed = await makeLead({ gymId: null, gymName: gymA.name, name: "Lead Routed" });
  const b1 = await makeLead({ gymId: gymB.id, name: "Lead B1" });
  const settings = openSettings();

  const preview = await runAutomation("lead_distribution", { gymId: gymA.id, dryRun: true, trigger: "manual", settings });
  assert.ok(!("error" in preview));
  assert.equal(preview.counts.planned, 3);
  const untouched = await db.select().from(leadsTable).where(inArray(leadsTable.id, [a1.id, a2.id, routed.id]));
  assert.ok(untouched.every((l) => l.assignedStaffId === null));

  const run = await runAutomation("lead_distribution", { gymId: gymA.id, dryRun: false, trigger: "manual", settings });
  assert.ok(!("error" in run));
  assert.equal(run.counts.done, 3);
  const after1 = await db.select().from(leadsTable).where(inArray(leadsTable.id, [a1.id, a2.id, routed.id, b1.id]));
  const byId = new Map(after1.map((l) => [l.id, l]));
  for (const id of [a1.id, a2.id, routed.id]) assert.ok([salesA1, salesA2].includes(byId.get(id)!.assignedStaffId!));
  assert.equal(byId.get(routed.id)!.gymId, gymA.id, "unrouted lead is routed to its named branch");
  assert.equal(byId.get(b1.id)!.assignedStaffId, null, "other branch untouched");
  const counts = [salesA1, salesA2].map((s) => after1.filter((l) => l.assignedStaffId === s).length).sort();
  assert.deepEqual(counts, [1, 2], "load is spread across the team");

  const again = await runAutomation("lead_distribution", { gymId: gymA.id, dryRun: false, trigger: "manual", settings });
  assert.ok(!("error" in again));
  assert.equal(again.counts.planned, 0);
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM ai_automation_actions WHERE gym_id = $1 AND result = 'done'`, [gymA.id]);
  assert.equal(rows[0].n, 3);
});

test("follow-up messages honour quiet hours, the daily cap and idempotency", { skip }, async () => {
  const gymC = await makeGym("c");
  const phone = `98${String(Date.now()).slice(-8)}`;
  const created = new Date(Date.now() - 5 * 3_600_000);
  await makeLead({ gymId: gymC.id, name: "Ravi Kumar", phone, createdAt: created, updatedAt: created });
  await makeLead({ gymId: gymC.id, name: "Ravi K", phone: `+91${phone}`, createdAt: created, updatedAt: created });
  const sent: { phone: string; body: string }[] = [];
  const send = async (o: { phone: string; body: string }) => { sent.push(o); return { ok: true }; };

  const quiet = await runAutomation("whatsapp_followups", {
    gymId: gymC.id, dryRun: false, trigger: "manual", send, messagingConfigured: true,
    settings: openSettings({ quietHours: { start: istHour(new Date()), end: (istHour(new Date()) + 1) % 24 } }),
  });
  assert.ok(!("error" in quiet));
  assert.equal(sent.length, 0, "nothing sent during quiet hours");
  assert.equal(quiet.counts.deferred, 2);

  const notConfigured = await runAutomation("whatsapp_followups", { gymId: gymC.id, dryRun: false, trigger: "manual", send, messagingConfigured: false, settings: openSettings() });
  assert.ok(!("error" in notConfigured));
  assert.equal(sent.length, 0);

  const run = await runAutomation("whatsapp_followups", { gymId: gymC.id, dryRun: false, trigger: "manual", send, messagingConfigured: true, settings: openSettings() });
  assert.ok(!("error" in run));
  assert.equal(sent.length, 1, "daily cap of 1 per member across both leads");
  assert.equal(run.counts.sent, 1);
  assert.equal(run.counts.capped, 1);
  assert.match(sent[0]!.body, /^Hi Ravi,/);
  assert.match(sent[0]!.body, new RegExp(gymC.name));

  const rerun = await runAutomation("whatsapp_followups", { gymId: gymC.id, dryRun: false, trigger: "manual", send, messagingConfigured: true, settings: openSettings() });
  assert.ok(!("error" in rerun));
  assert.equal(sent.length, 1, "re-runs never send duplicates");
});

test("automatic trigger does nothing while switches are off", { skip }, async () => {
  const gymD = await makeGym("d");
  await makeSales(gymD.id, "d1");
  const lead = await makeLead({ gymId: gymD.id, name: "Lead D1" });
  const { rows: s } = await pool.query(`SELECT settings FROM ai_automation_settings WHERE id = 1`);
  const switches = (s[0]?.settings?.switches ?? {}) as Record<string, boolean>;
  if (Object.values(switches).some(Boolean)) return; // dev has automations enabled; skip to avoid real actions
  await maybeRunAutomations();
  const [row] = await db.select().from(leadsTable).where(inArray(leadsTable.id, [lead.id]));
  assert.equal(row!.assignedStaffId, null);
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM ai_automation_actions WHERE gym_id = $1`, [gymD.id]);
  assert.equal(rows[0].n, 0);
});
