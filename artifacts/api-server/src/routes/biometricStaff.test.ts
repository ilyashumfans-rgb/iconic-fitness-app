import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { inArray, ne } from "drizzle-orm";
import {
  adminsTable,
  biometricDeviceAllHistoryApprovalsTable,
  biometricDevicesTable,
  biometricEventsTable,
  biometricMappingsTable,
  biometricStaffEventsTable,
  biometricStaffMappingAuditTable,
  db,
  gymsTable,
  staffTable,
} from "@workspace/db";
import { createBiometricRouter } from "./biometric";
import { matchBiometricIdentity } from "../lib/biometricMappings";

test("staff mapping identity resolves at the punch timestamp and fails closed on ambiguity", () => {
  const base = {
    id: 10,
    deviceId: 2,
    gymId: 3,
    memberCode: "00042",
    identityType: "staff",
    userId: null,
    staffId: 21,
    memberName: null,
    memberReference: null,
    staffName: "Synthetic Staff One",
    validFrom: new Date(1000),
    validTo: new Date(2000),
    createdBy: 1,
    endedBy: 1,
    createdAt: new Date(1000),
    endedAt: new Date(2000),
  };
  const next = {
    ...base,
    id: 11,
    staffId: 22,
    staffName: "Synthetic Staff Two",
    validFrom: new Date(2000),
    validTo: null,
    endedBy: null,
    endedAt: null,
  };
  const rows = [base, next];
  const match = (at: number) => matchBiometricIdentity(rows as never[], 2, 3, "00042", new Date(at));
  assert.equal(match(1999).matchedStaffId, 21);
  assert.equal(match(2000).matchedStaffId, 22);
  assert.equal(match(999).matchedStaffId, null);
  assert.equal(matchBiometricIdentity([base, base] as never[], 2, 3, "00042", new Date(1500)).matchedStaffId, null);
});

test("staff mappings, import preview, audit and punches remain separate from member attendance", async () => {
  const [gym] = await db.select({ id: gymsTable.id }).from(gymsTable).limit(1);
  const [otherGym] = gym
    ? await db.select({ id: gymsTable.id }).from(gymsTable).where(ne(gymsTable.id, gym.id)).limit(1)
    : [];
  const [admin] = await db.select({ id: adminsTable.id }).from(adminsTable).limit(1);
  assert.ok(gym, "Development fixture needs a branch");
  assert.ok(admin, "Development fixture needs an admin");

  const marker = randomUUID();
  const staffIds: number[] = [];
  const deviceIds: number[] = [];
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use(createBiometricRouter((req, res, next) => {
    if (req.headers["x-test-admin"] !== "yes") {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    req.session = { adminId: admin.id } as typeof req.session;
    next();
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const request = async (path: string, method = "GET", body?: unknown, token?: string, authorized = true) => {
    const response = await fetch(baseUrl + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(authorized ? { "x-test-admin": "yes" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() as any };
  };

  try {
    const [staffOne] = await db.insert(staffTable).values({
      name: `Synthetic Attendance One ${marker}`,
      email: `synthetic-biometric-one-${marker}@example.test`,
      passwordHash: "test-only",
      gymId: gym.id,
      staffCategory: "trainer",
      isActive: true,
    }).returning({ id: staffTable.id });
    const [staffTwo] = await db.insert(staffTable).values({
      name: `Synthetic Attendance Two ${marker}`,
      email: `synthetic-biometric-two-${marker}@example.test`,
      passwordHash: "test-only",
      gymId: gym.id,
      staffCategory: "trainer",
      isActive: true,
    }).returning({ id: staffTable.id });
    const [inactiveStaff] = await db.insert(staffTable).values({
      name: `Synthetic Inactive ${marker}`,
      email: `synthetic-biometric-inactive-${marker}@example.test`,
      passwordHash: "test-only",
      gymId: gym.id,
      staffCategory: "trainer",
      isActive: false,
    }).returning({ id: staffTable.id });
    staffIds.push(staffOne.id, staffTwo.id, inactiveStaff.id);
    let otherBranchStaffId: number | null = null;
    if (otherGym) {
      const [otherBranchStaff] = await db.insert(staffTable).values({
        name: `Synthetic Other Branch ${marker}`,
        email: `synthetic-biometric-other-branch-${marker}@example.test`,
        passwordHash: "test-only",
        gymId: otherGym.id,
        staffCategory: "trainer",
        isActive: true,
      }).returning({ id: staffTable.id });
      otherBranchStaffId = otherBranchStaff.id;
      staffIds.push(otherBranchStaff.id);
    }

    const created = await request("/admin/biometric/devices", "POST", {
      serialNumber: `STAFF-TEST-${marker}`,
      gymId: gym.id,
      name: "Synthetic staff attendance test",
      model: "F18",
      direction: "device",
      importFromDate: null,
      staffAttendanceEnabled: true,
      allHistoryConfirmed: true,
      verifiedOnSite: true,
    });
    assert.equal(created.status, 201);
    const device = created.body.device;
    deviceIds.push(device.id);
    const key = created.body.connectorKey as string;
    assert.equal(device.staffAttendanceEnabled, true);

    const search = await request(`/admin/biometric/staff-search?deviceId=${device.id}&search=${staffOne.id}`);
    assert.equal(search.status, 200);
    assert.deepEqual(search.body.map((row: { id: number }) => row.id), [staffOne.id]);
    const inactiveSearch = await request(`/admin/biometric/staff-search?deviceId=${device.id}&search=${encodeURIComponent("Synthetic Inactive")}`);
    assert.equal(inactiveSearch.status, 200);
    assert.equal(inactiveSearch.body.length, 0);
    if (otherBranchStaffId !== null) {
      const otherBranchSearch = await request(`/admin/biometric/staff-search?deviceId=${device.id}&search=${otherBranchStaffId}`);
      assert.equal(otherBranchSearch.status, 200);
      assert.equal(otherBranchSearch.body.length, 0);
    }
    assert.equal((await request(`/admin/biometric/staff-search?deviceId=${device.id}&search=Sy`, "GET", undefined, undefined, false)).status, 401);

    const mappingsPath = `/admin/biometric/devices/${device.id}/staff-mappings`;
    const firstStart = new Date(Date.now() - 60_000);
    if (otherBranchStaffId !== null) {
      const deniedOtherBranch = await request(mappingsPath, "POST", {
        deviceCode: `OTHER-${marker}`,
        staffId: otherBranchStaffId,
        expectedMappingId: null,
        effectiveAt: new Date(Date.now() - 1_000).toISOString(),
      });
      assert.equal(deniedOtherBranch.status, 400);
    }
    const firstMapping = await request(mappingsPath, "POST", {
      deviceCode: "00023",
      staffId: staffOne.id,
      expectedMappingId: null,
      effectiveAt: firstStart.toISOString(),
    });
    assert.equal(firstMapping.status, 200);
    const firstHistory = await request(mappingsPath);
    assert.equal(firstHistory.status, 200);
    assert.equal(firstHistory.body.length, 1);
    assert.equal(firstHistory.body[0].staffId, staffOne.id);
    const firstMappingId = firstHistory.body[0].id as number;

    const punch = (deviceCode: string, occurredAt: Date) => request("/biometric/ingest", "POST", {
      serialNumber: device.serialNumber,
      events: [{ memberCode: deviceCode, occurredAt: occurredAt.toISOString(), punchCode: "0" }],
    }, key, false);
    const oldPunchTime = new Date(firstStart.getTime() + 5_000);
    assert.equal((await punch("00023", oldPunchTime)).body.accepted, 1);
    const unmappedTime = new Date(Date.now() - 5_000);
    assert.equal((await punch("UNASSIGNED-77", unmappedTime)).body.accepted, 1);
    const staffAttendance = await request(`/admin/biometric/staff-events?deviceId=${device.id}`);
    assert.equal(staffAttendance.status, 200);
    assert.equal(staffAttendance.body.events.length, 1);
    assert.equal(staffAttendance.body.events.find((event: any) => event.deviceCode === "00023").staffId, staffOne.id);
    const unmapped = await request(`/admin/biometric/staff-events?deviceId=${device.id}&unmappedOnly=true`);
    assert.equal(unmapped.body.events.length, 1);
    assert.equal(unmapped.body.events[0].isUnmapped, true);
    assert.equal(unmapped.body.totalUnmapped, 1);
    assert.equal((await request(`/admin/biometric/events?deviceId=${device.id}`)).body.events.length, 0);

    const nextStart = new Date(Date.now() - 10_000);
    const reassigned = await request(mappingsPath, "POST", {
      deviceCode: "00023",
      staffId: staffTwo.id,
      expectedMappingId: firstMappingId,
      effectiveAt: nextStart.toISOString(),
    });
    assert.equal(reassigned.status, 200);
    const historyAfterReassign = await request(mappingsPath);
    assert.equal(historyAfterReassign.body.find((row: any) => row.id === firstMappingId).validTo, nextStart.toISOString());
    const staleSave = await request(mappingsPath, "POST", {
      deviceCode: "00023",
      staffId: staffOne.id,
      expectedMappingId: firstMappingId,
      effectiveAt: new Date(nextStart.getTime() + 3_000).toISOString(),
    });
    assert.equal(staleSave.status, 409);
    assert.equal((await punch("00023", new Date(firstStart.getTime() + 10_000))).body.accepted, 1);
    assert.equal((await punch("00023", new Date(nextStart.getTime() + 2_000))).body.accepted, 1);
    const afterReassign = await request(`/admin/biometric/staff-events?deviceId=${device.id}`);
    const delayed = afterReassign.body.events.find((event: any) => event.occurredAt === new Date(firstStart.getTime() + 10_000).toISOString());
    const current = afterReassign.body.events.find((event: any) => event.occurredAt === new Date(nextStart.getTime() + 2_000).toISOString());
    assert.equal(delayed.staffId, staffOne.id);
    assert.equal(current.staffId, staffTwo.id);

    const audit = await request(`/admin/biometric/devices/${device.id}/staff-audit`);
    assert.equal(audit.status, 200);
    assert.equal(audit.body.length, 2);
    assert.ok(audit.body.every((row: any) => row.actorAdminId === admin.id && row.recordedAt && row.effectiveAt));
    assert.equal(audit.body.find((row: any) => row.action === "changed").previousStaffId, staffOne.id);
    assert.equal(audit.body.find((row: any) => row.action === "changed").newStaffId, staffTwo.id);

    const bulkCode = `BULK-${marker}`;
    const effectiveAt = new Date(Date.now() - 3_000).toISOString();
    const preview = await request(`/admin/biometric/devices/${device.id}/staff-import/preview`, "POST", {
      rows: [{ rowNumber: 2, deviceCode: bulkCode, staffId: String(staffOne.id), effectiveAt }],
    });
    assert.equal(preview.status, 200);
    assert.equal(preview.body.canImport, true);
    const bulk = await request(`/admin/biometric/devices/${device.id}/staff-import/commit`, "POST", {
      rows: [{
        rowNumber: 2,
        deviceCode: bulkCode,
        staffId: staffOne.id,
        effectiveAt,
        expectedMappingId: preview.body.rows[0].expectedMappingId,
      }],
    });
    assert.equal(bulk.status, 200);
    assert.equal(bulk.body.created, 1);
    assert.equal(bulk.body.mappings[0].staffId, staffOne.id);

    const duplicatePreview = await request(`/admin/biometric/devices/${device.id}/staff-import/preview`, "POST", {
      rows: [
        { rowNumber: 2, deviceCode: "DUPLICATE-1", staffId: String(staffOne.id), effectiveAt },
        { rowNumber: 3, deviceCode: "DUPLICATE-1", staffId: String(staffTwo.id), effectiveAt },
      ],
    });
    assert.equal(duplicatePreview.body.canImport, false);
    assert.equal(duplicatePreview.body.rows.every((row: any) => row.status === "conflict"), true);

    const inactivePreview = await request(`/admin/biometric/devices/${device.id}/staff-import/preview`, "POST", {
      rows: [{ rowNumber: 2, deviceCode: "INACTIVE-CODE", staffId: String(inactiveStaff.id), effectiveAt }],
    });
    assert.equal(inactivePreview.body.rows[0].status, "conflict");

    await assert.rejects(db.insert(biometricMappingsTable).values({
      deviceId: device.id,
      gymId: gym.id,
      memberCode: "00023",
      identityType: "member",
      userId: 999_991,
      staffId: null,
      memberName: "Synthetic duplicate member",
      memberReference: "TEST-ONLY",
      staffName: null,
      validFrom: new Date(),
      createdBy: admin.id,
    }), "The active device code index must prevent member/staff collisions.");

    const beforeDeactivate = await request(mappingsPath);
    const currentBulk = beforeDeactivate.body.find((row: any) => row.deviceCode === bulkCode);
    const deactivateAt = new Date(Date.now() - 1_000);
    const deactivated = await request(mappingsPath, "POST", {
      deviceCode: bulkCode,
      staffId: null,
      expectedMappingId: currentBulk.id,
      effectiveAt: deactivateAt.toISOString(),
    });
    assert.equal(deactivated.status, 200);
    const finalAudit = await request(`/admin/biometric/devices/${device.id}/staff-audit`);
    assert.equal(finalAudit.body.some((row: any) => row.action === "deactivated" && row.previousStaffId === staffOne.id), true);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (deviceIds.length) {
      await db.delete(biometricDeviceAllHistoryApprovalsTable)
        .where(inArray(biometricDeviceAllHistoryApprovalsTable.deviceId, deviceIds));
      await db.delete(biometricStaffEventsTable).where(inArray(biometricStaffEventsTable.deviceId, deviceIds));
      await db.delete(biometricStaffMappingAuditTable).where(inArray(biometricStaffMappingAuditTable.deviceId, deviceIds));
      await db.delete(biometricEventsTable).where(inArray(biometricEventsTable.deviceId, deviceIds));
      await db.delete(biometricMappingsTable).where(inArray(biometricMappingsTable.deviceId, deviceIds));
      await db.delete(biometricDevicesTable).where(inArray(biometricDevicesTable.id, deviceIds));
    }
    if (staffIds.length) await db.delete(staffTable).where(inArray(staffTable.id, staffIds));
  }
});
