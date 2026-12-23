import test from "node:test";
import assert from "node:assert/strict";
import {
  AI360_OPERATIONAL_DAILY_CONTACT_CAP,
  AI360_OPERATIONAL_MAX_PER_RUN,
  ai360OperationalActionBlock,
  ai360OperationalDailyContactCap,
  ai360OperationalIdempotencyKey,
  evaluateAi360OperationalContact,
  isWithinWhatsappWindow,
  sendW4uApprovedTemplate,
} from "./ai360OperationalPilot";

const base = {
  gymId: 15,
  purpose: "sales_enquiry" as const,
  status: "new",
  createdAt: new Date("2026-12-23T04:00:00.000Z"),
  activationAt: new Date("2026-12-23T03:00:00.000Z"),
  now: new Date("2026-12-23T04:00:00.000Z"),
  emergencyStopped: false,
  outreachEnabled: true,
  positivePurposeConsent: true,
  optedOut: false,
  templateName: "approved_enquiry_v1",
  templateApproved: true,
  currentOwnerVerified: true,
  conversionOrSettlementVerified: true,
  verifiedOverdue: false,
};

test("pilot contact gate fails closed on unknown consent, template, status, and branch", () => {
  assert.equal(evaluateAi360OperationalContact(base).eligible, true);
  assert.ok(evaluateAi360OperationalContact({ ...base, positivePurposeConsent: false }).reasons.includes("purpose_consent_missing"));
  assert.ok(evaluateAi360OperationalContact({ ...base, templateApproved: false }).reasons.includes("approved_template_missing"));
  assert.ok(evaluateAi360OperationalContact({ ...base, status: "converted" }).reasons.includes("terminal_status"));
  assert.ok(evaluateAi360OperationalContact({ ...base, gymId: 21 }).reasons.includes("branch_not_allowed"));
  assert.ok(evaluateAi360OperationalContact({ ...base, createdAt: new Date("2026-12-23T02:59:00.000Z") }).reasons.includes("not_new_since_activation"));
});

test("pilot branches block automated assignments and messages and clamp contact cap to one", () => {
  assert.equal(ai360OperationalActionBlock(15, "assign"), "blocked: pilot does not assign or reassign staff");
  assert.equal(ai360OperationalActionBlock(20, "message"), "blocked: purpose consent and approved W4U template are not verified");
  assert.equal(ai360OperationalActionBlock(15, "call_task"), null);
  assert.equal(ai360OperationalActionBlock(14, "message"), null);
  assert.equal(ai360OperationalDailyContactCap(20, 5), 1);
  assert.equal(ai360OperationalDailyContactCap(14, 5), 5);
});

test("operational pilot keeps the requested 25-item run limit and one-contact daily cap", () => {
  assert.equal(AI360_OPERATIONAL_MAX_PER_RUN, 25);
  assert.equal(AI360_OPERATIONAL_DAILY_CONTACT_CAP, 1);
});

test("quiet-hours helper uses India time and excludes 9pm", () => {
  assert.equal(isWithinWhatsappWindow(new Date("2026-12-23T03:30:00.000Z")), true); // 9am IST
  assert.equal(isWithinWhatsappWindow(new Date("2026-12-23T15:30:00.000Z")), false); // 9pm IST
});

test("outbound event keys match the existing AI Brain enquiry and renewal workflows", () => {
  assert.equal(ai360OperationalIdempotencyKey({ purpose: "sales_enquiry", gymId: 15, sourceId: "123" }), "whatsapp_followups:new_enquiry:lead:123");
  assert.equal(ai360OperationalIdempotencyKey({ purpose: "renewal", gymId: 20, sourceId: "x", phone: "+91 9876543210", expiryDate: "2027-01-05" }), "renewal:message:20:9876543210:2027-01-05");
});

test("approved-template provider request uses a mocked W4U response only", async () => {
  const previousKey = process.env.W4U_API_KEY;
  const previousSecret = process.env.W4U_API_SECRET;
  process.env.W4U_API_KEY = "test-key";
  process.env.W4U_API_SECRET = "test-secret";
  let requests = 0;
  let body: Record<string, unknown> = {};
  const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    requests += 1;
    body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return new Response(JSON.stringify({ success: true, message_id: "mock-message-id" }), { status: 200 });
  }) as typeof fetch;

  try {
    await assert.rejects(
      sendW4uApprovedTemplate({
        phone: "9876543210",
        templateName: "not-verified",
        language: "en_US",
        parameters: [],
        eligibility: { ...base, templateApproved: false },
      }, fakeFetch),
      /approved_template_missing/,
    );
    assert.equal(requests, 0);
    const result = await sendW4uApprovedTemplate({
      phone: "9876543210",
      templateName: "approved_enquiry_v1",
      language: "en_US",
      parameters: ["Asha", "Brookefield AECS"],
      eligibility: base,
    }, fakeFetch);
    assert.deepEqual(result, { provider: "w4u", messageId: "mock-message-id" });
    assert.equal(requests, 1);
    assert.equal(body.template_name, "approved_enquiry_v1");
    assert.equal(body.to, "919876543210");
  } finally {
    if (previousKey === undefined) delete process.env.W4U_API_KEY;
    else process.env.W4U_API_KEY = previousKey;
    if (previousSecret === undefined) delete process.env.W4U_API_SECRET;
    else process.env.W4U_API_SECRET = previousSecret;
  }
});
