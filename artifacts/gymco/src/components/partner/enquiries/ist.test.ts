import assert from "node:assert/strict";
import { test } from "node:test";
import { enquiryDayKey, fmtDayKey, istLocalToIso, todayIst } from "./ist";

test("IST local follow-up conversion is independent of browser timezone", () => {
  assert.equal(istLocalToIso("2026-10-28T09:30"), "2026-10-28T04:00:00.000Z");
  assert.equal(istLocalToIso("2026-01-01T00:15"), "2025-12-31T18:45:00.000Z");
  assert.equal(istLocalToIso("2026-02-30T10:00"), null);
  assert.equal(istLocalToIso("2026-10-28T24:00"), null);
  assert.equal(istLocalToIso("bad"), null);
});
test("enquiry calendar date is distinct from the creation instant", () => {
  assert.equal(todayIst(new Date("2026-10-27T18:31:00Z")), "2026-10-28");
  assert.equal(enquiryDayKey({ createdAt: "2026-10-27T18:31:00Z", partnerEnquiry: null }), "2026-10-28");
  assert.equal(enquiryDayKey({
    createdAt: "2026-10-27T18:31:00Z", partnerEnquiry: { enquiryDate: "2026-10-20" },
  }), "2026-10-20");
  assert.equal(fmtDayKey("2026-10-20"), "20-10-2026");
});
