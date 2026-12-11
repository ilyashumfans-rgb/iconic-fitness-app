import assert from "node:assert/strict";
import { test } from "node:test";
import {
  membershipEndDate,
  packageDurationDays,
} from "./packageMembershipDates";

test("recognizes supported YoActiv duration labels without guessing", () => {
  assert.equal(packageDurationDays("1 Month"), 30);
  assert.equal(packageDurationDays("45 days"), 45);
  assert.equal(packageDurationDays("2 Weeks"), 14);
  assert.equal(packageDurationDays("1 year"), 365);
  assert.equal(packageDurationDays("Monthly"), null);
  assert.equal(packageDurationDays(""), null);
  assert.equal(packageDurationDays("0 Months"), null);
  assert.equal(packageDurationDays("9999 Days"), null);
});

test("calculates the inclusive expiry date and rejects invalid inputs", () => {
  assert.equal(membershipEndDate("2026-11-18", 30), "2026-12-17");
  assert.equal(membershipEndDate("2024-02-28", 2), "2024-02-29");
  assert.equal(membershipEndDate("2026-02-30", 30), null);
  assert.equal(membershipEndDate("2026-11-18", null), null);
});
