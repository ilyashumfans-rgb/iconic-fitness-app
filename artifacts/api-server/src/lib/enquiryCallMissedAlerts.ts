import { and, asc, eq, lte, notExists, sql } from "drizzle-orm";
import {
  db,
  enquiryCallTasksTable,
  leadsTable,
  notificationsTable,
  staffTable,
} from "@workspace/db";

const ALERT_TITLE = "Missed enquiry call";
const ALERT_LINK_PREFIX = "/staff/enquiries?status=missed&from=2000-01-01&to=";

function istDayLabel(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function alertBody(name: string, callType: string, scheduledAt: Date): string {
  const scheduledLabel = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(scheduledAt);
  return `${name}'s ${callType.toLowerCase()} was scheduled for ${scheduledLabel} and has not been logged.`;
}

/**
 * Create one staff notification per eligible Sales employee for each overdue
 * scheduled call. The stable batch ID and per-call advisory lock make repeated
 * feed polling (including concurrent API processes) safe.
 */
export async function ensureMissedEnquiryCallAlerts(now = new Date()): Promise<void> {
  const alreadyAlertedTask = db
    .select({ id: notificationsTable.id })
    .from(notificationsTable)
    .where(
      and(
        eq(notificationsTable.recipientType, "staff"),
        eq(
          notificationsTable.batchId,
          sql`'enquiry-call-missed:' || ${enquiryCallTasksTable.id}`,
        ),
      ),
    );
  const missedTasks = await db
    .select({ id: enquiryCallTasksTable.id })
    .from(enquiryCallTasksTable)
    .where(
      and(
        eq(enquiryCallTasksTable.status, "scheduled"),
        lte(enquiryCallTasksTable.scheduledAt, now),
        notExists(alreadyAlertedTask),
      ),
    )
    .orderBy(asc(enquiryCallTasksTable.scheduledAt))
    .limit(500);

  for (const task of missedTasks) {
    await db.transaction(async (tx) => {
      const batchId = `enquiry-call-missed:${task.id}`;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${batchId}))`);

      const [current] = await tx
        .select({
          id: enquiryCallTasksTable.id,
          scheduledAt: enquiryCallTasksTable.scheduledAt,
          callType: enquiryCallTasksTable.callType,
          status: enquiryCallTasksTable.status,
          leadName: leadsTable.name,
          gymId: leadsTable.gymId,
        })
        .from(enquiryCallTasksTable)
        .innerJoin(leadsTable, eq(enquiryCallTasksTable.leadId, leadsTable.id))
        .where(eq(enquiryCallTasksTable.id, task.id))
        .limit(1);
      if (
        !current ||
        current.status !== "scheduled" ||
        current.scheduledAt.getTime() > now.getTime() ||
        current.gymId === null
      ) {
        return;
      }

      const salesStaff = await tx
        .select({ id: staffTable.id })
        .from(staffTable)
        .where(
          and(
            eq(staffTable.isActive, true),
            eq(staffTable.staffCategory, "sales_experts"),
            eq(staffTable.gymId, current.gymId),
          ),
        );
      if (!salesStaff.length) return;

      const existing = await tx
        .select({ recipientId: notificationsTable.recipientId })
        .from(notificationsTable)
        .where(
          and(
            eq(notificationsTable.recipientType, "staff"),
            eq(notificationsTable.batchId, batchId),
          ),
        );
      const existingRecipients = new Set(existing.map((row) => row.recipientId));
      const recipients = salesStaff.filter((staff) => !existingRecipients.has(staff.id));
      if (!recipients.length) return;

      await tx.insert(notificationsTable).values(
        recipients.map((staff) => ({
          recipientType: "staff",
          recipientId: staff.id,
          title: ALERT_TITLE,
          body: alertBody(current.leadName, current.callType, current.scheduledAt),
          link: `${ALERT_LINK_PREFIX}${istDayLabel(now)}`,
          batchId,
        })),
      );
    });
  }
}
