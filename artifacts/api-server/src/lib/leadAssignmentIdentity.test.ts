import assert from "node:assert/strict";
import test from "node:test";
import {
  attachResolvedLeadAssignees,
  resolveLegacyLeadAssigneeId,
} from "./leadAssignmentIdentity";

const staff = [
  { id: 12, name: "Alex Lee", email: "alex.one@example.com" },
  { id: 34, name: "Alex Lee", email: "alex.two@example.com" },
  { id: 56, name: "Jordan Kim", email: "jordan@example.com" },
];

test("maps unique legacy names and emails to the matching account", () => {
  assert.equal(resolveLegacyLeadAssigneeId(" Jordan Kim ", staff), 56);
  assert.equal(resolveLegacyLeadAssigneeId("ALEX.TWO@example.com", staff), 34);
});

test("does not guess when a legacy name matches multiple accounts", () => {
  assert.equal(resolveLegacyLeadAssigneeId("Alex Lee", staff), null);
});

test("preserves a stable assignment and safely resolves older rows for display", () => {
  const result = attachResolvedLeadAssignees(
    [
      { assignedTo: "Alex Lee", assignedStaffId: null },
      { assignedTo: "alex.one@example.com", assignedStaffId: null },
      { assignedTo: "Jordan Kim", assignedStaffId: 12 },
      {
        assignedTo: "Jordan Kim",
        assignedStaffId: null,
        partnerEnquiry: { assignee: "Jordan Kim" },
      },
    ],
    staff,
  );
  assert.deepEqual(
    result.map((row) => row.assignedStaffId),
    [null, 12, 12, null],
  );
});
