import assert from "node:assert/strict";
import test from "node:test";
import {
  FACE_DESCRIPTOR_LENGTH, FACE_MATCH_MAX_DISTANCE, FACE_MIN_MARGIN, LIVENESS_LIMITS,
  decideFaceMatch, decryptTemplate, encryptTemplate, enrolmentAnglesProblem, faceDistance, faceTemplateKey,
  issueFaceChallenge, livenessProblem, parseDescriptor, qualityProblem, verifyFaceChallenge,
  type Descriptor, type LivenessReport,
} from "./faceMatch";
import { KioskError } from "./kiosk";

// Deterministic pseudo-random descriptors shaped like face-api output (norm ~1).
function rng(seed: number) {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
}
function person(seed: number): Descriptor {
  const r = rng(seed);
  const v = Array.from({ length: FACE_DESCRIPTOR_LENGTH }, () => r() - 0.5);
  const n = Math.sqrt(v.reduce((a, b) => a + b * b, 0));
  return v.map((x) => x / n);
}
/** Moves `d` towards a random direction so the result sits ~`dist` away. */
function near(d: Descriptor, dist: number, seed: number): Descriptor {
  const noise = person(seed);
  const out = d.map((x, i) => x + noise[i]! * dist);
  return out;
}

test("descriptor validation rejects wrong length, non-numbers and degenerate vectors", () => {
  assert.throws(() => parseDescriptor([1, 2, 3]), KioskError);
  assert.throws(() => parseDescriptor(new Array(128).fill("x")), KioskError);
  assert.throws(() => parseDescriptor(new Array(128).fill(0)), KioskError);
  assert.equal(parseDescriptor(person(1)).length, 128);
});

test("confident match needs both a close distance and a clear margin", () => {
  const alice = person(10);
  const bob = person(20);
  const candidates = [
    { subjectType: "member" as const, subjectId: 1, descriptors: [alice, near(alice, 0.1, 11)] },
    { subjectType: "member" as const, subjectId: 2, descriptors: [bob] },
  ];
  const probe = [near(alice, 0.2, 12), near(alice, 0.2, 13)];
  const d = decideFaceMatch(probe, candidates);
  assert.equal(d.kind, "match");
  if (d.kind === "match") {
    assert.equal(d.subjectId, 1);
    assert.ok(d.distance <= FACE_MATCH_MAX_DISTANCE);
  }
  // A stranger is not matched.
  assert.equal(decideFaceMatch([person(99), near(person(99), 0.05, 98)], candidates).kind, "no_match");
});

test("look-alikes without a clear margin are low confidence, never guessed", () => {
  const twinA = person(30);
  const twinB = near(twinA, 0.04, 31);
  const candidates = [
    { subjectType: "member" as const, subjectId: 1, descriptors: [twinA] },
    { subjectType: "staff" as const, subjectId: 2, descriptors: [twinB] },
  ];
  const d = decideFaceMatch([near(twinA, 0.15, 32), near(twinA, 0.15, 33)], candidates);
  assert.equal(d.kind, "low_confidence");
  if (d.kind === "low_confidence") assert.ok(d.margin !== null && d.margin < FACE_MIN_MARGIN);
});

test("a borderline distance is low confidence, not a match", () => {
  const a = person(40);
  const probe = near(a, 0.5 / Math.sqrt(1), 41);
  const dist = faceDistance(probe, a);
  const d = decideFaceMatch([probe, probe], [{ subjectType: "member", subjectId: 1, descriptors: [a] }]);
  if (dist > FACE_MATCH_MAX_DISTANCE && dist <= 0.6) assert.equal(d.kind, "low_confidence");
  else if (dist > 0.6) assert.equal(d.kind, "no_match");
});

test("empty branch gallery is no match", () => {
  assert.equal(decideFaceMatch([person(1)], []).kind, "no_match");
});

test("templates are encrypted, owner-bound and tamper-evident", () => {
  const key = faceTemplateKey({ SESSION_SECRET: "test-secret" } as NodeJS.ProcessEnv);
  const list = [person(1), person(2), person(3)];
  const blob = encryptTemplate(list, "member:7", key);
  assert.ok(!blob.includes(String(list[0]![0]).slice(0, 6)), "plaintext numbers must not appear");
  const back = decryptTemplate(blob, "member:7", key);
  assert.equal(back.length, 3);
  assert.ok(faceDistance(back[0]!, list[0]!) < 1e-5);
  assert.throws(() => decryptTemplate(blob, "member:8", key), "a row moved to another person must not decrypt");
  const other = faceTemplateKey({ SESSION_SECRET: "other" } as NodeJS.ProcessEnv);
  assert.throws(() => decryptTemplate(blob, "member:7", other));
  assert.throws(() => faceTemplateKey({} as NodeJS.ProcessEnv), KioskError);
});

test("enrolment quality and angle checks", () => {
  const good = { brightness: 130, sharpness: 120, faceRatio: 0.4, centerOffset: 0.05, yaw: 0 };
  assert.equal(qualityProblem(good), null);
  assert.equal(qualityProblem({ ...good, brightness: 30 }), "too_dark");
  // Turned heads may sit further off-centre; front-facing captures may not.
  assert.equal(qualityProblem({ ...good, yaw: 0.2, centerOffset: 0.28 }), null);
  assert.equal(qualityProblem({ ...good, yaw: 0, centerOffset: 0.28 }), "off_center");
  assert.equal(qualityProblem({ ...good, yaw: -0.2, centerOffset: 0.4 }), "off_center");
  assert.equal(qualityProblem({ ...good, brightness: 250 }), "too_bright");
  assert.equal(qualityProblem({ ...good, sharpness: 5 }), "blurry");
  assert.equal(qualityProblem({ ...good, faceRatio: 0.1 }), "too_far");
  assert.equal(qualityProblem({ ...good, faceRatio: 0.9 }), "too_close");
  assert.equal(qualityProblem({ ...good, centerOffset: 0.4 }), "off_center");
  assert.equal(enrolmentAnglesProblem([good, { ...good, yaw: -0.2 }, { ...good, yaw: 0.2 }]), null);
  assert.equal(enrolmentAnglesProblem([good, good, good]), "angles_missing");
});

test("liveness challenge is signed, device-bound and expires", () => {
  const now = new Date("2026-12-10T05:00:00Z");
  const c = issueFaceChallenge(3, now, "secret", 0.2);
  assert.deepEqual(verifyFaceChallenge(c.token, 3, now, "secret").steps, ["blink", "turn"]);
  assert.throws(() => verifyFaceChallenge(c.token, 4, now, "secret"), KioskError);
  assert.throws(() => verifyFaceChallenge(c.token, 3, now, "other"), KioskError);
  assert.throws(() => verifyFaceChallenge(c.token, 3, new Date(now.getTime() + 60_000), "secret"), KioskError);
  assert.throws(() => verifyFaceChallenge(c.token.replace("blink-turn", "turn-blink"), 3, now, "secret"), KioskError);
});

test("liveness evidence: real-looking report passes, photo and screen patterns fail", () => {
  const live: LivenessReport = {
    completed: ["blink", "turn"], earBaseline: 0.3, earMin: 0.12, yawMin: -0.05, yawMax: 0.3,
    frames: 40, durationMs: 4000, glare: 0.01, deformation: 0.06,
  };
  const steps = ["blink", "turn"] as const;
  assert.equal(livenessProblem(live, [...steps]), null);
  // Printed photo: eyes never close.
  assert.equal(livenessProblem({ ...live, earMin: 0.29 }, [...steps]), "no_blink");
  // Photo turned by hand: nose stays on the eye line.
  assert.equal(livenessProblem({ ...live, yawMin: -0.05, yawMax: 0.08 }, [...steps]), "no_head_turn");
  // Phone/tablet screen: specular glare.
  assert.equal(livenessProblem({ ...live, glare: LIVENESS_LIMITS.maxGlare + 0.05 }, [...steps]), "screen_glare");
  // Rigid flat image.
  assert.equal(livenessProblem({ ...live, deformation: 0.005 }, [...steps]), "flat_image");
  // Steps out of order or too quick.
  assert.equal(livenessProblem({ ...live, completed: ["turn", "blink"] }, [...steps]), "challenge_incomplete");
  assert.equal(livenessProblem({ ...live, frames: 3 }, [...steps]), "challenge_timing");
});
