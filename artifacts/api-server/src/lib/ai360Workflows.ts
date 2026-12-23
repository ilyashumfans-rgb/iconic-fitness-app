export const AI360_STAGING_BRANCHES = [
  { gymId: 15, expectedName: /brookefield.*aecs/i },
  { gymId: 20, expectedName: /indiranagar.*80\s*feet/i },
] as const;

export type Ai360WorkflowGroup =
  | "Acquisition" | "Outreach" | "Calling" | "Conversion" | "CRM operations"
  | "Retention" | "Marketing" | "Analytics" | "Management";

export type Ai360WorkflowDefinition = {
  id: string;
  group: Ai360WorkflowGroup;
  name: string;
  trigger: string;
  outcome: string;
  role: string;
  source: string;
  extends?: string;
  blockedReason?: string;
};

const blocked = {
  meta: "Meta lead delivery is not connected to this staging runner.",
  instagram: "Instagram enquiry delivery is not connected to this staging runner.",
  google: "Google enquiry delivery is not connected to this staging runner.",
  yoactiv: "A staging YoActiv enquiry feed is not available; no external API was called.",
  whatsapp: "Live WhatsApp sends are disabled in private staging.",
  email: "Live email sends are disabled in private staging.",
  calls: "Live calls are disabled in private staging.",
  ai: "An approved AI/translation provider is not enabled for this workflow.",
  catalog: "No staging-approved membership catalogue snapshot is available.",
  purchase: "A verified staging purchase event is not connected.",
  attribution: "Campaign attribution integrations are not connected.",
} as const;

export const AI360_WORKFLOWS: readonly Ai360WorkflowDefinition[] = [
  { id: "website_lead_intake", group: "Acquisition", name: "Website lead intake", trigger: "A website enquiry arrives", outcome: "Validate the branch, record a synthetic intake result, and preserve its source", role: "Sales executive", source: "CRM website form" },
  { id: "yoactiv_enquiry_sync", group: "Acquisition", name: "YoActiv enquiry sync", trigger: "A YoActiv enquiry event arrives", outcome: "Match the source event to one branch lead without replacing an owner", role: "Sales executive", source: "YoActiv enquiry feed", blockedReason: blocked.yoactiv },
  { id: "meta_leads", group: "Acquisition", name: "Meta lead intake", trigger: "A Meta lead webhook arrives", outcome: "Validate consent and map the campaign source to a synthetic lead", role: "Sales executive", source: "Meta Lead Ads", blockedReason: blocked.meta },
  { id: "instagram_enquiries", group: "Acquisition", name: "Instagram enquiries", trigger: "An Instagram enquiry arrives", outcome: "Route the enquiry to a human-owned branch queue", role: "Sales executive", source: "Instagram messaging", blockedReason: blocked.instagram },
  { id: "google_enquiries", group: "Acquisition", name: "Google enquiries", trigger: "A Google enquiry event arrives", outcome: "Keep the Google source and branch attribution on the lead", role: "Sales executive", source: "Google lead integration", blockedReason: blocked.google },
  { id: "walkin_registration", group: "Acquisition", name: "Walk-in registration", trigger: "Staff records a walk-in enquiry", outcome: "Create a branch-scoped synthetic enquiry with its recorded consent", role: "Front desk / sales executive", source: "CRM walk-in form" },
  { id: "referral_intake", group: "Acquisition", name: "Referral intake", trigger: "A referral enquiry is submitted", outcome: "Keep referrer attribution separate from the new lead's contact consent", role: "Sales executive", source: "CRM referral form" },
  { id: "lead_deduplication", group: "Acquisition", name: "Lead deduplication", trigger: "A new enquiry matches a branch-local identity key", outcome: "Hold a possible duplicate for review; do not merge without evidence", role: "Sales manager", source: "CRM lead history" },

  { id: "channel_consent_check", group: "Outreach", name: "Channel consent check", trigger: "A contact action is proposed", outcome: "Require affirmative consent for the selected channel and honour opt-outs", role: "Sales executive", source: "CRM consent + AI Brain opt-outs", extends: "Existing AI Brain consent and suppression checks" },
  { id: "whatsapp_acknowledgement", group: "Outreach", name: "WhatsApp acknowledgement", trigger: "A consented new lead is ready for acknowledgement", outcome: "Queue a compliant acknowledgement only inside 09:00–21:00 IST", role: "Sales executive", source: "W4U / WhatsApp", extends: "whatsapp_followups", blockedReason: blocked.whatsapp },
  { id: "email_reply", group: "Outreach", name: "Email reply", trigger: "A consented email enquiry is received", outcome: "Prepare an acknowledgement for the approved mail provider", role: "Sales executive", source: "Email provider", blockedReason: blocked.email },
  { id: "multilingual_faq", group: "Outreach", name: "Multilingual FAQ", trigger: "A lead asks a supported membership question", outcome: "Answer from approved branch facts or hand off without guessing", role: "Sales executive", source: "Approved FAQ / language provider", extends: "Existing FAQ knowledge", blockedReason: blocked.ai },
  { id: "followup_scheduling", group: "Outreach", name: "Follow-up scheduling", trigger: "A human records a requested next action", outcome: "Save a branch-owned deadline without sending a reminder", role: "Assigned sales executive", source: "CRM enquiry call taskboard", extends: "Existing enquiry call tasks" },
  { id: "optout_suppression", group: "Outreach", name: "Opt-out suppression", trigger: "A channel opt-out is recorded", outcome: "Suppress that channel and prevent later automated contact", role: "Sales manager", source: "AI Brain opt-out registry", extends: "Existing AI Brain opt-outs" },
  { id: "human_handoff", group: "Outreach", name: "Human handoff", trigger: "A question is unsupported or a lead asks for a person", outcome: "Route to the existing branch queue without contacting staff", role: "Sales manager", source: "CRM queue" },

  { id: "calling_eligibility", group: "Calling", name: "Calling eligibility", trigger: "A call is proposed for a lead", outcome: "Check consent, opt-out, lead state, and the IST contact window", role: "Sales executive", source: "AI Calling rules", extends: "Existing AI Calling eligibility" },
  { id: "call_qualification", group: "Calling", name: "Call qualification", trigger: "A lead is eligible for a human call", outcome: "Collect only non-sensitive goals and a requested next step", role: "Sales executive", source: "AI Calling / CRM", extends: "Existing AI Calling", blockedReason: blocked.calls },
  { id: "appointment_confirmation", group: "Calling", name: "Appointment confirmation", trigger: "A booking needs confirmation", outcome: "Check the synthetic booking and consent before proposing a confirmation", role: "Sales executive", source: "CRM appointment + messaging", blockedReason: blocked.whatsapp },
  { id: "callback_queue", group: "Calling", name: "Callback queue", trigger: "A lead requests a callback", outcome: "Create a role-scoped synthetic callback item; do not place a call", role: "Assigned sales executive", source: "CRM enquiry call taskboard" },
  { id: "call_disposition", group: "Calling", name: "Call disposition", trigger: "A call attempt is recorded", outcome: "Use verified attempt evidence and preserve the recorded disposition", role: "Sales manager", source: "CRM call task history", extends: "Existing AI Calling write-back" },

  { id: "trial_booking", group: "Conversion", name: "Trial booking", trigger: "A consented lead selects an available trial slot", outcome: "Check slot availability and collisions without creating a booking", role: "Sales executive", source: "Synthetic booking fixture" },
  { id: "trial_reminder", group: "Conversion", name: "Trial reminder", trigger: "A booked trial enters its reminder window", outcome: "Check consent, quiet hours, and the one-contact-per-day limit", role: "Sales executive", source: "CRM booking + WhatsApp", blockedReason: blocked.whatsapp },
  { id: "trial_attendance", group: "Conversion", name: "Trial attendance", trigger: "A trial slot reaches its end time", outcome: "Reconcile attendance evidence before classifying attended or missed", role: "Club manager", source: "Booking + attendance roster" },
  { id: "no_show_recovery", group: "Conversion", name: "No-show recovery", trigger: "A no-show is verified from attendance evidence", outcome: "Offer a human follow-up only when channel consent is present", role: "Sales executive", source: "Attendance + CRM", blockedReason: blocked.whatsapp },
  { id: "approved_plan_comparison", group: "Conversion", name: "Approved plan comparison", trigger: "A lead asks to compare membership plans", outcome: "Compare only staging-approved plans and prices", role: "Sales executive", source: "Approved membership catalogue", blockedReason: blocked.catalog },
  { id: "verified_purchase_handoff", group: "Conversion", name: "Verified purchase handoff", trigger: "A provider confirms a paid purchase", outcome: "Hand off a verified event to CRM without changing finance records", role: "Sales manager", source: "Payment provider settlement event", blockedReason: blocked.purchase },

  { id: "owner_reconciliation", group: "CRM operations", name: "Owner reconciliation", trigger: "A lead owner is reviewed", outcome: "Reconcile the current owner against assignment and activity evidence; conflicts go to review", role: "Sales manager", source: "CRM + assignment history", extends: "Existing lead assignment history" },
  { id: "lead_assignment", group: "CRM operations", name: "Lead assignment", trigger: "A unique, consented new lead has no verified owner", outcome: "Assign once by eligible on-shift branch round robin; otherwise use manager queue", role: "Sales executive / sales manager", source: "CRM + staff roster + shift calendar", extends: "lead_distribution" },
  { id: "first_response_tracking", group: "CRM operations", name: "First response tracking", trigger: "A new lead enters the branch queue", outcome: "Track the first verified attempt; never infer contact from status or reassignment", role: "Assigned sales executive", source: "CRM call-task attempt evidence" },
  { id: "next_action_tracking", group: "CRM operations", name: "Next action tracking", trigger: "A lead has a recorded next-action deadline", outcome: "Flag overdue next actions separately from first-response escalation", role: "Assigned sales executive", source: "CRM follow-up taskboard" },
  { id: "staffed_escalation", group: "CRM operations", name: "Staffed-time escalation", trigger: "A unique new lead has no verified attempt or closure", outcome: "Preview 5/15/30/60/120 staffed-minute role steps from creation; reassignment does not reset time", role: "Executive → sales manager → club manager → COO → private MD", source: "CRM + verified shift and holiday calendars" },
  { id: "stale_status_reconciliation", group: "CRM operations", name: "Stale status reconciliation", trigger: "Lead status conflicts with dated activity evidence", outcome: "Flag only evidence-backed inconsistencies for human review", role: "Sales manager", source: "CRM status + dated activity history" },

  { id: "membership_expiry", group: "Retention", name: "Membership expiry", trigger: "A verified membership expiry enters its review window", outcome: "Create a branch-scoped review item without contacting the member", role: "Sales executive", source: "CRM membership dates", extends: "Existing renewal workflow" },
  { id: "renewal_followup", group: "Retention", name: "Renewal follow-up", trigger: "A renewal lead has a due next action", outcome: "Route the existing renewal task; do not create a second reminder", role: "Sales executive", source: "CRM renewal task", extends: "renewal" },
  { id: "dues_review", group: "Retention", name: "Dues review", trigger: "A recorded membership balance becomes due", outcome: "Prepare a staff review only; never debit, bill, or send a payment request", role: "Finance staff", source: "Existing CRM dues view", extends: "Existing Finance controls" },
  { id: "inactivity_review", group: "Retention", name: "Inactivity review", trigger: "A member has no verified check-in for the configured period", outcome: "Require check-in coverage and a human review; never target health data", role: "Sales executive", source: "CRM check-in history", extends: "retention" },
  { id: "member_onboarding", group: "Retention", name: "Member onboarding", trigger: "A verified new purchase is handed to onboarding", outcome: "Prepare the next onboarding step for an assigned human", role: "Club manager", source: "Verified purchase + onboarding", blockedReason: blocked.purchase },

  { id: "marketing_audience_eligibility", group: "Marketing", name: "Marketing audience eligibility", trigger: "A campaign audience is prepared", outcome: "Exclude missing-consent, opted-out, duplicate, and health-derived segments", role: "Marketing manager", source: "CRM consent registry" },
  { id: "creative_draft", group: "Marketing", name: "Creative drafting", trigger: "A marketing brief is submitted", outcome: "Produce a staging-only draft for review; no ad account is touched", role: "Marketing manager", source: "Local draft template" },
  { id: "campaign_approval", group: "Marketing", name: "Campaign approval", trigger: "A campaign draft is ready for review", outcome: "Require explicit MD approval before any future campaign action", role: "MD", source: "Staging approval queue" },
  { id: "campaign_attribution", group: "Marketing", name: "Campaign attribution", trigger: "A lead is associated with a campaign", outcome: "Reconcile source tags and UTM evidence without estimating missing attribution", role: "Marketing manager", source: "CRM + UTM + ad platforms", blockedReason: blocked.attribution },
  { id: "marketing_performance_review", group: "Marketing", name: "Marketing performance review", trigger: "A campaign reporting period closes", outcome: "Show only sourced results and mark unavailable metrics as unavailable", role: "Marketing manager", source: "CRM + campaign reporting", blockedReason: blocked.attribution },

  { id: "branch_funnel", group: "Analytics", name: "Branch funnel", trigger: "An MD selects a branch and date range", outcome: "Summarize synthetic stage counts with explicit source coverage", role: "MD", source: "CRM lead stages" },
  { id: "source_conversion", group: "Analytics", name: "Source conversion", trigger: "An MD compares enquiry sources", outcome: "Compare only matched source and conversion evidence", role: "MD", source: "CRM source + conversion history" },
  { id: "staff_response", group: "Analytics", name: "Staff response", trigger: "An MD reviews staff response time", outcome: "Use verified assignment and attempt evidence; omit unsupported staff rankings", role: "MD", source: "CRM activity + staff roster" },
  { id: "trial_conversion", group: "Analytics", name: "Trial conversion", trigger: "An MD reviews a trial cohort", outcome: "Require verified attendance and purchase events before conversion rates", role: "MD", source: "CRM trial + verified purchase" },
  { id: "forecast_sufficiency", group: "Analytics", name: "Forecast sufficiency", trigger: "An MD requests a sales forecast", outcome: "Withhold forecasts when dates, source coverage, or sample size are insufficient", role: "MD", source: "CRM event history" },

  { id: "daily_md_brief", group: "Management", name: "Daily MD brief", trigger: "The MD opens the daily brief", outcome: "Summarize scoped exceptions, source gaps, and decisions awaiting review", role: "MD", source: "CRM 360 read-only summaries" },
  { id: "coo_exception_review", group: "Management", name: "COO exception review", trigger: "A branch exception passes its verified threshold", outcome: "Queue the evidence and next owner for COO review", role: "COO", source: "CRM 360 + staffed SLA evidence" },
  { id: "md_approval_queue", group: "Management", name: "MD approval queue", trigger: "A sensitive change or campaign requests approval", outcome: "Record an MD decision in staging; approval never publishes or sends", role: "MD", source: "Staging approval queue" },
] as const;

export type Ai360Scenario = {
  id: string;
  label: string;
  contactConsent: boolean;
  consent: { whatsapp: boolean; email: boolean; call: boolean };
  optedOut: boolean;
  duplicate: boolean;
  ownerEvidence: "none" | "confirmed" | "conflict" | "missing";
  ownerRole: string | null;
  status: "new" | "contacted" | "closed" | "converted" | "lost";
  verifiedAttemptAt: string | null;
  nextActionDue: boolean;
  backlog: boolean;
  onShift: boolean;
  holiday: boolean;
  eligibleSales: string[];
  slotAvailable: boolean;
  expiryKnown: boolean;
  checkinCoverageKnown: boolean;
  purchaseVerified: boolean;
  staffedMinutes: number;
  contactWindowOpen?: boolean;
  contactedToday?: boolean;
  nextActionKnown?: boolean;
  attendanceKnown?: boolean;
  trialAttended?: boolean;
  analyticsEvidenceKnown?: boolean;
  sourceAttributionKnown?: boolean;
  handoffRequired?: boolean;
  renewalDue?: boolean;
  renewalSettled?: boolean;
  duesDue?: boolean;
  duesSettled?: boolean;
  callbackRequested?: boolean;
};

const BASE_AI360_SCENARIOS = [
  { id: "new_consented", label: "New unique lead with consent", contactConsent: true, consent: { whatsapp: true, email: true, call: true }, optedOut: false, duplicate: false, ownerEvidence: "none", ownerRole: null, status: "new", verifiedAttemptAt: null, nextActionDue: false, backlog: false, onShift: true, holiday: false, eligibleSales: ["stage-sales-01", "stage-sales-02"], slotAvailable: true, expiryKnown: false, checkinCoverageKnown: false, purchaseVerified: false, staffedMinutes: 0 },
  { id: "duplicate", label: "Possible duplicate", contactConsent: true, consent: { whatsapp: true, email: true, call: true }, optedOut: false, duplicate: true, ownerEvidence: "missing", ownerRole: null, status: "new", verifiedAttemptAt: null, nextActionDue: false, backlog: false, onShift: true, holiday: false, eligibleSales: ["stage-sales-01"], slotAvailable: true, expiryKnown: false, checkinCoverageKnown: false, purchaseVerified: false, staffedMinutes: 0 },
  { id: "evidence_gap", label: "Owner or activity evidence missing", contactConsent: true, consent: { whatsapp: true, email: true, call: true }, optedOut: false, duplicate: false, ownerEvidence: "missing", ownerRole: null, status: "new", verifiedAttemptAt: null, nextActionDue: false, backlog: false, onShift: true, holiday: false, eligibleSales: ["stage-sales-01"], slotAvailable: true, expiryKnown: false, checkinCoverageKnown: false, purchaseVerified: false, staffedMinutes: 0 },
  { id: "verified_attempt", label: "Verified first attempt exists", contactConsent: true, consent: { whatsapp: true, email: true, call: true }, optedOut: false, duplicate: false, ownerEvidence: "confirmed", ownerRole: "Sales executive", status: "contacted", verifiedAttemptAt: "2026-01-01T04:05:00.000Z", nextActionDue: false, backlog: false, onShift: true, holiday: false, eligibleSales: ["stage-sales-01"], slotAvailable: true, expiryKnown: false, checkinCoverageKnown: false, purchaseVerified: false, staffedMinutes: 60 },
  { id: "closed_record", label: "Closed lead", contactConsent: true, consent: { whatsapp: true, email: true, call: true }, optedOut: false, duplicate: false, ownerEvidence: "confirmed", ownerRole: "Sales executive", status: "closed", verifiedAttemptAt: null, nextActionDue: false, backlog: false, onShift: true, holiday: false, eligibleSales: ["stage-sales-01"], slotAvailable: true, expiryKnown: false, checkinCoverageKnown: false, purchaseVerified: false, staffedMinutes: 120 },
  { id: "no_consent", label: "No recorded channel consent", contactConsent: false, consent: { whatsapp: false, email: false, call: false }, optedOut: false, duplicate: false, ownerEvidence: "none", ownerRole: null, status: "new", verifiedAttemptAt: null, nextActionDue: false, backlog: false, onShift: true, holiday: false, eligibleSales: ["stage-sales-01"], slotAvailable: true, expiryKnown: false, checkinCoverageKnown: false, purchaseVerified: false, staffedMinutes: 0 },
  { id: "opted_out", label: "Opted out of contact", contactConsent: true, consent: { whatsapp: true, email: true, call: true }, optedOut: true, duplicate: false, ownerEvidence: "confirmed", ownerRole: "Sales executive", status: "new", verifiedAttemptAt: null, nextActionDue: false, backlog: false, onShift: true, holiday: false, eligibleSales: ["stage-sales-01"], slotAvailable: true, expiryKnown: false, checkinCoverageKnown: false, purchaseVerified: false, staffedMinutes: 0 },
  { id: "off_shift", label: "Outside staffed shift", contactConsent: true, consent: { whatsapp: true, email: true, call: true }, optedOut: false, duplicate: false, ownerEvidence: "none", ownerRole: null, status: "new", verifiedAttemptAt: null, nextActionDue: false, backlog: false, onShift: false, holiday: false, eligibleSales: [], slotAvailable: true, expiryKnown: false, checkinCoverageKnown: false, purchaseVerified: false, staffedMinutes: 0 },
  { id: "holiday", label: "Branch holiday", contactConsent: true, consent: { whatsapp: true, email: true, call: true }, optedOut: false, duplicate: false, ownerEvidence: "none", ownerRole: null, status: "new", verifiedAttemptAt: null, nextActionDue: false, backlog: false, onShift: false, holiday: true, eligibleSales: [], slotAvailable: true, expiryKnown: false, checkinCoverageKnown: false, purchaseVerified: false, staffedMinutes: 0 },
  { id: "no_eligible_sales", label: "No eligible sales executive", contactConsent: true, consent: { whatsapp: true, email: true, call: true }, optedOut: false, duplicate: false, ownerEvidence: "none", ownerRole: null, status: "new", verifiedAttemptAt: null, nextActionDue: false, backlog: false, onShift: true, holiday: false, eligibleSales: [], slotAvailable: true, expiryKnown: false, checkinCoverageKnown: false, purchaseVerified: false, staffedMinutes: 0 },
  { id: "backlog_review", label: "Pre-existing backlog item", contactConsent: true, consent: { whatsapp: true, email: true, call: true }, optedOut: false, duplicate: false, ownerEvidence: "missing", ownerRole: null, status: "new", verifiedAttemptAt: null, nextActionDue: false, backlog: true, onShift: true, holiday: false, eligibleSales: ["stage-sales-01"], slotAvailable: true, expiryKnown: false, checkinCoverageKnown: false, purchaseVerified: false, staffedMinutes: 200 },
  { id: "booking_collision", label: "Booking slot collision", contactConsent: true, consent: { whatsapp: true, email: true, call: true }, optedOut: false, duplicate: false, ownerEvidence: "confirmed", ownerRole: "Sales executive", status: "new", verifiedAttemptAt: null, nextActionDue: false, backlog: false, onShift: true, holiday: false, eligibleSales: ["stage-sales-01"], slotAvailable: false, expiryKnown: false, checkinCoverageKnown: false, purchaseVerified: false, staffedMinutes: 0 },
  { id: "next_action_overdue", label: "Overdue next action", contactConsent: true, consent: { whatsapp: true, email: true, call: true }, optedOut: false, duplicate: false, ownerEvidence: "confirmed", ownerRole: "Sales executive", status: "contacted", verifiedAttemptAt: "2026-01-01T04:05:00.000Z", nextActionDue: true, backlog: false, onShift: true, holiday: false, eligibleSales: ["stage-sales-01"], slotAvailable: true, expiryKnown: false, checkinCoverageKnown: false, purchaseVerified: false, staffedMinutes: 0 },
  { id: "unknown_expiry", label: "Membership expiry unavailable", contactConsent: false, consent: { whatsapp: false, email: false, call: false }, optedOut: false, duplicate: false, ownerEvidence: "missing", ownerRole: null, status: "new", verifiedAttemptAt: null, nextActionDue: false, backlog: false, onShift: true, holiday: false, eligibleSales: [], slotAvailable: true, expiryKnown: false, checkinCoverageKnown: false, purchaseVerified: false, staffedMinutes: 0 },
  { id: "insufficient_data", label: "Insufficient sample data", contactConsent: false, consent: { whatsapp: false, email: false, call: false }, optedOut: false, duplicate: false, ownerEvidence: "missing", ownerRole: null, status: "new", verifiedAttemptAt: null, nextActionDue: false, backlog: false, onShift: true, holiday: false, eligibleSales: [], slotAvailable: true, expiryKnown: false, checkinCoverageKnown: false, purchaseVerified: false, staffedMinutes: 0 },
] as const satisfies readonly Ai360Scenario[];

export const AI360_SCENARIOS: readonly Ai360Scenario[] = [
  ...BASE_AI360_SCENARIOS,
  { ...BASE_AI360_SCENARIOS[0], id: "quiet_hours", label: "Outside the 9am–9pm IST contact window", contactWindowOpen: false },
  { ...BASE_AI360_SCENARIOS[0], id: "contacted_today", label: "Already contacted once today", contactedToday: true },
  { ...BASE_AI360_SCENARIOS[0], id: "followup_requested", label: "Lead requested a dated follow-up", nextActionKnown: true },
  { ...BASE_AI360_SCENARIOS[0], id: "human_handoff", label: "Lead requested a human handoff", handoffRequired: true },
  { ...BASE_AI360_SCENARIOS[0], id: "trial_attended", label: "Trial attendance verified", attendanceKnown: true, trialAttended: true },
  { ...BASE_AI360_SCENARIOS[0], id: "trial_no_show", label: "Trial no-show verified", attendanceKnown: true, trialAttended: false },
  { ...BASE_AI360_SCENARIOS[0], id: "analytics_sample", label: "Synthetic source evidence available", ownerEvidence: "confirmed", ownerRole: "Sales executive", verifiedAttemptAt: "2026-01-01T04:05:00.000Z", attendanceKnown: true, trialAttended: true, analyticsEvidenceKnown: true, sourceAttributionKnown: true, purchaseVerified: true },
  { ...BASE_AI360_SCENARIOS[0], id: "escalation_120", label: "120 staffed minutes · private MD escalation", staffedMinutes: 120 },
  { ...BASE_AI360_SCENARIOS[0], id: "renewal_due", label: "Renewal due · synthetic", renewalDue: true, expiryKnown: true, nextActionDue: true },
  { ...BASE_AI360_SCENARIOS[0], id: "renewal_settled", label: "Renewed · stop follow-up", renewalDue: true, renewalSettled: true, expiryKnown: true, status: "contacted" },
  { ...BASE_AI360_SCENARIOS[0], id: "dues_due", label: "Unpaid balance · read-only flag", duesDue: true },
  { ...BASE_AI360_SCENARIOS[0], id: "dues_settled", label: "Balance settled · stop follow-up", duesDue: true, duesSettled: true },
  { ...BASE_AI360_SCENARIOS[0], id: "callback_requested", label: "Callback requested · queue only", callbackRequested: true, nextActionKnown: true },
  { ...BASE_AI360_SCENARIOS[0], id: "callback_retry_once", label: "Callback queue transient retry · synthetic", callbackRequested: true, nextActionKnown: true },
];

export type Ai360RunStatus =
  | "would_run" | "would_assign" | "manager_queue" | "would_escalate" | "approval_required"
  | "blocked" | "paused" | "review_required" | "suppressed" | "deferred" | "already_assigned"
  | "insufficient_data" | "would_draft" | "staging_approved";

export function isAi360PilotBranch(gymId: number): boolean {
  return AI360_STAGING_BRANCHES.some((branch) => branch.gymId === gymId);
}

export function isAi360WorkflowId(id: string): boolean {
  return AI360_WORKFLOWS.some((workflow) => workflow.id === id);
}

export function getAi360Scenario(id: string): Ai360Scenario | undefined {
  return AI360_SCENARIOS.find((scenario) => scenario.id === id);
}

export function workflowReadiness(workflow: Ai360WorkflowDefinition) {
  return {
    dryRun: workflow.blockedReason ? "blocked" as const : "ready" as const,
    blockedReason: workflow.blockedReason ?? "Live execution is disabled by the private-staging policy.",
    liveExecution: "blocked" as const,
  };
}

function shouldReviewExistingBacklog(workflowId: string) {
  return ["lead_assignment", "first_response_tracking", "staffed_escalation", "stale_status_reconciliation"].includes(workflowId);
}

function needsContactConsent(workflowId: string) {
  return [
    "whatsapp_acknowledgement", "email_reply", "multilingual_faq", "appointment_confirmation",
    "trial_reminder", "no_show_recovery", "calling_eligibility", "call_qualification",
    "callback_queue",
  ].includes(workflowId);
}

function isTerminalLeadStatus(status: Ai360Scenario["status"]) {
  return ["closed", "converted", "lost"].includes(status);
}

export function evaluateAi360Workflow(input: {
  workflowId: string;
  scenario: Ai360Scenario;
  paused: boolean;
  now?: Date;
}): { status: Ai360RunStatus; detail: string; assignedRole: string | null } {
  const workflow = AI360_WORKFLOWS.find((item) => item.id === input.workflowId);
  if (!workflow) return { status: "blocked", detail: "Unknown workflow.", assignedRole: null };
  const s = input.scenario;
  if (input.paused) return { status: "paused", detail: "Paused for this branch. No workflow action was evaluated.", assignedRole: null };
  if (s.backlog && shouldReviewExistingBacklog(workflow.id)) {
    return { status: "review_required", detail: "Existing backlog is review-only. No retroactive alert or assignment was created.", assignedRole: "Sales manager" };
  }
  if (workflow.id === "lead_deduplication") {
    return s.duplicate
      ? { status: "review_required", detail: "Possible duplicate found within this branch. Hold for human review; do not merge records automatically.", assignedRole: "Sales manager" }
      : { status: "would_run", detail: "No matching branch-local identity key in this synthetic fixture; no CRM record was merged or changed.", assignedRole: "Sales manager" };
  }
  if (s.duplicate && [
    "website_lead_intake", "yoactiv_enquiry_sync", "meta_leads", "instagram_enquiries", "google_enquiries",
    "walkin_registration", "referral_intake", "lead_assignment",
  ].includes(workflow.id)) {
    return { status: "review_required", detail: "Possible duplicate. Hold for human review; do not create, merge, contact, or assign this lead.", assignedRole: "Sales manager" };
  }
  if (s.duplicate && [
    "whatsapp_acknowledgement", "email_reply", "calling_eligibility", "trial_booking",
  ].includes(workflow.id)) {
    return { status: "suppressed", detail: "Possible duplicate. Hold for human review before any contact or assignment.", assignedRole: "Sales manager" };
  }
  if (isTerminalLeadStatus(s.status) && !["call_disposition", "stale_status_reconciliation", "daily_md_brief", "coo_exception_review", "md_approval_queue"].includes(workflow.id)) {
    return { status: "suppressed", detail: "Lead is closed, converted, or lost. No follow-up, assignment, or escalation is proposed.", assignedRole: null };
  }
  if (s.verifiedAttemptAt && ["first_response_tracking", "staffed_escalation"].includes(workflow.id)) {
    return { status: "suppressed", detail: "A verified attempt exists. First-response escalation stops.", assignedRole: null };
  }
  if (s.ownerEvidence === "conflict" || s.ownerEvidence === "missing") {
    if (["owner_reconciliation", "stale_status_reconciliation"].includes(workflow.id)) {
      return { status: "review_required", detail: "Owner/activity evidence is missing or conflicts. Do not flag a missed contact until a person reviews the evidence.", assignedRole: "Sales manager" };
    }
    if (["lead_assignment", "staffed_escalation"].includes(workflow.id)) {
      return { status: "review_required", detail: "Owner/activity evidence is missing or conflicts. Reconcile evidence before assignment or missed-contact escalation.", assignedRole: "Sales manager" };
    }
  }
  if (needsContactConsent(workflow.id) && !s.consent[workflow.id.includes("email") ? "email" : workflow.id.includes("call") ? "call" : "whatsapp"]) {
    return { status: "suppressed", detail: "No affirmative consent for this channel. No contact is prepared.", assignedRole: null };
  }
  if (s.optedOut && needsContactConsent(workflow.id)) {
    return { status: "suppressed", detail: "The synthetic record is opted out. Channel suppression takes precedence over consent.", assignedRole: null };
  }
  if (needsContactConsent(workflow.id) && s.contactWindowOpen === false) {
    return { status: "deferred", detail: "Outside the 09:00–21:00 Asia/Kolkata contact window. No contact is prepared.", assignedRole: null };
  }
  if (needsContactConsent(workflow.id) && s.contactedToday) {
    return { status: "suppressed", detail: "The one-automated-contact-per-person-per-day limit is already reached.", assignedRole: null };
  }
  if (workflow.id === "trial_booking" && !s.contactConsent) {
    return { status: "suppressed", detail: "No explicit trial-booking consent is recorded; no reservation is proposed.", assignedRole: null };
  }
  if (workflow.id === "no_show_recovery") {
    if (!s.attendanceKnown) return { status: "insufficient_data", detail: "No verified attendance evidence; no recovery contact is eligible.", assignedRole: null };
    if (s.trialAttended) return { status: "suppressed", detail: "Trial attendance is verified; no no-show recovery is proposed.", assignedRole: null };
  }
  if (workflow.blockedReason) return { status: "blocked", detail: workflow.blockedReason, assignedRole: null };
  if (["lead_assignment", "staffed_escalation"].includes(workflow.id) && s.holiday) {
    return { status: "deferred", detail: "Branch holiday fixture. Staffed-time clocks pause; reassignment does not reset creation time.", assignedRole: null };
  }
  if (["lead_assignment", "staffed_escalation"].includes(workflow.id) && !s.onShift) {
    return { status: "deferred", detail: "No eligible shift is active in this synthetic fixture. Staffed-time clocks pause.", assignedRole: null };
  }

  switch (workflow.id) {
    case "owner_reconciliation":
      return s.ownerEvidence === "confirmed"
        ? { status: "would_run", detail: "Verified owner evidence matches the current owner; preserve ownership.", assignedRole: s.ownerRole }
        : { status: "would_run", detail: "No conflicting evidence found in this fixture; preserve the current owner.", assignedRole: null };
    case "lead_assignment":
      if (s.status !== "new") {
        return { status: "suppressed", detail: "Only a new lead can be assigned by this workflow.", assignedRole: s.ownerRole };
      }
      if (!s.contactConsent) {
        return { status: "suppressed", detail: "New-lead consent is absent. Do not assign this lead.", assignedRole: null };
      }
      if (s.ownerEvidence !== "none") {
        return { status: "review_required", detail: "Assignment evidence is not a verified ownerless state. Reconcile before assigning.", assignedRole: "Sales manager" };
      }
      return s.eligibleSales.length
        ? { status: "would_assign", detail: `Synthetic eligible candidate ${s.eligibleSales[0]}; a unique branch/lead claim prevents a second assignment.`, assignedRole: "Sales executive" }
        : { status: "manager_queue", detail: "No eligible on-shift sales executive in the fixture; route to the manager queue.", assignedRole: "Sales manager" };
    case "first_response_tracking":
      if (s.status === "contacted" && !s.verifiedAttemptAt) {
        return { status: "review_required", detail: "Lead status says contacted but no verified attempt event exists. Reconcile evidence; do not mark a missed contact from status alone.", assignedRole: "Sales manager" };
      }
      return { status: "would_run", detail: "Track only a verified attempt event. Current lead status alone is not contact evidence.", assignedRole: "Assigned sales executive" };
    case "next_action_tracking":
      return s.nextActionDue
        ? { status: "would_escalate", detail: "Next action is overdue; keep this separate from first-response escalation.", assignedRole: "Assigned sales executive" }
        : { status: "would_run", detail: "No overdue next action is present in the fixture.", assignedRole: "Assigned sales executive" };
    case "followup_scheduling":
      return s.nextActionKnown
        ? { status: "would_run", detail: "A requested next action is present; store its deadline in the CRM taskboard. No reminder is sent.", assignedRole: "Assigned sales executive" }
        : { status: "insufficient_data", detail: "No requested next action or deadline is recorded; none is invented.", assignedRole: null };
    case "renewal_followup":
      if (s.renewalSettled) return { status: "suppressed", detail: "Renewal is verified as settled; stop expiry follow-up and do not create another task.", assignedRole: null };
      return s.renewalDue
        ? { status: "would_run", detail: "A verified renewal is due; add one staff review to the branch queue. No member contact is sent.", assignedRole: "Renewal" }
        : { status: "insufficient_data", detail: "No verified renewal due date is present; do not infer an expiry.", assignedRole: null };
    case "dues_review":
      if (s.duesSettled) return { status: "suppressed", detail: "Balance settlement is verified; stop dues follow-up. No finance record was changed.", assignedRole: null };
      return s.duesDue
        ? { status: "would_run", detail: "Flag the verified unpaid balance for staff review only. Read-only; no bill, debit, payment request, or finance write.", assignedRole: "Dues reviewer" }
        : { status: "insufficient_data", detail: "No verified unpaid balance is present; do not infer dues.", assignedRole: null };
    case "callback_queue":
      return s.callbackRequested
        ? { status: "would_run", detail: "Prepare a synthetic callback queue item with a due time and evidence. No call, message, or provider request is made.", assignedRole: "Telecaller" }
        : { status: "insufficient_data", detail: "No callback request is recorded; do not create a callback item or place a call.", assignedRole: null };
    case "channel_consent_check":
      return s.optedOut
        ? { status: "suppressed", detail: "Opt-out overrides recorded channel consent; suppress all automated contact.", assignedRole: null }
        : Object.values(s.consent).some(Boolean)
          ? { status: "would_run", detail: "Check the selected channel against its affirmative consent; no contact is prepared by this check.", assignedRole: "Sales executive" }
          : { status: "suppressed", detail: "No affirmative channel consent is recorded.", assignedRole: null };
    case "optout_suppression":
      return s.optedOut
        ? { status: "would_run", detail: "Record channel suppression and prevent later automated contact; no message is sent.", assignedRole: "Sales manager" }
        : { status: "would_run", detail: "No opt-out event is present in this fixture; no suppression record is changed.", assignedRole: "Sales manager" };
    case "human_handoff":
      return s.handoffRequired
        ? { status: "would_run", detail: "Route the synthetic case to the existing branch queue; do not create or alert a real staff account.", assignedRole: "Sales manager" }
        : { status: "insufficient_data", detail: "No unsupported question or human request is present in the fixture.", assignedRole: null };
    case "call_disposition":
      return s.verifiedAttemptAt
        ? { status: "would_run", detail: "A verified attempt can support a disposition update; status alone is not accepted as attempt evidence.", assignedRole: "Sales manager" }
        : { status: "insufficient_data", detail: "No verified call-attempt event exists; do not infer a call disposition.", assignedRole: null };
    case "trial_attendance":
      return !s.attendanceKnown
        ? { status: "insufficient_data", detail: "No verified attendance evidence is available; do not infer attendance or a no-show.", assignedRole: null }
        : { status: "would_run", detail: s.trialAttended ? "Attendance is verified for the synthetic trial." : "A no-show is verified for the synthetic trial.", assignedRole: "Club manager" };
    case "branch_funnel":
      return s.analyticsEvidenceKnown
        ? { status: "would_run", detail: "Synthetic branch-stage source coverage is present; no live counts or customer data are read.", assignedRole: "MD" }
        : { status: "insufficient_data", detail: "No complete synthetic stage evidence is available; no funnel totals are produced.", assignedRole: null };
    case "source_conversion":
      return s.sourceAttributionKnown
        ? { status: "would_run", detail: "Synthetic source attribution is present; no conversion rate is estimated from missing data.", assignedRole: "MD" }
        : { status: "insufficient_data", detail: "Source attribution evidence is unavailable; no conversion rate is produced.", assignedRole: null };
    case "staff_response":
      return s.ownerEvidence === "confirmed" && Boolean(s.verifiedAttemptAt)
        ? { status: "would_run", detail: "Synthetic verified assignment and attempt evidence is present; no staff ranking is generated.", assignedRole: "MD" }
        : { status: "insufficient_data", detail: "Verified assignment or attempt evidence is missing; no response-time ranking is produced.", assignedRole: null };
    case "trial_conversion":
      return s.attendanceKnown && s.purchaseVerified
        ? { status: "would_run", detail: "Synthetic attendance and verified-purchase evidence is present; no live conversion rate is calculated.", assignedRole: "MD" }
        : { status: "insufficient_data", detail: "Verified attendance or purchase evidence is missing; no trial conversion is inferred.", assignedRole: null };
    case "coo_exception_review":
      return s.staffedMinutes >= 120 && !s.verifiedAttemptAt && !isTerminalLeadStatus(s.status)
        ? { status: "would_escalate", detail: "Synthetic staffed-time evidence reached the 120-minute COO review threshold.", assignedRole: "COO" }
        : { status: "would_run", detail: "No verified COO threshold exception is present in this fixture.", assignedRole: "COO" };
    case "staffed_escalation": {
      if (s.verifiedAttemptAt || isTerminalLeadStatus(s.status)) return { status: "suppressed", detail: "Verified attempt or terminal closure stops the escalation ladder.", assignedRole: null };
      const roles = ["Sales executive", "Sales manager", "Club manager", "COO", "Private MD"];
      const reached = ai360StaffedThreshold(s.staffedMinutes);
      if (!reached.length) return { status: "would_run", detail: "No staffed-minute threshold reached yet; elapsed time begins at creation and is not reset by reassignment.", assignedRole: null };
      const index = reached.length - 1;
      return { status: "would_escalate", detail: `Would notify ${roles.slice(0, index + 1).join(" → ")} at the 5/15/30/60/120-minute staffed thresholds. Elapsed time begins at creation and is not reset by reassignment. This is a preview only.`, assignedRole: roles[index]! };
    }
    case "trial_booking":
      return s.slotAvailable
        ? { status: "would_run", detail: "Synthetic slot is available. No reservation or appointment was created.", assignedRole: "Sales executive" }
        : { status: "suppressed", detail: "Slot collision detected. Do not confirm or overwrite the existing booking.", assignedRole: "Sales executive" };
    case "marketing_audience_eligibility":
      return !s.contactConsent || s.optedOut
        ? { status: "suppressed", detail: "Excluded from audience: consent is missing or the record is opted out.", assignedRole: "Marketing manager" }
        : { status: "would_run", detail: "Synthetic record passes the non-health audience checks; no audience was exported.", assignedRole: "Marketing manager" };
    case "creative_draft":
      return { status: "would_draft", detail: "A deterministic staging draft can be prepared for review; no AI provider or ad account was called.", assignedRole: "Marketing manager" };
    case "campaign_approval":
    case "md_approval_queue":
      return { status: "approval_required", detail: "Requires an explicit MD decision. Approval records a staging decision only; it cannot publish, spend, send, or call.", assignedRole: "MD" };
    case "membership_expiry":
      return s.expiryKnown
        ? { status: "would_run", detail: "Verified expiry is available for a human review queue; no reminder is sent.", assignedRole: "Sales executive" }
        : { status: "insufficient_data", detail: "Expiry date is unavailable; no date was inferred.", assignedRole: null };
    case "inactivity_review":
      return s.checkinCoverageKnown
        ? { status: "would_run", detail: "Check-in source coverage is known; a human review item is proposed without health-based targeting.", assignedRole: "Sales executive" }
        : { status: "insufficient_data", detail: "Check-in coverage is unknown; inactivity cannot be inferred.", assignedRole: null };
    case "verified_purchase_handoff":
      return s.purchaseVerified
        ? { status: "would_run", detail: "Verified purchase fact can be handed to CRM; no finance or membership record is changed.", assignedRole: "Sales manager" }
        : { status: "insufficient_data", detail: "No verified purchase event exists in this synthetic fixture.", assignedRole: null };
    case "forecast_sufficiency":
      return { status: "insufficient_data", detail: "Synthetic staging fixtures are not a forecast sample. No forecast is produced.", assignedRole: "MD" };
    default:
      return { status: "would_run", detail: `${workflow.outcome}. Preview only; no live CRM, staff, customer, finance, ad, messaging, or calling record was changed.`, assignedRole: workflow.role };
  }
}

export function ai360StaffedThreshold(minutes: number) {
  return [5, 15, 30, 60, 120].filter((threshold) => minutes >= threshold);
}
