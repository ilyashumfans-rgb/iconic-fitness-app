import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { pool } from "@workspace/db";
import {
  FACE_DESCRIPTOR_LENGTH, FACE_TEMPLATE_KEY_VERSION, encryptTemplate, faceTemplateKey, issueFaceChallenge, templateOwner,
  type LivenessReport,
} from "./faceMatch";
import { challengeSecret, ensureFaceTables, faceStatuses, identifyFace, revokeFace, searchFacePeople } from "./faceStore";
import { hasActiveCrmPlan, loadDevice, processCrmFaceScan, type KioskDevice } from "./kioskStore";

// Development database, uniquely tagged fixtures removed afterwards.
const tag = randomUUID().slice(0, 8);
const memberId = 900_000_000 + Math.floor(Math.random() * 90_000_000);
const ids = { devices: [] as number[], directory: [] as number[] };
let gymId = 0;
let device: KioskDevice;
let activeId = 0;
let inactiveId = 0;
const actor = { kind: "admin" as const, id: null };

function person(seed: number): number[] {
  let s = seed;
  const v = Array.from({ length: FACE_DESCRIPTOR_LENGTH }, () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648 - 0.5; });
  const n = Math.sqrt(v.reduce((a, b) => a + b * b, 0));
  return v.map((x) => x / n);
}
const near = (d: number[], dist: number, seed: number) => { const n = person(seed); return d.map((x, i) => x + n[i]! * dist); };
const live: LivenessReport = { completed: [], earBaseline: 0.3, earMin: 0.12, yawMin: -0.25, yawMax: 0.25, frames: 30, durationMs: 3000, glare: 0.01, deformation: 0.06 };

async function addCrmTemplate(directoryId: number, descriptor: number[]) {
  const c = await pool.query<{ id: number }>(
    `INSERT INTO kiosk_face_consents (subject_type, subject_id, gym_id, decision, consent_version, consent_text_sha256, recorded_by_kind)
     VALUES ('crm', $1, $2, 'granted', 'crm-photo-default-v1', 'x', 'system_default') RETURNING id`, [directoryId, gymId]);
  await pool.query(
    `INSERT INTO kiosk_face_templates (subject_type, subject_id, gym_id, template_enc, key_version, sample_count, consent_id, enrolled_by_kind)
     VALUES ('crm', $1, $2, $3, $4, 1, $5, 'crm_photo')`,
    [directoryId, gymId, encryptTemplate([descriptor], templateOwner("crm", directoryId), faceTemplateKey()), FACE_TEMPLATE_KEY_VERSION, c.rows[0]!.id]);
}

before(async () => {
  await ensureFaceTables();
  const g = await pool.query<{ id: number; yoactiv_branch_id: number }>(`SELECT id, yoactiv_branch_id FROM gyms WHERE yoactiv_branch_id IS NOT NULL ORDER BY id LIMIT 1`);
  gymId = g.rows[0]!.id;
  const branch = g.rows[0]!.yoactiv_branch_id;
  const dev = await pool.query<{ id: number }>(
    `INSERT INTO kiosk_devices (gym_id, name, token_hash, paired_at) VALUES ($1, $2, $3, now()) RETURNING id`, [gymId, `CRM face test ${tag}`, "e".repeat(64)]);
  ids.devices.push(dev.rows[0]!.id);
  device = (await loadDevice(dev.rows[0]!.id))!;
  const insert = async (n: number, status: string) => (await pool.query<{ id: number }>(
    `INSERT INTO branch_member_directory (branch_id, member_id, name, mobile, normalized_mobile, status, memberships, source)
     VALUES ($1, $2, $3, $4, $4, $5, '[]'::jsonb, 'test') RETURNING id::int AS id`,
    [branch, memberId + n, `Crm Face ${n} ${tag}`, `98${String(memberId + n).slice(-8)}`, status])).rows[0]!.id;
  activeId = await insert(1, "Active");
  inactiveId = await insert(2, "Inactive");
  ids.directory.push(activeId, inactiveId);
  await addCrmTemplate(activeId, person(11));
  await addCrmTemplate(inactiveId, person(22));
});

after(async () => {
  await pool.query(`DELETE FROM kiosk_face_templates WHERE subject_type = 'crm' AND subject_id = ANY($1::int[])`, [ids.directory]);
  await pool.query(`DELETE FROM kiosk_face_consents WHERE subject_type = 'crm' AND subject_id = ANY($1::int[])`, [ids.directory]);
  await pool.query(`DELETE FROM kiosk_face_events WHERE subject_type = 'crm' AND subject_id = ANY($1::int[])`, [ids.directory]);
  await pool.query(`DELETE FROM kiosk_crm_attendance WHERE directory_id = ANY($1::bigint[])`, [ids.directory]);
  await pool.query(`DELETE FROM kiosk_attendance_audit WHERE device_id = ANY($1::int[])`, [ids.devices]);
  await pool.query(`DELETE FROM kiosk_face_challenge_nonces WHERE device_id = ANY($1::int[])`, [ids.devices]);
  await pool.query(`DELETE FROM branch_member_directory WHERE id = ANY($1::bigint[])`, [ids.directory]);
  await pool.query(`DELETE FROM kiosk_devices WHERE id = ANY($1::int[])`, [ids.devices]);
  await pool.end();
});

function identify(seed: number, d: number[]) {
  const c = issueFaceChallenge(device.id, new Date(), challengeSecret());
  return identifyFace(device, { challenge: c.token, probes: [near(d, 0.05, seed), near(d, 0.06, seed + 1)], liveness: { ...live, completed: c.steps } });
}

test("saved CRM plan terms decide eligibility; directory status only when no terms exist", () => {
  assert.equal(hasActiveCrmPlan([], "2026-12-10", "Active"), true);
  assert.equal(hasActiveCrmPlan([], "2026-12-10", "Inactive"), false);
  assert.equal(hasActiveCrmPlan([{ status: "active", startDate: "2026-01-01", expiryDate: "2026-12-09" }], "2026-12-10", "Active"), false);
  assert.equal(hasActiveCrmPlan([{ status: "active", startDate: "2026-01-01", expiryDate: "2026-12-10" }], "2026-12-10", "Inactive"), true);
  assert.equal(hasActiveCrmPlan([{ status: "active", startDate: "2026-12-11", expiryDate: "2027-12-10" }], "2026-12-10"), false);
});

test("a CRM member recognised from their photo template checks in, then out", async () => {
  const r = await identify(100, person(11));
  assert.equal(r.result, "accepted");
  assert.equal(r.action, "check_in");
  assert.equal(r.subjectType, "crm");
  const visit = await pool.query(`SELECT checked_out_at FROM kiosk_crm_attendance WHERE directory_id = $1`, [activeId]);
  assert.equal(visit.rowCount, 1);
  const out = await processCrmFaceScan({ device, token: "face", mode: "member", localId: null, at: new Date(Date.now() + 5 * 60_000), offline: false, method: "face", directoryId: activeId });
  assert.equal(out.action, "check_out");
  const audit = await pool.query(`SELECT count(*)::int AS n FROM kiosk_attendance_audit WHERE subject_type = 'crm' AND subject_id = $1 AND result = 'accepted'`, [activeId]);
  assert.equal(audit.rows[0].n, 2);
});

test("an inactive CRM member is recognised but refused", async () => {
  const r = await identify(200, person(22));
  assert.equal(r.result, "rejected");
  assert.equal(r.reasonCode, "membership_inactive");
});

test("turning off deletes the template, records the opt-out and stays off", async () => {
  const people = await searchFacePeople({ type: "crm", q: `Crm Face 1 ${tag}`, gymIds: [gymId], exactMobileOnly: false });
  assert.equal(people[0]?.id, activeId);
  assert.equal(people[0]?.face.enrolled, true);
  await assert.rejects(revokeFace("crm", activeId, actor, [gymId + 100_000]), /another branch/);
  await revokeFace("crm", activeId, actor, [gymId]);
  const status = (await faceStatuses("crm", [activeId])).get(activeId)!;
  assert.equal(status.enrolled, false);
  assert.equal(status.consent?.decision, "withdrawn");
  const r = await identify(300, person(11));
  assert.notEqual(r.result, "accepted");
});
