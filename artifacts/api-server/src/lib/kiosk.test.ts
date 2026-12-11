import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import {
  KIOSK_DUPLICATE_WINDOW_MS, decideKioskScan, deviceHealth, isLateArrival, newQrNonce,
  offlineSignaturePayload, parseDeviceCredential, personalQrToken, sha256Hex,
  validateOfflineTime, verifyOfflineSignature, verifyPersonalQrToken,
} from "./kiosk";

const SECRET = "unit-test-secret";
const at = new Date("2026-12-10T04:00:00Z"); // 09:30 IST

test("personal QR is opaque, signed and verified only with the server secret", () => {
  const nonce = newQrNonce();
  const token = personalQrToken(nonce, SECRET);
  assert.match(token, /^IFQ1\.[A-Za-z0-9_-]{24}\.[A-Za-z0-9_-]{22}$/);
  assert.equal(verifyPersonalQrToken(token, SECRET), nonce);
  assert.throws(() => verifyPersonalQrToken(token, "other-secret"), /could not be verified/);
  const tampered = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
  assert.throws(() => verifyPersonalQrToken(tampered, SECRET), /could not be verified/);
  assert.throws(() => verifyPersonalQrToken("v1.12.abc", SECRET), /not an Iconic Fitness attendance QR/);
});

test("no open session checks in; an open session checks out", () => {
  assert.deepEqual(decideKioskScan({ gymId: 1, at, open: null, lastAcceptedAt: null, completedVisitToday: false }), { kind: "check_in" });
  const open = { id: 7, gymId: 1, checkedInAt: new Date(at.getTime() - 3600_000) };
  const out = decideKioskScan({ gymId: 1, at, open, lastAcceptedAt: open.checkedInAt, completedVisitToday: false });
  assert.equal(out.kind, "check_out");
});

test("repeat scans inside the duplicate window are ignored", () => {
  const last = new Date(at.getTime() - KIOSK_DUPLICATE_WINDOW_MS + 1000);
  assert.equal(decideKioskScan({ gymId: 1, at, open: null, lastAcceptedAt: last, completedVisitToday: false }).kind, "duplicate");
  const outside = new Date(at.getTime() - KIOSK_DUPLICATE_WINDOW_MS - 1000);
  assert.equal(decideKioskScan({ gymId: 1, at, open: null, lastAcceptedAt: outside, completedVisitToday: false }).kind, "check_in");
});

test("rejections: other branch, out-of-order replay, completed member visit", () => {
  const otherBranch = decideKioskScan({ gymId: 2, at, open: { id: 1, gymId: 1, checkedInAt: new Date(at.getTime() - 600_000) }, lastAcceptedAt: null, completedVisitToday: false });
  assert.deepEqual(otherBranch.kind === "reject" && otherBranch.code, "other_branch");
  const stale = decideKioskScan({ gymId: 1, at, open: { id: 1, gymId: 1, checkedInAt: new Date(at.getTime() + 600_000) }, lastAcceptedAt: null, completedVisitToday: false });
  assert.deepEqual(stale.kind === "reject" && stale.code, "out_of_order");
  const done = decideKioskScan({ gymId: 1, at, open: null, lastAcceptedAt: null, completedVisitToday: true });
  assert.deepEqual(done.kind === "reject" && done.code, "visit_completed");
});

test("offline queue entries are bound to the device credential", () => {
  const token = "kd_" + "a".repeat(43);
  const key = sha256Hex(token);
  const item = { deviceId: 5, localId: "abcdefgh12", mode: "staff" as const, scannedAt: at.toISOString(), token: "IFQ1.x.y" };
  const signature = createHmac("sha256", key).update(offlineSignaturePayload(item)).digest("hex");
  assert.ok(verifyOfflineSignature({ ...item, signature }, key));
  assert.ok(!verifyOfflineSignature({ ...item, deviceId: 6, signature }, key), "another device cannot replay it");
  assert.ok(!verifyOfflineSignature({ ...item, scannedAt: new Date(at.getTime() - 1000).toISOString(), signature }, key), "time cannot be edited");
  assert.ok(!verifyOfflineSignature({ ...item, signature }, sha256Hex("kd_other")), "a different credential fails");
});

test("offline scan times are bounded", () => {
  const paired = new Date(at.getTime() - 86400_000 * 10);
  assert.equal(validateOfflineTime(new Date(at.getTime() - 3600_000), at, paired), null);
  assert.match(validateOfflineTime(new Date(at.getTime() + 10 * 60_000), at, paired)!, /future/);
  assert.match(validateOfflineTime(new Date(at.getTime() - 4 * 86400_000), at, paired)!, /too old/);
  assert.match(validateOfflineTime(new Date(at.getTime() - 3600_000), at, new Date(at.getTime() - 60_000))!, /predates/);
  assert.match(validateOfflineTime(new Date("nope"), at, paired)!, /invalid/);
});

test("late staff uses IST shift start plus grace", () => {
  const rule = { shiftStart: "09:30", graceMinutes: 15 };
  assert.equal(isLateArrival(new Date("2026-12-10T04:14:00Z"), rule), false); // 09:44 IST
  assert.equal(isLateArrival(new Date("2026-12-10T04:16:00Z"), rule), true); // 09:46 IST
});

test("device credentials and health", () => {
  assert.deepEqual(parseDeviceCredential(`12.kd_${"b".repeat(43)}`), { deviceId: 12, token: `kd_${"b".repeat(43)}` });
  assert.equal(parseDeviceCredential("12.short"), null);
  assert.equal(parseDeviceCredential(undefined), null);
  assert.equal(deviceHealth(new Date(at.getTime() - 60_000), null, at), "online");
  assert.equal(deviceHealth(new Date(at.getTime() - 3600_000), null, at), "offline");
  assert.equal(deviceHealth(null, null, at), "never_seen");
  assert.equal(deviceHealth(at, at, at), "revoked");
});
