import assert from "node:assert/strict";
import test from "node:test";
import {
  canPartnerAccessMemberBranch,
  mergeMemberDirectoryMemberships,
} from "./memberDirectoryPolicy";
import type { YoactivMembership } from "./yoactiv";

const savedPlan: YoactivMembership = {
  branchId: 41,
  branchName: "Central",
  serviceName: "Gym",
  planName: "Annual",
  status: "active",
  startDate: "2026-01-01",
  expiryDate: "2026-12-31",
  sessionsTotal: 100,
  sessionsUsed: 28,
  billId: "BILL-41",
  invoiceDate: "2026-01-01",
  amountInr: 12000,
  discountInr: 500,
};

test("blank workbook values preserve saved membership details", () => {
  const result = mergeMemberDirectoryMemberships(
    [savedPlan],
    [{
      branchId: 41,
      memberId: 900,
      planName: "Annual",
      serviceName: "",
      branchName: "",
      billId: "",
    }],
    41,
  );

  assert.equal(result.length, 1);
  assert.deepEqual(result[0], savedPlan);
});

test("nonblank workbook fields update a plan and zero is retained", () => {
  const result = mergeMemberDirectoryMemberships(
    [savedPlan],
    [{
      branchId: 41,
      memberId: 900,
      planName: "Annual",
      serviceName: "",
      startDate: "2026-02-01",
      sessionsUsed: 0,
      amountInr: 0,
    }],
    41,
  );

  assert.equal(result.length, 1);
  assert.equal(result[0]?.startDate, "2026-02-01");
  assert.equal(result[0]?.sessionsUsed, 0);
  assert.equal(result[0]?.amountInr, 0);
  assert.equal(result[0]?.expiryDate, savedPlan.expiryDate);
});

test("reimporting repeated plans without bill IDs does not create duplicates", () => {
  const repeatedPlans = [
    { ...savedPlan, billId: "", startDate: "2025-01-01" },
    { ...savedPlan, billId: "", startDate: "2026-01-01" },
  ];
  const result = mergeMemberDirectoryMemberships(
    repeatedPlans,
    [
      { branchId: 41, memberId: 900, planName: "Annual", billId: "" },
      { branchId: 41, memberId: 900, planName: "Annual", billId: "" },
    ],
    41,
  );

  assert.equal(result.length, 2);
  assert.deepEqual(result.map((membership) => membership.startDate), [
    "2025-01-01",
    "2026-01-01",
  ]);
});

test("partner member access includes mapped PT branches but excludes other studios", () => {
  assert.equal(canPartnerAccessMemberBranch([5431, 6793], 5431), true);
  assert.equal(canPartnerAccessMemberBranch([5431, 6793], 6793), true);
  assert.equal(canPartnerAccessMemberBranch([5431, 6793], 6794), false);
});
