import assert from "node:assert/strict";
import { test } from "node:test";
import { partnerEnquiryInput } from "./partnerEnquiryInput";

const valid = {
  requestId: "72b78f32-9808-48ae-9017-87c220ffbace",
  gymId: 1, name: "Example Enquiry", countryCode: "+91", phone: "98765 43210",
  email: "", gender: "female", locality: "Locality", enquiryDate: "2026-10-28",
  serviceName: "Membership", source: "Walk-in", enquiryType: "Walk-in",
  trialType: "none", assignee: null, followUpAt: null, callTag: null, message: "",
};
test("normalizes phone and accepts optional empty fields", () => {
  const parsed = partnerEnquiryInput.parse(valid);
  assert.equal(parsed.phone, "9876543210");
  assert.equal(parsed.followUpAt, null);
  assert.equal(partnerEnquiryInput.parse({ ...valid, duplicateConfirmed: true }).duplicateConfirmed, true);
  assert.equal(partnerEnquiryInput.safeParse({ ...valid, duplicateConfirmed: "yes" }).success, false);
});
test("rejects impossible dates, contact numbers, enum values and extra identity", () => {
  for (const invalid of [
    { enquiryDate: "2026-02-30" }, { phone: "123" }, { gymId: 0 },
    { gender: "other" }, { trialType: "booked" }, { serviceName: "Unknown" },
    { message: "x".repeat(251) }, { email: "bad" }, { partnerId: 9 },
    { assignee: "staff:0" }, { countryCode: "91" }, { requestId: "invalid" },
  ]) assert.equal(partnerEnquiryInput.safeParse({ ...valid, ...invalid }).success, false);
});
test("follow-up needs staff and an explicitly zoned valid instant", () => {
  assert.equal(partnerEnquiryInput.safeParse({ ...valid, followUpAt: "2026-10-29T10:30:00+05:30" }).success, false);
  assert.equal(partnerEnquiryInput.safeParse({ ...valid, assignee: "owner", followUpAt: "2026-10-29T10:30:00+05:30" }).success, true);
  assert.equal(partnerEnquiryInput.safeParse({ ...valid, assignee: "owner", followUpAt: "2026-10-29T10:30" }).success, false);
});
