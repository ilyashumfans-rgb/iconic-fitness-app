import { Router } from "express";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  enquiryCallTasksTable,
  gymsTable,
  leadsTable,
  partnersTable,
  partnerStaffTable,
  pool,
} from "@workspace/db";
import { requirePartner, requirePartnerPerm } from "../lib/partnerAuth";
import { partnerEnquiryInput } from "../lib/partnerEnquiryInput";
import { last10PhoneDigits, parseEnquiryImportRows } from "../lib/enquiryImport";
import {
  insertLeadAssignmentEvent,
  notifyPartnerLeadAssignedOnCreation,
  transferPartnerLeadAssignment,
} from "../lib/leadAssignmentNotifications";

const router = Router();

const duplicateLookupInput = z.object({
  gymId: z.number().int().positive().safe(),
  countryCode: z.string().regex(/^\+[1-9]\d{0,3}$/),
  phone: z.string().trim().regex(/^[0-9 ()-]+$/).transform((value) => value.replace(/\D/g, "")).pipe(z.string().min(7).max(15)),
  email: z.union([z.literal(""), z.string().trim().email().max(254)]),
}).strict();

type DuplicateLead = {
  id: number;
  name: string;
  phone: string;
  email: string;
  gymId: number | null;
  gymName: string;
  status: string;
  createdAt: Date;
};

function normalizedPhone(value: string): string {
  return value.replace(/\D/g, "");
}

function normalizedEmail(value: string): string {
  return value.trim().toLowerCase();
}

async function findPartnerDuplicates(partnerId: number, input: {
  gymId: number;
  countryCode: string;
  phone: string;
  email: string;
}): Promise<DuplicateLead[]> {
  const ownedBranches = await db
    .select({ id: gymsTable.id })
    .from(gymsTable)
    .where(eq(gymsTable.ownerPartnerId, partnerId));
  const gymIds = ownedBranches.map((branch) => branch.id);
  if (gymIds.length === 0) return [];
  const phoneDigits = normalizedPhone(`${input.countryCode}${input.phone}`);
  const localPhone = normalizedPhone(input.phone);
  const phoneMatch = input.countryCode === "+91" && localPhone.length === 10
    ? or(
        sql`regexp_replace(${leadsTable.phone}, '[^0-9]', '', 'g') = ${phoneDigits}`,
        sql`regexp_replace(${leadsTable.phone}, '[^0-9]', '', 'g') = ${localPhone}`,
      )
    : sql`regexp_replace(${leadsTable.phone}, '[^0-9]', '', 'g') = ${phoneDigits}`;
  const email = normalizedEmail(input.email);
  const matches = await db
    .select({
      id: leadsTable.id,
      name: leadsTable.name,
      phone: leadsTable.phone,
      email: leadsTable.email,
      gymId: leadsTable.gymId,
      gymName: leadsTable.gymName,
      status: leadsTable.status,
      createdAt: leadsTable.createdAt,
    })
    .from(leadsTable)
    .where(and(
      inArray(leadsTable.gymId, gymIds),
      email
        ? or(
            phoneMatch,
            sql`lower(trim(${leadsTable.email})) = ${email}`,
          )
        : phoneMatch,
    ))
    .orderBy(desc(leadsTable.createdAt))
    .limit(10);
  return matches;
}

router.post(
  "/partner/leads/duplicates",
  requirePartner,
  requirePartnerPerm("bookings"),
  async (req, res): Promise<void> => {
    const parsed = duplicateLookupInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Enter a valid branch and contact number." });
      return;
    }
    const partnerId = req.session.partnerId!;
    const [branch] = await db
      .select({ id: gymsTable.id })
      .from(gymsTable)
      .where(and(
        eq(gymsTable.id, parsed.data.gymId),
        eq(gymsTable.ownerPartnerId, partnerId),
      ));
    if (!branch) {
      res.status(403).json({ error: "Choose one of your branches." });
      return;
    }
    res.json(await findPartnerDuplicates(partnerId, parsed.data));
  },
);

router.get("/partner/leads/options", requirePartner, requirePartnerPerm("bookings"), async (req, res) => {
  const partnerId = req.session.partnerId!;
  const [branches, staff, owners] = await Promise.all([
    db.select({ id: gymsTable.id, name: gymsTable.name }).from(gymsTable)
      .where(eq(gymsTable.ownerPartnerId, partnerId)).orderBy(asc(gymsTable.name)),
    db.select({ id: partnerStaffTable.id, name: partnerStaffTable.name }).from(partnerStaffTable)
      .where(and(eq(partnerStaffTable.partnerId, partnerId), eq(partnerStaffTable.isActive, true)))
      .orderBy(asc(partnerStaffTable.name)),
    db.select({ name: partnersTable.name }).from(partnersTable).where(eq(partnersTable.id, partnerId)),
  ]);
  res.json({
    branches,
    staff: [
      ...(owners[0] ? [{ value: "owner", name: owners[0].name }] : []),
      ...staff.map((person) => ({ value: `staff:${person.id}`, name: person.name })),
    ],
  });
});

router.put(
  "/partner/leads/:id/assignee",
  requirePartner,
  requirePartnerPerm("bookings"),
  async (req, res): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      res.status(400).json({ error: "Invalid lead id." });
      return;
    }
    const assignee = (req.body ?? {}).assignee;
    if (
      typeof assignee !== "string" ||
      !/^(owner|staff:[1-9]\d*)$/.test(assignee)
    ) {
      res.status(400).json({ error: "Select an available partner team member." });
      return;
    }

    const partnerId = req.session.partnerId!;
    const branches = await db
      .select({ id: gymsTable.id })
      .from(gymsTable)
      .where(eq(gymsTable.ownerPartnerId, partnerId));
    const result = await transferPartnerLeadAssignment(
      id,
      partnerId,
      branches.map((branch) => branch.id),
      assignee,
      req.session.partnerStaffId
        ? {
            type: "partner_staff",
            id: req.session.partnerStaffId,
            name: `Partner staff #${req.session.partnerStaffId}`,
          }
        : {
            type: "partner",
            id: partnerId,
            name: req.session.partnerName ?? "",
          },
    );
    if (result.kind === "not_found") {
      res.status(404).json({ error: "Lead not found in your branches." });
      return;
    }
    if (result.kind === "assignee_unavailable") {
      res.status(400).json({
        error: "That team member is no longer active on your partner account.",
      });
      return;
    }
    res.json({
      id: result.row.id,
      assignedTo: result.row.assignedTo,
      partnerEnquiry: result.row.partnerEnquiry,
    });
  },
);

router.post("/partner/leads", requirePartner, requirePartnerPerm("bookings"), async (req, res) => {
  const parsed = partnerEnquiryInput.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "),
    });
    return;
  }
  const input = parsed.data;
  const partnerId = req.session.partnerId!;
  const [branch] = await db.select({ id: gymsTable.id, name: gymsTable.name }).from(gymsTable)
    .where(and(eq(gymsTable.id, input.gymId), eq(gymsTable.ownerPartnerId, partnerId)));
  if (!branch) {
    res.status(403).json({ error: "Choose one of your branches." });
    return;
  }
  const { duplicateConfirmed = false } = input;
  const [priorRequest] = await db.select({ id: leadsTable.id }).from(leadsTable).where(and(
    eq(leadsTable.gymId, input.gymId),
    sql`${leadsTable.partnerEnquiry}->>'requestId' = ${input.requestId}`,
  ));
  if (!priorRequest && !duplicateConfirmed) {
    const duplicates = await findPartnerDuplicates(partnerId, input);
    if (duplicates.length > 0) {
      res.status(409).json({ error: "Potential duplicate enquiries found. Review them before saving." });
      return;
    }
  }
  let assignedTo = "";
  let assignedPartnerStaffId: number | null = null;
  if (input.assignee === "owner") {
    const [owner] = await db.select({ name: partnersTable.name }).from(partnersTable)
      .where(eq(partnersTable.id, partnerId));
    assignedTo = owner?.name ?? "";
  } else if (input.assignee) {
    const staffId = Number(input.assignee.slice(6));
    if (!Number.isSafeInteger(staffId)) {
      res.status(400).json({ error: "Invalid staff selection." });
      return;
    }
    const [staff] = await db.select({ name: partnerStaffTable.name }).from(partnerStaffTable)
      .where(and(eq(partnerStaffTable.id, staffId), eq(partnerStaffTable.partnerId, partnerId),
        eq(partnerStaffTable.isActive, true)));
    if (!staff) {
      res.status(400).json({ error: "Selected staff is no longer available to your account." });
      return;
    }
    assignedTo = staff.name;
    assignedPartnerStaffId = staffId;
  }
  const { gymId, name, phone, email, source, message, duplicateConfirmed: _duplicateConfirmed, ...details } = input;
  const normalizedDetails = {
    ...details,
    followUpAt: details.followUpAt ? new Date(details.followUpAt).toISOString() : null,
  };
  const values = {
    gymId, gymName: branch.name, name, phone: `${input.countryCode}${phone}`,
    email, source, message, assignedTo,
    assignedAt: input.assignee ? new Date() : null,
    // Manual enquiries aren't scheduled class bookings. Trial selection records
    // intent only; never insert a booking or expose it in the GX bookings feed.
    kind: "general", status: "new", city: "",
    partnerEnquiry: normalizedDetails,
  };
  const created = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(leadsTable)
      .values(values)
      .onConflictDoNothing()
      .returning({ id: leadsTable.id });
    if (row && normalizedDetails.followUpAt) {
      await tx.insert(enquiryCallTasksTable).values({
        leadId: row.id,
        scheduledAt: new Date(normalizedDetails.followUpAt),
        callType: `${normalizedDetails.serviceName} follow-up`,
        assignedTo: values.assignedTo,
        createdByRole: "partner",
        createdById: req.session.partnerStaffId ?? partnerId,
      });
    }
    if (row && input.assignee) {
      await insertLeadAssignmentEvent(tx, {
        leadId: row.id,
        eventType: "assigned",
        fromAssigneeType: null,
        fromAssigneeId: null,
        fromAssigneeName: null,
        toAssigneeType:
          assignedPartnerStaffId === null ? "partner" : "partner_staff",
        toAssigneeId: assignedPartnerStaffId ?? partnerId,
        toAssigneeName: assignedTo,
        actorType: req.session.partnerStaffId ? "partner_staff" : "partner",
        actorId: req.session.partnerStaffId ?? partnerId,
        actorName: req.session.partnerStaffId
          ? `Partner staff #${req.session.partnerStaffId}`
          : req.session.partnerName ?? "",
      });
    }
    return row;
  });
  if (created) {
    if (input.assignee) {
      try {
        await notifyPartnerLeadAssignedOnCreation(
          created.id,
          assignedPartnerStaffId === null ? "partner" : "partner_staff",
          assignedPartnerStaffId ?? partnerId,
        );
      } catch (error) {
        req.log?.warn(
          { err: error, leadId: created.id },
          "partner lead assignment notification failed",
        );
      }
    }
    res.status(201).json(created);
    return;
  }
  // Lost-response retries are idempotent. Different content under the same key
  // must be explicit, rather than reporting an unsaved edited draft as saved.
  const [existing] = await db.select().from(leadsTable).where(and(
    eq(leadsTable.gymId, gymId),
    sql`${leadsTable.partnerEnquiry}->>'requestId' = ${input.requestId}`,
  ));
  const same = existing && existing.name === values.name && existing.phone === values.phone
    && existing.email === values.email && existing.source === values.source
    && existing.message === values.message
    && Object.entries(normalizedDetails).every(([key, value]) =>
      existing.partnerEnquiry?.[key as keyof typeof normalizedDetails] === value);
  if (!same) {
    res.status(409).json({ error: "This submission was already used. Refresh the enquiry list before creating another enquiry." });
    return;
  }
  res.json({ id: existing.id });
});

// Excel import into one of the partner's own branches. Imported enquiries
// start unassigned at stage "new" so the team can pick them up.
router.post("/partner/leads/import", requirePartner, requirePartnerPerm("bookings"), async (req, res) => {
  const gymId = Number(req.body?.gymId);
  const partnerId = req.session.partnerId!;
  const [branch] = Number.isSafeInteger(gymId) && gymId > 0
    ? await db.select({ id: gymsTable.id, name: gymsTable.name, city: gymsTable.city }).from(gymsTable)
        .where(and(eq(gymsTable.id, gymId), eq(gymsTable.ownerPartnerId, partnerId)))
    : [];
  if (!branch) {
    res.status(403).json({ error: "Choose one of your branches." });
    return;
  }
  const parsed = parseEnquiryImportRows(req.body?.rows);
  if ("fatal" in parsed) {
    res.status(400).json({ error: parsed.fatal });
    return;
  }
  let inserted = 0;
  let updated = 0;
  if (parsed.values.length > 0) {
    // Deduplicate within the uploaded batch by last-10 phone digits (latest row wins).
    const dedupedByPhone = new Map<string, (typeof parsed.values)[number]>();
    for (const row of parsed.values) {
      dedupedByPhone.set(last10PhoneDigits(row.phone), row);
    }
    const uniqueRows = [...dedupedByPhone.values()];
    const phoneKeys = [...dedupedByPhone.keys()];

    // Match existing leads in this branch by normalized last-10 phone digits.
    const existingRes = await pool.query<{ id: number; phoneKey: string }>(
      `SELECT id, RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) AS "phoneKey"
         FROM leads
        WHERE gym_id = $1
          AND RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) = ANY($2::text[])`,
      [branch.id, phoneKeys],
    );
    const existingIdsByPhone = new Map<string, number[]>();
    for (const r of existingRes.rows) {
      const list = existingIdsByPhone.get(r.phoneKey) ?? [];
      list.push(r.id);
      existingIdsByPhone.set(r.phoneKey, list);
    }

    const toInsert: typeof uniqueRows = [];
    for (const row of uniqueRows) {
      const key = last10PhoneDigits(row.phone);
      const existingIds = existingIdsByPhone.get(key);
      if (existingIds && existingIds.length > 0) {
        await db
          .update(leadsTable)
          .set({
            status: row.status,
            ...(row.createdAt ? { createdAt: row.createdAt } : {}),
            ...(row.source ? { source: row.source } : {}),
            ...(row.email ? { email: row.email } : {}),
            ...(row.city ? { city: row.city } : {}),
            ...(row.message ? { message: row.message } : {}),
          })
          .where(inArray(leadsTable.id, existingIds));
        updated += existingIds.length;
      } else {
        toInsert.push(row);
      }
    }

    for (let i = 0; i < toInsert.length; i += 500) {
      const batch = toInsert.slice(i, i + 500);
      const rows = await db.insert(leadsTable).values(batch.map((row) => ({
        name: row.name,
        phone: row.phone,
        email: row.email,
        city: row.city || branch.city,
        message: row.message,
        source: row.source,
        gymId: branch.id,
        gymName: branch.name,
        kind: "general",
        status: row.status,
        ...(row.createdAt ? { createdAt: row.createdAt } : {}),
        assignedTo: "",
      }))).returning({ id: leadsTable.id });
      inserted += rows.length;
    }
  }
  req.log?.info({ inserted, updated, failed: parsed.errors.length, gymId }, "partner lead excel import");
  res.json({ inserted, updated, failed: parsed.errors.length, errors: parsed.errors.slice(0, 50) });
});

export default router;
