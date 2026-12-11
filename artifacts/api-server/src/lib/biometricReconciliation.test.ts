import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import test from "node:test";
import express from "express";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, adminsTable, checkinsTable, biometricDevicesTable, biometricEventsTable, biometricOverlapReviewsTable, gymsTable, usersTable } from "@workspace/db";
import { ATTENDANCE_METHOD } from "./attendance";
import { requireAdmin } from "./adminAuth";
import { createBiometricRouter } from "../routes/biometric";
import { ensureBiometricIgnoredPunchSchema } from "./biometricIgnoredPunchSchema";
import {
  biometricReconciliationFilters,
  buildBiometricReconciliation,
  istDayAfter,
  istDayStart,
} from "./biometricReconciliation";

test("reconciliation filters validate IST dates, branch, and bounded date windows", () => {
  const valid = biometricReconciliationFilters.safeParse({
    gymId: "7",
    from: "2026-02-28",
    to: "2026-03-01",
  });
  assert.equal(valid.success, true);
  if (valid.success) assert.equal(valid.data.gymId, 7);

  assert.equal(biometricReconciliationFilters.safeParse({
    from: "2026-02-30",
    to: "2026-03-01",
  }).success, false);
  assert.equal(biometricReconciliationFilters.safeParse({
    from: "2026-03-02",
    to: "2026-03-01",
  }).success, false);
  assert.equal(biometricReconciliationFilters.safeParse({
    from: "2026-01-01",
    to: "2026-02-01",
  }).success, false);
  assert.equal(istDayStart("2026-03-01").toISOString(), "2026-02-28T18:30:00.000Z");
  assert.equal(istDayAfter("2026-03-01").toISOString(), "2026-03-01T18:30:00.000Z");
});

test("reconciliation preserves source counts and marks overlaps without merging", () => {
  const report = buildBiometricReconciliation({
    from: "2026-03-01",
    to: "2026-03-02",
    branches: [{ id: 5, name: "Koramangala" }, { id: 6, name: "HSR" }],
    qr: [{ date: "2026-03-01", gymId: 5, qrVisits: 2, qrCheckouts: 1 }],
    biometric: [
      {
        date: "2026-03-01", gymId: 5, biometricPunches: 3,
        biometricIn: 1, biometricOut: 1, biometricUnknown: 1,
        mappedPunches: 2, unresolvedPunches: 1,
      },
      {
        date: "2026-03-02", gymId: 6, biometricPunches: 1,
        biometricIn: 1, biometricOut: 0, biometricUnknown: 0,
        mappedPunches: 0, unresolvedPunches: 1,
      },
    ],
    overlaps: [{ date: "2026-03-01", gymId: 5, possibleSameDayOverlaps: 1 }],
  });

  assert.deepEqual(report.summary, {
    qrVisits: 2,
    qrCheckouts: 1,
    biometricPunches: 4,
    biometricIn: 2,
    biometricOut: 1,
    biometricUnknown: 1,
    mappedPunches: 2,
    unresolvedPunches: 2,
    possibleSameDayOverlaps: 1,
  });
  assert.equal(report.byDay.length, 2);
  assert.equal(report.byDay[0]?.branchName, "HSR");
  assert.equal(report.byDay[1]?.possibleSameDayOverlaps, 1);
  assert.equal(report.byDay[1]?.qrVisits, 2);
  assert.equal(report.byDay[1]?.biometricPunches, 3);
});

test("reconciliation endpoint filters branch and date and returns source-specific counts", async () => {
  await ensureBiometricIgnoredPunchSchema(pool);
  const branches = await db.select({ id: gymsTable.id }).from(gymsTable).limit(2);
  const [member] = await db.select({ id: usersTable.id }).from(usersTable).limit(1);
  const [reviewer] = await db.insert(adminsTable).values({
    email: `reconciliation-review-${randomUUID()}@example.test`,
    passwordHash: "test-only",
    name: "Attendance Reviewer",
  }).returning({ id: adminsTable.id });
  assert.ok(branches[0] && branches[1], "Development fixture needs two branches");
  assert.ok(member, "Development fixture needs a member");
  assert.ok(reviewer, "Could not create review administrator fixture");

  const [firstDevice, secondDevice] = await db.insert(biometricDevicesTable).values([
    {
      serialNumber: `RECON-${randomUUID()}`,
      gymId: branches[0].id,
      name: "Reconciliation test terminal",
      model: "F18",
      keyHash: "0".repeat(64),
    },
    {
      serialNumber: `RECON-${randomUUID()}`,
      gymId: branches[1].id,
      name: "Other-branch reconciliation terminal",
      model: "F18",
      keyHash: "1".repeat(64),
    },
  ]).returning({ id: biometricDevicesTable.id });
  assert.ok(firstDevice && secondDevice);

  const qrIn = new Date("2098-03-14T09:00:00+05:30");
  const qrOut = new Date("2098-03-14T11:00:00+05:30");
  const firstPunch = new Date("2098-03-14T09:02:00+05:30");
  const secondPunch = new Date("2098-03-14T11:01:00+05:30");
  const unresolvedPunch = new Date("2098-03-14T11:05:00+05:30");
  const otherBranchPunch = new Date("2098-03-14T09:03:00+05:30");
  let server: Server | undefined;

  try {
    await db.insert(checkinsTable).values({
      userId: member.id,
      gymId: branches[0].id,
      checkedInAt: qrIn,
      checkedOutAt: qrOut,
      method: ATTENDANCE_METHOD,
    });
    await db.insert(biometricEventsTable).values([
      {
        deviceId: firstDevice.id,
        gymId: branches[0].id,
        memberCode: "MAPPED-42",
        occurredAt: firstPunch,
        direction: "in",
        punchCode: "0",
        dedupKey: `recon-${randomUUID()}`,
        matchedUserId: member.id,
        matchedMemberName: "Reconciliation fixture",
        matchedMemberReference: "fixture-42",
      },
      {
        deviceId: firstDevice.id,
        gymId: branches[0].id,
        memberCode: "MAPPED-42",
        occurredAt: secondPunch,
        direction: "out",
        punchCode: "1",
        dedupKey: `recon-${randomUUID()}`,
        matchedUserId: member.id,
        matchedMemberName: "Reconciliation fixture",
        matchedMemberReference: "fixture-42",
      },
      {
        deviceId: firstDevice.id,
        gymId: branches[0].id,
        memberCode: "UNRESOLVED-99",
        occurredAt: unresolvedPunch,
        direction: "unknown",
        punchCode: "9",
        dedupKey: `recon-${randomUUID()}`,
      },
      {
        deviceId: secondDevice.id,
        gymId: branches[1].id,
        memberCode: "OTHER-BRANCH",
        occurredAt: otherBranchPunch,
        direction: "in",
        punchCode: "0",
        dedupKey: `recon-${randomUUID()}`,
        matchedUserId: member.id,
        matchedMemberName: "Reconciliation fixture",
        matchedMemberReference: "fixture-42",
      },
    ]);

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const adminId = req.header("x-test-admin-id");
      req.session = (adminId ? { adminId: Number(adminId) } : {}) as typeof req.session;
      next();
    });
    app.use(createBiometricRouter(requireAdmin));
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    const get = async (query: string) => fetch(`${base}/admin/biometric/reconciliation?${query}`, {
      headers: { "x-test-admin-id": String(reviewer.id) },
    });
    const getReviewExport = async (query: string) => fetch(`${base}/admin/biometric/reconciliation/reviews?${query}`, {
      headers: { "x-test-admin-id": String(reviewer.id) },
    });

    const selectedBranch = await get(`gymId=${branches[0].id}&from=2098-03-14&to=2098-03-14`);
    assert.equal(selectedBranch.status, 200);
    const selected = await selectedBranch.json() as any;
    assert.deepEqual(selected.summary, {
      qrVisits: 1,
      qrCheckouts: 1,
      biometricPunches: 3,
      biometricIn: 1,
      biometricOut: 1,
      biometricUnknown: 1,
      mappedPunches: 2,
      unresolvedPunches: 1,
      possibleSameDayOverlaps: 1,
    });
    assert.equal(selected.byDay.length, 1);
    assert.equal(selected.byDay[0].branchName, (await db.select({ name: gymsTable.name }).from(gymsTable).where(and(
      eq(gymsTable.id, branches[0].id),
    )))[0]?.name);
    assert.equal(selected.possibleOverlaps.length, 1);
    assert.equal(selected.possibleOverlaps[0].userId, member.id);
    assert.equal(selected.possibleOverlaps[0].qrVisits, 1);
    assert.equal(selected.possibleOverlaps[0].biometricPunches, 2);
    assert.equal(selected.possibleOverlaps[0].biometricIn, 1);
    assert.equal(selected.possibleOverlaps[0].biometricOut, 1);
    assert.deepEqual(selected.possibleOverlaps[0].reviewHistory, []);
    assert.equal(selected.unresolvedRecords.length, 1);
    assert.equal(selected.unresolvedRecords[0].memberCode, "UNRESOLVED-99");
    assert.equal(selected.unresolvedRecords[0].deviceId, firstDevice.id);

    const otherBranch = await get(`gymId=${branches[1].id}&from=2098-03-14&to=2098-03-14`);
    const other = await otherBranch.json() as any;
    assert.equal(other.summary.qrVisits, 0);
    assert.equal(other.summary.biometricPunches, 1);
    assert.equal(other.summary.possibleSameDayOverlaps, 0);

    const nextDay = await get(`gymId=${branches[0].id}&from=2098-03-15&to=2098-03-15`);
    const next = await nextDay.json() as any;
    assert.equal(next.summary.biometricPunches, 0);
    assert.deepEqual(next.byDay, []);

    const allBranches = await get("from=2098-03-14&to=2098-03-14");
    const all = await allBranches.json() as any;
    assert.equal(all.summary.biometricPunches, 4);
    assert.equal(all.byDay.length, 2);

    const invalid = await get(`gymId=${branches[0].id}&from=2098-02-30&to=2098-03-14`);
    assert.equal(invalid.status, 400);

    const recordReview = (body: unknown, adminId: number | null = reviewer.id) => fetch(`${base}/admin/biometric/reconciliation/reviews`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(adminId === null ? {} : { "x-test-admin-id": String(adminId) }),
      },
      body: JSON.stringify(body),
    });
    const reviewBody = {
      gymId: branches[0].id,
      date: "2098-03-14",
      userId: member.id,
      decision: "duplicate",
      note: "QR and terminal times align.",
    };
    const noAdminSession = await recordReview(reviewBody, null);
    assert.equal(noAdminSession.status, 401, "a caller without an admin session must be rejected");
    const invalidatedAdminSession = await recordReview(reviewBody, reviewer.id + 100000000);
    assert.equal(invalidatedAdminSession.status, 401, "a session for a deleted admin must be rejected");
    const afterRejectedReviews = await get(`gymId=${branches[0].id}&from=2098-03-14&to=2098-03-14`);
    const rejectedReviewHistory = await afterRejectedReviews.json() as any;
    assert.deepEqual(
      rejectedReviewHistory.possibleOverlaps[0].reviewHistory,
      [],
      "rejected review requests must not create audit history",
    );

    const firstDecision = await recordReview({
      gymId: branches[0].id,
      date: "2098-03-14",
      userId: member.id,
      decision: "duplicate",
      note: "QR and terminal times align.",
    });
    assert.equal(firstDecision.status, 201);
    const savedFirstDecision = await firstDecision.json() as any;
    assert.equal(savedFirstDecision.reviewedByAdminId, reviewer.id);
    assert.equal(savedFirstDecision.reviewedByAdminName, "Attendance Reviewer");
    assert.equal(savedFirstDecision.note, "QR and terminal times align.");

    const secondDecision = await recordReview({
      gymId: branches[0].id,
      date: "2098-03-14",
      userId: member.id,
      decision: "separate",
      note: "",
    });
    assert.equal(secondDecision.status, 201);
    const thirdDecision = await recordReview({
      gymId: branches[0].id,
      date: "2098-03-14",
      userId: member.id,
      decision: "follow_up",
    });
    assert.equal(thirdDecision.status, 201);
    const afterReview = await get(`gymId=${branches[0].id}&from=2098-03-14&to=2098-03-14`);
    const after = await afterReview.json() as any;
    assert.deepEqual(after.summary, selected.summary, "review decisions must not affect source totals");
    assert.equal(after.possibleOverlaps[0].reviewHistory.length, 3);
    assert.deepEqual(
      after.possibleOverlaps[0].reviewHistory.map((review: any) => review.decision),
      ["duplicate", "separate", "follow_up"],
    );
    assert.equal(after.possibleOverlaps[0].reviewHistory[0].reviewedByAdminName, "Attendance Reviewer");
    assert.equal(after.possibleOverlaps[0].reviewHistory[0].note, "QR and terminal times align.");
    assert.equal(after.possibleOverlaps[0].reviewHistory[2].note, "");

    const reviewExportResponse = await getReviewExport(`gymId=${branches[0].id}&from=2098-03-14&to=2098-03-14`);
    assert.equal(reviewExportResponse.status, 200);
    const reviewExport = await reviewExportResponse.json() as any[];
    assert.equal(reviewExport.length, 3, "export should include the full append-only decision history");
    assert.deepEqual(reviewExport.map((review) => review.decision), ["duplicate", "separate", "follow_up"]);
    assert.equal(reviewExport[0].date, "2098-03-14");
    assert.equal(reviewExport[0].userId, member.id);
    assert.equal(reviewExport[0].memberName, (await db.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, member.id)))[0]?.name);
    assert.equal(reviewExport[0].memberReference, (await db.select({ memberCode: usersTable.memberCode }).from(usersTable).where(eq(usersTable.id, member.id)))[0]?.memberCode);
    assert.equal(reviewExport[0].reviewedByAdminName, "Attendance Reviewer");
    assert.equal(reviewExport[0].reviewedByAdminId, reviewer.id);
    assert.equal(reviewExport[0].note, "QR and terminal times align.");
    assert.ok(reviewExport[0].reviewedAt);

    const otherBranchReviewExport = await getReviewExport(`gymId=${branches[1].id}&from=2098-03-14&to=2098-03-14`);
    assert.deepEqual(await otherBranchReviewExport.json(), [], "branch filter must exclude other branches");
    const otherDateReviewExport = await getReviewExport(`gymId=${branches[0].id}&from=2098-03-15&to=2098-03-15`);
    assert.deepEqual(await otherDateReviewExport.json(), [], "date filter must exclude decisions outside the selected range");
    const invalidReviewExport = await getReviewExport(`gymId=${branches[0].id}&from=2098-03-14&to=2098-03-14&extra=invalid`);
    assert.equal(invalidReviewExport.status, 400);

    const invalidDecision = await recordReview({
      gymId: branches[0].id,
      date: "2098-03-14",
      userId: member.id,
      decision: "delete_records",
    });
    assert.equal(invalidDecision.status, 400);
    const noLongerCandidate = await recordReview({
      gymId: branches[0].id,
      date: "2098-03-14",
      userId: member.id + 100000000,
      decision: "follow_up",
    });
    assert.equal(noLongerCandidate.status, 404);
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    }
    await db.delete(checkinsTable).where(and(
      eq(checkinsTable.userId, member.id),
      eq(checkinsTable.gymId, branches[0].id),
      eq(checkinsTable.checkedInAt, qrIn),
    ));
    await db.delete(biometricOverlapReviewsTable).where(and(
      eq(biometricOverlapReviewsTable.gymId, branches[0].id),
      eq(biometricOverlapReviewsTable.reviewDate, "2098-03-14"),
      eq(biometricOverlapReviewsTable.userId, member.id),
    ));
    await db.delete(biometricEventsTable).where(inArray(biometricEventsTable.deviceId, [firstDevice.id, secondDevice.id]));
    await db.delete(biometricDevicesTable).where(inArray(biometricDevicesTable.id, [firstDevice.id, secondDevice.id]));
    await db.delete(adminsTable).where(eq(adminsTable.id, reviewer.id));
  }
});
