import { createHash, randomUUID } from "node:crypto";
import { Router } from "express";
import { and, eq, inArray } from "drizzle-orm";
import { adminsTable, db, gymsTable, leadsTable, pool } from "@workspace/db";
import { z } from "zod/v4";
import { requireAdminRole } from "../lib/adminAuth";
import { approvedMemberPackagesForGym } from "./packageBookings";
import { ensureMemberServicesSchema } from "../lib/memberServices";
import { getAutomationSettings, inQuietHours } from "../lib/aiAutomations";

const router = Router();
const PILOT_GYMS = [15, 20] as const;
const loadAdminRole = async (id: number) => {
  const [row] = await db
    .select({ role: adminsTable.role })
    .from(adminsTable)
    .where(eq(adminsTable.id, id))
    .limit(1);
  return row?.role;
};
const adminOnly = requireAdminRole(loadAdminRole);
router.use("/admin/ai360", (req, res, next) => {
  if (process.env.NODE_ENV === "production") {
    res.status(404).json({ error: "Not found" });
    return;
  }
  adminOnly(req, res, next);
});

const eventKinds = [
  "branch_selected",
  "quiz_completed",
  "catalog_viewed",
  "assistant_started",
  "consented",
  "slot_selected",
  "consultation_booked",
  "trial_booked",
  "referral_handoff",
  "opt_out",
  "inbound_whatsapp_simulated",
] as const;

const eventInput = z.object({
  gymId: z.number().int().refine((id) => PILOT_GYMS.includes(id as 15 | 20)),
  event: z.enum(eventKinds),
  dedupeKey: z.string().uuid(),
}).strict();

const chatInput = z.object({
  gymId: z.number().int().refine((id) => PILOT_GYMS.includes(id as 15 | 20)),
  message: z.string().trim().min(1).max(1200),
  history: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().max(1200),
  }).strict()).max(8).default([]),
}).strict();

const bookingInput = z.object({
  gymId: z.number().int().refine((id) => PILOT_GYMS.includes(id as 15 | 20)),
  service: z.enum(["consultation", "trial"]),
  slotStart: z.string().datetime({ offset: true }),
  consent: z.literal(true),
  fixtureId: z.enum(["adult-fitness-lead-01", "goal-starter-02"]),
}).strict();

const inboundFixtureInput = z.object({
  gymId: z.number().int().refine((id) => PILOT_GYMS.includes(id as 15 | 20)),
  message: z.string().trim().min(1).max(1200),
  dedupeKey: z.string().uuid(),
}).strict();

const HEALTH_DETAIL_PATTERN = /\b(bmi|health|medical|injur(?:y|ies)|pain|weight|height|diagnos(?:is|ed)?|medication|condition|symptom|pregnan(?:t|cy))\b/i;
const CONTACT_DETAIL_PATTERN = /(?:\+?\d[\d\s().-]{7,}\d|[\w.+-]+@[\w.-]+\.[a-z]{2,})/i;

async function recordPilotEvent(gymId: number, event: (typeof eventKinds)[number], rawKey: string, adminId: number) {
  const dedupeKey = createHash("sha256").update(rawKey).digest("hex");
  await pool.query(
    `INSERT INTO ai360_pilot_events (gym_id, event_type, dedupe_key, actor_admin_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (gym_id, event_type, dedupe_key) DO NOTHING`,
    [gymId, event, dedupeKey, adminId],
  );
}

async function ai360RateLimited(adminId: number, event: "assistant_started" | "inbound_whatsapp_simulated") {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS count FROM ai360_pilot_events
      WHERE actor_admin_id=$1 AND event_type=$2 AND created_at >= now() - interval '1 minute'`,
    [adminId, event],
  );
  return rows[0]?.count >= 20;
}

function publicMode() {
  // This pilot has no public/production activation path. These fields are
  // deliberately server-owned and cannot be changed from the admin UI.
  return process.env.NODE_ENV === "production" ? "disabled" : "admin-preview";
}

router.get("/admin/ai360/pilot", async (_req, res): Promise<void> => {
  const branches = await db
    .select({
      gymId: gymsTable.id,
      name: gymsTable.name,
      area: gymsTable.area,
      city: gymsTable.city,
      address: gymsTable.address,
      hours: gymsTable.hours,
      verified: gymsTable.isVerified,
    })
    .from(gymsTable)
    .where(inArray(gymsTable.id, [...PILOT_GYMS]));
  const events = await pool.query(
    `SELECT gym_id AS "gymId", event_type AS event, count(*)::int AS count
       FROM ai360_pilot_events
      WHERE gym_id = ANY($1::int[]) AND created_at >= now() - interval '30 days'
      GROUP BY gym_id, event_type`,
    [[...PILOT_GYMS]],
  );
  const liveLeads = await db
    .select({
      gymId: gymsTable.id,
      status: leadsTable.status,
    })
    .from(gymsTable)
    .innerJoin(leadsTable, eq(leadsTable.gymId, gymsTable.id))
    .where(and(
      inArray(gymsTable.id, [...PILOT_GYMS]),
      eq(leadsTable.source, "ai360-pilot"),
    ));
  const leadCounts = new Map<number, { leads: number; converted: number; open: number }>();
  for (const id of PILOT_GYMS) leadCounts.set(id, { leads: 0, converted: 0, open: 0 });
  for (const lead of liveLeads) {
    const row = leadCounts.get(lead.gymId ?? 0);
    if (!row) continue;
    row.leads += 1;
    if (lead.status === "converted") row.converted += 1;
    if (["new", "contacted", "qualified"].includes(lead.status)) row.open += 1;
  }
  res.json({
    mode: publicMode(),
    publicCustomerAccess: false,
    productionActivation: false,
    whatsappInbound: "configured-awaiting-contract",
    branches: branches.map((branch) => ({
      ...branch,
      funnel: {
        ...leadCounts.get(branch.gymId)!,
        dryRunEvents: events.rows
          .filter((event: { gymId: number }) => event.gymId === branch.gymId)
          .reduce((sum: number, event: { count: number }) => sum + event.count, 0),
        dryRunBreakdown: events.rows.filter((event: { gymId: number }) => event.gymId === branch.gymId),
      },
    })),
    safeguards: {
      contactPersistence: false,
      bmiPersistence: false,
      outboundMessaging: false,
      paymentMode: "sandbox-only",
      bookingMode: "dry-run-only",
      liveLeadCreation: false,
    },
  });
});

router.get("/admin/ai360/catalog", async (req, res): Promise<void> => {
  const gymId = Number(req.query.gymId);
  if (!PILOT_GYMS.includes(gymId as 15 | 20)) {
    res.status(400).json({ error: "Select one of the approved pilot branches." });
    return;
  }
  const [gym] = await db
    .select({ name: gymsTable.name, area: gymsTable.area, city: gymsTable.city, address: gymsTable.address, hours: gymsTable.hours })
    .from(gymsTable)
    .where(eq(gymsTable.id, gymId));
  if (!gym) {
    res.status(404).json({ error: "Pilot branch not found." });
    return;
  }
  const result = await approvedMemberPackagesForGym(gymId);
  res.json({ gym, packages: result.packages });
});

router.post("/admin/ai360/assistant", async (req, res): Promise<void> => {
  const parsed = chatInput.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a message and select a pilot branch." });
    return;
  }
  if ([parsed.data.message, ...parsed.data.history.map((item) => item.content)]
    .some((text) => HEALTH_DETAIL_PATTERN.test(text) || CONTACT_DETAIL_PATTERN.test(text))) {
    res.status(400).json({ error: "Remove health details or contact information before using the preview assistant." });
    return;
  }
  if (!process.env.AI_INTEGRATIONS_OPENAI_BASE_URL || !process.env.AI_INTEGRATIONS_OPENAI_API_KEY) {
    res.status(503).json({ error: "The sales assistant is unavailable because AI is not configured." });
    return;
  }
  const [gym] = await db
    .select({ name: gymsTable.name, area: gymsTable.area, city: gymsTable.city, address: gymsTable.address, hours: gymsTable.hours })
    .from(gymsTable)
    .where(eq(gymsTable.id, parsed.data.gymId));
  if (!gym) {
    res.status(404).json({ error: "Pilot branch not found." });
    return;
  }
  const catalogue = await approvedMemberPackagesForGym(parsed.data.gymId);
  if (catalogue.packages.length === 0) {
    res.status(409).json({ error: "Approved live catalogue is unavailable; the assistant will not guess prices." });
    return;
  }
  if (await ai360RateLimited(req.session.adminId!, "assistant_started")) {
    res.status(429).json({ error: "Preview assistant rate limit reached. Wait a minute and try again." });
    return;
  }
  await recordPilotEvent(parsed.data.gymId, "assistant_started", randomUUID(), req.session.adminId!);
  try {
    const { openai } = await import("@workspace/integrations-openai-ai-server");
    const completion = await openai.chat.completions.create({
      model: "gpt-6.1-sol",
      max_completion_tokens: 500,
      messages: [
        {
          role: "system",
          content: `You are the Iconic Fitness digital sales assistant in an admin-only test preview. Answer only from the approved branch facts and approved live catalogue below. Do not invent prices, availability, policies, or benefits. Mention exact price, duration, and plan name only when they appear in the catalogue. If no exact answer is available, say you will connect the customer to the branch team. Offer neutral general fitness/membership guidance, not medical or diagnosis advice. Never ask about health conditions, injuries, medication, or BMI. BMI and quiz answers are not provided to you and must never be inferred. Do not create leads, appointments, payments, or messages. This preview stores neither conversation content nor contact details.\n\nAPPROVED BRANCH FACTS\n${JSON.stringify(gym)}\n\nAPPROVED LIVE MEMBERSHIP CATALOGUE\n${JSON.stringify(catalogue.packages)}`,
        },
        ...parsed.data.history.map((message) => ({ role: message.role, content: message.content })),
        { role: "user" as const, content: parsed.data.message },
      ],
    });
    const reply = completion.choices[0]?.message?.content?.trim();
    if (!reply) {
      res.status(502).json({ error: "The assistant returned an empty reply. Please retry." });
      return;
    }
    res.json({ reply, stored: false, pilotOnly: true });
  } catch (error) {
    req.log.error({ errorName: error instanceof Error ? error.name : "unknown" }, "AI360 preview assistant failed");
    res.status(502).json({ error: "The assistant is temporarily unavailable. No message was stored or sent." });
  }
});

async function getAvailablePilotSlots(gymId: number, date: string) {
  await ensureMemberServicesSchema();
  const dateAtUtc = new Date(`${date}T00:00:00Z`);
  const dayOfWeek = dateAtUtc.getUTCDay() || 7;
  const { rows: schedules } = await pool.query(
    `SELECT a.staff_id AS "staffId", a.start_time AS "startTime",
            a.end_time AS "endTime", a.slot_minutes AS "slotMinutes"
       FROM staff_service_availability a
       JOIN staff s ON s.id = a.staff_id
      WHERE s.gym_id = $1 AND s.is_active = true AND s.archived_at IS NULL
        AND s.staff_category = ANY($2::text[]) AND a.day_of_week = $3
      ORDER BY a.start_time, a.staff_id`,
    [gymId, ["general_trainer", "pt_trainer"], dayOfWeek],
  );
  const staffIds = [...new Set(schedules.map((row: { staffId: number }) => row.staffId))];
  const dayStart = new Date(`${date}T00:00:00+05:30`);
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60_000);
  const { rows: assignments } = staffIds.length
    ? await pool.query(
      `SELECT staff_id AS "staffId", scheduled_at AS "scheduledAt"
         FROM member_service_assignments
        WHERE staff_id = ANY($1::int[]) AND status IN ('pending','confirmed')
          AND scheduled_at >= $2::timestamptz - interval '30 minutes'
          AND scheduled_at < $3::timestamptz + interval '30 minutes'`,
      [staffIds, dayStart.toISOString(), dayEnd.toISOString()],
    )
    : { rows: [] as Array<{ staffId: number; scheduledAt: Date | string }> };
  const activeHolds = await pool.query(
    `SELECT slot_start AS "slotStart" FROM ai360_pilot_slot_holds
      WHERE gym_id=$1 AND expires_at > now()
        AND slot_start >= $2::timestamptz AND slot_start < $3::timestamptz`,
    [gymId, dayStart.toISOString(), dayEnd.toISOString()],
  );
  const heldSlotTimes = new Set<number>(
    activeHolds.rows.map((row: { slotStart: Date | string }) => new Date(row.slotStart).getTime()),
  );
  const assignmentsByStaff = new Map<number, number[]>();
  for (const assignment of assignments as Array<{ staffId: number; scheduledAt: Date | string }>) {
    const times = assignmentsByStaff.get(assignment.staffId) ?? [];
    times.push(new Date(assignment.scheduledAt).getTime());
    assignmentsByStaff.set(assignment.staffId, times);
  }
  const slots = new Map<string, number>();
  for (const row of schedules) {
    const [startHour, startMinute] = String(row.startTime).split(":").map(Number);
    const [endHour, endMinute] = String(row.endTime).split(":").map(Number);
    const start = startHour * 60 + startMinute;
    const end = endHour * 60 + endMinute;
    const minutes = Number(row.slotMinutes);
    if (!Number.isFinite(minutes) || minutes < 10 || minutes > 240) continue;
    for (let at = start; at + 30 <= end; at += minutes) {
      const hh = String(Math.floor(at / 60)).padStart(2, "0");
      const mm = String(at % 60).padStart(2, "0");
      const istSlot = `${date}T${hh}:${mm}:00+05:30`;
      const slotMs = new Date(istSlot).getTime();
      if (slotMs <= Date.now()) continue;
      const assignmentsForStaff = assignmentsByStaff.get(row.staffId) ?? [];
      if (!heldSlotTimes.has(slotMs)
        && !assignmentsForStaff.some((scheduledAt) => Math.abs(scheduledAt - slotMs) < 30 * 60_000)) {
        slots.set(istSlot, (slots.get(istSlot) ?? 0) + 1);
      }
    }
  }
  return {
    gymId,
    date,
    timezone: "Asia/Kolkata",
    slotMinutes: 30,
    slots: [...slots.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([startAt, availableCoaches]) => ({ startAt, availableCoaches })),
  };
}

router.get("/admin/ai360/availability", async (req, res): Promise<void> => {
  const gymId = Number(req.query.gymId);
  const date = String(req.query.date ?? "");
  if (!PILOT_GYMS.includes(gymId as 15 | 20) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    res.status(400).json({ error: "Choose a pilot branch and valid date." });
    return;
  }
  const dateAtUtc = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(dateAtUtc.getTime()) || dateAtUtc.toISOString().slice(0, 10) !== date) {
    res.status(400).json({ error: "Choose a valid date." });
    return;
  }
  const istToday = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const istMaximum = new Date(Date.now() + 30 * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
  if (date < istToday || date > istMaximum) {
    res.status(400).json({ error: "Choose a date in the next 30 days." });
    return;
  }
  res.json(await getAvailablePilotSlots(gymId, date));
});

router.post("/admin/ai360/events", async (req, res): Promise<void> => {
  const parsed = eventInput.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid pilot event." });
    return;
  }
  await recordPilotEvent(parsed.data.gymId, parsed.data.event, parsed.data.dedupeKey, req.session.adminId!);
  res.json({ recorded: true, piiStored: false, dryRun: true });
});

router.post("/admin/ai360/simulate-booking", async (req, res): Promise<void> => {
  const parsed = bookingInput.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "A pilot fixture, explicit consent, branch, service, and available slot are required." });
    return;
  }
  const input = parsed.data;
  const slotMs = new Date(input.slotStart).getTime();
  if (slotMs <= Date.now() || slotMs > Date.now() + 30 * 86_400_000) {
    res.status(400).json({ error: "Choose a future slot within 30 days." });
    return;
  }
  const istDate = new Date(slotMs + 330 * 60_000).toISOString().slice(0, 10);
  const realAvailability = await getAvailablePilotSlots(input.gymId, istDate);
  if (!realAvailability.slots.some((slot) => new Date(slot.startAt).getTime() === slotMs)) {
    res.status(409).json({ error: "That time is not currently listed as available at this branch." });
    return;
  }
  const amountInr = input.service === "trial" ? 1 : 0;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const lockKey = `${input.gymId}:${new Date(slotMs).toISOString()}`;
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [lockKey]);
    await client.query("DELETE FROM ai360_pilot_slot_holds WHERE expires_at <= now()");
    const held = await client.query(
      `SELECT 1 FROM ai360_pilot_slot_holds WHERE gym_id=$1 AND slot_start=$2 LIMIT 1`,
      [input.gymId, new Date(slotMs).toISOString()],
    );
    if (held.rowCount) {
      await client.query("ROLLBACK");
      res.status(409).json({ error: "That slot was just reserved in the dry-run. Choose another available time." });
      return;
    }
    await client.query(
      `INSERT INTO ai360_pilot_slot_holds (gym_id, service, slot_start, fixture_id, expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '5 minutes')`,
      [input.gymId, input.service, new Date(slotMs).toISOString(), input.fixtureId],
    );
    const dedupeKey = createHash("sha256")
      .update(`${input.fixtureId}:${input.service}:${new Date(slotMs).toISOString()}`)
      .digest("hex");
    await client.query(
      `INSERT INTO ai360_pilot_events (gym_id, event_type, dedupe_key, actor_admin_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (gym_id, event_type, dedupe_key) DO NOTHING`,
      [input.gymId, input.service === "trial" ? "trial_booked" : "consultation_booked", dedupeKey, req.session.adminId],
    );
    await client.query("COMMIT");
    res.status(201).json({
      confirmed: true,
      dryRun: true,
      fixtureId: input.fixtureId,
      service: input.service,
      amountInr,
      payment: input.service === "trial" ? "sandbox_not_charged" : "not_required",
      contactStored: false,
      leadCreated: false,
      appointmentCreated: false,
      slotExpiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    });
  } catch (error) {
    await client.query("ROLLBACK");
    req.log.error({ error }, "AI360 dry-run booking failed");
    res.status(500).json({ error: "The dry-run booking could not be reserved. No payment or customer record was created." });
  } finally {
    client.release();
  }
});

router.post("/admin/ai360/simulate-inbound", async (req, res): Promise<void> => {
  const parsed = inboundFixtureInput.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Choose a pilot branch and enter a fixture message." });
    return;
  }
  if (HEALTH_DETAIL_PATTERN.test(parsed.data.message) || CONTACT_DETAIL_PATTERN.test(parsed.data.message)) {
    res.status(400).json({ error: "Use a non-personal, non-health test message." });
    return;
  }
  const { rows: branchRows } = await pool.query(
    `SELECT name, area, city, address, hours FROM gyms WHERE id=$1 AND id = ANY($2::int[])`,
    [parsed.data.gymId, [...PILOT_GYMS]],
  );
  if (!branchRows[0]) {
    res.status(404).json({ error: "Pilot branch not found." });
    return;
  }
  const catalogue = await approvedMemberPackagesForGym(parsed.data.gymId);
  if (catalogue.packages.length === 0) {
    res.status(409).json({ error: "Approved live catalogue is unavailable; the assistant will not guess prices." });
    return;
  }
  if (await ai360RateLimited(req.session.adminId!, "inbound_whatsapp_simulated")) {
    res.status(429).json({ error: "Inbound simulation rate limit reached. Wait a minute and try again." });
    return;
  }
  const settings = await getAutomationSettings();
  const quietHours = inQuietHours(new Date(), settings.quietHours);
  const dedupeKey = createHash("sha256").update(parsed.data.dedupeKey).digest("hex");
  const claimed = await pool.query(
    `INSERT INTO ai360_pilot_events (gym_id, event_type, dedupe_key, actor_admin_id)
     VALUES ($1, 'inbound_whatsapp_simulated', $2, $3)
     ON CONFLICT (gym_id, event_type, dedupe_key) DO NOTHING
     RETURNING id`,
    [parsed.data.gymId, dedupeKey, req.session.adminId],
  );
  if (claimed.rows.length === 0) {
    res.json({
      reply: "",
      simulated: true,
      provider: "W4U fixture (no external request)",
      messageStored: false,
      outboundMessageSent: false,
      duplicate: true,
      quietHours,
      replyDeferred: true,
    });
    return;
  }
  if (quietHours) {
    res.json({
      reply: "",
      simulated: true,
      provider: "W4U fixture (no external request)",
      messageStored: false,
      outboundMessageSent: false,
      duplicate: false,
      quietHours: true,
      replyDeferred: true,
    });
    return;
  }
  if (!process.env.AI_INTEGRATIONS_OPENAI_BASE_URL || !process.env.AI_INTEGRATIONS_OPENAI_API_KEY) {
    await pool.query("DELETE FROM ai360_pilot_events WHERE id=$1", [claimed.rows[0].id]);
    res.status(503).json({ error: "The WhatsApp inbound simulation needs the AI integration." });
    return;
  }
  try {
    const { openai } = await import("@workspace/integrations-openai-ai-server");
    const completion = await openai.chat.completions.create({
      model: "gpt-6.1-sol",
      max_completion_tokens: 500,
      messages: [
        {
          role: "system",
          content: `Simulate a WhatsApp sales assistant response. This is a local fixture only; do not send or store any message. Answer only from the approved branch facts and live approved catalogue below. Never invent price, branch details, availability, or claims. General fitness only; do not ask or infer health data. If information is missing, offer a human handoff. Branch: ${JSON.stringify(branchRows[0])}. Catalogue: ${JSON.stringify(catalogue.packages)}`,
        },
        { role: "user", content: parsed.data.message },
      ],
    });
    res.json({
      reply: completion.choices[0]?.message?.content?.trim() || "I can connect you with this branch team.",
      simulated: true,
      provider: "W4U fixture (no external request)",
      messageStored: false,
      outboundMessageSent: false,
      duplicate: false,
      quietHours: false,
      replyDeferred: false,
    });
  } catch (error) {
    await pool.query("DELETE FROM ai360_pilot_events WHERE id=$1", [claimed.rows[0].id]);
    req.log.error({ errorName: error instanceof Error ? error.name : "unknown" }, "AI360 inbound fixture failed");
    res.status(502).json({ error: "The inbound fixture could not be answered. No message was stored or sent." });
  }
});

export default router;
