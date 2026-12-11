import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { db, pool, usersTable } from "@workspace/db";
import { FACE_DESCRIPTOR_LENGTH, issueFaceChallenge, type LivenessReport } from "./faceMatch";
import {
  challengeSecret, enrolFace, ensureFaceTables, faceStatuses, identifyFace, recordConsent, revokeFace, searchFacePeople,
} from "./faceStore";
import { loadDevice, type Eligibility, type KioskDevice } from "./kioskStore";

// Development database, uniquely tagged fixtures removed afterwards.
const tag = randomUUID().slice(0, 8);
const ids = { devices: [] as number[], users: [] as number[], staff: [] as number[] };
let gymA = 0;
let gymB = 0;
let deviceA: KioskDevice;
let memberA = 0;
let memberB = 0;
let staffA = 0;
const allow: Eligibility = { member: async () => undefined };
const actor = { kind: "admin" as const, id: null };

function rng(seed: number) {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
}
function person(seed: number): number[] {
  const r = rng(seed);
  const v = Array.from({ length: FACE_DESCRIPTOR_LENGTH }, () => r() - 0.5);
  const n = Math.sqrt(v.reduce((a, b) => a + b * b, 0));
  return v.map((x) => x / n);
}
const near = (d: number[], dist: number, seed: number) => { const n = person(seed); return d.map((x, i) => x + n[i]! * dist); };
const q = (yaw: number) => ({ brightness: 130, sharpness: 120, faceRatio: 0.4, centerOffset: 0.05, yaw });
const samples = (d: number[], seed: number) => [
  { descriptor: near(d, 0.05, seed), quality: q(0) },
  { descriptor: near(d, 0.08, seed + 1), quality: q(-0.2) },
  { descriptor: near(d, 0.08, seed + 2), quality: q(0.2) },
];
const live: LivenessReport = { completed: [], earBaseline: 0.3, earMin: 0.12, yawMin: -0.25, yawMax: 0.25, frames: 30, durationMs: 3000, glare: 0.01, deformation: 0.06 };
function challenge(d: KioskDevice) {
  const c = issueFaceChallenge(d.id, new Date(), challengeSecret());
  return { token: c.token, report: { ...live, completed: c.steps } };
}

before(async () => {
  await ensureFaceTables();
  const gyms = await pool.query<{ id: number }>(`SELECT id FROM gyms ORDER BY id LIMIT 2`);
  gymA = gyms.rows[0]!.id;
  gymB = gyms.rows[1]!.id;
  const dev = await pool.query<{ id: number }>(
    `INSERT INTO kiosk_devices (gym_id, name, token_hash, paired_at) VALUES ($1, $2, $3, now()) RETURNING id`, [gymA, `Face test ${tag}`, "f".repeat(64)]);
  ids.devices.push(dev.rows[0]!.id);
  deviceA = (await loadDevice(dev.rows[0]!.id))!;
  for (const n of ["A", "B"]) {
    const [u] = await db.insert(usersTable).values({
      name: `Face Member ${n} ${tag}`, email: `face-${n}-${tag}@example.invalid`, mobile: "",
      gender: "other", avatarUrl: "", city: "", memberCode: `FT-${n}-${tag}`,
    } as typeof usersTable.$inferInsert).returning({ id: usersTable.id });
    ids.users.push(u!.id);
  }
  [memberA, memberB] = ids.users as [number, number];
  const s = await pool.query<{ id: number }>(
    `INSERT INTO staff (name, email, password_hash, staff_category, gym_id, permissions, is_active)
     VALUES ($1, $2, 'test-login-disabled', 'trainer', $3, '{}', true) RETURNING id`, [`Face Staff ${tag}`, `face-staff-${tag}@example.invalid`, gymA]);
  staffA = s.rows[0]!.id;
  ids.staff.push(staffA);
});

after(async () => {
  await pool.query(`DELETE FROM kiosk_face_templates WHERE (subject_type = 'member' AND subject_id = ANY($1::int[])) OR (subject_type = 'staff' AND subject_id = ANY($2::int[]))`, [ids.users, ids.staff]);
  await pool.query(`DELETE FROM kiosk_face_consents WHERE (subject_type = 'member' AND subject_id = ANY($1::int[])) OR (subject_type = 'staff' AND subject_id = ANY($2::int[]))`, [ids.users, ids.staff]);
  await pool.query(`DELETE FROM kiosk_face_events WHERE (subject_type = 'member' AND subject_id = ANY($1::int[])) OR (subject_type = 'staff' AND subject_id = ANY($2::int[]))`, [ids.users, ids.staff]);
  await pool.query(`DELETE FROM kiosk_face_challenge_nonces WHERE device_id = ANY($1::int[])`, [ids.devices]);
  await pool.query(`DELETE FROM kiosk_attendance_audit WHERE device_id = ANY($1::int[])`, [ids.devices]);
  await pool.query(`DELETE FROM kiosk_staff_attendance WHERE staff_id = ANY($1::int[])`, [ids.staff]);
  await pool.query(`DELETE FROM checkins WHERE user_id = ANY($1::int[])`, [ids.users]);
  await pool.query(`DELETE FROM kiosk_devices WHERE id = ANY($1::int[])`, [ids.devices]);
  await pool.query(`DELETE FROM staff WHERE id = ANY($1::int[])`, [ids.staff]);
  await pool.query(`DELETE FROM users WHERE id = ANY($1::int[])`, [ids.users]);
  await pool.end();
});

const faceA = person(1001);
const faceB = person(2002);
const faceStaff = person(3003);

test("consent gating: no enrolment without a fresh granted consent; declining blocks it", async () => {
  await assert.rejects(enrolFace({ subjectType: "member", subjectId: memberA, gymId: gymA, samples: samples(faceA, 1), actor }), /consent/i);
  await recordConsent({ subjectType: "member", subjectId: memberA, gymId: gymA, decision: "declined", actor });
  await assert.rejects(enrolFace({ subjectType: "member", subjectId: memberA, gymId: gymA, samples: samples(faceA, 1), actor }), /consent/i);
  await recordConsent({ subjectType: "member", subjectId: memberA, gymId: gymA, decision: "granted", actor });
  // Consent recorded for another branch does not cover this one.
  await assert.rejects(enrolFace({ subjectType: "member", subjectId: memberA, gymId: gymB, samples: samples(faceA, 1), actor }), /consent/i);
  // Stale consent (older than 30 minutes) is not enough.
  await assert.rejects(enrolFace({ subjectType: "member", subjectId: memberA, gymId: gymA, samples: samples(faceA, 1), actor, now: new Date(Date.now() + 31 * 60_000) }), /consent/i);
  const r = await enrolFace({ subjectType: "member", subjectId: memberA, gymId: gymA, samples: samples(faceA, 1), actor });
  assert.equal(r.enrolled, true);
  assert.equal(r.reEnrolled, false);
});

test("enrolment rejects poor quality, missing angles, mixed people and duplicate faces", async () => {
  await recordConsent({ subjectType: "member", subjectId: memberB, gymId: gymA, decision: "granted", actor });
  const bad = samples(faceB, 5);
  bad[0]!.quality = { ...bad[0]!.quality, brightness: 20 };
  await assert.rejects(enrolFace({ subjectType: "member", subjectId: memberB, gymId: gymA, samples: bad, actor }), /quality/);
  await assert.rejects(enrolFace({ subjectType: "member", subjectId: memberB, gymId: gymA, samples: samples(faceB, 5).map((s) => ({ ...s, quality: q(0) })), actor }), /straight/);
  const mixed = samples(faceB, 5);
  mixed[2]!.descriptor = person(777);
  await assert.rejects(enrolFace({ subjectType: "member", subjectId: memberB, gymId: gymA, samples: mixed, actor }), /same person/);
  // Member B presenting member A's face is refused as a duplicate.
  await assert.rejects(enrolFace({ subjectType: "member", subjectId: memberB, gymId: gymA, samples: samples(faceA, 9), actor }), /already enrolled/);
  const ok = await enrolFace({ subjectType: "member", subjectId: memberB, gymId: gymA, samples: samples(faceB, 5), actor });
  assert.equal(ok.enrolled, true);
});

test("template privacy: stored encrypted, never in status or search results", async () => {
  const { rows } = await pool.query<{ template_enc: string }>(`SELECT template_enc FROM kiosk_face_templates WHERE subject_type = 'member' AND subject_id = $1`, [memberA]);
  assert.match(rows[0]!.template_enc, /^v1\./);
  assert.ok(!rows[0]!.template_enc.includes(faceA[0]!.toFixed(4)));
  const status = (await faceStatuses("member", [memberA])).get(memberA)!;
  assert.equal(status.enrolled, true);
  const json = JSON.stringify({ status, search: await searchFacePeople({ type: "member", q: `Face Member A ${tag}`, gymIds: null, exactMobileOnly: false }) });
  assert.ok(!/template|descriptor|v1\./i.test(json), json);
});

test("identify: enrolled member checks in by face; stranger and replayed challenge are rejected", async () => {
  const c1 = challenge(deviceA);
  const ok = await identifyFace(deviceA, { challenge: c1.token, probes: [near(faceA, 0.15, 50), near(faceA, 0.15, 51)], liveness: c1.report }, allow);
  assert.equal(ok.result, "accepted", ok.message);
  assert.equal(ok.action, "check_in");
  const audit = await pool.query(`SELECT method, match_distance FROM kiosk_attendance_audit WHERE device_id = $1 AND result = 'accepted'`, [deviceA.id]);
  assert.equal(audit.rows[0].method, "face");
  assert.ok(audit.rows[0].match_distance > 0);

  const replay = await identifyFace(deviceA, { challenge: c1.token, probes: [near(faceA, 0.15, 52), near(faceA, 0.15, 53)], liveness: c1.report }, allow);
  assert.equal(replay.reasonCode, "face_liveness_failed");

  const c2 = challenge(deviceA);
  const stranger = await identifyFace(deviceA, { challenge: c2.token, probes: [person(4040), near(person(4040), 0.05, 1)], liveness: c2.report }, allow);
  assert.equal(stranger.reasonCode, "face_no_match");
});

test("identify: failed liveness never reaches matching", async () => {
  const c = challenge(deviceA);
  const photo = await identifyFace(deviceA, { challenge: c.token, probes: [near(faceB, 0.1, 60), near(faceB, 0.1, 61)], liveness: { ...c.report, earMin: 0.3 } }, allow);
  assert.equal(photo.reasonCode, "face_liveness_failed");
  assert.equal(photo.subjectType, null);
});

test("staff are identified at their branch and follow staff attendance rules", async () => {
  await recordConsent({ subjectType: "staff", subjectId: staffA, gymId: gymA, decision: "granted", actor });
  await enrolFace({ subjectType: "staff", subjectId: staffA, gymId: gymA, samples: samples(faceStaff, 70), actor });
  const c = challenge(deviceA);
  const r = await identifyFace(deviceA, { challenge: c.token, probes: [near(faceStaff, 0.12, 71), near(faceStaff, 0.12, 72)], liveness: c.report }, allow);
  assert.equal(r.result, "accepted", r.message);
  assert.equal(r.subjectType, "staff");
});

test("revoking deletes the template; the person can no longer be identified", async () => {
  await revokeFace("member", memberB, actor, null);
  const t = await pool.query(`SELECT 1 FROM kiosk_face_templates WHERE subject_type = 'member' AND subject_id = $1`, [memberB]);
  assert.equal(t.rowCount, 0);
  const status = (await faceStatuses("member", [memberB])).get(memberB)!;
  assert.equal(status.enrolled, false);
  assert.equal(status.consent?.decision, "withdrawn");
  const c = challenge(deviceA);
  const r = await identifyFace(deviceA, { challenge: c.token, probes: [near(faceB, 0.1, 80), near(faceB, 0.1, 81)], liveness: c.report }, allow);
  assert.equal(r.reasonCode, "face_no_match");
  await assert.rejects(revokeFace("member", memberB, actor, null), /No face template/);
  // Branch-scoped staff cannot revoke someone enrolled elsewhere.
  await assert.rejects(revokeFace("member", memberA, { kind: "staff", id: 1 }, [gymB]), /another branch/);
  // Nor can they delete it by declining at their branch, or overwrite it by enrolling at their branch.
  const staffB = { kind: "staff" as const, id: 1 };
  await assert.rejects(recordConsent({ subjectType: "member", subjectId: memberA, gymId: gymB, decision: "declined", actor: staffB, gymScope: [gymB] }), /another branch/);
  await assert.rejects(recordConsent({ subjectType: "member", subjectId: memberA, gymId: gymA, decision: "declined", actor: staffB, gymScope: [gymB] }), /your branch/);
  await assert.rejects(enrolFace({ subjectType: "member", subjectId: memberA, gymId: gymB, samples: samples(faceA, 90), actor: staffB, gymScope: [gymB] }), /another branch/);
  const kept = await pool.query(`SELECT gym_id FROM kiosk_face_templates WHERE subject_type = 'member' AND subject_id = $1`, [memberA]);
  assert.equal(kept.rows[0]?.gym_id, gymA);
  const events = await pool.query(`SELECT action FROM kiosk_face_events WHERE subject_type = 'member' AND subject_id = $1 ORDER BY id`, [memberB]);
  assert.deepEqual(events.rows.map((e) => e.action).filter((a) => a !== "enrol_rejected"), ["consent_granted", "enrolled", "revoked"]);
});
