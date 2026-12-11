import { randomUUID } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
  adminsTable,
  db,
  gymsTable,
  leadAssignmentEventsTable,
  leadsTable,
  notificationsTable,
  staffTable,
} from "@workspace/db";
import { requireAdmin } from "../lib/adminAuth";
import { resolveGymSchedule } from "../lib/resolveGymSchedule";
import { TRAINER_ENQUIRY_SOURCE } from "../lib/trainerEnquiryLeads";
import { sendLeadWelcome, runNudgeSweep } from "../lib/messaging";
import { maybeRunAutomations } from "../lib/aiAutomations";
import { avatarsByPhone, pickAvatar } from "../lib/memberAvatars";
import {
  LeadAssignmentError,
  insertLeadAssignmentEvent,
  notifyLeadAssignedOnCreation,
  updateLeadAndNotifyAssignment,
} from "../lib/leadAssignmentNotifications";
import { attachResolvedLeadAssignees } from "../lib/leadAssignmentIdentity";

const router: IRouter = Router();

const VALID_STATUS = new Set([
  "new",
  "contacted",
  "qualified",
  "converted",
  "lost",
]);
const VALID_KIND = new Set(["class", "gym", "general", "membership"]);

// GX class booking rules: slots come from the branch's weekly timetable
// (Mon–Sat by default, but partners may customise days/times per branch),
// prebookable only 1 day ahead (today or tomorrow). This is a server-side guard
// against tampered or stale clients; the booking UI already constrains the
// choices. The "today" / "tomorrow" window is computed in India time so it does
// not drift with the server's UTC clock. When no branch is known we fall back to
// the legacy two fixed slots on weekdays.
const GX_SLOT_VALUES = new Set(["07:00", "19:00"]);
const GX_TIMEZONE = "Asia/Kolkata";

// Calendar date (YYYY-MM-DD) for `base` rendered in the gym's timezone.
function istDateString(base: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: GX_TIMEZONE }).format(
    base,
  );
}

// 1 = Mon … 7 = Sun for a calendar date, matching the schedule's dayOfWeek.
function isoDayOfWeek(preferredDate: string): number {
  const dow = new Date(`${preferredDate}T00:00:00Z`).getUTCDay(); // 0 = Sun
  return dow === 0 ? 7 : dow;
}

async function validateGxBooking(
  gymId: number | null,
  preferredDate: string,
  preferredTime: string,
): Promise<string | null> {
  const d = new Date(`${preferredDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) {
    return "Please choose a valid day for your class.";
  }
  const now = new Date();
  const todayIso = istDateString(now);
  const tomorrowIso = istDateString(new Date(now.getTime() + 24 * 3600 * 1000));
  if (preferredDate !== todayIso && preferredDate !== tomorrowIso) {
    return "GX classes can be prebooked only 1 day in advance.";
  }

  // Accept if the slot exists in this branch's weekly timetable.
  if (gymId) {
    const schedule = await resolveGymSchedule(gymId);
    const day = isoDayOfWeek(preferredDate);
    if (
      schedule.some((s) => s.dayOfWeek === day && s.startTime === preferredTime)
    ) {
      return null;
    }
  }

  // Legacy fallback: the two fixed one-hour slots on weekdays. Covers the case
  // where no branch is known, and keeps the existing enquiry dialog (which still
  // offers these fixed slots) working even if a branch later customises its
  // timetable away from them.
  if (GX_SLOT_VALUES.has(preferredTime)) {
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) return null;
  }

  return "That slot isn't available at this branch. Please pick an available slot.";
}

// ─────────────────────────── Public capture ───────────────────────────

router.post("/leads", async (req: Request, res: Response): Promise<void> => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const name = typeof b.name === "string" ? b.name.trim() : "";
  const phone = typeof b.phone === "string" ? b.phone.trim() : "";
  const email = typeof b.email === "string" ? b.email.trim() : "";
  const city = typeof b.city === "string" ? b.city.trim() : "";
  const kind = VALID_KIND.has(String(b.kind)) ? String(b.kind) : "class";
  const classId = Number.isFinite(Number(b.classId))
    ? Number(b.classId)
    : null;
  const gymId = Number.isFinite(Number(b.gymId)) ? Number(b.gymId) : null;
  const planId = Number.isFinite(Number(b.planId)) ? Number(b.planId) : null;
  const className = typeof b.className === "string" ? b.className : "";
  const gymName = typeof b.gymName === "string" ? b.gymName : "";
  const planName = typeof b.planName === "string" ? b.planName : "";
  const planPriceInr = Number.isFinite(Number(b.planPriceInr))
    ? Number(b.planPriceInr)
    : 0;
  const preferredDate =
    typeof b.preferredDate === "string" ? b.preferredDate : "";
  const preferredTime =
    typeof b.preferredTime === "string" ? b.preferredTime : "";
  const message = typeof b.message === "string" ? b.message : "";
  const source = typeof b.source === "string" ? b.source : "web";

  if (!name || name.length < 2) {
    res.status(400).json({ error: "Please enter your full name" });
    return;
  }
  if (!phone || !/^[+0-9 ()-]{7,}$/.test(phone)) {
    res.status(400).json({ error: "Please enter a valid phone number" });
    return;
  }
  // Website contact enquiries are messages, not scheduled gym visits.
  const contactEnquiry = kind === "general" && source.startsWith("info:");
  if (!preferredDate && !contactEnquiry) {
    res.status(400).json({ error: "Please choose a date for your visit" });
    return;
  }
  if (!preferredTime && !contactEnquiry) {
    res.status(400).json({ error: "Please choose a time for your visit" });
    return;
  }

  // GX class bookings: slot must exist in the branch's weekly timetable and be
  // prebooked only 1 day ahead (falls back to legacy fixed slots if no branch).
  if (kind === "class") {
    const gxError = await validateGxBooking(gymId, preferredDate, preferredTime);
    if (gxError) {
      res.status(400).json({ error: gxError });
      return;
    }
  }

  const [row] = await db
    .insert(leadsTable)
    .values({
      kind,
      name,
      phone,
      email,
      city,
      classId,
      gymId,
      planId,
      className,
      gymName,
      planName,
      planPriceInr,
      preferredDate,
      preferredTime,
      message,
      source,
    })
    .returning();

  req.log?.info(
    { leadId: row.id, kind, classId, gymId },
    "lead captured",
  );

  // Fire-and-forget welcome WhatsApp/SMS to the lead.
  void sendLeadWelcome({
    leadId: row.id,
    name,
    phone,
    gymName: gymName || undefined,
  }).catch((err) =>
    req.log?.warn({ err, leadId: row.id }, "lead welcome message failed"),
  );

  // PT / trial session requests: alert every backend account (admins, staff,
  // and the owning partner) so no request sits unseen. Fire-and-forget —
  // notification failure must never fail the member's request. The public
  // endpoint's `source` is client-controlled, so the fan-out is rate limited
  // per IP to prevent internal notification spam (the lead itself still saves).
  if (source === TRAINER_ENQUIRY_SOURCE && allowEnquiryNotify(req.ip ?? "")) {
    void notifyPtEnquiry({
      leadName: name,
      gymId,
      gymName,
      className,
      preferredDate,
      preferredTime,
      message,
    }).catch((err) =>
      req.log?.warn({ err, leadId: row.id }, "pt enquiry notify failed"),
    );
  }

  res.status(201).json({ id: row.id, ok: true });
});

// Per-IP throttle for the notification fan-out: max 5 fan-outs per 15 minutes.
const ENQUIRY_NOTIFY_WINDOW_MS = 15 * 60 * 1000;
const ENQUIRY_NOTIFY_MAX = 5;
const enquiryNotifyHits = new Map<string, number[]>();

function allowEnquiryNotify(ip: string): boolean {
  const now = Date.now();
  const hits = (enquiryNotifyHits.get(ip) ?? []).filter(
    (t) => now - t < ENQUIRY_NOTIFY_WINDOW_MS,
  );
  if (hits.length >= ENQUIRY_NOTIFY_MAX) {
    enquiryNotifyHits.set(ip, hits);
    return false;
  }
  hits.push(now);
  enquiryNotifyHits.set(ip, hits);
  // Opportunistic cleanup so the map can't grow unbounded.
  if (enquiryNotifyHits.size > 5000) {
    for (const [k, v] of enquiryNotifyHits) {
      if (v.every((t) => now - t >= ENQUIRY_NOTIFY_WINDOW_MS)) {
        enquiryNotifyHits.delete(k);
      }
    }
  }
  return true;
}

// Insert one notification row per admin, active staff member, and the gym's
// owning partner for a new PT/trial session request.
async function notifyPtEnquiry(opts: {
  leadName: string;
  gymId: number | null;
  gymName: string;
  className: string;
  preferredDate: string;
  preferredTime: string;
  message: string;
}): Promise<void> {
  const isTrial = opts.className === "Trial session";
  const title = isTrial ? "New trial session request" : "New PT session request";
  // Surface the member's preferred trainer (embedded in the lead message by
  // the app) so staff can triage straight from the notification feed.
  const preferredMatch = opts.message.match(/Preferred trainer: ([^.]+)\./);
  const preferredNote = preferredMatch
    ? ` Preferred trainer: ${preferredMatch[1].trim()}.`
    : "";
  const body = `${opts.leadName} requested ${
    isTrial ? "a kick-starter trial session" : `a PT session (${opts.className})`
  }${opts.gymName ? ` at ${opts.gymName}` : ""} on ${opts.preferredDate} ${opts.preferredTime}.${preferredNote}`;
  const batchId = randomUUID();

  const rows: (typeof notificationsTable.$inferInsert)[] = [];

  const admins = await db.select({ id: adminsTable.id }).from(adminsTable);
  for (const a of admins) {
    rows.push({
      recipientType: "admin",
      recipientId: a.id,
      title,
      body,
      link: "/admin/trainer-bookings",
      batchId,
    });
  }

  const staff = opts.gymId
    ? await db
        .select({ id: staffTable.id })
        .from(staffTable)
        .where(
          and(
            eq(staffTable.isActive, true),
            eq(staffTable.gymId, opts.gymId),
          ),
        )
    : [];
  for (const s of staff) {
    rows.push({
      recipientType: "staff",
      recipientId: s.id,
      title,
      body,
      link: `/staff/leads?gymId=${opts.gymId}`,
      batchId,
    });
  }

  if (opts.gymId) {
    const [gym] = await db
      .select({ ownerPartnerId: gymsTable.ownerPartnerId })
      .from(gymsTable)
      .where(eq(gymsTable.id, opts.gymId));
    if (gym?.ownerPartnerId) {
      rows.push({
        recipientType: "partner",
        recipientId: gym.ownerPartnerId,
        title,
        body,
        link: "/partner/trainer-bookings",
        batchId,
      });
    }
  }

  if (rows.length > 0) {
    await db.insert(notificationsTable).values(rows);
  }
}

// ─────────────────────────── Admin CRM ───────────────────────────

router.get(
  "/admin/leads",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    // Opportunistic cron-style check: nudge any "new" lead whose welcome went
    // out more than the configured delay ago. Fire-and-forget + throttled.
    void runNudgeSweep().catch((err) =>
      req.log?.warn({ err }, "lead nudge sweep failed"),
    );
    void maybeRunAutomations();
    const status =
      typeof req.query.status === "string" ? req.query.status : null;
    const rows = await db
      .select()
      .from(leadsTable)
      .where(
        status && VALID_STATUS.has(status)
          ? eq(leadsTable.status, status)
          : undefined,
      )
      .orderBy(desc(leadsTable.createdAt));
    const staff = await db
      .select({
        id: staffTable.id,
        name: staffTable.name,
        email: staffTable.email,
      })
      .from(staffTable);
    // Show the lead's app profile photo (matched by phone) so staff can
    // recognise the person; unambiguous matches only, else null → initials.
    const byPhone = await avatarsByPhone(rows.map((r) => r.phone));
    res.json(
      attachResolvedLeadAssignees(rows, staff).map((r) => ({
        ...r,
        avatarUrl: pickAvatar(new Map(), byPhone, null, r.phone),
      })),
    );
  },
);

router.get(
  "/admin/leads/stats",
  requireAdmin,
  async (_req: Request, res: Response): Promise<void> => {
    const rows = await db
      .select({
        status: leadsTable.status,
        count: sql<number>`cast(count(*) as int)`,
      })
      .from(leadsTable)
      .groupBy(leadsTable.status);
    const total = rows.reduce((s, r) => s + Number(r.count), 0);
    res.json({ total, byStatus: rows });
  },
);

router.get(
  "/admin/leads/:id/assignment-history",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid lead id." });
      return;
    }
    const [lead] = await db
      .select({ id: leadsTable.id })
      .from(leadsTable)
      .where(eq(leadsTable.id, id));
    if (!lead) {
      res.status(404).json({ error: "Lead not found." });
      return;
    }
    const events = await db
      .select()
      .from(leadAssignmentEventsTable)
      .where(eq(leadAssignmentEventsTable.leadId, id))
      .orderBy(
        asc(leadAssignmentEventsTable.occurredAt),
        asc(leadAssignmentEventsTable.id),
      );
    res.json(events);
  },
);

router.patch(
  "/admin/leads/:id",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!id) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const b = (req.body ?? {}) as Record<string, unknown>;
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (typeof b.status === "string" && VALID_STATUS.has(b.status)) {
      patch.status = b.status;
    }
    if (typeof b.assignedTo === "string") patch.assignedTo = b.assignedTo;
    if (b.assignedStaffId === null || Number.isSafeInteger(b.assignedStaffId)) {
      patch.assignedStaffId = b.assignedStaffId as number | null;
    } else if (Object.hasOwn(b, "assignedStaffId")) {
      res.status(400).json({ error: "Invalid employee assignment." });
      return;
    }
    if (typeof b.notes === "string") patch.notes = b.notes;
    let row;
    try {
      row = await updateLeadAndNotifyAssignment(
        id,
        patch as Partial<typeof leadsTable.$inferInsert>,
        undefined,
        (err) => req.log?.warn({ err, leadId: id }, "lead assignment notification failed"),
        {
          type: "admin",
          id: req.session.adminId,
          name: req.session.adminName ?? req.session.adminEmail ?? "Admin",
        },
      );
    } catch (error) {
      if (error instanceof LeadAssignmentError) {
        res.status(400).json({ error: error.message });
        return;
      }
      throw error;
    }
    if (!row) {
      res.status(404).json({ error: "Lead not found" });
      return;
    }
    res.json(row);
  },
);

// Bulk Excel import (rows parsed client-side). Each row may carry a
// "branchNo" — the gym/branch id shown in the admin's branch list — which
// scopes the lead to that branch so it shows up in the owning partner's panel.
router.post(
  "/admin/leads/import",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const rows = Array.isArray(b.rows) ? b.rows : null;
    if (!rows || rows.length === 0) {
      res.status(400).json({ error: "No rows to import" });
      return;
    }
    const gyms = await db
      .select({ id: gymsTable.id, name: gymsTable.name })
      .from(gymsTable);
    const gymById = new Map(gyms.map((g) => [g.id, g.name]));
    const staff = await db
      .select({
        id: staffTable.id,
        name: staffTable.name,
        email: staffTable.email,
        isActive: staffTable.isActive,
      })
      .from(staffTable);
    const staffById = new Map(staff.map((s) => [s.id, s]));

    const errors: { row: number; error: string }[] = [];
    const values: (typeof leadsTable.$inferInsert)[] = [];
    const assignedStaffIds: (number | null)[] = [];
    rows.forEach((raw, i) => {
      const r = (raw ?? {}) as Record<string, unknown>;
      const rowNo = i + 2; // +2 = 1-based + header row in the sheet
      const name = String(r.name ?? "").trim();
      const phone = String(r.phone ?? "").trim();
      if (name.length < 2) {
        errors.push({ row: rowNo, error: "Name is required" });
        return;
      }
      if (!/^[+0-9 ()-]{7,}$/.test(phone)) {
        errors.push({ row: rowNo, error: "Valid phone number is required" });
        return;
      }
      let gymId: number | null = null;
      let gymName = "";
      const branchRaw = String(r.branchNo ?? "").trim();
      if (branchRaw !== "") {
        const branchNo = Number(branchRaw);
        if (!Number.isInteger(branchNo) || !gymById.has(branchNo)) {
          errors.push({
            row: rowNo,
            error: `Unknown branch number "${branchRaw}"`,
          });
          return;
        }
        gymId = branchNo;
        gymName = gymById.get(branchNo)!;
      }
      // Optional "Employee ID" — assigns the lead to a staff member so they
      // can follow up. Must match an active employee in the Staff section.
      let assignedStaffId: number | null = null;
      const employeeRaw = String(r.employeeId ?? "").trim();
      if (employeeRaw !== "") {
        const employeeId = Number(employeeRaw);
        const emp = Number.isInteger(employeeId)
          ? staffById.get(employeeId)
          : undefined;
        if (!emp) {
          errors.push({
            row: rowNo,
            error: `Unknown employee ID "${employeeRaw}"`,
          });
          return;
        }
        if (!emp.isActive) {
          errors.push({
            row: rowNo,
            error: `Employee "${emp.name}" (ID ${employeeId}) is deactivated`,
          });
          return;
        }
        assignedStaffId = emp.id;
      }
      const kindRaw = String(r.kind ?? "").trim().toLowerCase();
      const statusRaw = String(r.status ?? "").trim().toLowerCase();
      values.push({
        kind: VALID_KIND.has(kindRaw) ? kindRaw : "general",
        name,
        phone,
        email: String(r.email ?? "").trim(),
        city: String(r.city ?? "").trim(),
        gymId,
        gymName,
        message: String(r.message ?? "").trim(),
        notes: String(r.notes ?? "").trim(),
        assignedTo: assignedStaffId
          ? staffById.get(assignedStaffId)?.name ?? ""
          : "",
        assignedStaffId,
        assignedAt: assignedStaffId === null ? null : new Date(),
        source: String(r.source ?? "").trim() || "excel-import",
        status: VALID_STATUS.has(statusRaw) ? statusRaw : "new",
      });
      assignedStaffIds.push(assignedStaffId);
    });

    let inserted = 0;
    let createdLeads: {
      id: number;
      name: string;
      phone: string;
      gymName: string;
      assignedStaffId: number | null;
    }[] = [];
    if (values.length > 0) {
      const created = await db.transaction(async (tx) => {
        const inserted = await tx
          .insert(leadsTable)
          .values(values)
          .returning({
            id: leadsTable.id,
            name: leadsTable.name,
            phone: leadsTable.phone,
            gymName: leadsTable.gymName,
            assignedStaffId: leadsTable.assignedStaffId,
          });
        for (const lead of inserted) {
          if (lead.assignedStaffId === null) continue;
          await insertLeadAssignmentEvent(tx, {
            leadId: lead.id,
            eventType: "assigned",
            fromAssigneeType: null,
            fromAssigneeId: null,
            fromAssigneeName: null,
            toAssigneeType: "central_staff",
            toAssigneeId: lead.assignedStaffId,
            toAssigneeName: staffById.get(lead.assignedStaffId)?.name ?? "",
            actorType: "admin",
            actorId: req.session.adminId ?? null,
            actorName:
              req.session.adminName ?? req.session.adminEmail ?? "Admin",
          });
        }
        return inserted;
      });
      inserted = created.length;
      createdLeads = created.map((lead, index) => ({
        ...lead,
        assignedStaffId: assignedStaffIds[index] ?? null,
      }));
    }
    req.log?.info(
      { inserted, failed: errors.length },
      "admin lead excel import",
    );

    // Fire welcome messages for all successfully imported leads (fire-and-forget).
    for (const lead of createdLeads) {
      void sendLeadWelcome({
        leadId: lead.id,
        name: lead.name,
        phone: lead.phone,
        gymName: lead.gymName || undefined,
      }).catch((err) =>
        req.log?.warn({ err, leadId: lead.id }, "import lead welcome failed"),
      );
      if (lead.assignedStaffId !== null) {
        void notifyLeadAssignedOnCreation(lead.id, lead.assignedStaffId).catch((err) =>
          req.log?.warn(
            { err, leadId: lead.id },
            "import lead assignment notification failed",
          ),
        );
      }
    }

    res.json({ inserted, failed: errors.length, errors });
  },
);

router.delete(
  "/admin/leads/:id",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!id) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    await db.delete(leadsTable).where(eq(leadsTable.id, id));
    res.json({ ok: true });
  },
);

export default router;
