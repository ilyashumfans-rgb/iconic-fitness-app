import assert from "node:assert/strict";
import test from "node:test";
import { matchesServiceCardFilter } from "./memberProfileMembershipFilter";

const membership = (status: string, expiryDate: string | null = null) => ({
  branchId: 1,
  branchName: "Electronic City",
  planName: "Membership",
  serviceName: "Gym",
  status,
  startDate: "2026-01-01",
  expiryDate,
  sessionsTotal: null,
  sessionsUsed: null,
  billId: "41",
  invoiceDate: "2026-01-01",
  amountInr: 12000,
  discountInr: null,
});

test("paid and part-paid records appear under Active when validity is current or unknown", () => {
  assert.equal(matchesServiceCardFilter(membership("paid"), "active", "2026-12-01"), true);
  assert.equal(matchesServiceCardFilter(membership("part-paid", "2027-01-01"), "active", "2026-12-01"), true);
  assert.equal(matchesServiceCardFilter(membership("paid", "2026-12-01"), "active", "2026-12-01"), true);
});

test("a paid record with an elapsed expiry appears under Expired", () => {
  const row = membership("paid", "2026-11-30");
  assert.equal(matchesServiceCardFilter(row, "active", "2026-12-01"), false);
  assert.equal(matchesServiceCardFilter(row, "expired", "2026-12-01"), true);
});

test("unpaid records do not count as active and All still includes every record", () => {
  const row = membership("pending", "2027-01-01");
  assert.equal(matchesServiceCardFilter(row, "active", "2026-12-01"), false);
  assert.equal(matchesServiceCardFilter(row, "all", "2026-12-01"), true);
});
