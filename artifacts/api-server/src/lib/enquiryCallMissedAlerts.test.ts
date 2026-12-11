import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  enquiryCallTasksTable,
  gymsTable,
  leadsTable,
  notificationsTable,
  pool,
  staffTable,
} from "@workspace/db";
import { ensureMissedEnquiryCallAlerts } from "./enquiryCallMissedAlerts";

const skip = !process.env.DATABASE_URL || process.env.NODE_ENV === "production";
const tag = randomUUID();
const staffIds: number[] = [];
const leadIds: number[] = [];
const taskIds: number[] = [];
const batchIds: string[] = [];

after(async () => {
  if (skip) return;
  if (batchIds.length) {
    await db.delete(notificationsTable).where(inArray(notificationsTable.batchId, batchIds));
  }
  if (taskIds.length) {
    await db.delete(enquiryCallTasksTable).where(inArray(enquiryCallTasksTable.id, taskIds));
  }
  if (leadIds.length) {
    await db.delete(leadsTable).where(inArray(leadsTable.id, leadIds));
  }
  if (staffIds.length) {
    await db.delete(staffTable).where(inArray(staffTable.id, staffIds));
  }
  await pool.end();
});

test("missed-call alerts are branch-scoped and deduplicated across concurrent feed polls", { skip }, async () => {
  const [gym] = await db
    .select({ id: gymsTable.id })
    .from(gymsTable)
    .limit(1);
  assert.ok(gym, "Development fixture needs an existing gym");

  const [salesOne] = await db.insert(staffTable).values({
    name: "Missed Call Sales One",
    email: `missed-sales-one-${tag}@example.invalid`,
    passwordHash: "disabled",
    gymId: gym.id,
    staffCategory: "sales_experts",
  }).returning({ id: staffTable.id });
  const [salesTwo] = await db.insert(staffTable).values({
    name: "Missed Call Sales Two",
    email: `missed-sales-two-${tag}@example.invalid`,
    passwordHash: "disabled",
    gymId: gym.id,
    staffCategory: "sales_experts",
  }).returning({ id: staffTable.id });
  const [nonSales] = await db.insert(staffTable).values({
    name: "Missed Call Non Sales",
    email: `missed-non-sales-${tag}@example.invalid`,
    passwordHash: "disabled",
    gymId: gym.id,
    staffCategory: "general_trainer",
  }).returning({ id: staffTable.id });
  staffIds.push(salesOne!.id, salesTwo!.id, nonSales!.id);

  const [lead] = await db.insert(leadsTable).values({
    name: "Missed Call Test Lead",
    phone: "0000000000",
    gymId: gym.id,
    gymName: "Missed Call Test Branch",
    status: "new",
  }).returning({ id: leadsTable.id });
  leadIds.push(lead!.id);

  const [task] = await db.insert(enquiryCallTasksTable).values({
    leadId: lead!.id,
    scheduledAt: new Date(Date.now() + 60_000),
    callType: "Welcome Call",
    createdByRole: "admin",
  }).returning({ id: enquiryCallTasksTable.id });
  taskIds.push(task!.id);
  const batchId = `enquiry-call-missed:${task!.id}`;
  batchIds.push(batchId);

  const now = new Date();
  await ensureMissedEnquiryCallAlerts(now);
  const beforeDue = await db
    .select({ id: notificationsTable.id })
    .from(notificationsTable)
    .where(eq(notificationsTable.batchId, batchId));
  assert.equal(beforeDue.length, 0, "Future calls must not create missed alerts");

  await db.update(enquiryCallTasksTable).set({
    scheduledAt: new Date(now.getTime() - 60_000),
  }).where(eq(enquiryCallTasksTable.id, task!.id));

  await Promise.all([
    ensureMissedEnquiryCallAlerts(now),
    ensureMissedEnquiryCallAlerts(now),
  ]);
  const alerts = await db
    .select()
    .from(notificationsTable)
    .where(
      and(
        eq(notificationsTable.recipientType, "staff"),
        eq(notificationsTable.batchId, batchId),
      ),
    );
  assert.equal(alerts.length, 2, "Each eligible Sales staff member gets one alert");
  assert.deepEqual(
    alerts.map((alert) => alert.recipientId).sort((a, b) => a - b),
    [salesOne!.id, salesTwo!.id].sort((a, b) => a - b),
  );
  assert.ok(alerts.every((alert) =>
    alert.link.startsWith("/staff/enquiries?status=missed&from=2000-01-01&to="),
  ));

  await ensureMissedEnquiryCallAlerts(now);
  const repeated = await db
    .select({ id: notificationsTable.id })
    .from(notificationsTable)
    .where(eq(notificationsTable.batchId, batchId));
  assert.equal(repeated.length, 2, "Repeated polling must not create duplicate alerts");
});
