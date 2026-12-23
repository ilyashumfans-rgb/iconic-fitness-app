import test from "node:test";
import assert from "node:assert/strict";
import {
  AI360_SCENARIOS,
  AI360_STAGING_BRANCHES,
  AI360_WORKFLOWS,
  ai360StaffedThreshold,
  evaluateAi360Workflow,
  getAi360Scenario,
  isAi360PilotBranch,
  workflowReadiness,
} from "./ai360Workflows";

const scenario = (id: string) => {
  const found = getAi360Scenario(id);
  assert.ok(found, `fixture ${id} exists`);
  return found;
};
const run = (workflowId: string, scenarioId = "new_consented", overrides: Record<string, unknown> = {}) =>
  evaluateAi360Workflow({
    workflowId,
    scenario: { ...scenario(scenarioId), ...overrides } as typeof AI360_SCENARIOS[number],
    paused: false,
  });

test("AI 360 staging catalogue contains the requested 50 workflows in nine groups", () => {
  assert.equal(AI360_WORKFLOWS.length, 50);
  assert.deepEqual(
    Object.fromEntries(
      [...new Set(AI360_WORKFLOWS.map((workflow) => workflow.group))]
        .map((group) => [group, AI360_WORKFLOWS.filter((workflow) => workflow.group === group).length]),
    ),
    {
      Acquisition: 8,
      Outreach: 7,
      Calling: 5,
      Conversion: 6,
      "CRM operations": 6,
      Retention: 5,
      Marketing: 5,
      Analytics: 5,
      Management: 3,
    },
  );
  assert.equal(new Set(AI360_WORKFLOWS.map((workflow) => workflow.id)).size, 50);
  assert.ok(AI360_WORKFLOWS.every((workflow) => workflow.name && workflow.trigger && workflow.outcome && workflow.role && workflow.source));
  assert.ok(AI360_WORKFLOWS.every((workflow) => workflowReadiness(workflow).liveExecution === "blocked"));
});

test("staging branch gate accepts only the two approved branch IDs", () => {
  assert.deepEqual(AI360_STAGING_BRANCHES.map((branch) => branch.gymId), [15, 20]);
  assert.equal(isAi360PilotBranch(15), true);
  assert.equal(isAi360PilotBranch(20), true);
  assert.equal(isAi360PilotBranch(21), false);
});

test("pause, duplicate, consent and opt-out conditions stop outbound actions", () => {
  assert.equal(evaluateAi360Workflow({
    workflowId: "whatsapp_acknowledgement",
    scenario: scenario("new_consented"),
    paused: true,
  }).status, "paused");
  assert.equal(run("whatsapp_acknowledgement", "no_consent").status, "suppressed");
  assert.equal(run("whatsapp_acknowledgement", "opted_out").status, "suppressed");
  assert.equal(run("whatsapp_acknowledgement", "duplicate").status, "suppressed");
  assert.equal(run("whatsapp_acknowledgement", "quiet_hours").status, "deferred");
  assert.equal(run("whatsapp_acknowledgement", "contacted_today").status, "suppressed");
});

test("daily contact cap suppresses WhatsApp, email, and calls across channels", () => {
  assert.equal(run("whatsapp_acknowledgement", "contacted_today").status, "suppressed");
  assert.equal(run("email_reply", "contacted_today").status, "suppressed");
  assert.equal(run("call_qualification", "contacted_today").status, "suppressed");
});

test("renewal and dues agents stop when settlement is verified", () => {
  assert.equal(run("renewal_followup", "renewal_due").status, "would_run");
  assert.equal(run("renewal_followup", "renewal_settled").status, "suppressed");
  assert.match(run("renewal_followup", "renewal_settled").detail, /verified as settled/);
  assert.equal(run("dues_review", "dues_due").status, "would_run");
  assert.equal(run("dues_review", "dues_due").assignedRole, "Dues reviewer");
  assert.match(run("dues_review", "dues_due").detail, /Read-only/);
  assert.equal(run("dues_review", "dues_settled").status, "suppressed");
  assert.match(run("dues_review", "dues_settled").detail, /No finance record was changed/);
});

test("telecaller prepares a callback queue item without calling or messaging", () => {
  const queued = run("callback_queue", "callback_requested");
  assert.equal(queued.status, "would_run");
  assert.equal(queued.assignedRole, "Telecaller");
  assert.match(queued.detail, /No call, message, or provider request/);
  assert.equal(run("callback_queue").status, "insufficient_data");
});

test("owner evidence and historical backlog are review-only before assignment or missed-contact escalation", () => {
  assert.equal(run("owner_reconciliation", "evidence_gap").status, "review_required");
  assert.equal(run("lead_assignment", "evidence_gap").status, "review_required");
  assert.equal(run("staffed_escalation", "evidence_gap").status, "review_required");
  assert.equal(run("lead_assignment", "backlog_review").status, "review_required");
  assert.equal(run("staffed_escalation", "backlog_review").status, "review_required");
});

test("fresh consented leads assign once by a synthetic on-shift sales candidate", () => {
  const result = run("lead_assignment");
  assert.equal(result.status, "would_assign");
  assert.equal(result.assignedRole, "Sales executive");
  assert.match(result.detail, /stage-sales-01/);
  assert.equal(run("lead_assignment", "no_consent").status, "suppressed");
  assert.equal(run("lead_assignment", "off_shift").status, "deferred");
  assert.equal(run("lead_assignment", "holiday").status, "deferred");
  assert.equal(run("lead_assignment", "no_eligible_sales").status, "manager_queue");
  assert.equal(run("lead_assignment", "duplicate").status, "review_required");
});

test("verified attempts and closure stop first-response escalation; next action stays separate", () => {
  assert.equal(run("first_response_tracking", "verified_attempt").status, "suppressed");
  assert.equal(run("staffed_escalation", "verified_attempt").status, "suppressed");
  assert.equal(run("staffed_escalation", "closed_record").status, "suppressed");
  assert.equal(run("staffed_escalation", "new_consented", { status: "converted" }).status, "suppressed");
  assert.equal(run("lead_assignment", "new_consented", { status: "contacted" }).status, "suppressed");
  assert.equal(run("next_action_tracking", "next_action_overdue").status, "would_escalate");
  assert.equal(run("first_response_tracking", "next_action_overdue", { verifiedAttemptAt: null, status: "new" }).status, "would_run");
});

test("staffed-time escalation follows 5/15/30/60/120-minute role steps and pauses off shift", () => {
  const expected = [
    { minutes: 0, role: null },
    { minutes: 5, role: "Sales executive" },
    { minutes: 15, role: "Sales manager" },
    { minutes: 30, role: "Club manager" },
    { minutes: 60, role: "COO" },
    { minutes: 120, role: "Private MD" },
  ];
  for (const step of expected) {
    assert.equal(run("staffed_escalation", "new_consented", { staffedMinutes: step.minutes }).assignedRole, step.role);
  }
  assert.deepEqual(ai360StaffedThreshold(121), [5, 15, 30, 60, 120]);
  assert.equal(run("staffed_escalation", "off_shift").status, "deferred");
  assert.equal(run("staffed_escalation", "holiday").status, "deferred");
  assert.match(run("staffed_escalation", "new_consented", { staffedMinutes: 15 }).detail, /not reset by reassignment/);
});

test("booking collisions, provider gaps, and insufficient source data stay explicit", () => {
  assert.equal(run("trial_booking").status, "would_run");
  assert.equal(run("trial_booking", "no_consent").status, "suppressed");
  assert.equal(run("trial_booking", "booking_collision").status, "suppressed");
  assert.equal(run("meta_leads").status, "blocked");
  assert.equal(run("yoactiv_enquiry_sync").status, "blocked");
  assert.equal(run("membership_expiry", "unknown_expiry").status, "insufficient_data");
  assert.equal(run("forecast_sufficiency", "insufficient_data").status, "insufficient_data");
});

test("CRM follow-up, handoff, call disposition and attendance use explicit evidence", () => {
  assert.equal(run("lead_deduplication", "duplicate").status, "review_required");
  assert.equal(run("lead_deduplication").status, "would_run");
  assert.equal(run("website_lead_intake", "duplicate").status, "review_required");
  assert.equal(run("followup_scheduling").status, "insufficient_data");
  assert.equal(run("followup_scheduling", "followup_requested").status, "would_run");
  assert.equal(run("human_handoff").status, "insufficient_data");
  assert.equal(run("human_handoff", "human_handoff").status, "would_run");
  assert.equal(run("call_disposition").status, "insufficient_data");
  assert.equal(run("call_disposition", "verified_attempt").status, "would_run");
  assert.equal(run("trial_attendance").status, "insufficient_data");
  assert.equal(run("trial_attendance", "trial_attended").status, "would_run");
  assert.equal(run("no_show_recovery").status, "insufficient_data");
  assert.equal(run("no_show_recovery", "trial_attended").status, "suppressed");
  assert.equal(run("no_show_recovery", "trial_no_show").status, "blocked");
});

test("analytics and management rules withhold unsupported metrics and escalate only verified exceptions", () => {
  assert.equal(run("branch_funnel").status, "insufficient_data");
  assert.equal(run("branch_funnel", "analytics_sample").status, "would_run");
  assert.equal(run("source_conversion").status, "insufficient_data");
  assert.equal(run("source_conversion", "analytics_sample").status, "would_run");
  assert.equal(run("staff_response").status, "insufficient_data");
  assert.equal(run("staff_response", "analytics_sample").status, "would_run");
  assert.equal(run("trial_conversion").status, "insufficient_data");
  assert.equal(run("trial_conversion", "analytics_sample").status, "would_run");
  assert.equal(run("coo_exception_review", "new_consented", { staffedMinutes: 119 }).status, "would_run");
  assert.equal(run("coo_exception_review", "new_consented", { staffedMinutes: 120 }).status, "would_escalate");
});

test("every catalogue entry has a deterministic synthetic evaluator result", () => {
  for (const workflow of AI360_WORKFLOWS) {
    const result = run(workflow.id);
    assert.ok(result.status, `${workflow.id} returns a status`);
    assert.ok(result.detail.trim(), `${workflow.id} explains the result`);
  }
});

