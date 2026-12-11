import { Router, type IRouter, type Request, type Response, type RequestHandler } from "express";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import {
  CreateEnquiryCallTaskBody,
  GetEnquiryCallTasksResponse,
  UpdateEnquiryCallTaskBody,
  UpdateEnquiryCallTaskResponse,
} from "@workspace/api-zod";
import {
  db,
  enquiryCallTasksTable,
  gymsTable,
  leadsTable,
  partnersTable,
  partnerStaffTable,
  staffTable,
} from "@workspace/db";
import { requireAdmin } from "../lib/adminAuth";
import { hasStaffPermission, loadStaffOrUnauthorized, requireStaff } from "../lib/staffAuth";
import { requirePartner, requirePartnerPerm } from "../lib/partnerAuth";
import { resolveLegacyLeadAssigneeId } from "../lib/leadAssignmentIdentity";

const router: IRouter = Router();
const PORTALS = new Set(["admin", "staff", "partner"]);
const OUTCOMES = new Set([
  "no_answer",
  "connected",
  "callback_requested",
  "not_interested",
  "converted",
]);
const ACTIVE_LEAD_STATUSES = new Set(["new", "contacted", "qualified"]);

type Portal = "admin" | "staff" | "partner";
type TaskboardAccess = {
  portal: Portal;
  actorId: number;
  actorName: string;
  /** undefined means no branch restriction; [] means no branches. */
  gymIds?: number[];
  assignees: string[];
};

const requireEnquiryPortal: RequestHandler = (req, res, next) => {
  const portal = Array.isArray(req.params.portal)
    ? req.params.portal[0]
    : req.params.portal;
  if (!portal || !PORTALS.has(portal)) {
    res.status(404).json({ error: "Taskboard not found" });
    return;
  }
  if (portal === "admin") {
    requireAdmin(req, res, next);
    return;
  }
  if (portal === "staff") {
    requireStaff(req, res, next);
    return;
  }
  requirePartner(req, res, () => {
    requirePartnerPerm("bookings")(req, res, next);
  });
};

async function resolveAccess(
  req: Request,
  res: Response,
): Promise<TaskboardAccess | null> {
  const portal = (Array.isArray(req.params.portal)
    ? req.params.portal[0]
    : req.params.portal) as Portal;
  if (portal === "admin") {
    const rows = await db
      .select({ name: staffTable.name })
      .from(staffTable)
      .where(eq(staffTable.isActive, true))
      .orderBy(asc(staffTable.name));
    return {
      portal,
      actorId: req.session.adminId!,
      actorName: req.session.adminName ?? "Admin",
      assignees: rows.map((row) => row.name),
    };
  }

  if (portal === "staff") {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return null;
    if (!hasStaffPermission(staff.permissions, "enquiry_calls.manage")) {
      res.status(403).json({ error: "Enquiry call access is not enabled for this staff account." });
      return null;
    }
    if (staff.staffCategory === "sales_experts" && staff.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this Sales account." });
      return null;
    }
    const rows = await db
      .select({ name: staffTable.name })
      .from(staffTable)
      .where(
        and(
          eq(staffTable.isActive, true),
          staff.gymId === null ? undefined : eq(staffTable.gymId, staff.gymId),
        ),
      )
      .orderBy(asc(staffTable.name));
    return {
      portal,
      actorId: staff.id,
      actorName: staff.name,
      gymIds: staff.gymId === null ? undefined : [staff.gymId],
      assignees: rows.map((row) => row.name),
    };
  }

  const partnerId = req.session.partnerId!;
  const [owner] = await db
    .select({ name: partnersTable.name })
    .from(partnersTable)
    .where(eq(partnersTable.id, partnerId));
  const [branches, team] = await Promise.all([
    db
      .select({ id: gymsTable.id })
      .from(gymsTable)
      .where(eq(gymsTable.ownerPartnerId, partnerId)),
    db
      .select({ id: partnerStaffTable.id, name: partnerStaffTable.name })
      .from(partnerStaffTable)
      .where(
        and(
          eq(partnerStaffTable.partnerId, partnerId),
          eq(partnerStaffTable.isActive, true),
        ),
      )
      .orderBy(asc(partnerStaffTable.name)),
  ]);
  return {
    portal,
    actorId: req.session.partnerStaffId ?? partnerId,
    actorName:
      req.session.partnerStaffId
        ? team.find((person) => person.id === req.session.partnerStaffId)?.name ??
          "Partner staff"
        : owner?.name ?? req.session.partnerName ?? "Partner",
    gymIds: branches.map((branch) => branch.id),
    assignees: [...new Set([owner?.name ?? "", ...team.map((person) => person.name)].filter(Boolean))],
  };
}

function leadScope(access: TaskboardAccess) {
  if (access.gymIds === undefined) return undefined;
  if (access.gymIds.length === 0) return undefined;
  return inArray(leadsTable.gymId, access.gymIds);
}

async function getAccessibleLead(
  leadId: number,
  access: TaskboardAccess,
) {
  if (access.gymIds?.length === 0) return null;
  const [lead] = await db
    .select({
      id: leadsTable.id,
      name: leadsTable.name,
      phone: leadsTable.phone,
      status: leadsTable.status,
      assignedTo: leadsTable.assignedTo,
      assignedStaffId: leadsTable.assignedStaffId,
      gymId: leadsTable.gymId,
    })
    .from(leadsTable)
    .where(and(eq(leadsTable.id, leadId), leadScope(access)))
    .limit(1);
  return lead ?? null;
}

function safeAssignee(
  requested: string | undefined,
  defaultValue: string,
  access: TaskboardAccess,
  existingAssignee = "",
): string | null {
  const candidate = requested?.trim() || defaultValue.trim();
  if (!candidate) return "";
  const normalize = (value: string) => value.trim().toLocaleLowerCase();
  const activeAssignee = access.assignees.find(
    (name) => normalize(name) === normalize(candidate),
  );
  if (activeAssignee) return activeAssignee;
  if (existingAssignee && normalize(existingAssignee) === normalize(candidate)) {
    return existingAssignee;
  }
  return null;
}

async function assignedToAnotherStaff(
  lead: { assignedTo: string; assignedStaffId: number | null },
  access: TaskboardAccess,
): Promise<boolean> {
  if (access.portal !== "staff") return false;
  if (lead.assignedStaffId !== null) return lead.assignedStaffId !== access.actorId;
  if (!lead.assignedTo.trim()) return false;

  const staff = await db
    .select({
      id: staffTable.id,
      name: staffTable.name,
      email: staffTable.email,
    })
    .from(staffTable);
  const ownerId = resolveLegacyLeadAssigneeId(lead.assignedTo, staff);
  // Ambiguous legacy assignments fail closed rather than allowing a new
  // employee to claim the lead.
  return ownerId !== access.actorId;
}

function taskDto(
  row: {
    id: number;
    leadId: number;
    scheduledAt: Date;
    callType: string;
    status: string;
    assignedTo: string;
    outcome: string;
    notes: string;
    createdAt: Date;
    updatedAt?: Date;
    attemptedAt: Date | null;
    memberName: string;
    mobile: string;
    email?: string;
    leadStatus: string;
    source: string;
    gymId: number | null;
    gymName: string;
    taskKind?: "call_task" | "lead" | "renewal";
  },
  now = Date.now(),
) {
  const { updatedAt: _updatedAt, ...visibleRow } = row;
  const displayStatus =
    row.status === "attempted"
      ? "attempted"
      : row.status === "cancelled"
        ? "cancelled"
        : row.scheduledAt.getTime() <= now
          ? "missed"
          : "upcoming";
  return { ...visibleRow, displayStatus };
}

function parseLeadFollowUpMeta(details: unknown): {
  followUpAt: Date | null;
  followUpType: string;
} {
  if (!details || typeof details !== "object") {
    return { followUpAt: null, followUpType: "" };
  }
  const record = details as Record<string, unknown>;
  const rawAt = typeof record.followUpAt === "string" ? record.followUpAt.trim() : "";
  const parsed = rawAt ? new Date(rawAt) : null;
  const followUpAt = parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
  const followUpType =
    typeof record.followUpType === "string" ? record.followUpType.trim() : "";
  return { followUpAt, followUpType };
}

async function getAccessibleTask(
  id: number,
  access: TaskboardAccess,
) {
  if (access.gymIds?.length === 0) return null;
  const [row] = await db
    .select({
      id: enquiryCallTasksTable.id,
      leadId: enquiryCallTasksTable.leadId,
      scheduledAt: enquiryCallTasksTable.scheduledAt,
      callType: enquiryCallTasksTable.callType,
      status: enquiryCallTasksTable.status,
      assignedTo: enquiryCallTasksTable.assignedTo,
      outcome: enquiryCallTasksTable.outcome,
      notes: enquiryCallTasksTable.notes,
      createdAt: enquiryCallTasksTable.createdAt,
      updatedAt: enquiryCallTasksTable.updatedAt,
      attemptedAt: enquiryCallTasksTable.attemptedAt,
      memberName: leadsTable.name,
      mobile: leadsTable.phone,
      leadStatus: leadsTable.status,
      source: leadsTable.source,
      gymId: leadsTable.gymId,
      gymName: leadsTable.gymName,
    })
    .from(enquiryCallTasksTable)
    .innerJoin(leadsTable, eq(enquiryCallTasksTable.leadId, leadsTable.id))
    .where(and(eq(enquiryCallTasksTable.id, id), leadScope(access)))
    .limit(1);
  return row ?? null;
}

async function taskboardRows(access: TaskboardAccess) {
  if (access.gymIds?.length === 0) return [];
  const [taskRows, openLeads] = await Promise.all([
    db
      .select({
        id: enquiryCallTasksTable.id,
        leadId: enquiryCallTasksTable.leadId,
        scheduledAt: enquiryCallTasksTable.scheduledAt,
        callType: enquiryCallTasksTable.callType,
        status: enquiryCallTasksTable.status,
        assignedTo: enquiryCallTasksTable.assignedTo,
        outcome: enquiryCallTasksTable.outcome,
        notes: enquiryCallTasksTable.notes,
        createdAt: enquiryCallTasksTable.createdAt,
        attemptedAt: enquiryCallTasksTable.attemptedAt,
        memberName: leadsTable.name,
        mobile: leadsTable.phone,
        email: leadsTable.email,
        leadStatus: leadsTable.status,
        source: leadsTable.source,
        gymId: leadsTable.gymId,
        gymName: leadsTable.gymName,
      })
      .from(enquiryCallTasksTable)
      .innerJoin(leadsTable, eq(enquiryCallTasksTable.leadId, leadsTable.id))
      .where(
        and(
          inArray(enquiryCallTasksTable.status, ["scheduled", "attempted"]),
          leadScope(access),
        ),
      )
      .orderBy(asc(enquiryCallTasksTable.scheduledAt), desc(enquiryCallTasksTable.id))
      .limit(5000),
    db
      .select({
        id: leadsTable.id,
        name: leadsTable.name,
        phone: leadsTable.phone,
        email: leadsTable.email,
        status: leadsTable.status,
        source: leadsTable.source,
        gymId: leadsTable.gymId,
        gymName: leadsTable.gymName,
        assignedTo: leadsTable.assignedTo,
        message: leadsTable.message,
        partnerEnquiry: leadsTable.partnerEnquiry,
        createdAt: leadsTable.createdAt,
      })
      .from(leadsTable)
      .where(
        and(
          inArray(leadsTable.status, ["new", "contacted", "qualified", "New", "Contacted", "Qualified"]),
          leadScope(access),
        ),
      )
      .orderBy(desc(leadsTable.createdAt), desc(leadsTable.id))
      .limit(2000),
  ]);

  const now = Date.now();
  const scheduledLeadIds = new Set(
    taskRows.filter((row) => row.status === "scheduled").map((row) => row.leadId),
  );

  const combined = taskRows.map((row) =>
    taskDto({ ...row, taskKind: "call_task" as const }, now),
  );

  for (const lead of openLeads) {
    if (scheduledLeadIds.has(lead.id)) continue;
    const meta = parseLeadFollowUpMeta(lead.partnerEnquiry);
    const scheduledAt = meta.followUpAt ?? lead.createdAt;
    combined.push(
      taskDto(
        {
          id: -lead.id,
          leadId: lead.id,
          scheduledAt,
          callType: meta.followUpType || "Follow-up Call",
          status: "scheduled",
          assignedTo: lead.assignedTo || "",
          outcome: "",
          notes: lead.message || "",
          createdAt: lead.createdAt,
          attemptedAt: null,
          memberName: lead.name || "Unnamed enquiry",
          mobile: lead.phone || "",
          email: lead.email || "",
          leadStatus: lead.status || "new",
          source: lead.source || "Enquiry",
          gymId: lead.gymId,
          gymName: lead.gymName || "",
          taskKind: "lead" as const,
        },
        now,
      ),
    );
  }

  // Include scheduled renewal follow-ups so all follow-ups appear in one place.
  if (typeof db.execute === "function") {
    try {
      const gymFilter = access.gymIds
        ? sql`AND f.gym_id IN (${sql.join(access.gymIds.map((id) => sql`${id}`), sql`, `)})`
        : sql``;
      const renewalQuery = await db.execute<{
        id: string;
        gymId: number;
        gymName: string;
        clientKey: string;
        memberName: string;
        mobile: string;
        email: string;
        outcome: string;
        note: string;
        nextFollowupAt: string;
        employeeName: string;
        createdAt: Date;
      }>(sql`
        SELECT DISTINCT ON (f.gym_id, f.client_key)
               f.id::text AS id,
               f.gym_id AS "gymId",
               COALESCE(g.name, '') AS "gymName",
               f.client_key AS "clientKey",
               COALESCE(NULLIF(BTRIM(p.profile->>'name'), ''), f.client_key) AS "memberName",
               COALESCE(NULLIF(BTRIM(p.mobile), ''), regexp_replace(f.client_key, '\\D', '', 'g')) AS mobile,
               COALESCE(p.profile->>'email', '') AS email,
               f.outcome,
               f.note,
               to_char(f.next_followup_at, 'YYYY-MM-DD') AS "nextFollowupAt",
               f.employee_name AS "employeeName",
               f.created_at AS "createdAt"
          FROM client_renewal_followups f
          LEFT JOIN gyms g ON g.id = f.gym_id
          LEFT JOIN sales_member_profiles p
            ON p.gym_id = f.gym_id
           AND p.mobile = right(regexp_replace(f.client_key, '\\D', '', 'g'), 10)
         WHERE f.next_followup_at IS NOT NULL
           AND f.outcome NOT IN ('renewed', 'not_renewing')
           ${gymFilter}
         ORDER BY f.gym_id, f.client_key, f.created_at DESC, f.id DESC
         LIMIT 1000
      `);
      for (const r of renewalQuery.rows) {
        const scheduledAt = new Date(`${r.nextFollowupAt}T07:30:00+05:30`);
        if (Number.isNaN(scheduledAt.getTime())) continue;
        combined.push(
          taskDto(
            {
              id: -(100_000_000 + Number(r.id)),
              leadId: 0,
              scheduledAt,
              callType: "Renewal Call",
              status: "scheduled",
              assignedTo: r.employeeName || "",
              outcome: r.outcome || "",
              notes: r.note || "",
              createdAt: r.createdAt instanceof Date ? r.createdAt : new Date(r.createdAt),
              attemptedAt: null,
              memberName: r.memberName || "Member",
              mobile: r.mobile || "",
              email: r.email || "",
              leadStatus: "renewal",
              source: "Client Renewals",
              gymId: r.gymId,
              gymName: r.gymName || "",
              taskKind: "renewal" as const,
            },
            now,
          ),
        );
      }
    } catch {
      // Renewal follow-up tables are optional in isolated test environments.
    }
  }

  return combined.sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
}

router.get(
  "/enquiry-call-tasks/:portal",
  requireEnquiryPortal,
  async (req: Request, res: Response): Promise<void> => {
    const access = await resolveAccess(req, res);
    if (!access) return;
    const [rows, taskRows] = await Promise.all([
      Promise.resolve(access.assignees),
      taskboardRows(access),
    ]);
    res.json(GetEnquiryCallTasksResponse.parse({ rows: taskRows, assignees: rows }));
  },
);

// Open enquiries that can receive a call task, scoped exactly like the taskboard
// itself, so call-task access does not require the full Enquiries page switch.
router.get(
  "/enquiry-call-tasks/:portal/lead-options",
  requireEnquiryPortal,
  async (req: Request, res: Response): Promise<void> => {
    const access = await resolveAccess(req, res);
    if (!access) return;
    if (access.gymIds?.length === 0) {
      res.json([]);
      return;
    }
    const rows = await db
      .select({
        id: leadsTable.id,
        name: leadsTable.name,
        phone: leadsTable.phone,
        gymName: leadsTable.gymName,
        source: leadsTable.source,
        status: leadsTable.status,
      })
      .from(leadsTable)
      .where(and(
        inArray(leadsTable.status, ["new", "contacted", "qualified", "New", "Contacted", "Qualified"]),
        leadScope(access),
      ))
      .orderBy(desc(leadsTable.id))
      .limit(2000);
    res.json(rows);
  },
);

router.post(
  "/enquiry-call-tasks/:portal",
  requireEnquiryPortal,
  async (req: Request, res: Response): Promise<void> => {
    const access = await resolveAccess(req, res);
    if (!access) return;
    const parsed = CreateEnquiryCallTaskBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const input = parsed.data;
    const lead = await getAccessibleLead(input.leadId, access);
    if (!lead) {
      res.status(404).json({ error: "Enquiry not found in your allowed branches." });
      return;
    }
    if (!ACTIVE_LEAD_STATUSES.has(lead.status)) {
      res.status(400).json({ error: "Calls can only be scheduled for active enquiries." });
      return;
    }
    if (
      input.callType.trim().toLocaleLowerCase() === "appointment" &&
      !input.notes?.trim()
    ) {
      res.status(400).json({ error: "Add appointment details before saving." });
      return;
    }
    if (await assignedToAnotherStaff(lead, access)) {
      res.status(409).json({
        error: "This lead is already assigned to another staff member.",
      });
      return;
    }
    const normalizeAssignee = (value: string) => value.trim().toLocaleLowerCase();
    const preferredAssignee = access.assignees.find(
      (name) => normalizeAssignee(name) === normalizeAssignee(lead.assignedTo),
    ) ?? access.assignees.find(
      (name) => normalizeAssignee(name) === normalizeAssignee(access.actorName),
    ) ?? "";
    const assignedTo = safeAssignee(
      input.assignedTo,
      preferredAssignee,
      access,
    );
    if (assignedTo === null) {
      res.status(400).json({ error: "Choose an active staff member in your allowed scope." });
      return;
    }
    const [created] = await db
      .insert(enquiryCallTasksTable)
      .values({
        leadId: lead.id,
        scheduledAt: input.scheduledAt,
        callType: input.callType.trim(),
        assignedTo,
        notes: input.notes?.trim() ?? "",
        createdByRole: access.portal,
        createdById: access.actorId,
      })
      .returning({ id: enquiryCallTasksTable.id });
    const row = created
      ? await getAccessibleTask(created.id, access)
      : null;
    if (!row) {
      res.status(500).json({ error: "Could not load the scheduled call." });
      return;
    }
    req.log?.info(
      { callTaskId: row.id, leadId: lead.id, portal: access.portal },
      "enquiry call scheduled",
    );
    res.status(201).json(UpdateEnquiryCallTaskResponse.parse(taskDto(row)));
  },
);

router.patch(
  "/enquiry-call-tasks/:portal/:id",
  requireEnquiryPortal,
  async (req: Request, res: Response): Promise<void> => {
    const access = await resolveAccess(req, res);
    if (!access) return;
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
      res.status(400).json({ error: "Invalid call task id." });
      return;
    }
    const parsed = UpdateEnquiryCallTaskBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const input = parsed.data;
    const existing = await getAccessibleTask(id, access);
    if (!existing) {
      res.status(404).json({ error: "Call task not found in your allowed branches." });
      return;
    }
    if (existing.status !== "scheduled") {
      res.status(400).json({ error: "Only scheduled calls can be changed." });
      return;
    }
    const rescheduledType = input.callType?.trim() ?? existing.callType.trim();
    const rescheduledNotes = input.notes?.trim() ?? existing.notes.trim();
    if (
      input.action === "reschedule" &&
      rescheduledType.toLocaleLowerCase() === "appointment" &&
      !rescheduledNotes
    ) {
      res.status(400).json({ error: "Add appointment details before saving." });
      return;
    }

    const patch: Partial<typeof enquiryCallTasksTable.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.action === "attempt") {
      if (!input.outcome || !OUTCOMES.has(input.outcome)) {
        res.status(400).json({ error: "Choose a call outcome before marking it attempted." });
        return;
      }
      patch.status = "attempted";
      patch.attemptedAt = new Date();
      patch.outcome = input.outcome;
      if (input.notes !== undefined) patch.notes = input.notes.trim();
    } else if (input.action === "reschedule") {
      if (!input.scheduledAt || !Number.isFinite(input.scheduledAt.getTime())) {
        res.status(400).json({ error: "Choose a valid date and time to reschedule." });
        return;
      }
      if (input.callType !== undefined) patch.callType = input.callType.trim();
      if (input.assignedTo !== undefined) {
        const assignedTo = safeAssignee(
          input.assignedTo,
          existing.assignedTo,
          access,
          existing.assignedTo,
        );
        if (assignedTo === null) {
          res.status(400).json({ error: "Choose an active staff member in your allowed scope." });
          return;
        }
        patch.assignedTo = assignedTo;
      }
      if (input.notes !== undefined) patch.notes = input.notes.trim();
      patch.scheduledAt = input.scheduledAt;
    } else {
      patch.status = "cancelled";
    }

    const [updated] = await db
      .update(enquiryCallTasksTable)
      .set(patch)
      .where(
        and(
          eq(enquiryCallTasksTable.id, id),
          eq(enquiryCallTasksTable.status, "scheduled"),
          eq(enquiryCallTasksTable.scheduledAt, existing.scheduledAt),
          eq(enquiryCallTasksTable.callType, existing.callType),
          eq(enquiryCallTasksTable.assignedTo, existing.assignedTo),
          eq(enquiryCallTasksTable.outcome, existing.outcome),
          eq(enquiryCallTasksTable.notes, existing.notes),
        ),
      )
      .returning({ id: enquiryCallTasksTable.id });
    if (!updated) {
      res.status(400).json({ error: "This call was already changed. Refresh the taskboard and try again." });
      return;
    }
    const row = await getAccessibleTask(updated.id, access);
    if (!row) {
      res.status(404).json({ error: "Call task not found." });
      return;
    }
    req.log?.info(
      { callTaskId: id, leadId: row.leadId, action: input.action, portal: access.portal },
      "enquiry call updated",
    );
    res.json(UpdateEnquiryCallTaskResponse.parse(taskDto(row)));
  },
);

export default router;
