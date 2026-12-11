import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import { eq } from "drizzle-orm";
import { adminsTable, db, staffLeaveRequestsTable, staffTable } from "@workspace/db";
import { istToday } from "../lib/staffLeavePolicy";
import staffLeavesRouter from "./staffLeaves";

test("staff can submit own dated leave requests and admins can review them once", async () => {
  const tag = randomUUID();
  const [staff] = await db.insert(staffTable).values({
    name: `Leave test staff ${tag}`,
    email: `leave-staff-${tag}@example.invalid`,
    passwordHash: "test-login-disabled",
    staffCategory: "sales_experts",
    gymId: null,
    permissions: [],
  }).returning({ id: staffTable.id });
  const [admin] = await db.insert(adminsTable).values({
    name: `Leave test admin ${tag}`,
    email: `leave-admin-${tag}@example.invalid`,
    passwordHash: "test-login-disabled",
    role: "superadmin",
  }).returning({ id: adminsTable.id });
  const [regularAdmin] = await db.insert(adminsTable).values({
    name: `Leave test regular admin ${tag}`,
    email: `leave-regular-admin-${tag}@example.invalid`,
    passwordHash: "test-login-disabled",
    role: "admin",
  }).returning({ id: adminsTable.id });

  const tomorrowDate = new Date(`${istToday()}T00:00:00.000Z`);
  tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
  const leaveDate = tomorrowDate.toISOString().slice(0, 10);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const staffHeader = req.header("x-test-staff-id");
    const adminHeader = req.header("x-test-admin-id");
    req.session = {
      ...(staffHeader ? { staffId: Number(staffHeader) } : {}),
      ...(adminHeader ? { adminId: Number(adminHeader) } : {}),
    } as typeof req.session;
    next();
  });
  app.use(staffLeavesRouter);

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const call = async (
    path: string,
    method = "GET",
    body?: unknown,
    auth?: "staff" | "admin" | "regular-admin",
  ) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(auth === "staff" ? { "x-test-staff-id": String(staff.id) } : {}),
        ...(auth === "admin" ? { "x-test-admin-id": String(admin.id) } : {}),
        ...(auth === "regular-admin" ? { "x-test-admin-id": String(regularAdmin.id) } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let responseBody: any = text;
    try { responseBody = text ? JSON.parse(text) : null; } catch {}
    return { status: response.status, body: responseBody };
  };

  try {
    assert.equal((await call("/staff/leaves/mine")).status, 401);
    assert.equal((await call("/admin/central-panel/leaves", "GET", undefined, "staff")).status, 401);
    assert.equal((await call("/admin/central-panel/leaves", "GET", undefined, "regular-admin")).status, 200);
    assert.equal((await call("/staff/leaves", "POST", {
      leaveDate: "2026-02-30",
      reason: "Personal work",
    }, "staff")).status, 400);

    const created = await call("/staff/leaves", "POST", {
      leaveDate,
      reason: "Family commitment",
    }, "staff");
    assert.equal(created.status, 201);
    assert.equal(created.body.request.staffId, staff.id);
    assert.equal(created.body.request.leaveDate.slice(0, 10), leaveDate);
    assert.equal(created.body.request.status, "pending");

    const duplicate = await call("/staff/leaves", "POST", {
      leaveDate,
      reason: "Second request for same day",
    }, "staff");
    assert.equal(duplicate.status, 409);

    const queue = await call("/admin/central-panel/leaves?status=pending", "GET", undefined, "admin");
    assert.equal(queue.status, 200);
    assert.ok(queue.body.requests.some((request: { id: number }) => request.id === created.body.request.id));
    const regularAdminQueue = await call("/admin/central-panel/leaves?status=pending", "GET", undefined, "regular-admin");
    assert.equal(regularAdminQueue.status, 200);

    const missingRejectionNote = await call(
      `/admin/central-panel/leaves/${created.body.request.id}/review`,
      "POST",
      { status: "rejected" },
      "admin",
    );
    assert.equal(missingRejectionNote.status, 400);

    const approved = await call(
      `/admin/central-panel/leaves/${created.body.request.id}/review`,
      "POST",
      { status: "approved", reviewerNote: "Approved; coverage arranged." },
      "admin",
    );
    assert.equal(approved.status, 200);
    assert.equal(approved.body.request.status, "approved");

    const secondLeaveDate = new Date(`${leaveDate}T00:00:00.000Z`);
    secondLeaveDate.setUTCDate(secondLeaveDate.getUTCDate() + 1);
    const rejectedRequest = await call("/staff/leaves", "POST", {
      leaveDate: secondLeaveDate.toISOString().slice(0, 10),
      reason: "Medical appointment",
    }, "staff");
    const rejected = await call(
      `/admin/central-panel/leaves/${rejectedRequest.body.request.id}/review`,
      "POST",
      { status: "rejected", reviewerNote: "Please choose a date with branch coverage." },
      "admin",
    );
    assert.equal(rejected.status, 200);
    assert.equal(rejected.body.request.status, "rejected");
    assert.equal(rejected.body.request.reviewerNote, "Please choose a date with branch coverage.");

    const mine = await call("/staff/leaves/mine", "GET", undefined, "staff");
    assert.equal(mine.status, 200);
    assert.deepEqual(
      mine.body.requests.map((request: { status: string }) => request.status).sort(),
      ["approved", "rejected"],
    );

    const duplicateReview = await call(
      `/admin/central-panel/leaves/${created.body.request.id}/review`,
      "POST",
      { status: "rejected", reviewerNote: "Already approved." },
      "admin",
    );
    assert.equal(duplicateReview.status, 409);
  } finally {
    server.close();
    await db.delete(staffLeaveRequestsTable)
      .where(eq(staffLeaveRequestsTable.staffId, staff.id));
    await db.delete(staffTable).where(eq(staffTable.id, staff.id));
    await db.delete(adminsTable).where(eq(adminsTable.id, admin.id));
    await db.delete(adminsTable).where(eq(adminsTable.id, regularAdmin.id));
  }
});
