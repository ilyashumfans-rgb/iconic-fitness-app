import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import { eq } from "drizzle-orm";
import { db, gymsTable, partnersTable, pool, staffTable } from "@workspace/db";
import {
  expandLegacyStaffPermissions,
  hasStaffPermission,
  STAFF_PERMISSIONS,
} from "../lib/staffAuth";
import assessmentRouter from "./assessment";
import clientRenewalsRouter from "./clientRenewals";
import clientsRouter from "./clients";
import { createNetworkCoachRouter } from "./networkCoach";
import memberDirectoryRouter from "./memberDirectory";
import memberJourneyRouter from "./memberJourney";
import ptDashboardRouter from "./ptDashboard";
import staffMemberProfilesRouter from "./staffMemberProfiles";
import staffRouter from "./staff";
import enquiryCallTasksRouter from "./enquiryCallTasks";
import trainerWorkspaceRouter from "./trainerWorkspace";
import { HRMS_PERMISSION_KEYS } from "../lib/accessCatalog";

const directApiCoverage = [
  "partner.onboard",
  "partner.view",
  "partner.document_upload",
  "partner.assign_login",
  "gym.manage",
  "blog.manage",
  "crm.billing",
  "enquiry.manage",
  "clients.manage",
  "client_renewals.manage",
  "member.personal_info.edit",
  "pt.manage",
  "online_coach.manage", // Covered by managedCoachProfiles.test.ts.
  "journey.view",
  "journey.manage",
  // Page switches enforced by the /staff access gate; covered by staffAccessCatalog.test.ts.
  "staff.dashboard",
  "tickets.manage",
  "sales.dashboard",
  "sales.target", // Target data is nulled in GET /staff/dashboard/sales when off.
  "trainer.dashboard",
  "new_joiners.manage",
  "enquiry_calls.manage",
  "finance.approvals", // Page switch enforced by the /staff access gate.
  ...HRMS_PERMISSION_KEYS,
] as const;

test("staff permission switches enforce direct API access without widening staff scope", async () => {
  assert.deepEqual([...directApiCoverage].sort(), [...STAFF_PERMISSIONS].sort(),
    "every current staff permission must have a direct API denial/allow test");
  assert.deepEqual(
    expandLegacyStaffPermissions(["lead.manage"]),
    ["crm.billing", "enquiry.manage", "enquiry_calls.manage", "clients.manage", "client_renewals.manage", "new_joiners.manage"],
    "legacy CRM grants must expand to the same CRM areas in admin controls",
  );
  for (const permission of ["crm.billing", "enquiry.manage", "enquiry_calls.manage", "clients.manage", "client_renewals.manage", "new_joiners.manage"]) {
    assert.equal(hasStaffPermission(["lead.manage"], permission), true,
      "legacy CRM grants must keep the access they already had");
  }
  const tag = randomUUID();
  const [gym] = await db.select({ id: gymsTable.id }).from(gymsTable).limit(1);
  assert.ok(gym, "Development fixture needs an existing gym");

  const [staff] = await db.insert(staffTable).values({
    name: `Permission route test ${tag}`,
    email: `permission-route-${tag}@example.invalid`,
    passwordHash: "test-login-disabled",
    staffCategory: "maintenance",
    gymId: gym.id,
    journeyGymIds: [gym.id],
    journeyRole: "corporate",
    permissions: [],
  }).returning({ id: staffTable.id });
  const [partner] = await db.insert(partnersTable).values({
    name: `Permission route partner ${tag}`,
    email: `permission-partner-${tag}@example.invalid`,
    phone: `9${tag.replace(/\D/g, "").slice(0, 9).padEnd(9, "0")}`,
    passwordHash: "test-login-disabled",
    city: "Test city",
  }).returning({ id: partnersTable.id });

  const linkedTrainerId = `permission-route-${tag}`;
  await db.update(staffTable)
    .set({ yoactivStaffId: linkedTrainerId })
    .where(eq(staffTable.id, staff.id));

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = {
      staffId: staff.id,
      staffEmail: `permission-route-${tag}@example.invalid`,
    } as typeof req.session;
    next();
  });
  app.use(staffRouter);
  app.use(clientRenewalsRouter);
  app.use(clientsRouter);
  app.use(enquiryCallTasksRouter);
  app.use(memberDirectoryRouter);
  app.use(staffMemberProfilesRouter);
  app.use(assessmentRouter);
  app.use(trainerWorkspaceRouter);
  app.use(ptDashboardRouter);
  app.use(createNetworkCoachRouter({
    roster: (async (gymId: number) => gymId === gym.id
      ? [{ id: linkedTrainerId, name: "Permission Test Trainer", staffId: staff.id }]
      : []) as never,
  }));
  app.use(memberJourneyRouter);

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const call = async (path: string, method = "GET", body?: unknown) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let responseBody: any = text;
    try { responseBody = text ? JSON.parse(text) : null; } catch {}
    return { status: response.status, body: responseBody };
  };
  const gate = async (
    permission: string,
    path: string,
    method = "GET",
    body?: unknown,
    expectedAllowedStatus = 200,
    expectedDeniedMessage?: string,
  ) => {
    await db.update(staffTable).set({ permissions: [] }).where(eq(staffTable.id, staff.id));
    const denied = await call(path, method, body);
    assert.equal(denied.status, 403, `${permission} must deny ${method} ${path} when disabled`);
    if (expectedDeniedMessage) {
      assert.match(denied.body.error, new RegExp(expectedDeniedMessage));
    } else {
      assert.equal(denied.body.required, permission);
    }

    await db.update(staffTable).set({ permissions: [permission] }).where(eq(staffTable.id, staff.id));
    const allowed = await call(path, method, body);
    assert.equal(allowed.status, expectedAllowedStatus, `${permission} must permit ${method} ${path}`);
    return allowed;
  };

  let userId: number | null = null;
  try {
    await gate("partner.view", "/staff/partners");
    await gate("partner.onboard", "/staff/amenities");
    await gate("partner.document_upload", `/staff/partners/${partner.id}/documents`);
    await gate(
      "partner.assign_login",
      `/staff/partners/${partner.id}/reset-password`,
      "POST",
      { password: "temporary-test-password" },
    );
    await gate("gym.manage", "/staff/gyms");
    await gate("blog.manage", "/staff/blogs");
    await gate("enquiry.manage", "/staff/leads");
    await gate(
      "enquiry_calls.manage",
      "/enquiry-call-tasks/staff",
      "GET",
      undefined,
      200,
      "Enquiry call access",
    );
    await gate("crm.billing", "/staff/member-bills");
    await gate("clients.manage", "/staff/yoactiv/branches");
    await gate("client_renewals.manage", "/staff/client-renewals/not-a-branch/plans", "GET", undefined, 400);

    await db.update(staffTable).set({ permissions: ["crm.billing"] }).where(eq(staffTable.id, staff.id));
    const billingCannotReadEnquiries = await call("/staff/leads");
    assert.equal(billingCannotReadEnquiries.status, 403,
      "CRM billing access must not grant enquiry access");
    await db.update(staffTable).set({ permissions: ["enquiry.manage"] }).where(eq(staffTable.id, staff.id));
    const enquiriesCannotReadBills = await call("/staff/member-bills");
    assert.equal(enquiriesCannotReadBills.status, 403,
      "enquiry access must not grant CRM billing access");

    await db.update(staffTable).set({ permissions: ["lead.manage"] }).where(eq(staffTable.id, staff.id));
    assert.equal((await call("/staff/member-bills")).status, 200,
      "existing broad CRM grants must retain billing access");
    assert.equal((await call("/staff/leads")).status, 200,
      "existing broad CRM grants must retain enquiry access");
    await gate("pt.manage", "/staff/assessments");
    await gate("pt.manage", "/staff/pt/requests");

    const networkCoach = await gate("pt.manage", "/staff/network-coach/me");
    assert.equal(networkCoach.body.gymId, gym.id);
    await db.update(staffTable)
      .set({ yoactivStaffId: `${linkedTrainerId}-wrong` })
      .where(eq(staffTable.id, staff.id));
    const unlinkedTrainer = await call("/staff/network-coach/me");
    assert.equal(unlinkedTrainer.status, 403, "PT permission must not bypass the verified roster link");
    await db.update(staffTable)
      .set({ yoactivStaffId: linkedTrainerId })
      .where(eq(staffTable.id, staff.id));

    const journeyViewer = await gate(
      "journey.view",
      "/staff/member-journey/options",
      "GET",
      undefined,
      200,
      "Journey permission required",
    );
    assert.ok(journeyViewer.body.gyms.every((row: { id: number }) => row.id === gym.id),
      "journey reads must stay within assigned branches");
    assert.equal(journeyViewer.body.canManage, false, "corporate journey viewers stay read-only");
    const corporateManager = await gate(
      "journey.manage",
      "/staff/member-journey/options",
      "GET",
      undefined,
      200,
      "Journey permission required",
    );
    assert.equal(corporateManager.body.canManage, false,
      "the manage right does not override the corporate role's read-only boundary");

    const tagSafe = tag.replace(/-/g, "");
    const insertedUser = await pool.query(
      `INSERT INTO users
        (clerk_user_id, email, name, mobile, gender, avatar_url, city, member_code)
       VALUES ($1, $2, $3, $4, 'other', '', 'Test city', $1) RETURNING id`,
      [`permission-route-${tagSafe}`, `permission-member-${tagSafe}@example.invalid`, "Permission Test Member", "9000000000"],
    );
    userId = Number(insertedUser.rows[0].id);
    await pool.query(
      `INSERT INTO member_journeys (user_id, gym_id, trainer_id, health_history)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [userId, gym.id, staff.id, JSON.stringify({ conditions: ["test-only"] })],
    );

    await db.update(staffTable)
      .set({ permissions: ["journey.manage"], journeyRole: "trainer" })
      .where(eq(staffTable.id, staff.id));
    const journeyManagerOptions = await call("/staff/member-journey/options");
    assert.equal(journeyManagerOptions.status, 200);
    assert.equal(journeyManagerOptions.body.canManage, true);
    assert.ok(journeyManagerOptions.body.gyms.every((row: { id: number }) => row.id === gym.id),
      "journey managers must remain branch-scoped");

    const outsideBranch = await call("/staff/member-journey/enroll", "POST", { userId, gymId: gym.id + 1_000_000_000 });
    assert.equal(outsideBranch.status, 403, "journey.manage must not grant access to another branch");

    const clinicalJourney = await call(`/staff/member-journey/${userId}`);
    assert.equal(clinicalJourney.status, 200);
    assert.equal(clinicalJourney.body.canReviewHealth, true);
    assert.deepEqual(clinicalJourney.body.healthHistory, { conditions: ["test-only"] });

    await db.update(staffTable)
      .set({ journeyRole: "corporate" })
      .where(eq(staffTable.id, staff.id));
    const corporateJourney = await call(`/staff/member-journey/${userId}`);
    assert.equal(corporateJourney.status, 200);
    assert.equal(corporateJourney.body.canManage, false);
    assert.equal(corporateJourney.body.canReviewHealth, false);
    assert.equal("healthHistory" in corporateJourney.body, false,
      "journey.manage must not grant clinical access to a corporate role");
    const corporateWrite = await call("/staff/member-journey/enroll", "POST", { userId, gymId: gym.id });
    assert.equal(corporateWrite.status, 403, "corporate journey roles remain read-only");
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()),
    );
    if (userId !== null) {
      await pool.query("DELETE FROM member_journey_events WHERE user_id=$1", [userId]);
      await pool.query("DELETE FROM member_journey_charts WHERE user_id=$1", [userId]);
      await pool.query("DELETE FROM member_journey_followups WHERE user_id=$1", [userId]);
      await pool.query("DELETE FROM member_journeys WHERE user_id=$1", [userId]);
      await pool.query("DELETE FROM users WHERE id=$1", [userId]);
    }
    await db.delete(partnersTable).where(eq(partnersTable.id, partner.id));
    await db.delete(staffTable).where(eq(staffTable.id, staff.id));
  }
});
