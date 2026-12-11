import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canonicalStaffCategoryLabel,
  isStaffCategory,
  STAFF_CATEGORY_OPTIONS,
  staffEnrollmentBranchMatches,
  staffOwnsEnrollmentInBranch,
} from "./staffCategories";

test("accepts only the twelve supported staff dashboards", () => {
  assert.deepEqual(
    STAFF_CATEGORY_OPTIONS.map((category) => category.label),
    [
      "CM — Club Manager",
      "ACM — Assistant Club Manager",
      "SM — Sales Manager",
      "FM — Fitness Manager",
      "MC — Member Coordinator",
      "PT — Personal Trainer",
      "GT/PT — General Trainer / Personal Trainer",
      "GT — General Trainer",
      "Finance",
      "Technicians",
      "Housekeeping",
      "HR",
    ],
  );
  for (const category of [
    "club_manager",
    "assistant_club_manager",
    "sales_experts",
    "fitness_manager",
    "member_coordinator",
    "pt_trainer",
    "self_experts",
    "general_trainer",
    "finance",
    "technicians",
    "maintenance",
    "hr",
  ]) {
    assert.equal(isStaffCategory(category), true);
  }
  assert.equal(isStaffCategory("journey.manage"), false);
  assert.equal(isStaffCategory(null), false);
});

test("renames only the standard legacy labels and preserves admin custom labels", () => {
  assert.equal(canonicalStaffCategoryLabel("sales_experts", "Sales experts"), "SM — Sales Manager");
  assert.equal(canonicalStaffCategoryLabel("maintenance", "Maintenance"), "Housekeeping");
  assert.equal(canonicalStaffCategoryLabel("self_experts", "Self experts"), "GT/PT — General Trainer / Personal Trainer");
  assert.equal(canonicalStaffCategoryLabel("sales_experts", "Regional Sales"), "Regional Sales");
});

test("staff enrollment attribution requires the assigned branch", () => {
  assert.equal(staffEnrollmentBranchMatches(3, 3), true);
  assert.equal(staffEnrollmentBranchMatches(3, 4), false);
  assert.equal(staffEnrollmentBranchMatches(null, 3), false);
});

test("member ownership requires both the same staff and assigned branch", () => {
  assert.equal(staffOwnsEnrollmentInBranch(7, 3, 7, 3), true);
  assert.equal(staffOwnsEnrollmentInBranch(7, 3, 8, 3), false);
  assert.equal(staffOwnsEnrollmentInBranch(7, 3, 7, 4), false);
  assert.equal(staffOwnsEnrollmentInBranch(7, null, 7, 3), false);
});
