import { randomUUID } from "node:crypto";
import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import {
  db,
  leadAssignmentEventsTable,
  leadsTable,
  notificationsTable,
  partnersTable,
  partnerStaffTable,
  staffTable,
} from "@workspace/db";

import { resolveLegacyLeadAssigneeId } from "./leadAssignmentIdentity";

type LeadPatch = Partial<typeof leadsTable.$inferInsert>;
type AssignmentActor = {
  type: string;
  id?: number | null;
  name?: string;
};

export async function insertLeadAssignmentEvent(
  tx: { insert: (table: any) => any },
  event: typeof leadAssignmentEventsTable.$inferInsert,
): Promise<void> {
  await tx.insert(leadAssignmentEventsTable).values(event);
}

export class LeadAssignmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LeadAssignmentError";
  }
}

/**
 * Update a lead while holding its row lock, then notify a newly assigned active
 * staff account. Keeping the transition and comparison in one transaction
 * prevents concurrent saves of the same assignee from creating duplicate
 * notifications.
 */
export async function updateLeadAndNotifyAssignment(
  leadId: number,
  patch: LeadPatch,
  scope?: SQL,
  onNotificationError?: (error: unknown) => void,
  actor: AssignmentActor = { type: "system" },
) {
  const result = await db.transaction(async (tx) => {
    const where = scope
      ? and(eq(leadsTable.id, leadId), scope)
      : eq(leadsTable.id, leadId);
    const [previous] = await tx
      .select()
      .from(leadsTable)
      .where(where)
      .for("update");
    if (!previous) return null;

    let recipientId: number | null = null;
    let assignmentEvent:
      | Omit<typeof leadAssignmentEventsTable.$inferInsert, "leadId">
      | undefined;
    const updatePatch: LeadPatch = { ...patch };
    const hasStaffId = Object.hasOwn(patch, "assignedStaffId");
    const hasLegacyAssignee = typeof patch.assignedTo === "string";
    if (hasStaffId || hasLegacyAssignee) {
      const requested = hasStaffId
        ? patch.assignedStaffId
        : (patch.assignedTo as string).trim();
      if (requested === undefined) {
        throw new LeadAssignmentError("Invalid employee assignment.");
      }
      const staff = await tx
        .select({
          id: staffTable.id,
          name: staffTable.name,
          email: staffTable.email,
          isActive: staffTable.isActive,
        })
        .from(staffTable);
      const previousIdentity =
        previous.assignedStaffId ??
        (previous.partnerEnquiry == null
          ? resolveLegacyLeadAssigneeId(previous.assignedTo, staff)
          : null);
      const previouslyAssigned =
        previous.assignedStaffId !== null || previous.assignedTo.trim() !== "";
      if (requested === null || requested === "") {
        if (actor.type === "staff" && previouslyAssigned) {
          throw new LeadAssignmentError(
            "This lead is already assigned. Ask an administrator to change its owner.",
          );
        }
        updatePatch.assignedStaffId = null;
        updatePatch.assignedTo = "";
        updatePatch.assignedAt = null;
        if (previous.assignedStaffId !== null || previous.assignedTo.trim()) {
          const previousPartnerAssignee = previous.partnerEnquiry?.assignee;
          const partnerStaffMatch =
            typeof previousPartnerAssignee === "string"
              ? /^staff:([1-9]\d*)$/.exec(previousPartnerAssignee)
              : null;
          const previousType =
            previousPartnerAssignee === "owner"
              ? "partner"
              : partnerStaffMatch
                ? "partner_staff"
                : "central_staff";
          assignmentEvent = {
            eventType: "unassigned",
            fromAssigneeType: previousType,
            fromAssigneeId:
              previousType === "partner"
                ? null
                : partnerStaffMatch
                  ? Number(partnerStaffMatch[1])
                  : previous.assignedStaffId,
            fromAssigneeName: previous.assignedTo,
            toAssigneeType: null,
            toAssigneeId: null,
            toAssigneeName: null,
            actorType: actor.type,
            actorId: actor.id ?? null,
            actorName: actor.name ?? "",
          };
        }
      } else {
        let assignee:
          | (typeof staff)[number]
          | undefined;
        if (typeof requested === "number") {
          assignee = staff.find(
            (person) => person.id === requested && person.isActive,
          );
          if (!assignee) {
            throw new LeadAssignmentError(
              "Selected employee is unavailable. Choose an active employee.",
            );
          }
        } else {
          const normalized = requested.toLocaleLowerCase();
          const matches = staff.filter(
            (person) =>
              person.isActive &&
              (person.name.trim().toLocaleLowerCase() === normalized ||
                person.email.trim().toLocaleLowerCase() === normalized),
          );
          if (matches.length === 1) {
            assignee = matches[0];
          } else if (
            previous.assignedStaffId === null &&
            previous.assignedTo.trim().toLocaleLowerCase() === normalized
          ) {
            // Keep an unchanged legacy value visible without guessing which
            // same-name account it belongs to.
            updatePatch.assignedStaffId = null;
            updatePatch.assignedTo = requested;
          } else if (matches.length > 1) {
            throw new LeadAssignmentError(
              "More than one active employee has that name. Select the employee by account.",
            );
          } else {
            throw new LeadAssignmentError(
              "Employee not found. Select an active employee account.",
            );
          }
        }

        if (assignee) {
          if (
            actor.type === "staff" &&
            ((previouslyAssigned && previousIdentity !== actor.id) ||
              assignee.id !== actor.id)
          ) {
            throw new LeadAssignmentError(
              "This lead is already assigned. Ask an administrator to change its owner.",
            );
          }
          updatePatch.assignedStaffId = assignee.id;
          updatePatch.assignedTo = assignee.name;
          if (previousIdentity !== assignee.id) {
            updatePatch.assignedAt = new Date();
            recipientId = assignee.id;
            const previousPartnerAssignee = previous.partnerEnquiry?.assignee;
            const partnerStaffMatch =
              typeof previousPartnerAssignee === "string"
                ? /^staff:([1-9]\d*)$/.exec(previousPartnerAssignee)
                : null;
            const hadPreviousAssignment =
              previous.assignedStaffId !== null || previous.assignedTo.trim();
            assignmentEvent = {
              eventType: hadPreviousAssignment ? "reassigned" : "assigned",
              fromAssigneeType: hadPreviousAssignment
                ? previousPartnerAssignee === "owner"
                  ? "partner"
                  : partnerStaffMatch
                    ? "partner_staff"
                    : "central_staff"
                : null,
              fromAssigneeId: hadPreviousAssignment
                ? previousPartnerAssignee === "owner"
                  ? null
                  : partnerStaffMatch
                    ? Number(partnerStaffMatch[1])
                    : previous.assignedStaffId
                : null,
              fromAssigneeName: hadPreviousAssignment
                ? previous.assignedTo
                : null,
              toAssigneeType: "central_staff",
              toAssigneeId: assignee.id,
              toAssigneeName: assignee.name,
              actorType: actor.type,
              actorId: actor.id ?? null,
              actorName: actor.name ?? "",
            };
          }
        }
      }
    }

    const [updated] = await tx
      .update(leadsTable)
      .set(updatePatch)
      .where(eq(leadsTable.id, leadId))
      .returning();
    if (updated && assignmentEvent) {
      await insertLeadAssignmentEvent(tx, { leadId, ...assignmentEvent });
    }
    return updated
      ? {
          row: updated,
          recipientId,
        }
      : null;
  });

  if (result && result.recipientId !== null) {
    try {
      await insertAssignmentNotification(leadId, result.recipientId);
    } catch (error) {
      onNotificationError?.(error);
    }
  }

  return result?.row ?? null;
}

export async function insertAssignmentNotification(
  leadId: number,
  recipientId: number,
): Promise<void> {
  await db.insert(notificationsTable).values({
    recipientType: "staff",
    recipientId,
    title: "New lead assigned to you",
    body: "A lead was assigned to you. Open your leads to review it.",
    link: `/staff/leads?leadId=${leadId}`,
    batchId: randomUUID(),
  });
}

export async function notifyLeadAssignedOnCreation(
  leadId: number,
  staffId: number,
): Promise<void> {
  const [recipient] = await db
    .select({ id: staffTable.id })
    .from(staffTable)
    .where(
      and(
        eq(staffTable.id, staffId),
        eq(staffTable.isActive, true),
      ),
    );
  if (recipient) await insertAssignmentNotification(leadId, recipient.id);
}

export async function notifyPartnerLeadAssignedOnCreation(
  leadId: number,
  recipientType: "partner" | "partner_staff",
  recipientId: number,
): Promise<void> {
  await db.insert(notificationsTable).values({
    recipientType,
    recipientId,
    title: "New lead assigned to you",
    body: "A lead was assigned to you. Open your leads to review it.",
    link: "/partner/leads",
    batchId: randomUUID(),
  });
}

/**
 * Transfer a partner lead to its owner or an active teammate. Locking the lead
 * makes repeated and concurrent saves idempotent; the assignment and its
 * notification commit together.
 */
export async function transferPartnerLeadAssignment(
  leadId: number,
  partnerId: number,
  gymIds: number[],
  assignee: string,
  actor: AssignmentActor = { type: "partner", id: partnerId },
): Promise<
  | { kind: "updated"; row: typeof leadsTable.$inferSelect }
  | { kind: "not_found" }
  | { kind: "assignee_unavailable" }
> {
  if (gymIds.length === 0) return { kind: "not_found" };

  return db.transaction(async (tx) => {
    const [lead] = await tx
      .select()
      .from(leadsTable)
      .where(
        and(
          eq(leadsTable.id, leadId),
          inArray(leadsTable.gymId, gymIds),
        ),
      )
      .for("update");
    if (!lead) return { kind: "not_found" };

    let recipientType: "partner" | "partner_staff";
    let recipientId: number;
    let assignedTo: string;

    if (assignee === "owner") {
      const [owner] = await tx
        .select({ id: partnersTable.id, name: partnersTable.name })
        .from(partnersTable)
        .where(eq(partnersTable.id, partnerId));
      if (!owner) return { kind: "assignee_unavailable" };
      recipientType = "partner";
      recipientId = owner.id;
      assignedTo = owner.name;
    } else {
      const match = /^staff:([1-9]\d*)$/.exec(assignee);
      const staffId = match ? Number(match[1]) : NaN;
      if (!Number.isSafeInteger(staffId)) {
        return { kind: "assignee_unavailable" };
      }
      const [staff] = await tx
        .select({
          id: partnerStaffTable.id,
          name: partnerStaffTable.name,
        })
        .from(partnerStaffTable)
        .where(
          and(
            eq(partnerStaffTable.id, staffId),
            eq(partnerStaffTable.partnerId, partnerId),
            eq(partnerStaffTable.isActive, true),
          ),
        );
      if (!staff) return { kind: "assignee_unavailable" };
      recipientType = "partner_staff";
      recipientId = staff.id;
      assignedTo = staff.name;
    }

    const sameAssignee =
      lead.partnerEnquiry?.assignee === assignee ||
      (!lead.partnerEnquiry?.assignee &&
        lead.assignedTo.trim().toLocaleLowerCase() ===
          assignedTo.trim().toLocaleLowerCase());
    const [updated] = await tx
      .update(leadsTable)
      .set({
        assignedTo,
        assignedAt: sameAssignee ? lead.assignedAt : new Date(),
        partnerEnquiry: {
          ...(lead.partnerEnquiry ?? {}),
          assignee,
        } as NonNullable<typeof leadsTable.$inferInsert.partnerEnquiry>,
        updatedAt: new Date(),
      })
      .where(eq(leadsTable.id, leadId))
      .returning();

    if (updated && !sameAssignee) {
      const previousAssignment = lead.partnerEnquiry?.assignee;
      const previousStaffMatch =
        typeof previousAssignment === "string"
          ? /^staff:([1-9]\d*)$/.exec(previousAssignment)
          : null;
      const hadPreviousAssignment =
        lead.assignedStaffId !== null || lead.assignedTo.trim() !== "";
      await insertLeadAssignmentEvent(tx, {
        leadId,
        eventType: hadPreviousAssignment ? "reassigned" : "assigned",
        fromAssigneeType: hadPreviousAssignment
          ? previousAssignment === "owner"
            ? "partner"
            : previousStaffMatch
              ? "partner_staff"
              : "central_staff"
          : null,
        fromAssigneeId: hadPreviousAssignment
          ? previousAssignment === "owner"
            ? partnerId
            : previousStaffMatch
              ? Number(previousStaffMatch[1])
              : lead.assignedStaffId
          : null,
        fromAssigneeName: hadPreviousAssignment ? lead.assignedTo : null,
        toAssigneeType: recipientType,
        toAssigneeId: recipientId,
        toAssigneeName: assignedTo,
        actorType: actor.type,
        actorId: actor.id ?? null,
        actorName: actor.name ?? "",
      });
      await tx.insert(notificationsTable).values({
        recipientType,
        recipientId,
        title: "New lead assigned to you",
        body: "A lead was assigned to you. Open your leads to review it.",
        link: "/partner/leads",
        batchId: randomUUID(),
      });
    }

    return updated ? { kind: "updated", row: updated } : { kind: "not_found" };
  });
}

export function staffLeadAssignmentCondition(staff: {
  name: string;
  email: string;
}): SQL {
  return or(
    eq(leadsTable.assignedTo, staff.name),
    eq(leadsTable.assignedTo, staff.email),
  )!;
}
