import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import { eq } from "drizzle-orm";
import { db, gymsTable, pool, staffLeaveRequestsTable, staffTable } from "@workspace/db";
import hrmsRouter from "./hrms";

test("HRMS enforces branch-scoped permissions and the complete hiring approval sequence", async () => {
  const tag = randomUUID().replaceAll("-", "");
  const [gym] = await db.select({ id: gymsTable.id }).from(gymsTable).limit(1);
  assert.ok(gym, "HRMS tests need an existing branch");
  const email = `hrms-${tag}@example.invalid`;
  const [staff] = await db.insert(staffTable).values({
    name: `HRMS Test ${tag}`,
    email,
    passwordHash: "test-login-disabled",
    whatsappMobile: "919876543210",
    staffCategory: "maintenance",
    gymId: gym.id,
    permissions: [],
  }).returning({ id: staffTable.id });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = { staffId: staff.id, staffEmail: email } as typeof req.session;
    next();
  });
  app.use(hrmsRouter);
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
  const grant = async (...permissions: string[]) => {
    await db.update(staffTable).set({ permissions }).where(eq(staffTable.id, staff.id));
  };
  const records: number[] = [];
  const candidates: number[] = [];
  let leaveId: number | null = null;
  let selfServiceId: number | null = null;
  try {
    assert.equal((await call("/hrms/dashboard")).status, 403);
    await grant("hr.dashboard");
    const dashboard = await call("/hrms/dashboard");
    assert.equal(dashboard.status, 200);
    assert.deepEqual(dashboard.body.branches.map((branch: { id: number }) => branch.id), [gym.id]);

    await grant("hr.employees.view");
    const employees = await call("/hrms/employees");
    assert.equal(employees.status, 200);
    assert.ok(employees.body.some((employee: { staffId: number }) => employee.staffId === staff.id));
    await grant("hr.employees.manage");
    const profile = await call(`/hrms/employees/${staff.id}/profile`, "PUT", {
      department: "People",
      designation: "Test Associate",
      employmentType: "full_time",
      dateOfBirth: null,
      address: "Test address",
      emergencyContactName: "Test contact",
      emergencyContactPhone: "9000000000",
      joiningDate: "2026-12-01",
      probationEndDate: null,
      notes: "HR profile test",
    });
    assert.equal(profile.status, 200);
    const [unchangedIdentity] = await db.select({
      id: staffTable.id,
      email: staffTable.email,
      gymId: staffTable.gymId,
      employeeCode: staffTable.employeeCode,
    }).from(staffTable).where(eq(staffTable.id, staff.id));
    assert.equal(unchangedIdentity.email, email);
    assert.equal(unchangedIdentity.gymId, gym.id);

    await grant("hr.recruitment.manage");
    const added = await call("/hrms/candidates", "POST", {
      name: "Candidate For Test",
      email,
      phone: "9876543210",
      position: "Coach",
      source: "Test",
      expectedSalary: null,
      branchId: gym.id,
    });
    assert.equal(added.status, 201);
    const candidateId = added.body.id as number;
    candidates.push(candidateId);
    assert.equal(added.body.branchId, gym.id);

    await grant("hr.recruitment.view");
    const branchCandidates = await call("/hrms/candidates");
    assert.equal(branchCandidates.status, 200);
    assert.ok(branchCandidates.body.some((candidate: { id: number }) => candidate.id === candidateId));
    await db.update(staffTable).set({ gymId: null }).where(eq(staffTable.id, staff.id));
    const unassignedCandidates = await call("/hrms/candidates");
    assert.equal(unassignedCandidates.status, 200);
    assert.deepEqual(unassignedCandidates.body, [], "unassigned staff must never inherit global recruitment access");
    await db.update(staffTable).set({ gymId: gym.id }).where(eq(staffTable.id, staff.id));
    await grant("hr.recruitment.screen");
    assert.equal((await call(`/hrms/candidates/${candidateId}/decision`, "POST", {
      stage: "hr_screening", decision: "approved", note: "Passed screening", scheduledAt: null,
    })).status, 200);

    await grant("hr.recruitment.department");
    assert.equal((await call(`/hrms/candidates/${candidateId}/decision`, "POST", {
      stage: "department", decision: "approved", note: "Department approved",
      scheduledAt: "2026-12-10T10:00:00+05:30",
    })).status, 200);
    await grant("hr.recruitment.coo");
    assert.equal((await call(`/hrms/candidates/${candidateId}/decision`, "POST", {
      stage: "coo", decision: "approved", note: "COO recommended",
      scheduledAt: "2026-12-11T10:00:00+05:30",
    })).status, 200);
    await grant("hr.recruitment.md");
    const missingInterview = await call(`/hrms/candidates/${candidateId}/decision`, "POST", {
      stage: "md", decision: "selected", note: "Final MD selection", scheduledAt: null,
    });
    assert.equal(missingInterview.status, 400, "MD selection cannot bypass the required final interview");
    await grant("hr.offers.manage", "hr.salary.view", "hr.salary.manage");
    const unbudgetedOffer = await call(`/hrms/candidates/${candidateId}/offer`, "POST", { offeredSalary: 48000 });
    assert.equal(unbudgetedOffer.status, 400, "offer release remains blocked before CFO budget approval");
    await grant("hr.recruitment.md");
    const mdResult = await call(`/hrms/candidates/${candidateId}/decision`, "POST", {
      stage: "md", decision: "selected", note: "Final MD selection",
      scheduledAt: "2026-12-12T10:00:00+05:30",
    });
    assert.equal(mdResult.status, 200);
    assert.equal(mdResult.body.interviewLocation, "Corporate Office");
    await grant("hr.recruitment.budget", "hr.salary.view");
    assert.equal((await call(`/hrms/candidates/${candidateId}/decision`, "POST", {
      stage: "cfo_budget", decision: "approved", note: "Budget approved", scheduledAt: null,
    })).status, 200);
    await grant("hr.offers.manage", "hr.salary.view", "hr.salary.manage");
    const offer = await call(`/hrms/candidates/${candidateId}/offer`, "POST", { offeredSalary: 48000 });
    assert.equal(offer.status, 200);
    assert.equal(offer.body.stage, "offer_released");

    await grant("hr.onboarding.manage");
    const matches = await call(`/hrms/candidates/${candidateId}/onboarding-staff`);
    assert.equal(matches.status, 200);
    assert.ok(matches.body.some((match: { staffId: number }) => match.staffId === staff.id));
    const onboarded = await call(`/hrms/candidates/${candidateId}/onboard`, "POST", { staffId: staff.id });
    assert.equal(onboarded.status, 200);
    assert.equal(onboarded.body.stage, "onboarding");
    assert.equal(onboarded.body.linkedStaffId, staff.id);

    const managedModules = [
      "onboarding", "shifts", "payroll", "salary", "performance",
      "probation", "training", "grievance", "exit",
    ];
    for (const module of managedModules) {
      const viewPermission = `hr.${module}.view`;
      const managePermission = `hr.${module}.manage`;
      await grant(viewPermission);
      const read = await call(`/hrms/records?module=${module}`);
      assert.equal(read.status, 200, `${viewPermission} should allow reads`);
      await grant(managePermission);
      const created = await call("/hrms/records", "POST", {
        module,
        employeeId: staff.id,
        title: `${module} test record`,
        description: "Test record",
        status: "open",
        entryDate: null,
        amount: null,
        metadata: {},
      });
      assert.equal(created.status, 201, `${managePermission} should allow writes`);
      records.push(created.body.id);
    }

    await grant("hr.payroll.manage", "hr.salary.manage");
    const payroll = await call("/hrms/records", "POST", {
      module: "payroll", employeeId: staff.id, title: "Private payroll",
      description: "Must not expose amount", status: "open", entryDate: null,
      amount: 48000, metadata: { baseSalary: 48000 },
    });
    assert.equal(payroll.status, 201);
    assert.equal(payroll.body.amount, null, "salary managers without view access must not receive amounts");
    assert.equal("baseSalary" in payroll.body.metadata, false);
    records.push(payroll.body.id);
    await grant("hr.payroll.view");
    const payrollRead = await call("/hrms/records?module=payroll");
    assert.equal(payrollRead.status, 200);
    assert.ok(payrollRead.body.every((record: { amount: number | null }) => record.amount === null));

    const request = await call("/hrms/self-service", "POST", {
      title: "Update my details",
      description: "Please review my contact information.",
    });
    assert.equal(request.status, 201);
    selfServiceId = request.body.id;
    await grant("hr.self_service.view");
    assert.equal((await call("/hrms/records?module=self_service")).status, 200);
    await grant("hr.self_service.manage");
    const reviewedRequest = await call(`/hrms/records/${selfServiceId}`, "PATCH", {
      title: "Update my details",
      description: "Please review my contact information.",
      status: "in_progress",
      entryDate: null,
      amount: null,
      metadata: {},
    });
    assert.equal(reviewedRequest.status, 200);

    await grant("hr.leave.manage");
    const insertedLeave = await db.insert(staffLeaveRequestsTable).values({
      staffId: staff.id,
      staffName: `HRMS Test ${tag}`,
      staffCategory: "maintenance",
      gymId: gym.id,
      gymName: "Test Branch",
      leaveDate: "2026-12-20",
      reason: "Test leave",
    }).returning({ id: staffLeaveRequestsTable.id });
    leaveId = insertedLeave[0].id;
    assert.equal((await call("/hrms/leaves")).status, 200);
    const reviewedLeave = await call(`/hrms/leaves/${leaveId}`, "PATCH", {
      status: "approved",
    });
    assert.equal(reviewedLeave.status, 200);
    const [reviewedLeaveRow] = await db.select({
      reviewerId: staffLeaveRequestsTable.reviewedByStaffId,
    }).from(staffLeaveRequestsTable).where(eq(staffLeaveRequestsTable.id, leaveId));
    assert.equal(reviewedLeaveRow.reviewerId, staff.id);

    await grant("hr.attendance.view");
    assert.equal((await call("/hrms/attendance?from=2026-12-01&to=2026-12-31")).status, 200);
    await grant("hr.dashboard");
    const dashboardOnly = await call("/hrms/dashboard");
    assert.equal(dashboardOnly.status, 200);
    assert.equal(dashboardOnly.body.employeeCount, 0);
    assert.equal(dashboardOnly.body.candidateCount, 0);

    await grant();
    assert.equal((await call("/hrms/employees")).status, 403);
    assert.equal((await call("/hrms/candidates")).status, 403);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()),
    );
    await pool.query("DELETE FROM notifications WHERE recipient_type = 'staff' AND recipient_id = $1", [staff.id]);
    if (candidates.length) {
      await pool.query("DELETE FROM hr_candidates WHERE id = ANY($1::integer[])", [candidates]);
    }
    await pool.query("DELETE FROM hr_workforce_records WHERE employee_id = $1", [staff.id]);
    await pool.query("DELETE FROM hr_employee_profiles WHERE staff_id = $1", [staff.id]);
    await pool.query("DELETE FROM hrms_audit_logs WHERE actor_kind = 'staff' AND actor_id = $1", [staff.id]);
    if (leaveId !== null) {
      await pool.query("DELETE FROM staff_leave_requests WHERE id = $1", [leaveId]);
    }
    if (selfServiceId !== null) {
      await pool.query("DELETE FROM hr_workforce_records WHERE id = $1", [selfServiceId]);
    }
    await db.delete(staffTable).where(eq(staffTable.id, staff.id));
  }
});
