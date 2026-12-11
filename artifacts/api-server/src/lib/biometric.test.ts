import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, adminsTable, biometricDeviceAllHistoryApprovalsTable, biometricDeviceCutoffHistoryTable, biometricDevicesTable, biometricEventsTable, biometricIgnoredPunchesTable, gymsTable, notificationsTable } from "@workspace/db";
import { createBiometricRouter } from "../routes/biometric";
import { biometricBatch, eventDirection, eventFilters, eventIdentity, deviceInput, indiaCalendarDate, isBeforeImportDate, parseAdmsAttendance } from "./biometric";
import { BIOMETRIC_OFFLINE_ALERT_AFTER_MS, syncBiometricOfflineAlerts } from "./biometricOfflineAlerts";
import { ensureBiometricIgnoredPunchSchema } from "./biometricIgnoredPunchSchema";

test("biometric validation preserves unknown punches and explicit timezones", () => {
  assert.equal(eventDirection("device", "0"), "in");
  assert.equal(eventDirection("device", "1"), "out");
  assert.equal(eventDirection("device", "9"), "unknown");
  assert.equal(eventDirection("out", "0"), "out");
  assert.equal(eventFilters.safeParse({ from: "2026-02-30" }).success, false);
  assert.equal(eventFilters.safeParse({ from: "2026-02-10", to: "2026-02-09" }).success, false);
  assert.equal(isBeforeImportDate("2025-01-01T18:29:59Z", "2025-01-02"), true);
  assert.equal(isBeforeImportDate("2025-01-01T18:30:00Z", "2025-01-02"), false);
  assert.equal(isBeforeImportDate("2025-01-01T18:30:00Z", null), false);
  assert.equal(indiaCalendarDate("2025-01-01T20:00:00Z"), "2025-01-02");
  const validDeviceInput = { serialNumber: "TEST", gymId: 1, name: "Device", model: "F18", direction: "device", importFromDate: null, staffAttendanceEnabled: false, allHistoryConfirmed: true, verifiedOnSite: true };
  assert.equal(deviceInput.safeParse({ ...validDeviceInput, importFromDate: "2025-02-30" }).success, false);
  assert.equal(deviceInput.safeParse({ ...validDeviceInput, allHistoryConfirmed: false }).success, false);
  assert.equal(deviceInput.safeParse({ ...validDeviceInput, importFromDate: "2025-02-28", allHistoryConfirmed: false }).success, true);
  const event = { memberCode: "00042", occurredAt: "2020-01-01T12:00:00+05:30", punchCode: "0" };
  assert.equal(eventIdentity(1, event), eventIdentity(1, { ...event, occurredAt: "2020-01-01T06:30:00Z" }));
  assert.equal(biometricBatch.safeParse({ serialNumber: "TEST", events: [{ ...event, occurredAt: "2020-01-01 12:00:00" }] }).success, false);
  assert.equal(biometricBatch.safeParse({ serialNumber: "TEST", events: [{ ...event, faceTemplate: "not allowed" }] }).success, false);
  const adms = parseAdmsAttendance("00042\t2025-01-15 06:42:10\t0\t1\t0\t0\t0\r\n00043 2025-01-15 06:43:11 1 15 0 0");
  assert.equal(adms.length, 2);
  assert.equal(adms[0]?.memberCode, "00042");
  assert.equal(adms[0]?.occurredAt, "2025-01-15T06:42:10+05:30");
  assert.equal(adms[0]?.punchCode, "0");
  assert.equal(adms[1]?.punchCode, "1");
  assert.throws(() => parseAdmsAttendance("not a valid attendance row"));
  assert.throws(() => parseAdmsAttendance("00042\t2025-01-15 06:42:10\t0\n".repeat(5001)));
});

test("device registration, attendance ingestion, retry, filters, disable and key rotation", async () => {
  await ensureBiometricIgnoredPunchSchema(pool);
  const [gym] = await db.select({ id: gymsTable.id, name: gymsTable.name }).from(gymsTable).limit(1);
  const [testAdmin] = await db.select({ id: adminsTable.id, name: adminsTable.name }).from(adminsTable).limit(1);
  assert.ok(gym, "Development fixture needs one branch");
  assert.ok(testAdmin, "Development fixture needs one admin");
  const [secondAdmin] = await db.insert(adminsTable).values({
    email: `biometric-cutoff-${randomUUID()}@example.test`,
    passwordHash: "test-only",
    name: "Concurrent cutoff admin",
  }).returning({ id: adminsTable.id, name: adminsTable.name });
  assert.ok(secondAdmin, "Could not create second admin fixture");
  const [staleAdmin] = await db.insert(adminsTable).values({
    email: `biometric-stale-cutoff-${randomUUID()}@example.test`,
    passwordHash: "test-only",
    name: "Removed cutoff admin",
  }).returning({ id: adminsTable.id });
  assert.ok(staleAdmin, "Could not create stale admin fixture");
  const app = express();
  app.set("trust proxy", 1);
  app.use("/biometric/adms", express.text({ type: ["text/plain", "application/octet-stream"], limit: "256kb" }));
  app.use(express.json({ limit: "256kb" }));
  app.use(express.urlencoded({ extended: true }));
  app.use(createBiometricRouter((req, res, next) => {
    if (req.headers["x-test-admin"] !== "yes") { res.status(401).json({ error: "Unauthorized" }); return; }
    req.session = { adminId: Number(req.headers["x-test-admin-id"]) || testAdmin.id } as typeof req.session;
    next();
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const ids: number[] = [];
  const request = async (path: string, method = "GET", body?: unknown, token?: string, admin = true, adminId = testAdmin.id) => {
    const response = await fetch(base + path, {
      method, headers: { "Content-Type": "application/json", ...(admin ? { "x-test-admin": "yes" } : {}),
        ...(admin ? { "x-test-admin-id": String(adminId) } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // Test responses deliberately cover success and error shapes.
    return { status: response.status, body: await response.json() as any, cache: response.headers.get("cache-control") };
  };
  const admsRequest = async (path: string, method = "GET", body?: string, secure = true) => fetch(base + path, {
    method,
    headers: {
      "Content-Type": "text/plain",
      ...(secure ? { "X-Forwarded-Proto": "https" } : {}),
    },
    body,
  });
  try {
    const devicePath = "/admin/biometric/devices";
    const approvalPath = "/admin/biometric/all-history-approvals";
    assert.equal((await request(devicePath, "GET", undefined, undefined, false)).status, 401);
    assert.equal((await request("/admin/biometric/events", "GET", undefined, undefined, false)).status, 401);
    assert.equal((await request(`${devicePath}/999999/cutoff-history`, "GET", undefined, undefined, false)).status, 401);
    assert.equal((await request(approvalPath, "GET", undefined, undefined, false)).status, 401);
    const input = { serialNumber: `TEST-${randomUUID()}`, gymId: gym.id, name: "Test entry", model: "F18", direction: "device", importFromDate: null, staffAttendanceEnabled: false, allHistoryConfirmed: true, verifiedOnSite: true };
    assert.equal((await request(devicePath, "POST", { ...input, serialNumber: `UNCONFIRMED-${randomUUID()}`, allHistoryConfirmed: false })).status, 400);
    const created = await request(devicePath, "POST", input);
    assert.equal(created.status, 201);
    const id = created.body.device.id;
    ids.push(id);
    assert.equal((await request(devicePath, "POST", { ...input, serialNumber: `UNVERIFIED-${randomUUID()}`, verifiedOnSite: false })).status, 400);
    let key = created.body.connectorKey;
    assert.equal(created.body.device.status, "awaiting_connection");
    assert.equal(created.body.device.importFromDate, null);
    assert.equal(created.body.device.hasAllHistoryApproval, true);
    assert.equal("keyHash" in created.body.device, false);
    assert.equal(created.cache, "private, no-store");
    const creationCutoffHistory = await request(`${devicePath}/${id}/cutoff-history`);
    assert.equal(creationCutoffHistory.status, 200);
    assert.deepEqual(creationCutoffHistory.body, [], "An all-history approval is not a cutoff-date change.");
    const deviceApprovals = await request(`${approvalPath}?branchId=${gym.id}&deviceIds=${id}&from=2000-01-01&to=2100-01-01`);
    assert.equal(deviceApprovals.status, 200);
    assert.equal(deviceApprovals.body.length, 1);
    assert.equal(deviceApprovals.body[0].deviceId, id);
    assert.equal(deviceApprovals.body[0].deviceName, input.name);
    assert.equal(deviceApprovals.body[0].serialNumber, input.serialNumber.toUpperCase());
    assert.equal(deviceApprovals.body[0].branchName, gym.name);
    assert.equal(deviceApprovals.body[0].approvedByAdminId, testAdmin.id);
    assert.equal(deviceApprovals.body[0].approvedByAdminName, testAdmin.name);
    assert.ok(deviceApprovals.body[0].approvedAt);
    assert.deepEqual(await db.select().from(biometricDeviceAllHistoryApprovalsTable)
      .where(eq(biometricDeviceAllHistoryApprovalsTable.deviceId, id)).then(rows => rows.map(({ approvedByAdminId, approvedByAdminName }) => ({ approvedByAdminId, approvedByAdminName }))),
    [{ approvedByAdminId: testAdmin.id, approvedByAdminName: testAdmin.name }]);
    const concurrentSerial = `RACE-${randomUUID()}`;
    const concurrentInputs = [
      { ...input, serialNumber: concurrentSerial, name: "Concurrent registration A" },
      { ...input, serialNumber: concurrentSerial, name: "Concurrent registration B" },
    ];
    const concurrentRegistrations = await Promise.all([
      request(devicePath, "POST", concurrentInputs[0], undefined, true, testAdmin.id),
      request(devicePath, "POST", concurrentInputs[1], undefined, true, secondAdmin.id),
    ]);
    assert.deepEqual(
      concurrentRegistrations.map(result => result.status).sort((a, b) => a - b),
      [201, 409],
      "Exactly one simultaneous registration should succeed and the other should conflict",
    );
    const losingRegistration = concurrentRegistrations.find(result => result.status === 409);
    assert.equal(
      losingRegistration?.body.error,
      "This device ID is already registered. Edit or re-enable the existing device.",
    );
    const winningIndex = concurrentRegistrations.findIndex(result => result.status === 201);
    const winningRegistration = concurrentRegistrations[winningIndex];
    assert.ok(winningRegistration, "A concurrent registration must succeed");
    const racedDevices = await db.select().from(biometricDevicesTable)
      .where(eq(biometricDevicesTable.serialNumber, concurrentSerial.toUpperCase()));
    assert.equal(racedDevices.length, 1, "Only the winning registration's device should remain");
    ids.push(racedDevices[0].id);
    const racedApprovals = await db.select({
      deviceId: biometricDeviceAllHistoryApprovalsTable.deviceId,
      approvedByAdminId: biometricDeviceAllHistoryApprovalsTable.approvedByAdminId,
      approvedByAdminName: biometricDeviceAllHistoryApprovalsTable.approvedByAdminName,
    }).from(biometricDeviceAllHistoryApprovalsTable)
      .innerJoin(biometricDevicesTable, eq(biometricDeviceAllHistoryApprovalsTable.deviceId, biometricDevicesTable.id))
      .where(eq(biometricDevicesTable.serialNumber, concurrentSerial.toUpperCase()));
    const winningAdmin = winningIndex === 0 ? testAdmin : secondAdmin;
    assert.deepEqual(racedApprovals, [{
      deviceId: racedDevices[0].id,
      approvedByAdminId: winningAdmin.id,
      approvedByAdminName: winningAdmin.name,
    }], "Only the successful registration's administrator should be recorded as the approver");
    assert.equal((await request(`${approvalPath}?deviceIds=${id}&from=2100-01-01`)).body.length, 0);
    assert.equal((await request(`${approvalPath}?from=2026-12-31&to=2026-01-01`)).status, 400);
    assert.equal((await request(devicePath, "POST", { ...input, serialNumber: input.serialNumber.toLowerCase() })).status, 409);
    assert.equal((await request(devicePath, "POST", { ...input, serialNumber: "BAD-GYM", gymId: 2147483647 })).status, 400);
    const batch = { serialNumber: input.serialNumber, events: [
      { memberCode: "00042", occurredAt: "2020-01-01T12:00:00+05:30", punchCode: "0", verificationMethod: "fingerprint" },
      { memberCode: "00042", occurredAt: "2020-01-01T13:00:00+05:30", punchCode: "1" },
      { memberCode: "00043", occurredAt: "2020-01-01T14:00:00+05:30", punchCode: "9" },
    ] };
    assert.equal((await request("/biometric/ingest", "POST", batch, undefined, false)).status, 401);
    assert.equal((await request("/biometric/ingest", "POST", batch, "0".repeat(64), false)).status, 401);
    assert.equal((await request("/biometric/ingest", "POST", { ...batch, gymId: gym.id }, key, false)).status, 400);
    const results = await Promise.all(Array.from({ length: 3 }, () => request("/biometric/ingest", "POST", batch, key, false)));
    assert.ok(results.every(result => result.status === 200));
    assert.equal(results.reduce((sum, result) => sum + result.body.accepted, 0), 3);
    assert.equal(results.reduce((sum, result) => sum + result.body.ignored, 0), 0);
    const listed = await request(`${devicePath}`);
    const listedDevice = listed.body.devices.find((device: { id: number }) => device.id === id);
    assert.equal(listedDevice.status, "receiving");
    assert.equal(listedDevice.hasAllHistoryApproval, true);
    assert.equal(listedDevice.punchCount, 3);
    assert.equal(listedDevice.lastPunchAt, "2020-01-01T08:30:00.000Z");
    assert.ok(listed.body.devices.every((device: object) => !("keyHash" in device) && !("connectorKey" in device)));
    const [legacyDevice] = await db.insert(biometricDevicesTable).values({
      serialNumber: `LEGACY-${randomUUID()}`,
      gymId: gym.id,
      name: "Legacy all-history device",
      model: "F18",
      keyHash: "0".repeat(64),
    }).returning({ id: biometricDevicesTable.id });
    assert.ok(legacyDevice);
    ids.push(legacyDevice.id);
    const listedLegacyDevice = (await request(devicePath)).body.devices
      .find((device: { id: number }) => device.id === legacyDevice.id);
    assert.equal(listedLegacyDevice.importFromDate, null);
    assert.equal(listedLegacyDevice.hasAllHistoryApproval, false);
    const unknownBeforeCutoffEdit = await request(`${devicePath}?unknownApprovalHistory=true`);
    assert.ok(unknownBeforeCutoffEdit.body.devices.some((device: { id: number }) => device.id === legacyDevice.id),
      "A legacy device without a cutoff or approval starts in the unknown-history list");
    const legacyCutoff = await request(`${devicePath}/${legacyDevice.id}`, "PUT", {
      name: "Legacy all-history device", direction: "device", enabled: true, importFromDate: "2020-01-01", staffAttendanceEnabled: false,
    });
    assert.equal(legacyCutoff.status, 200);
    const unknownAfterSettingCutoff = await request(`${devicePath}?unknownApprovalHistory=true`);
    assert.ok(!unknownAfterSettingCutoff.body.devices.some((device: { id: number }) => device.id === legacyDevice.id),
      "Setting a cutoff removes the device from the unknown-history list");
    const legacyCutoffCleared = await request(`${devicePath}/${legacyDevice.id}`, "PUT", {
      name: "Legacy all-history device", direction: "device", enabled: true, importFromDate: null, staffAttendanceEnabled: false,
    });
    assert.equal(legacyCutoffCleared.status, 200);
    const unknownAfterClearingCutoff = await request(`${devicePath}?unknownApprovalHistory=true`);
    assert.ok(unknownAfterClearingCutoff.body.devices.some((device: { id: number }) => device.id === legacyDevice.id),
      "Clearing a cutoff returns the device to the unknown-history list when no approval exists");
    const attendance = await request(`/admin/biometric/events?deviceId=${id}&from=2020-01-01&to=2020-01-01`);
    assert.equal(attendance.body.events.length, 3);
    assert.deepEqual(attendance.body.events.map((event: { direction: string }) => event.direction), ["unknown", "out", "in"]);
    assert.ok(attendance.body.events.every((event: { gymId: number }) => event.gymId === gym.id));
    assert.equal((await request(`/admin/biometric/events?deviceId=${id}&memberCode=00042`)).body.events.length, 2);
    assert.equal((await request(`/admin/biometric/events?deviceId=${id}&from=2020-01-02`)).body.events.length, 0);
    assert.equal((await request(`/admin/biometric/events?from=2020-02-30`)).status, 400);
    const updatedApprovedDevice = await request(`${devicePath}/${id}`, "PUT", { name: "Exit", direction: "out", enabled: false, importFromDate: null, staffAttendanceEnabled: false });
    assert.equal(updatedApprovedDevice.status, 200);
    assert.equal(updatedApprovedDevice.body.hasAllHistoryApproval, true);
    assert.equal((await request("/biometric/ingest", "POST", batch, key, false)).status, 401);
    assert.equal((await request(`/admin/biometric/events?deviceId=${id}`)).body.events.length, 3);
    await request(`${devicePath}/${id}`, "PUT", { name: "Exit", direction: "out", enabled: true, importFromDate: null, staffAttendanceEnabled: false });
    const rotated = await request(`${devicePath}/${id}/rotate-key`, "POST");
    assert.equal(rotated.status, 200);
    assert.equal(rotated.body.device.hasAllHistoryApproval, true);
    assert.equal((await request("/biometric/ingest", "POST", batch, key, false)).status, 401);
    key = rotated.body.connectorKey;
    assert.equal((await request("/biometric/ingest", "POST", batch, key, false)).body.accepted, 0);
    assert.equal((await request("/biometric/ingest", "POST", { serialNumber: input.serialNumber, events: [] }, key, false)).status, 200);

    const admsBase = `/biometric/adms/${key}/iclock`;
    const options = await admsRequest(`${admsBase}/cdata?SN=${input.serialNumber}&options=all`);
    assert.equal(options.status, 200);
    assert.match(await options.text(), new RegExp(`^GET OPTION FROM: ${input.serialNumber.toUpperCase()}`));
    const insecure = await admsRequest(`${admsBase}/getrequest?SN=${input.serialNumber}`, "GET", undefined, false);
    assert.equal(insecure.status, 426);
    const admsRows = "00042\t2020-01-02 12:00:00\t0\t1\t0\t0\t0\n00043\t2020-01-02 13:00:00\t1\t15\t0\t0\t0";
    const pushed = await admsRequest(`${admsBase}/cdata?SN=${input.serialNumber}&table=ATTLOG`, "POST", admsRows);
    assert.equal(pushed.status, 200);
    assert.equal(await pushed.text(), "OK: 2");
    const eventCount = (await request(`/admin/biometric/events?deviceId=${id}`)).body.events.length;
    assert.equal(eventCount, 5);
    const duplicatePush = await admsRequest(`${admsBase}/cdata.aspx?SN=${input.serialNumber}&table=ATTLOG`, "POST", admsRows);
    assert.equal(duplicatePush.status, 200);
    assert.equal((await request(`/admin/biometric/events?deviceId=${id}`)).body.events.length, eventCount);
    const ignoredBiometrics = await admsRequest(`${admsBase}/cdata?SN=${input.serialNumber}&table=BIODATA`, "POST", "private-template-payload");
    assert.equal(ignoredBiometrics.status, 200);
    assert.equal((await request(`/admin/biometric/events?deviceId=${id}`)).body.events.length, eventCount);
    const wrongSerial = await admsRequest(`${admsBase}/cdata?SN=UNKNOWN&options=all`);
    assert.equal(wrongSerial.status, 401);
    const wrongToken = await admsRequest(`/biometric/adms/${"f".repeat(64)}/iclock/cdata?SN=${input.serialNumber}&options=all`);
    assert.equal(wrongToken.status, 401);

    const cutoffInput = { ...input, serialNumber: `CUTOFF-${randomUUID()}`, name: "Cutoff test", importFromDate: "2020-01-02", allHistoryConfirmed: false };
    const cutoffCreated = await request(devicePath, "POST", cutoffInput);
    assert.equal(cutoffCreated.status, 201);
    const cutoffId = cutoffCreated.body.device.id;
    ids.push(cutoffId);
    const unknownApprovalDevices = await request(`${devicePath}?unknownApprovalHistory=true`);
    assert.equal(unknownApprovalDevices.status, 200);
    assert.ok(unknownApprovalDevices.body.devices.some((device: { id: number }) => device.id === legacyDevice.id),
      "Devices without a cutoff or saved approval should match the unknown-history filter");
    assert.ok(!unknownApprovalDevices.body.devices.some((device: { id: number }) => device.id === id),
      "Devices with a saved approval must not match the unknown-history filter");
    assert.ok(!unknownApprovalDevices.body.devices.some((device: { id: number }) => device.id === cutoffId),
      "Devices with a cutoff must not match the unknown-history filter");
    const branchUnknownApprovalDevices = await request(`${devicePath}?unknownApprovalHistory=true&branchId=${gym.id}`);
    assert.equal(branchUnknownApprovalDevices.status, 200);
    assert.ok(branchUnknownApprovalDevices.body.devices.some((device: { id: number }) => device.id === legacyDevice.id),
      "Branch filtering should retain matching devices with unavailable approval history");
    assert.ok(branchUnknownApprovalDevices.body.devices.every((device: { gymId: number; importFromDate: string | null; hasAllHistoryApproval: boolean }) =>
      device.gymId === gym.id && device.importFromDate === null && !device.hasAllHistoryApproval),
    "Branch-filtered results must stay in the branch and exclude cutoffs and recorded approvals");
    assert.equal((await request(`${devicePath}?unknownApprovalHistory=true&branchId=2147483647`)).body.devices.length, 0,
      "A branch with no matching devices should return an empty list");
    const nameTerm = created.body.device.name.slice(1, 5).toUpperCase();
    const searchByName = await request(`${devicePath}?search=${encodeURIComponent(nameTerm)}`);
    assert.ok(searchByName.body.devices.some((device: { id: number }) => device.id === id),
      "Device name search should be case-insensitive and match substrings");
    const searchBySerial = await request(`${devicePath}?search=${encodeURIComponent(created.body.device.serialNumber.slice(-8).toLowerCase())}`);
    assert.ok(searchBySerial.body.devices.some((device: { id: number }) => device.id === id),
      "Serial number search should be case-insensitive and match substrings");
    const combinedSearch = await request(`${devicePath}?unknownApprovalHistory=true&branchId=${gym.id}&search=${encodeURIComponent("legacy all-history")}`);
    assert.ok(combinedSearch.body.devices.some((device: { id: number }) => device.id === legacyDevice.id),
      "Search should compose with branch and unavailable approval-history filters");
    assert.equal((await request(`${devicePath}?search=not-a-registered-terminal`)).body.devices.length, 0,
      "Search with no matches should return an empty list");
    assert.equal((await request(`${devicePath}?unknownApprovalHistory=true&branchId=0`)).status, 400,
      "Invalid branch IDs should be rejected");
    assert.equal((await request(`${devicePath}?unknownApprovalHistory=maybe`)).status, 400);
    assert.equal((await request(`${devicePath}?search=${"x".repeat(101)}`)).status, 400,
      "Search terms longer than the supported limit should be rejected");
    assert.equal((await request(`${approvalPath}?deviceIds=${cutoffId}`)).body.length, 0, "A dated registration does not create an all-history approval.");
    const initialCutoffHistory = await request(`${devicePath}/${cutoffId}/cutoff-history`);
    assert.equal(initialCutoffHistory.status, 200);
    assert.equal(initialCutoffHistory.body.length, 1);
    assert.equal(initialCutoffHistory.body[0].previousImportFromDate, null);
    assert.equal(initialCutoffHistory.body[0].importFromDate, "2020-01-02");
    assert.equal(initialCutoffHistory.body[0].changedByAdminId, testAdmin.id);
    assert.equal(initialCutoffHistory.body[0].changedByAdminName, testAdmin.name);
    assert.equal(initialCutoffHistory.body[0].branchName, gym.name);
    assert.ok(initialCutoffHistory.body[0].changedAt);
    const allCutoffHistory = await request("/admin/biometric/cutoff-history");
    const exportedCutoff = allCutoffHistory.body.find((entry: { id: number }) => entry.id === initialCutoffHistory.body[0].id);
    assert.equal(allCutoffHistory.status, 200);
    assert.equal(exportedCutoff.deviceId, cutoffId);
    assert.equal(exportedCutoff.deviceName, cutoffInput.name);
    assert.equal(exportedCutoff.serialNumber, cutoffInput.serialNumber.toUpperCase());
    assert.equal(exportedCutoff.branchName, gym.name);
    assert.equal(exportedCutoff.previousImportFromDate, null);
    assert.equal(exportedCutoff.importFromDate, "2020-01-02");
    assert.equal(exportedCutoff.changedByAdminName, testAdmin.name);
    assert.ok(exportedCutoff.changedAt);
    const filteredCutoffHistory = await request(
      `/admin/biometric/cutoff-history?branchId=${cutoffInput.gymId}&deviceIds=${cutoffId}&from=2000-01-01&to=2100-01-01`,
    );
    assert.equal(filteredCutoffHistory.status, 200);
    assert.equal(filteredCutoffHistory.body.length, 1);
    assert.equal(filteredCutoffHistory.body[0].deviceId, cutoffId);
    assert.equal((await request(`/admin/biometric/cutoff-history?deviceIds=${cutoffId}&from=2100-01-01`)).body.length, 0);
    assert.equal((await request("/admin/biometric/cutoff-history?from=2026-12-31&to=2026-01-01")).status, 400);
    assert.equal((await request("/admin/biometric/cutoff-history?deviceIds=invalid")).status, 400);
    assert.equal((await request("/admin/biometric/cutoff-history", "GET", undefined, undefined, false)).status, 401);
    assert.equal(cutoffCreated.body.device.importFromDate, "2020-01-02");
    assert.equal(cutoffCreated.body.device.earliestIgnoredPunchDate, null);
    assert.equal(cutoffCreated.body.device.latestIgnoredPunchDate, null);
    const deviceBeforeStaleAdminUpdate = (await request(devicePath)).body.devices
      .find((device: { id: number }) => device.id === cutoffId);
    await db.delete(adminsTable).where(eq(adminsTable.id, staleAdmin.id));
    assert.equal((await db.select({ id: adminsTable.id }).from(adminsTable)
      .where(eq(adminsTable.id, staleAdmin.id))).length, 0, "Stale session admin must no longer exist");
    const staleAdminUpdate = await request(`${devicePath}/${cutoffId}`, "PUT", {
      name: "Changed by stale admin", direction: "out", enabled: false, importFromDate: "2020-01-03", staffAttendanceEnabled: false,
    }, undefined, true, staleAdmin.id);
    assert.equal(staleAdminUpdate.status, 401);
    assert.equal(staleAdminUpdate.body.error, "Admin session is no longer valid.");
    const deviceAfterStaleAdminUpdate = (await request(devicePath)).body.devices
      .find((device: { id: number }) => device.id === cutoffId);
    assert.deepEqual(deviceAfterStaleAdminUpdate, deviceBeforeStaleAdminUpdate);
    assert.deepEqual((await request(`${devicePath}/${cutoffId}/cutoff-history`)).body, initialCutoffHistory.body);
    const cutoffKey = cutoffCreated.body.connectorKey;
    const cutoffRows = "00051\t2020-01-01 23:59:59\t0\t1\t0\t0\t0\n00054\t2019-12-31 23:59:59\t0\t1\t0\t0\t0\n00052\t2020-01-02 00:00:00\t0\t1\t0\t0\t0\n00053\t2020-01-03 08:00:00\t1\t15\t0\t0\t0";
    const cutoffPush = await admsRequest(`/biometric/adms/${cutoffKey}/iclock/cdata?SN=${cutoffInput.serialNumber}&table=ATTLOG`, "POST", cutoffRows);
    assert.equal(cutoffPush.status, 200);
    assert.equal(await cutoffPush.text(), "OK: 4");
    const cutoffDevice = (await request(devicePath)).body.devices.find((device: { id: number }) => device.id === cutoffId);
    assert.equal(cutoffDevice.ignoredPunchCount, 2);
    assert.equal(cutoffDevice.earliestIgnoredPunchDate, "2019-12-31");
    assert.equal(cutoffDevice.latestIgnoredPunchDate, "2020-01-01");
    const cutoffEvents = await request(`/admin/biometric/events?deviceId=${cutoffId}`);
    assert.equal(cutoffEvents.body.events.length, 2);
    assert.deepEqual(cutoffEvents.body.events.map((event: { memberCode: string }) => event.memberCode).sort(), ["00052", "00053"]);
    const cutoffRetry = await admsRequest(`/biometric/adms/${cutoffKey}/iclock/cdata?SN=${cutoffInput.serialNumber}&table=ATTLOG`, "POST", cutoffRows);
    assert.equal(cutoffRetry.status, 200);
    assert.equal((await request(devicePath)).body.devices.find((device: { id: number }) => device.id === cutoffId).ignoredPunchCount, 2);
    const jsonRetry = await request("/biometric/ingest", "POST", {
      serialNumber: cutoffInput.serialNumber,
      events: [
        { memberCode: "00051", occurredAt: "2020-01-01T23:59:59+05:30", punchCode: "0" },
        { memberCode: "00054", occurredAt: "2019-12-31T23:59:59+05:30", punchCode: "0" },
        { memberCode: "00055", occurredAt: "2019-12-30T23:59:59+05:30", punchCode: "0" },
        { memberCode: "00052", occurredAt: "2020-01-02T00:00:00+05:30", punchCode: "0" },
        { memberCode: "00053", occurredAt: "2020-01-03T08:00:00+05:30", punchCode: "1" },
      ],
    }, cutoffKey, false);
    assert.deepEqual(jsonRetry.body, { accepted: 0, duplicates: 2, ignored: 3 });
    assert.equal((await request(`/admin/biometric/events?deviceId=${cutoffId}`)).body.events.length, 2);
    const retriedCutoffDevice = (await request(devicePath)).body.devices.find((device: { id: number }) => device.id === cutoffId);
    assert.equal(retriedCutoffDevice.ignoredPunchCount, 3);
    assert.equal(retriedCutoffDevice.earliestIgnoredPunchDate, "2019-12-30");
    assert.equal(retriedCutoffDevice.latestIgnoredPunchDate, "2020-01-01");

    const unauthorizedUpdate = await request(`${devicePath}/${cutoffId}`, "PUT", {
      name: "Cutoff test", direction: "device", enabled: true, importFromDate: "2020-01-03", staffAttendanceEnabled: false,
    }, undefined, false);
    assert.equal(unauthorizedUpdate.status, 401);
    const editedCutoff = await request(`${devicePath}/${cutoffId}`, "PUT", {
      name: "Cutoff test", direction: "device", enabled: true, importFromDate: "2020-01-03", staffAttendanceEnabled: false,
    });
    assert.equal(editedCutoff.status, 200);
    assert.equal(editedCutoff.body.importFromDate, "2020-01-03");
    const editedHistory = await request(`${devicePath}/${cutoffId}/cutoff-history`);
    assert.equal(editedHistory.body.length, 2);
    assert.equal(editedHistory.body[0].previousImportFromDate, "2020-01-02");
    assert.equal(editedHistory.body[0].importFromDate, "2020-01-03");
    assert.equal(editedHistory.body[0].changedByAdminId, testAdmin.id);
    assert.equal((await request(`/admin/biometric/events?deviceId=${cutoffId}`)).body.events.length, 2);
    const afterRetry = (await request(devicePath)).body.devices.find((device: { id: number }) => device.id === cutoffId);
    assert.equal(afterRetry.ignoredPunchCount, 3);
    assert.equal(afterRetry.earliestIgnoredPunchDate, "2019-12-30");
    assert.equal(afterRetry.latestIgnoredPunchDate, "2020-01-01");
    await request(`${devicePath}/${cutoffId}`, "PUT", {
      name: "Cutoff test", direction: "device", enabled: true, importFromDate: "2020-01-03", staffAttendanceEnabled: false,
    });
    assert.equal((await request(`${devicePath}/${cutoffId}/cutoff-history`)).body.length, 2, "Saving the same date must not create a change record");

    const laterReceipt = await request("/biometric/ingest", "POST", {
      serialNumber: cutoffInput.serialNumber,
      events: [
        { memberCode: "00054", occurredAt: "2020-01-02T01:00:00+05:30", punchCode: "0" },
        { memberCode: "00055", occurredAt: "2020-01-03T09:00:00+05:30", punchCode: "1" },
      ],
    }, cutoffKey, false);
    assert.deepEqual(laterReceipt.body, { accepted: 1, duplicates: 0, ignored: 1 });
    assert.equal((await request(`/admin/biometric/events?deviceId=${cutoffId}`)).body.events.length, 3);
    const afterLaterReceipt = (await request(devicePath)).body.devices.find((device: { id: number }) => device.id === cutoffId);
    assert.equal(afterLaterReceipt.ignoredPunchCount, 4);
    assert.equal(afterLaterReceipt.earliestIgnoredPunchDate, "2019-12-30");
    assert.equal(afterLaterReceipt.latestIgnoredPunchDate, "2020-01-02");
    const beforeClear = {
      events: (await request(`/admin/biometric/events?deviceId=${cutoffId}`)).body.events.length,
      ignored: (await request(devicePath)).body.devices.find((device: { id: number }) => device.id === cutoffId).ignoredPunchCount,
      ignoredRows: (await db.select({ id: biometricIgnoredPunchesTable.id })
        .from(biometricIgnoredPunchesTable)
        .where(eq(biometricIgnoredPunchesTable.deviceId, cutoffId))).length,
    };
    const clearedCutoff = await request(`${devicePath}/${cutoffId}`, "PUT", {
      name: "Cutoff test", direction: "device", enabled: true, importFromDate: null, staffAttendanceEnabled: false,
    });
    assert.equal(clearedCutoff.status, 200);
    assert.equal(clearedCutoff.body.importFromDate, null);
    const finalHistory = await request(`${devicePath}/${cutoffId}/cutoff-history`);
    assert.equal(finalHistory.body.length, 3);
    assert.equal(finalHistory.body[0].previousImportFromDate, "2020-01-03");
    assert.equal(finalHistory.body[0].importFromDate, null);
    assert.equal((await request(`/admin/biometric/events?deviceId=${cutoffId}`)).body.events.length, beforeClear.events);
    assert.equal((await request(devicePath)).body.devices.find((device: { id: number }) => device.id === cutoffId).ignoredPunchCount, beforeClear.ignored);
    assert.equal(
      (await db.select({ id: biometricIgnoredPunchesTable.id })
        .from(biometricIgnoredPunchesTable)
        .where(eq(biometricIgnoredPunchesTable.deviceId, cutoffId))).length,
      beforeClear.ignoredRows,
      "Clearing the cutoff must retain existing ignored-punch history",
    );
    const olderReceipt = await admsRequest(
      `/biometric/adms/${cutoffKey}/iclock/cdata?SN=${cutoffInput.serialNumber}&table=ATTLOG`,
      "POST",
      "00056\t2020-01-01 12:00:00\t0\t1\t0\t0\t0",
    );
    assert.equal(olderReceipt.status, 200);
    assert.equal(await olderReceipt.text(), "OK: 1");
    const afterClearEvents = await request(`/admin/biometric/events?deviceId=${cutoffId}`);
    assert.equal(afterClearEvents.body.events.length, beforeClear.events + 1);
    assert.deepEqual(
      afterClearEvents.body.events.map((event: { memberCode: string }) => event.memberCode).sort(),
      ["00052", "00053", "00055", "00056"],
    );
    const afterClearDevice = (await request(devicePath)).body.devices.find((device: { id: number }) => device.id === cutoffId);
    assert.equal(afterClearDevice.ignoredPunchCount, 4);
    assert.equal(afterClearDevice.earliestIgnoredPunchDate, "2019-12-30");
    assert.equal(afterClearDevice.latestIgnoredPunchDate, "2020-01-02");
    assert.equal(
      (await db.select({ id: biometricIgnoredPunchesTable.id })
        .from(biometricIgnoredPunchesTable)
        .where(eq(biometricIgnoredPunchesTable.deviceId, cutoffId))).length,
      4,
    );

    const beforeConcurrentEdits = {
      events: (await request(`/admin/biometric/events?deviceId=${cutoffId}`)).body.events.length,
      device: (await request(devicePath)).body.devices.find((device: { id: number }) => device.id === cutoffId),
      ignoredRows: (await db.select({ id: biometricIgnoredPunchesTable.id })
        .from(biometricIgnoredPunchesTable)
        .where(eq(biometricIgnoredPunchesTable.deviceId, cutoffId))).length,
    };
    const concurrentUpdates = await Promise.all([
      request(`${devicePath}/${cutoffId}`, "PUT", {
        name: "Cutoff test", direction: "device", enabled: true, importFromDate: "2020-01-04", staffAttendanceEnabled: false,
      }, undefined, true, testAdmin.id),
      request(`${devicePath}/${cutoffId}`, "PUT", {
        name: "Cutoff test", direction: "device", enabled: true, importFromDate: "2020-01-05", staffAttendanceEnabled: false,
      }, undefined, true, secondAdmin.id),
    ]);
    assert.ok(concurrentUpdates.every(result => result.status === 200));

    const concurrentHistory = await request(`${devicePath}/${cutoffId}/cutoff-history`);
    const chronologicalConcurrentEntries = concurrentHistory.body.slice(0, 2).reverse();
    assert.equal(chronologicalConcurrentEntries.length, 2);
    assert.equal(chronologicalConcurrentEntries[0].previousImportFromDate, null);
    assert.equal(chronologicalConcurrentEntries[1].previousImportFromDate, chronologicalConcurrentEntries[0].importFromDate);
    const actorByDate = new Map([
      ["2020-01-04", { id: testAdmin.id, name: testAdmin.name }],
      ["2020-01-05", { id: secondAdmin.id, name: secondAdmin.name }],
    ]);
    for (const entry of chronologicalConcurrentEntries) {
      const expectedActor = actorByDate.get(entry.importFromDate);
      assert.ok(expectedActor, `Unexpected concurrent cutoff date: ${entry.importFromDate}`);
      assert.equal(entry.changedByAdminId, expectedActor.id);
      assert.equal(entry.changedByAdminName, expectedActor.name);
    }
    const finalConcurrentDevice = (await request(devicePath)).body.devices.find((device: { id: number }) => device.id === cutoffId);
    assert.equal(finalConcurrentDevice.importFromDate, chronologicalConcurrentEntries[1].importFromDate);
    assert.equal((await request(`/admin/biometric/events?deviceId=${cutoffId}`)).body.events.length, beforeConcurrentEdits.events);
    assert.equal(finalConcurrentDevice.ignoredPunchCount, beforeConcurrentEdits.device.ignoredPunchCount);
    assert.equal(
      (await db.select({ id: biometricIgnoredPunchesTable.id })
        .from(biometricIgnoredPunchesTable)
        .where(eq(biometricIgnoredPunchesTable.deviceId, cutoffId))).length,
      beforeConcurrentEdits.ignoredRows,
    );

    const cutoffBeforeMatchingRace = finalConcurrentDevice.importFromDate;
    const matchingCutoff = "2020-01-06";
    const matchingUpdates = await Promise.all([
      request(`${devicePath}/${cutoffId}`, "PUT", {
        name: "Cutoff test", direction: "device", enabled: true, importFromDate: matchingCutoff, staffAttendanceEnabled: false,
      }, undefined, true, testAdmin.id),
      request(`${devicePath}/${cutoffId}`, "PUT", {
        name: "Cutoff test", direction: "device", enabled: true, importFromDate: matchingCutoff, staffAttendanceEnabled: false,
      }, undefined, true, secondAdmin.id),
    ]);
    assert.ok(matchingUpdates.every(result => result.status === 200));

    const matchingHistory = await request(`${devicePath}/${cutoffId}/cutoff-history`);
    const matchingTransitions = matchingHistory.body.filter(
      (entry: { previousImportFromDate: string | null; importFromDate: string }) =>
        entry.previousImportFromDate === cutoffBeforeMatchingRace && entry.importFromDate === matchingCutoff,
    );
    assert.equal(matchingTransitions.length, 1, "Concurrent saves of the same cutoff must create one transition");
    assert.equal(
      matchingHistory.body.filter((entry: { importFromDate: string }) => entry.importFromDate === matchingCutoff).length,
      1,
      "The matching cutoff date must appear in history only once",
    );
    assert.ok(
      [testAdmin.id, secondAdmin.id].includes(matchingTransitions[0].changedByAdminId),
      "The single transition must identify one of the submitting admins",
    );
    const finalMatchingDevice = (await request(devicePath)).body.devices.find(
      (device: { id: number }) => device.id === cutoffId,
    );
    assert.equal(finalMatchingDevice.importFromDate, matchingCutoff);
    assert.equal(finalMatchingDevice.importFromDate, matchingTransitions[0].importFromDate);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    if (ids.length) {
      await db.delete(biometricDeviceAllHistoryApprovalsTable)
        .where(inArray(biometricDeviceAllHistoryApprovalsTable.deviceId, ids));
      await db.delete(biometricDeviceCutoffHistoryTable).where(inArray(biometricDeviceCutoffHistoryTable.deviceId, ids));
      await db.delete(biometricIgnoredPunchesTable).where(inArray(biometricIgnoredPunchesTable.deviceId, ids));
      await db.delete(biometricEventsTable).where(inArray(biometricEventsTable.deviceId, ids));
      await db.delete(biometricDevicesTable).where(inArray(biometricDevicesTable.id, ids));
    }
    await db.delete(adminsTable).where(inArray(adminsTable.id, [secondAdmin.id, staleAdmin.id]));
  }
});

test("biometric offline alerts notify once, resolve on recovery, and ignore disabled devices", async () => {
  await ensureBiometricIgnoredPunchSchema(pool);
  const [gym] = await db.select({ id: gymsTable.id }).from(gymsTable).limit(1);
  const [admin] = await db.select({ id: adminsTable.id }).from(adminsTable).limit(1);
  assert.ok(gym, "Development fixture needs one branch");
  assert.ok(admin, "Development fixture needs an admin");
  const serialNumber = `ALERT-${randomUUID()}`;
  let deviceId: number | undefined;
  let disabledDeviceId: number | undefined;

  try {
    const [device] = await db.insert(biometricDevicesTable).values({
      serialNumber,
      gymId: gym.id,
      name: "Offline alert test",
      model: "F18",
      keyHash: "0".repeat(64),
      lastSeenAt: new Date(Date.now() - BIOMETRIC_OFFLINE_ALERT_AFTER_MS + 10_000),
    }).returning({ id: biometricDevicesTable.id });
    assert.ok(device);
    deviceId = device.id;
    const batchId = `biometric-device-offline:${device.id}`;
    const now = new Date();

    await syncBiometricOfflineAlerts(now);
    let alerts = await db.select().from(notificationsTable).where(
      and(eq(notificationsTable.batchId, batchId), eq(notificationsTable.recipientId, admin.id)),
    );
    assert.equal(alerts.length, 0, "Devices below the threshold must not alert");

    await db.update(biometricDevicesTable).set({
      lastSeenAt: new Date(Date.now() - BIOMETRIC_OFFLINE_ALERT_AFTER_MS - 1_000),
    }).where(eq(biometricDevicesTable.id, device.id));
    await syncBiometricOfflineAlerts(new Date());
    alerts = await db.select().from(notificationsTable).where(
      and(eq(notificationsTable.batchId, batchId), eq(notificationsTable.recipientId, admin.id)),
    );
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0]?.title, "Biometric device offline");
    assert.equal(alerts[0]?.readAt, null);

    await syncBiometricOfflineAlerts(new Date(now.getTime() + 60_000));
    alerts = await db.select().from(notificationsTable).where(
      and(eq(notificationsTable.batchId, batchId), eq(notificationsTable.recipientId, admin.id)),
    );
    assert.equal(alerts.length, 1, "Repeated checks must not duplicate an active alert");

    await db.update(biometricDevicesTable).set({ lastSeenAt: new Date() })
      .where(eq(biometricDevicesTable.id, device.id));
    await syncBiometricOfflineAlerts(new Date());
    alerts = await db.select().from(notificationsTable).where(
      and(eq(notificationsTable.batchId, batchId), eq(notificationsTable.recipientId, admin.id)),
    );
    assert.equal(alerts.length, 1, "Recovery updates the original alert");
    assert.equal(alerts[0]?.title, "Biometric device recovered");
    assert.ok(alerts[0]?.readAt);

    await db.update(biometricDevicesTable).set({
      enabled: true,
      lastSeenAt: new Date(Date.now() - BIOMETRIC_OFFLINE_ALERT_AFTER_MS - 1_000),
    }).where(eq(biometricDevicesTable.id, device.id));
    await syncBiometricOfflineAlerts(new Date());
    alerts = await db.select().from(notificationsTable).where(
      and(eq(notificationsTable.batchId, batchId), eq(notificationsTable.recipientId, admin.id)),
    );
    assert.equal(alerts[0]?.title, "Biometric device offline", "A later outage reopens the same alert");

    await db.update(biometricDevicesTable).set({ enabled: false })
      .where(eq(biometricDevicesTable.id, device.id));
    await syncBiometricOfflineAlerts(new Date());
    alerts = await db.select().from(notificationsTable).where(
      and(eq(notificationsTable.batchId, batchId), eq(notificationsTable.recipientId, admin.id)),
    );
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0]?.title, "Biometric device monitoring paused");
    assert.ok(alerts[0]?.readAt);

    const disabledSerial = `DISABLED-${randomUUID()}`;
    const [disabled] = await db.insert(biometricDevicesTable).values({
      serialNumber: disabledSerial,
      gymId: gym.id,
      name: "Disabled alert test",
      model: "F18",
      enabled: false,
      keyHash: "0".repeat(64),
      lastSeenAt: new Date(Date.now() - BIOMETRIC_OFFLINE_ALERT_AFTER_MS - 1_000),
    }).returning({ id: biometricDevicesTable.id });
    assert.ok(disabled);
    disabledDeviceId = disabled.id;
    const disabledBatchId = `biometric-device-offline:${disabled.id}`;
    await syncBiometricOfflineAlerts(new Date());
    const disabledAlerts = await db.select().from(notificationsTable).where(
      eq(notificationsTable.batchId, disabledBatchId),
    );
    assert.equal(disabledAlerts.length, 0, "Disabled devices must not create offline alerts");
  } finally {
    if (deviceId !== undefined) {
      await db.delete(notificationsTable).where(eq(notificationsTable.batchId, `biometric-device-offline:${deviceId}`));
      await db.delete(biometricDevicesTable).where(eq(biometricDevicesTable.id, deviceId));
    }
    if (disabledDeviceId !== undefined) {
      await db.delete(notificationsTable).where(eq(notificationsTable.batchId, `biometric-device-offline:${disabledDeviceId}`));
      await db.delete(biometricDevicesTable).where(eq(biometricDevicesTable.id, disabledDeviceId));
    }
  }
});
