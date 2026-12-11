import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { inArray } from "drizzle-orm";
import { db, usersTable, gymsTable, memberJourneyBranchLinksTable, biometricMappingsTable, biometricEventsTable, biometricDeviceAllHistoryApprovalsTable, biometricDevicesTable, type BiometricMapping } from "@workspace/db";
import { createBiometricRouter } from "../routes/biometric";
import { matchBiometricIdentity, mappingInput } from "./biometricMappings";

test("exact codes, temporal boundaries and ambiguous identities fail closed", () => {
  const first: BiometricMapping = { id: 1, deviceId: 1, gymId: 1, memberCode: "00042", userId: 10,
    identityType: "member", staffId: null, staffName: null, memberName: "First", memberReference: "CRM-A",
    validFrom: new Date(1000), validTo: new Date(2000), createdBy: 1, endedBy: 1,
    createdAt: new Date(500), endedAt: new Date(2000) };
  const second = { ...first, id: 2, userId: 20, validFrom: new Date(2000), validTo: null };
  const rows = [first, second];
  const match = (device: number, branch: number, code: string, time: number) => matchBiometricIdentity(rows, device, branch, code, new Date(time));
  assert.equal(match(1, 1, "00042", 1999).matchedUserId, 10);
  assert.equal(match(1, 1, "00042", 2000).matchedUserId, 20);
  assert.equal(match(1, 1, "00042", 999).matchedUserId, null);
  assert.equal(match(1, 1, "42", 1500).matchedUserId, null);
  assert.equal(match(2, 1, "00042", 1500).matchedUserId, null);
  assert.equal(match(1, 2, "00042", 1500).matchedUserId, null);
  assert.equal(matchBiometricIdentity([first, first], 1, 1, "00042", new Date(1500)).matchedUserId, null);
  assert.equal(mappingInput.safeParse({ memberCode: 42, userId: 10, expectedMappingId: null }).success, false);
  assert.equal(mappingInput.safeParse({ memberCode: "00042", userId: 10, expectedMappingId: null, faceTemplate: "x" }).success, false);
});

test("admin mappings isolate branches/devices, serialize collisions, and preserve receipt history", async () => {
  const gyms = await db.select({ id: gymsTable.id }).from(gymsTable).limit(2);
  assert.equal(gyms.length, 2, "Requires two development branches");
  const marker = randomUUID();
  const userIds: number[] = [], deviceIds: number[] = [];
  const app = express();
  app.use(express.json());
  app.use(createBiometricRouter((req, res, next) => {
    if (req.headers["x-test-admin"] !== "yes") { res.status(401).json({ error: "Unauthorized" }); return; }
    req.session = { adminId: 1 } as typeof req.session;
    next();
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const request = async (path: string, method = "GET", body?: unknown, key?: string, admin = true) => {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, { method,
      headers: { "Content-Type": "application/json", ...(admin ? { "x-test-admin": "yes" } : {}), ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() as any };
  };
  const path = "/admin/biometric/devices";
  try {
    for (let i = 0; i < 3; i++) {
      const [user] = await db.insert(usersTable).values({ name: `Mapping ${marker} ${i}`, email: `${marker}-${i}@example.invalid`, mobile: "0000000000",
        gender: "", avatarUrl: "", city: "", memberCode: "00042" }).returning();
      userIds.push(user.id);
      await db.insert(memberJourneyBranchLinksTable).values({ userId: user.id, gymId: gyms[i === 2 ? 1 : 0].id });
    }
    const makeDevice = async (gymId: number) => {
      const r = await request(path, "POST", { serialNumber: `TEST-${randomUUID()}`, gymId, name: "Mapping test", model: "F18", direction: "device", importFromDate: null, staffAttendanceEnabled: false, allHistoryConfirmed: true, verifiedOnSite: true });
      assert.equal(r.status, 201); deviceIds.push(r.body.device.id); return r.body;
    };
    const a = await makeDevice(gyms[0].id), b = await makeDevice(gyms[0].id), c = await makeDevice(gyms[1].id);
    const mapPath = `${path}/${a.device.id}/mappings`;
    const input = { memberCode: "00042", userId: userIds[0], expectedMappingId: null };
    assert.equal((await request(mapPath, "GET", undefined, undefined, false)).status, 401);
    assert.equal((await request(mapPath, "POST", input, undefined, false)).status, 401);
    assert.equal((await request(`${path}/${a.device.id}/members?search=Mapping`, "GET", undefined, undefined, false)).status, 401);
    const candidates = await request(`${path}/${a.device.id}/members?search=${encodeURIComponent(marker)}`);
    assert.deepEqual(candidates.body.map((u: any) => u.id).sort(), userIds.slice(0, 2).sort());
    assert.equal((await request(mapPath, "POST", { ...input, userId: userIds[2] })).status, 400);
    assert.equal((await request(`${path}/${c.device.id}/mappings`, "POST", input)).status, 400);
    const punch = async (device: any, code: string, occurredAt: string) => request("/biometric/ingest", "POST", { serialNumber: device.device.serialNumber, events: [{ memberCode: code, occurredAt, punchCode: "0" }] }, device.connectorKey, false);
    const before = new Date(Date.now() - 1000).toISOString();
    assert.equal((await punch(a, "00042", before)).body.accepted, 1);
    const collisions = await Promise.all([request(mapPath, "POST", input), request(mapPath, "POST", { ...input, userId: userIds[1] })]);
    assert.deepEqual(collisions.map(r => r.status).sort(), [200, 409]);
    let history = (await request(mapPath)).body;
    const first = history[0];
    const oldTime = new Date().toISOString();
    assert.equal((await punch(a, "00042", oldTime)).body.accepted, 1);
    assert.equal((await punch(b, "00042", oldTime)).body.accepted, 1);
    assert.equal((await punch(a, "42", oldTime)).body.accepted, 1);
    const nextUser = userIds.find(id => id !== first.userId && id !== userIds[2])!;
    assert.equal((await request(mapPath, "POST", { ...input, userId: nextUser, expectedMappingId: first.id })).status, 200);
    history = (await request(mapPath)).body;
    assert.equal(history.length, 2);
    assert.ok(history[1].validTo);
    const current = history[0];
    // Late arrival in the OLD interval still gets the OLD member.
    const delayedTime = new Date((new Date(first.validFrom).getTime() + new Date(history[1].validTo).getTime()) / 2).toISOString();
    await punch(a, "00042", delayedTime);
    const newTime = new Date().toISOString();
    await punch(a, "00042", newTime);
    // Retry after reassignment cannot rewrite the previously received record.
    assert.equal((await punch(a, "00042", oldTime)).body.accepted, 0);
    const attendance = (await request(`/admin/biometric/events?deviceId=${a.device.id}`)).body.events;
    assert.equal(attendance.find((e: any) => e.occurredAt === before).matchedUserId, null);
    assert.equal(attendance.find((e: any) => e.occurredAt === oldTime && e.memberCode === "00042").matchedUserId, first.userId);
    assert.equal(attendance.find((e: any) => e.occurredAt === delayedTime && e.memberCode === "00042").matchedUserId, first.userId);
    assert.equal(attendance.find((e: any) => e.occurredAt === newTime && e.memberCode === "00042").matchedUserId, nextUser);
    assert.equal(attendance.find((e: any) => e.memberCode === "42").matchedUserId, null);
    assert.equal((await request(`/admin/biometric/events?deviceId=${b.device.id}`)).body.events[0].matchedUserId, null);
    assert.equal((await request(`${path}/${b.device.id}/mappings`, "POST", { ...input, userId: nextUser })).status, 200);
    assert.equal((await request(`${path}/${c.device.id}/mappings`, "POST", { ...input, userId: userIds[2] })).status, 200);
    await punch(c, "00042", new Date().toISOString());
    assert.equal((await request(`/admin/biometric/events?deviceId=${c.device.id}`)).body.events[0].matchedUserId, userIds[2]);
    assert.equal((await request(mapPath, "POST", { ...input, userId: null, expectedMappingId: current.id })).status, 200);
    await punch(a, "00042", new Date().toISOString());
    assert.equal((await request(`/admin/biometric/events?deviceId=${a.device.id}`)).body.events[0].matchedUserId, null);
    assert.equal((await request(`/admin/biometric/events?deviceId=${a.device.id}&gymId=${gyms[1].id}`)).body.events.length, 0);
    await assert.rejects(db.insert(biometricMappingsTable).values({ deviceId: b.device.id, gymId: gyms[0].id, memberCode: "00042",
      userId: userIds[0], memberName: "Collision", memberReference: "x", validFrom: new Date(), createdBy: 1 }));
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (deviceIds.length) {
      await db.delete(biometricDeviceAllHistoryApprovalsTable)
        .where(inArray(biometricDeviceAllHistoryApprovalsTable.deviceId, deviceIds));
      await db.delete(biometricEventsTable).where(inArray(biometricEventsTable.deviceId, deviceIds));
      await db.delete(biometricMappingsTable).where(inArray(biometricMappingsTable.deviceId, deviceIds));
      await db.delete(biometricDevicesTable).where(inArray(biometricDevicesTable.id, deviceIds));
    }
    if (userIds.length) {
      await db.delete(memberJourneyBranchLinksTable).where(inArray(memberJourneyBranchLinksTable.userId, userIds));
      await db.delete(usersTable).where(inArray(usersTable.id, userIds));
    }
  }
});
