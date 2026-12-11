import assert from "node:assert/strict";
import test from "node:test";
import {
  canRequestLeaveDate,
  isCalendarDate,
  normalizeReviewNote,
} from "./staffLeavePolicy";

test("leave dates are real calendar days and cannot be backdated", () => {
  const now = new Date("2026-12-03T02:00:00.000Z");
  assert.equal(isCalendarDate("2026-02-28"), true);
  assert.equal(isCalendarDate("2026-02-30"), false);
  assert.equal(isCalendarDate("03/12/2026"), false);
  assert.equal(canRequestLeaveDate("2026-12-03", now), true);
  assert.equal(canRequestLeaveDate("2026-12-04", now), true);
  assert.equal(canRequestLeaveDate("2026-12-02", now), false);
});

test("review rejection requires an explanation while approval notes are optional", () => {
  assert.equal(normalizeReviewNote("rejected", "  "), null);
  assert.equal(normalizeReviewNote("rejected", "Coverage issue"), "Coverage issue");
  assert.equal(normalizeReviewNote("approved", undefined), null);
});
