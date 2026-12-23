import test from "node:test";
import assert from "node:assert/strict";
import {
  AI360_CRM_BRANCHES,
  AI360_CRM_FIXTURES,
  AI360_CRM_ROSTER,
  canAccessAi360Branch,
  canCloseAi360Task,
  reachedAi360StaffedThresholds,
  resolveUniqueBranchManager,
  routeSyntheticLead,
  ai360TaskIsOverdue,
  type Ai360CrmFixture,
  type Ai360RosterPerson,
} from "./ai360Crm";

const fixture = (id: string) => {
  const result = AI360_CRM_FIXTURES.find((item) => item.id === id);
  assert.ok(result, `fixture ${id} exists`);
  return result;
};

test("CRM 360 staging is limited to the two named pilot branches and synthetic staff reviews", () => {
  assert.deepEqual(AI360_CRM_BRANCHES.map((branch) => branch.gymId), [15, 20]);
  assert.equal(fixture("staff-review-18").gymId, 15);
  assert.equal(fixture("staff-review-19").gymId, 20);
  assert.ok(AI360_CRM_FIXTURES.every((item) => item.label.includes("synthetic")));
  assert.ok(AI360_CRM_ROSTER.every((person) => person.ref.startsWith("fixture:")));
});

test("unique active branch manager resolves for each branch and missing or ambiguous rosters raise exceptions", () => {
  for (const gymId of [15, 20]) {
    const resolved = resolveUniqueBranchManager(AI360_CRM_ROSTER, gymId);
    assert.ok(resolved.manager);
    assert.equal(resolved.exception, null);
  }
  const branchRoster = AI360_CRM_ROSTER.filter((person) => person.gymId === 15);
  assert.deepEqual(resolveUniqueBranchManager(branchRoster.filter((person) => person.role !== "club_manager"), 15), {
    manager: null,
    exception: "missing_manager",
  });
  assert.deepEqual(resolveUniqueBranchManager([
    ...branchRoster,
    { ...branchRoster.find((person) => person.role === "club_manager")!, ref: "fixture:brookefield:club-manager-2" },
  ], 15), {
    manager: null,
    exception: "ambiguous_manager",
  });
});

test("lead routing preserves reconciled owners, sends backlog to manager review, and blocks duplicates and opt-outs", () => {
  const owned = routeSyntheticLead({ fixture: fixture("lead-owned-01"), roster: AI360_CRM_ROSTER, roundRobinIndex: 0 });
  assert.deepEqual(owned, { status: "preserved", assigneeRef: "fixture:indiranagar:sales-01" });
  assert.equal(routeSyntheticLead({ fixture: fixture("lead-backlog-01"), roster: AI360_CRM_ROSTER, roundRobinIndex: 0 }).status, "manager_review");
  assert.equal(routeSyntheticLead({ fixture: fixture("lead-duplicate-01"), roster: AI360_CRM_ROSTER, roundRobinIndex: 0 }).status, "suppressed");
  assert.equal(routeSyntheticLead({ fixture: fixture("lead-optout-01"), roster: AI360_CRM_ROSTER, roundRobinIndex: 0 }).status, "suppressed");
  assert.equal(routeSyntheticLead({ fixture: fixture("lead-owner-conflict-01"), roster: AI360_CRM_ROSTER, roundRobinIndex: 0 }).status, "manager_review");
});

test("new unique leads round-robin only across active on-shift sales staff in the same branch", () => {
  const first = routeSyntheticLead({ fixture: fixture("lead-new-01"), roster: AI360_CRM_ROSTER, roundRobinIndex: 0 });
  const second = routeSyntheticLead({ fixture: fixture("lead-new-02"), roster: AI360_CRM_ROSTER, roundRobinIndex: 1 });
  const otherBranch = routeSyntheticLead({ fixture: fixture("lead-new-20-01"), roster: AI360_CRM_ROSTER, roundRobinIndex: 0 });
  assert.equal(first.status, "assigned");
  assert.equal(second.status, "assigned");
  assert.equal(otherBranch.status, "assigned");
  if (first.status !== "assigned" || second.status !== "assigned" || otherBranch.status !== "assigned") return;
  assert.notEqual(first.assignee.ref, second.assignee.ref);
  assert.equal(first.assignee.gymId, 15);
  assert.equal(second.assignee.gymId, 15);
  assert.equal(otherBranch.assignee.gymId, 20);
  const unavailable = AI360_CRM_ROSTER.map((person) =>
    person.gymId === 20 && person.role === "sales_executive" ? { ...person, onShift: false } : person,
  );
  const managerQueue = routeSyntheticLead({ fixture: fixture("lead-new-20-01"), roster: unavailable, roundRobinIndex: 0 });
  assert.equal(managerQueue.status, "manager_review");
});

test("missing and ambiguous managers are exceptions, never guessed assignees", () => {
  const base = AI360_CRM_ROSTER.filter((person) => person.gymId === 15 && person.role === "sales_executive");
  const noManager = routeSyntheticLead({ fixture: fixture("lead-new-01"), roster: base, roundRobinIndex: 0 });
  assert.equal(noManager.status, "manager_review");
  if (noManager.status === "manager_review") assert.equal(noManager.manager, null);
  const twoManagers: Ai360RosterPerson[] = [
    ...base,
    { ref: "manager-a", name: "Manager A", gymId: 15, role: "club_manager", active: true, onShift: true },
    { ref: "manager-b", name: "Manager B", gymId: 15, role: "club_manager", active: true, onShift: true },
  ];
  const backlog = { ...fixture("lead-backlog-01"), ownerEvidence: "none" as const };
  const ambiguous = routeSyntheticLead({ fixture: backlog, roster: twoManagers, roundRobinIndex: 0 });
  assert.equal(ambiguous.status, "manager_review");
  if (ambiguous.status === "manager_review") assert.equal(ambiguous.manager, null);
});

test("staffed escalation thresholds are exact and closed records never stay overdue", () => {
  const boundaries = [
    [4, []], [5, [5]], [14, [5]], [15, [5, 15]], [29, [5, 15]],
    [30, [5, 15, 30]], [59, [5, 15, 30]], [60, [5, 15, 30, 60]],
    [119, [5, 15, 30, 60]], [120, [5, 15, 30, 60, 120]],
  ] as const;
  for (const [minutes, expected] of boundaries) {
    assert.deepEqual(reachedAi360StaffedThresholds(minutes), expected);
  }
  const now = new Date("2026-12-22T06:00:00.000Z");
  assert.equal(ai360TaskIsOverdue({ dueAt: "2026-12-22T05:59:00.000Z", status: "open" }, now), true);
  assert.equal(ai360TaskIsOverdue({ dueAt: "2026-12-22T05:59:00.000Z", status: "closed" }, now), false);
  assert.equal(ai360TaskIsOverdue({ dueAt: "2026-12-22T06:01:00.000Z", status: "blocked" }, now), false);
});

test("independent closure requires a distinct same-branch manager and valid synthetic evidence", () => {
  const task = {
    assigneeRef: "fixture:brookefield:sales-01",
    verifierRef: "fixture:brookefield:club-manager",
    evidenceRefs: ["fixture:staff-review-18:review"],
    allowedEvidenceRefs: fixture("staff-review-18").evidenceRefs,
    roster: AI360_CRM_ROSTER,
    gymId: 15,
  };
  assert.deepEqual(canCloseAi360Task(task), { ok: true });
  assert.equal(canCloseAi360Task({ ...task, verifierRef: task.assigneeRef }).ok, false);
  assert.equal(canCloseAi360Task({ ...task, evidenceRefs: ["real-crm-record-44"] }).ok, false);
  assert.equal(canCloseAi360Task({ ...task, verifierRef: "fixture:indiranagar:club-manager" }).ok, false);
  assert.equal(canCloseAi360Task({ ...task, roster: task.roster.filter((person) => person.ref !== task.verifierRef) }).ok, false);
});

test("branch and role authorization rejects arbitrary branches and read-only connector tokens", () => {
  assert.equal(canAccessAi360Branch({ gymId: 15, role: "superadmin" }), true);
  assert.equal(canAccessAi360Branch({ gymId: 20, role: "ai_head", scopes: ["mcp", "write"], requiredScope: "write" }), true);
  assert.equal(canAccessAi360Branch({ gymId: 20, role: "ai_head", scopes: ["mcp", "read"], requiredScope: "write" }), false);
  assert.equal(canAccessAi360Branch({ gymId: 20, role: "admin" }), false);
  assert.equal(canAccessAi360Branch({ gymId: 21, role: "superadmin" }), false);
});

test("round-robin selection is deterministic for a given persisted cursor", () => {
  const roster = AI360_CRM_ROSTER.filter((person) => person.gymId === 15);
  const requests = Array.from({ length: 8 }, (_, index) =>
    routeSyntheticLead({
      fixture: { ...fixture("lead-new-01"), id: `test-lead-${index}` } as Ai360CrmFixture,
      roster,
      roundRobinIndex: 0,
    }),
  );
  assert.ok(requests.every((result) => result.status === "assigned"));
  const references = requests.map((result) => result.status === "assigned" ? result.assignee.ref : null);
  assert.equal(new Set(references).size, 1);
  assert.deepEqual(reachedAi360StaffedThresholds(120), [5, 15, 30, 60, 120]);
});
