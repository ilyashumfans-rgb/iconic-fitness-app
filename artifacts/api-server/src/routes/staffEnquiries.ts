import { Router, type Request, type Response } from "express";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db, enquiryCallTasksTable, gymsTable, leadAssignmentEventsTable, leadsTable, pool, staffTable } from "@workspace/db";
import {
  CreateStaffEnquiryBody,
  FindStaffEnquiryDuplicatesBody,
  GetStaffEnquiryOptionsResponse,
  CreateStaffEnquiryResponse,
  FindStaffEnquiryDuplicatesResponse,
} from "@workspace/api-zod";
import { hasStaffPermission, loadStaffOrUnauthorized } from "../lib/staffAuth";
import { partnerEnquiryInput } from "../lib/partnerEnquiryInput";
import { insertLeadAssignmentEvent } from "../lib/leadAssignmentNotifications";
import { last10PhoneDigits, parseEnquiryImportRows } from "../lib/enquiryImport";

const router = Router();

async function enquiryOwner(req: Request, res: Response) {
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return null;
  if (!hasStaffPermission(staff.permissions, "enquiry.manage") || !staff.gymId || !staff.gymName) {
    res.status(403).json({ error: "Enquiry access and an assigned branch are required." });
    return null;
  }
  return staff as typeof staff & { gymId: number; gymName: string };
}

type Owner = NonNullable<Awaited<ReturnType<typeof enquiryOwner>>>;
async function duplicates(owner: Owner, input: { countryCode: string; phone: string; email: string }, connection: Pick<typeof db, "select"> = db) {
  const local = input.phone.replace(/\D/g, "");
  const phone = `${input.countryCode.replace(/\D/g, "")}${local}`;
  const email = input.email.trim().toLowerCase();
  const phoneMatch = input.countryCode === "+91" && local.length === 10
    ? sql`regexp_replace(${leadsTable.phone}, '[^0-9]', '', 'g') IN (${phone}, ${local})`
    : sql`regexp_replace(${leadsTable.phone}, '[^0-9]', '', 'g') = ${phone}`;
  // Keep the existing employee-owned lead visibility; never expose a different
  // employee's contact details merely because their lead looks like a duplicate.
  return connection.select({
    id: leadsTable.id, name: leadsTable.name, phone: leadsTable.phone,
    email: leadsTable.email, gymId: leadsTable.gymId, gymName: leadsTable.gymName,
    status: leadsTable.status, createdAt: leadsTable.createdAt,
  }).from(leadsTable).where(and(
    eq(leadsTable.gymId, owner.gymId),
    eq(leadsTable.assignedStaffId, owner.id),
    email ? or(phoneMatch, sql`lower(trim(${leadsTable.email})) = ${email}`) : phoneMatch,
  )).orderBy(desc(leadsTable.createdAt)).limit(10);
}

router.get("/staff/leads/options", async (req, res) => {
  const owner = await enquiryOwner(req, res);
  if (!owner) return;
  res.json(GetStaffEnquiryOptionsResponse.parse({
    branches: [{ id: owner.gymId, name: owner.gymName }],
    staff: [{ value: `staff:${owner.id}`, name: owner.name }],
  }));
});

router.post("/staff/leads/duplicates", async (req, res) => {
  const owner = await enquiryOwner(req, res);
  if (!owner) return;
  const parsed = FindStaffEnquiryDuplicatesBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid branch and contact number." });
    return;
  }
  if (parsed.data.gymId !== owner.gymId) {
    res.status(403).json({ error: "Choose your assigned branch." });
    return;
  }
  const rows = await duplicates(owner, parsed.data);
  res.json(FindStaffEnquiryDuplicatesResponse.parse(rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }))));
});

router.post("/staff/leads", async (req, res) => {
  const owner = await enquiryOwner(req, res);
  if (!owner) return;
  const contract = CreateStaffEnquiryBody.safeParse(req.body);
  const parsed = partnerEnquiryInput.safeParse({
    ...req.body,
    assignee: req.body?.assignee ?? `staff:${owner.id}`,
  });
  if (!contract.success || !parsed.success) {
    res.status(400).json({ error: "Check the required enquiry details and follow-up date." });
    return;
  }
  const input = parsed.data;
  if (input.gymId !== owner.gymId) {
    res.status(403).json({ error: "Create enquiries only at your assigned branch." });
    return;
  }
  if (input.assignee && input.assignee !== `staff:${owner.id}`) {
    res.status(403).json({ error: "Staff-created enquiries must be assigned to you." });
    return;
  }
  const [assignee] = await db.select({ id: staffTable.id, name: staffTable.name }).from(staffTable)
    .where(and(eq(staffTable.id, owner.id), eq(staffTable.gymId, owner.gymId),
      eq(staffTable.isActive, true), isNull(staffTable.archivedAt)));
  if (!assignee) {
    res.status(400).json({ error: "Choose an active employee at your assigned branch." });
    return;
  }
  const { gymId, name, phone, email, source, message, duplicateConfirmed, ...details } = input;
  const metadata = {
    ...details,
    // Keep employee and partner-team IDs in separate namespaces. The explicit
    // assignedStaffId remains authoritative for employee access and ownership.
    assignee: `employee:${assignee.id}`,
    followUpAt: input.followUpAt ? new Date(input.followUpAt).toISOString() : null,
  };
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${input.requestId}))`);
    const [prior] = await tx.select().from(leadsTable).where(
      sql`${leadsTable.partnerEnquiry}->>'requestId' = ${input.requestId}`,
    );
    if (prior) {
      const [creation] = await tx.select({ id: leadAssignmentEventsTable.id }).from(leadAssignmentEventsTable)
        .where(and(eq(leadAssignmentEventsTable.leadId, prior.id), eq(leadAssignmentEventsTable.actorType, "staff"),
          eq(leadAssignmentEventsTable.actorId, owner.id), eq(leadAssignmentEventsTable.eventType, "assigned")));
      const same = prior.gymId === owner.gymId && !!creation &&
        prior.name === name && prior.phone === `${input.countryCode}${phone}` &&
        prior.email === email && prior.source === source && prior.message === message &&
        Object.entries(metadata).every(([key, value]) => prior.partnerEnquiry?.[key as keyof typeof metadata] === value);
      return same ? { status: 200, body: { id: prior.id } } :
        { status: 409, body: { error: "This submission was already used. Reopen the form before creating another enquiry." } };
    }
    if (!duplicateConfirmed && (await duplicates(owner, input, tx)).length) {
      return { status: 409, body: { error: "Potential duplicate enquiries found. Review them before saving." } };
    }
    const [branch] = await tx.select({ city: gymsTable.city }).from(gymsTable).where(eq(gymsTable.id, owner.gymId));
    const [row] = await tx.insert(leadsTable).values({
      gymId: owner.gymId, gymName: owner.gymName, city: branch?.city ?? "",
      name, phone: `${input.countryCode}${phone}`, email, source, message,
      kind: "general", status: "new", assignedTo: assignee.name,
      assignedStaffId: assignee.id, assignedAt: new Date(), partnerEnquiry: metadata,
    }).returning({ id: leadsTable.id });
    await insertLeadAssignmentEvent(tx, {
      leadId: row.id, eventType: "assigned",
      toAssigneeType: "staff", toAssigneeId: assignee.id, toAssigneeName: assignee.name,
      actorType: "staff", actorId: owner.id, actorName: owner.name,
    });
    if (metadata.followUpAt) {
      await tx.insert(enquiryCallTasksTable).values({
        leadId: row.id, scheduledAt: new Date(metadata.followUpAt),
        callType: `${input.serviceName} follow-up`, assignedTo: assignee.name,
        createdByRole: "staff", createdById: owner.id,
      });
    }
    return { status: 201, body: { id: row.id } };
  });
  res.status(result.status).json(result.status === 409 ? result.body : CreateStaffEnquiryResponse.parse(result.body));
});

// Excel import for branch staff: rows land in the staff member's own branch
// and are assigned to them, because staff only see their own enquiries.
router.post("/staff/leads/import", async (req, res) => {
  const owner = await enquiryOwner(req, res);
  if (!owner) return;
  const parsed = parseEnquiryImportRows(req.body?.rows);
  if ("fatal" in parsed) {
    res.status(400).json({ error: parsed.fatal });
    return;
  }
  let inserted = 0;
  let updated = 0;
  if (parsed.values.length > 0) {
    const dedupedByPhone = new Map<string, (typeof parsed.values)[number]>();
    for (const row of parsed.values) {
      dedupedByPhone.set(last10PhoneDigits(row.phone), row);
    }
    const uniqueRows = [...dedupedByPhone.values()];
    const phoneKeys = [...dedupedByPhone.keys()];

    const existingRes = await pool.query<{ id: number; phoneKey: string }>(
      `SELECT id, RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) AS "phoneKey"
         FROM leads
        WHERE gym_id = $1
          AND RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) = ANY($2::text[])`,
      [owner.gymId, phoneKeys],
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

    if (toInsert.length > 0) {
      inserted = await db.transaction(async (tx) => {
        const [branch] = await tx.select({ city: gymsTable.city }).from(gymsTable).where(eq(gymsTable.id, owner.gymId));
        let count = 0;
        for (let i = 0; i < toInsert.length; i += 500) {
          const batch = toInsert.slice(i, i + 500);
          const rows = await tx.insert(leadsTable).values(batch.map((row) => ({
            name: row.name,
            phone: row.phone,
            email: row.email,
            city: row.city || (branch?.city ?? ""),
            message: row.message,
            source: row.source,
            gymId: owner.gymId,
            gymName: owner.gymName,
            kind: "general",
            status: row.status,
            ...(row.createdAt ? { createdAt: row.createdAt } : {}),
            assignedTo: owner.name,
            assignedStaffId: owner.id,
            assignedAt: new Date(),
          }))).returning({ id: leadsTable.id });
          for (const row of rows) {
            await insertLeadAssignmentEvent(tx, {
              leadId: row.id, eventType: "assigned",
              toAssigneeType: "staff", toAssigneeId: owner.id, toAssigneeName: owner.name,
              actorType: "staff", actorId: owner.id, actorName: owner.name,
            });
          }
          count += rows.length;
        }
        return count;
      });
    }
  }
  req.log?.info({ inserted, updated, failed: parsed.errors.length, gymId: owner.gymId }, "staff lead excel import");
  res.json({ inserted, updated, failed: parsed.errors.length, errors: parsed.errors.slice(0, 50) });
});

export default router;
