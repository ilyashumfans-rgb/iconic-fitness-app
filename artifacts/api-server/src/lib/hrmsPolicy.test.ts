import assert from "node:assert/strict";
import test from "node:test";
import {
  canReleaseCandidateOffer,
  evaluateCandidateDecision,
  normalizePhoneForIdentityMatch,
  type CandidateStateForDecision,
} from "./hrmsPolicy";

const pendingCandidate: CandidateStateForDecision = {
  stage: "hr_screening",
  hrDecision: "pending",
  departmentDecision: "pending",
  cooDecision: "pending",
  mdDecision: "pending",
  cfoBudgetDecision: "pending",
  offerStatus: "not_ready",
};

test("hiring stages cannot skip HR, Department Head, COO, or the MD final interview", () => {
  assert.equal(evaluateCandidateDecision(pendingCandidate, {
    stage: "department",
    decision: "approved",
    note: "",
    scheduledAt: new Date(),
  }).ok, false);

  const afterHr = { ...pendingCandidate, stage: "department" as const, hrDecision: "approved" as const };
  assert.equal(evaluateCandidateDecision(afterHr, {
    stage: "coo",
    decision: "approved",
    note: "",
    scheduledAt: new Date(),
  }).ok, false);

  const afterDepartment = { ...afterHr, stage: "coo" as const, departmentDecision: "approved" as const };
  assert.equal(evaluateCandidateDecision(afterDepartment, {
    stage: "md",
    decision: "selected",
    note: "",
    scheduledAt: null,
  }).ok, false);

  const afterCoo = { ...afterDepartment, stage: "md" as const, cooDecision: "approved" as const };
  assert.equal(evaluateCandidateDecision(afterCoo, {
    stage: "md",
    decision: "selected",
    note: "",
    scheduledAt: new Date(),
  }).ok, true);
});

test("CFO approval is required before offers and is separate from MD selection", () => {
  const selected = {
    ...pendingCandidate,
    stage: "selected" as const,
    cooDecision: "approved" as const,
    mdDecision: "selected" as const,
  };
  assert.equal(canReleaseCandidateOffer(selected), false);
  assert.equal(evaluateCandidateDecision(selected, {
    stage: "cfo_budget",
    decision: "approved",
    note: "",
    scheduledAt: null,
  }).ok, true);
  assert.equal(canReleaseCandidateOffer({
    ...selected,
    cfoBudgetDecision: "approved",
  }), true);
  assert.equal(canReleaseCandidateOffer({
    ...selected,
    cfoBudgetDecision: "approved",
    mdDecision: "pending",
  }), false);
});

test("employee identity matching uses only a normalized last-ten-digit phone", () => {
  assert.equal(normalizePhoneForIdentityMatch("+91 (987) 654-3210"), "9876543210");
});
