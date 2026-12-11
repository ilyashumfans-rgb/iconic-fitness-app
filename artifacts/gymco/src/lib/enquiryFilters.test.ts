import assert from "node:assert/strict";
import { test } from "node:test";
import { clampPage, inDateRange, kolkataDayKey, pageCount } from "./enquiryFilters";

const now = new Date("2026-10-28T10:00:00Z"); // 15:30 IST

test("kolkata day boundary", () => {
  assert.equal(kolkataDayKey("2026-10-27T18:31:00Z"), "2026-10-28");
  assert.equal(kolkataDayKey("2026-10-27T18:29:00Z"), "2026-10-27");
});

test("ranges", () => {
  assert.ok(inDateRange("2026-10-27T18:31:00Z", "today", now));
  assert.ok(!inDateRange("2026-10-27T18:29:00Z", "today", now));
  assert.ok(inDateRange("2026-10-22T00:00:00Z", "last7", now));
  assert.ok(!inDateRange("2026-10-21T10:00:00Z", "last7", now));
  assert.ok(inDateRange("2026-09-29T10:00:00Z", "last30", now));
  assert.ok(!inDateRange("2026-09-28T10:00:00Z", "last30", now));
  assert.ok(inDateRange("bad", "all", now));
  assert.ok(!inDateRange("bad", "today", now));
});

test("pagination", () => {
  assert.equal(pageCount(0, 25), 1);
  assert.equal(pageCount(51, 25), 3);
  assert.equal(clampPage(9, 51, 25), 3);
  assert.equal(clampPage(0, 51, 25), 1);
  assert.equal(clampPage(NaN, 51, 25), 1);
});
