import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { db, pool, usersTable } from "@workspace/db";
import { partnerRouteAccess, staffRouteAccess } from "./accessCatalog";
import { KioskError } from "./kiosk";
import {
  ensureKioskTables, kioskDashboard, loadDevice, personalQr, processKioskScan,
  type Eligibility, type KioskDevice,
} from "./kioskStore";

// Runs against the development database with uniquely tagged fixtures that
// are removed afterwards. Member eligibility is stubbed (no Clerk calls).
const tag = randomUUID().slice(0, 8);
let gymA = 0;
let gymB = 0;
let deviceA: KioskDevice;
let deviceB: KioskDevice;
let staffA = 0;
let staffInactive = 0;
let memberId = 0;
const ids = { devices: [] as number[], staff: [] as number[], users: [] as number[] };

const allow: Eligibility = { member: async () => undefined };
const deny: Eligibility = { member: async () => { throw new KioskError(403, "No active membership with access to this branch.", "membership_inactive"); } };

async function device(gymId: number): Promise<KioskDevice> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO kiosk_devices (gym_id, name, token_hash, paired_at) VALUES ($1, $2, $3, now() - interval '5 days') RETURNING id`,
    [gymId, `Kiosk test ${tag}`, "f".repeat(64)]);
  ids.devices.push(rows[0]!.id);
  return (await loadDevice(rows[0]!.id))!;
}

async function staff(gymId: number, active = true): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO staff (name, email, password_hash, staff_category, gym_id, permissions, is_active)
     VALUES ($1, $2, 'test-login-disabled', 'trainer', $3, '{}', $4) RETURNING id`,
    [`Kiosk Staff ${tag}`, `kiosk-${tag}-${ids.staff.length}@example.invalid`, gymId, active]);
  ids.staff.push(rows[0]!.id);
  return rows[0]!.id;
}

const base = new Date(Date.now() - 6 * 3600_000);
const minutes = (n: number) => new Date(base.getTime() + n * 60_000);
const scan = (d: KioskDevice, token: string, mode: "member" | "staff", at: Date, extra: Partial<{ localId: string; offline: boolean }> = {}, el: Eligibility = allow) =>
  processKioskScan({ device: d, token, mode, at, localId: extra.localId ?? null, offline: extra.offline ?? false }, el);

before(async () => {
  await ensureKioskTables();
  const gyms = await pool.query<{ id: number }>(`SELECT id FROM gyms ORDER BY id LIMIT 2`);
  assert.equal(gyms.rows.length, 2, "Development fixture needs two gyms");
  gymA = gyms.rows[0]!.id;
  gymB = gyms.rows[1]!.id;
  deviceA = await device(gymA);
  deviceB = await device(gymB);
  staffA = await staff(gymA);
  staffInactive = await staff(gymA, false);
  const [user] = await db.insert(usersTable).values({
    name: `Kiosk Member ${tag}`, email: `kiosk-member-${tag}@example.invalid`, mobile: "",
    gender: "other", avatarUrl: "", city: "", memberCode: `KT-${tag}`,
  } as typeof usersTable.$inferInsert).returning({ id: usersTable.id });
  memberId = user!.id;
  ids.users.push(memberId);
});

after(async () => {
  await pool.query(`DELETE FROM kiosk_attendance_audit WHERE device_id = ANY($1::int[])`, [ids.devices]);
  await pool.query(`DELETE FROM kiosk_staff_attendance WHERE staff_id = ANY($1::int[])`, [ids.staff]);
  await pool.query(`DELETE FROM checkins WHERE user_id = ANY($1::int[])`, [ids.users]);
  await pool.query(`DELETE FROM attendance_qr_tokens WHERE (subject_type = 'staff' AND subject_id = ANY($1::int[])) OR (subject_type = 'member' AND subject_id = ANY($2::int[]))`, [ids.staff, ids.users]);
  await pool.query(`DELETE FROM kiosk_devices WHERE id = ANY($1::int[])`, [ids.devices]);
  await pool.query(`DELETE FROM staff WHERE id = ANY($1::int[])`, [ids.staff]);
  await pool.query(`DELETE FROM users WHERE id = ANY($1::int[])`, [ids.users]);
  await pool.end();
});

test("staff: check-in, duplicate ignored, check-out, then HR-visible session", async () => {
  const { token } = await personalQr("staff", staffA);
  const first = await scan(deviceA, token, "staff", minutes(0));
  assert.equal(first.result, "accepted");
  assert.equal(first.action, "check_in");
  const dup = await scan(deviceA, token, "staff", minutes(0.5));
  assert.equal(dup.result, "duplicate");
  const out = await scan(deviceA, token, "staff", minutes(240));
  assert.equal(out.action, "check_out");
  const { rows } = await pool.query(`SELECT checked_in_at, checked_out_at, device_in_id FROM kiosk_staff_attendance WHERE staff_id = $1`, [staffA]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].device_in_id, deviceA.id);
  assert.equal(new Date(rows[0].checked_out_at).getTime(), minutes(240).getTime());
  const audits = await pool.query(`SELECT result FROM kiosk_attendance_audit WHERE subject_type = 'staff' AND subject_id = $1 ORDER BY id`, [staffA]);
  assert.deepEqual(audits.rows.map((r) => r.result), ["accepted", "duplicate", "accepted"]);
});

test("staff rejections: wrong branch, inactive, wrong mode, rotated QR", async () => {
  const { token } = await personalQr("staff", staffA);
  const wrongBranch = await scan(deviceB, token, "staff", minutes(300));
  assert.equal(wrongBranch.reasonCode, "wrong_branch");
  const wrongMode = await scan(deviceA, token, "member", minutes(300));
  assert.equal(wrongMode.reasonCode, "wrong_mode");
  const inactive = await scan(deviceA, (await personalQr("staff", staffInactive)).token, "staff", minutes(300));
  assert.equal(inactive.reasonCode, "staff_inactive");
  await personalQr("staff", staffA, true);
  const rotated = await scan(deviceA, token, "staff", minutes(300));
  assert.equal(rotated.reasonCode, "rotated_qr");
  const rejected = await pool.query(`SELECT count(*)::int AS n FROM kiosk_attendance_audit WHERE device_id = ANY($1::int[]) AND result = 'rejected'`, [ids.devices]);
  assert.ok(rejected.rows[0].n >= 4, "every rejection is audited");
});

test("offline replay keeps the original time, re-applies rules and is idempotent", async () => {
  const { token } = await personalQr("staff", staffA);
  const localId = `offline-${tag}`;
  const replay = await scan(deviceA, token, "staff", minutes(320), { localId, offline: true });
  assert.equal(replay.action, "check_in");
  assert.equal(replay.at, minutes(320).toISOString());
  const again = await scan(deviceA, token, "staff", minutes(320), { localId, offline: true });
  assert.equal(again.result, "accepted");
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM kiosk_staff_attendance WHERE staff_id = $1`, [staffA]);
  assert.equal(rows[0].n, 2, "a replayed queue entry is not applied twice");
  const older = await scan(deviceA, token, "staff", minutes(310), { localId: `older-${tag}`, offline: true });
  assert.equal(older.reasonCode, "out_of_order");
  const offlineAudit = await pool.query(`SELECT offline FROM kiosk_attendance_audit WHERE device_id = $1 AND local_id = $2`, [deviceA.id, localId]);
  assert.equal(offlineAudit.rows[0].offline, true);
});

test("members: eligibility is enforced on check-in, then one visit per branch per day", async () => {
  const { token } = await personalQr("member", memberId);
  const denied = await scan(deviceA, token, "member", minutes(0), {}, deny);
  assert.equal(denied.reasonCode, "membership_inactive");
  const checkin = await scan(deviceA, token, "member", minutes(5));
  assert.equal(checkin.action, "check_in");
  const elsewhere = await scan(deviceB, token, "member", minutes(30));
  assert.equal(elsewhere.reasonCode, "other_branch");
  const checkout = await scan(deviceA, token, "member", minutes(90));
  assert.equal(checkout.action, "check_out");
  const again = await scan(deviceA, token, "member", minutes(120));
  assert.equal(again.reasonCode, "visit_completed");
  const visits = await pool.query(`SELECT method, checked_out_at FROM checkins WHERE user_id = $1`, [memberId]);
  assert.equal(visits.rows.length, 1);
  assert.equal(visits.rows[0].method, "qr_attendance");
});

test("dashboards are scoped to the caller's branches", async () => {
  const scoped = await kioskDashboard([gymB], null);
  assert.deepEqual(scoped.branches.map((b) => b.id), [gymB]);
  assert.ok(scoped.devices.every((d) => d.gymId === gymB));
  assert.ok(scoped.recent.every((r: { gymId: number }) => r.gymId === gymB));
  await assert.rejects(kioskDashboard([gymB], gymA), /not found in your scope/);
  const central = await kioskDashboard(null, gymA);
  assert.equal(central.selectedGymId, gymA);
  assert.equal(staffRouteAccess("/staff/kiosk/dashboard", "GET")?.permission, "kiosk.dashboard");
  assert.equal(staffRouteAccess("/STAFF/Kiosk/Dashboard/", "GET")?.permission, "kiosk.dashboard");
  assert.equal(staffRouteAccess("/staff/attendance-qr", "GET")?.permission, null);
  assert.equal(partnerRouteAccess("/partner/kiosk/dashboard", "GET")?.permission, "checkins");
});
