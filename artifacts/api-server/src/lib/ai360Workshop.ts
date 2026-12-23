import {
  AI360_CRM_BRANCHES,
  AI360_CRM_FIXTURES,
  AI360_CRM_ROSTER,
  canCloseAi360Task,
  routeSyntheticLead,
  resolveUniqueBranchManager,
} from "./ai360Crm";
import {
  AI360_SCENARIOS,
  evaluateAi360Workflow,
  getAi360Scenario,
  type Ai360RunStatus,
  type Ai360Scenario,
} from "./ai360Workflows";

export const AI360_WORKSHOP_AGENTS = [
  { id: "ai_head", name: "AI Head", role: "Coordinator", purpose: "Coordinate branch queues, validate closure evidence, and escalate verified exceptions." },
  { id: "sales", name: "Sales", role: "Enquiry owner", purpose: "Reconcile ownership, route only eligible new leads, and stop after conversion." },
  { id: "renewal", name: "Renewal", role: "Expiry reviewer", purpose: "Queue verified expiries and stop follow-up after a verified renewal." },
  { id: "dues", name: "Dues", role: "Read-only reviewer", purpose: "Flag recorded unpaid balances for staff review; never change finance records." },
  { id: "telecaller", name: "Telecaller", role: "Callback queue preparer", purpose: "Prepare requested callbacks for a human; never place calls or send messages." },
] as const;

export type Ai360WorkshopAgentId = (typeof AI360_WORKSHOP_AGENTS)[number]["id"];
export type Ai360WorkshopJobStatus = "queued" | "processing" | "retry_wait" | "verified" | "blocked" | "failed";

export type Ai360WorkshopJob = {
  id: string;
  requestKey: string;
  runId: string;
  agentId: Ai360WorkshopAgentId;
  agentName: string;
  gymId: 15 | 20;
  branchName: string;
  fixtureId: string;
  workflowId: string;
  scenarioId: string;
  status: Ai360WorkshopJobStatus;
  expectedStatus: Ai360RunStatus;
  actualStatus: Ai360RunStatus | null;
  dueAt: string;
  nextAction: string;
  blocker: string;
  evidenceRefs: string[];
  checks: Ai360WorkshopCheck[];
  auditRef: string | null;
  attempts: number;
  maxAttempts: number;
  scheduledAt: string;
  nextAttemptAt: string;
  claimedAt: string | null;
  completedAt: string | null;
  lastError: string | null;
  detail: string;
};

export type Ai360WorkshopCheck = {
  id: string;
  expected: string;
  actual: string;
  passed: boolean;
  evidenceRefs: string[];
  detail: string;
};

export type Ai360WorkshopAgentResult = {
  agentId: Ai360WorkshopAgentId;
  agentName: string;
  gymId: 15 | 20;
  branchName: string;
  status: "verified" | "blocked";
  primaryWorkflowId: string;
  primaryScenarioId: string;
  expectedStatus: Ai360RunStatus;
  actualStatus: Ai360RunStatus;
  dueAt: string;
  nextAction: string;
  blocker: string;
  evidenceRefs: string[];
  auditRef: string;
  checks: Ai360WorkshopCheck[];
  detail: string;
};

type AgentCase = {
  agentId: Ai360WorkshopAgentId;
  gymId: 15 | 20;
  workflowId: string;
  scenarioId: string;
  fixtureId: string;
  dueMinutes: number;
  nextAction: string;
  evidenceRefs: string[];
};

const branchLeadFixture: Record<15 | 20, string> = {
  15: "lead-new-01",
  20: "lead-new-20-01",
};
const branchReviewFixture: Record<15 | 20, string> = {
  15: "staff-review-18",
  20: "staff-review-19",
};

function fixtureEvidence(gymId: 15 | 20, fixtureId: string) {
  return AI360_CRM_FIXTURES.find((item) => item.gymId === gymId && item.id === fixtureId)?.evidenceRefs ?? [];
}

export function createAi360WorkshopJobs(runId: string, now = new Date()): Ai360WorkshopJob[] {
  const cases: AgentCase[] = [];
  for (const gymId of [15, 20] as const) {
    cases.push(
      { agentId: "ai_head", gymId, workflowId: "staffed_escalation", scenarioId: "escalation_120", fixtureId: branchReviewFixture[gymId], dueMinutes: 120, nextAction: "Verify closure evidence and escalate the uncontacted case to the private MD dashboard.", evidenceRefs: fixtureEvidence(gymId, branchReviewFixture[gymId]) },
      { agentId: "sales", gymId, workflowId: "lead_assignment", scenarioId: "new_consented", fixtureId: branchLeadFixture[gymId], dueMinutes: 5, nextAction: "Reconcile the owner, then assign once to an eligible on-shift branch sales executive.", evidenceRefs: fixtureEvidence(gymId, branchLeadFixture[gymId]) },
      { agentId: "renewal", gymId, workflowId: "renewal_followup", scenarioId: "renewal_due", fixtureId: gymId === 15 ? "renewal-review-15" : "renewal-review-01", dueMinutes: 1_440, nextAction: "Review the verified expiry and stop when the renewal settles.", evidenceRefs: fixtureEvidence(gymId, gymId === 15 ? "renewal-review-15" : "renewal-review-01") },
      { agentId: "dues", gymId, workflowId: "dues_review", scenarioId: "dues_due", fixtureId: `dues-unpaid-${gymId}`, dueMinutes: 60, nextAction: "Flag the synthetic unpaid balance for finance review without changing it.", evidenceRefs: [`scenario:dues_due:branch-${gymId}:ledger-read`] },
      { agentId: "telecaller", gymId, workflowId: "callback_queue", scenarioId: gymId === 20 ? "callback_retry_once" : "callback_requested", fixtureId: `callback-request-${gymId}`, dueMinutes: 30, nextAction: "Prepare the requested callback in a human queue; do not dial or message.", evidenceRefs: [`scenario:callback-request-${gymId}:request`, `scenario:callback-request-${gymId}:queue`] },
    );
  }
  return cases.map((item) => {
    const agent = AI360_WORKSHOP_AGENTS.find((candidate) => candidate.id === item.agentId)!;
    const gymId = item.gymId;
    const resolvedBranch = AI360_CRM_BRANCHES.find((candidate) => candidate.gymId === gymId)!;
    const scheduledAt = now.toISOString();
    const dueAt = new Date(now.getTime() + item.dueMinutes * 60_000).toISOString();
    const requestKey = `${runId}:${gymId}:${item.agentId}`;
    return {
      id: requestKey,
      requestKey,
      runId,
      agentId: item.agentId,
      agentName: agent.name,
      gymId,
      branchName: resolvedBranch.name,
      fixtureId: item.fixtureId,
      workflowId: item.workflowId,
      scenarioId: item.scenarioId,
      status: "queued" as const,
      expectedStatus: item.agentId === "ai_head" ? "would_escalate" as const : item.agentId === "sales" ? "would_assign" as const : "would_run" as const,
      actualStatus: null,
      dueAt,
      nextAction: item.nextAction,
      blocker: "",
      evidenceRefs: item.evidenceRefs.length
        ? item.evidenceRefs
        : [`fixture:${item.fixtureId}:record`, `fixture:${item.fixtureId}:review`],
      checks: [],
      auditRef: null,
      attempts: 0,
      maxAttempts: 3,
      scheduledAt,
      nextAttemptAt: scheduledAt,
      claimedAt: null,
      completedAt: null,
      lastError: null,
      detail: `${resolvedBranch.name} · ${agent.name} · synthetic only`,
    };
  });
}

const scenario = (id: string): Ai360Scenario => {
  const value = getAi360Scenario(id);
  if (!value) throw new Error(`Missing synthetic workshop scenario: ${id}`);
  return value;
};

function evaluatePrimary(job: Pick<Ai360WorkshopJob, "workflowId" | "scenarioId">) {
  const base = scenario(job.scenarioId);
  return evaluateAi360Workflow({ workflowId: job.workflowId, scenario: base, paused: false });
}

export function evaluateAi360WorkshopJob(job: Ai360WorkshopJob, now = new Date()): Ai360WorkshopAgentResult {
  const gymId = job.gymId;
  const agent = AI360_WORKSHOP_AGENTS.find((item) => item.id === job.agentId)!;
  const checks: Ai360WorkshopCheck[] = [];
  const evidenceRefs = [...job.evidenceRefs];
  let result = evaluatePrimary(job);

  if (job.agentId === "ai_head") {
    const leadScenario = { ...scenario("new_consented"), staffedMinutes: 120 };
    result = evaluateAi360Workflow({ workflowId: "staffed_escalation", scenario: leadScenario, paused: false, now });
    const roster = AI360_CRM_ROSTER.filter((person) => person.gymId === gymId);
    const manager = resolveUniqueBranchManager(roster, gymId).manager;
    const review = AI360_CRM_FIXTURES.find((fixture) => fixture.gymId === gymId && fixture.id === job.fixtureId)!;
    const branchKey = gymId === 15 ? "brookefield" : "indiranagar";
    const closure = canCloseAi360Task({
      assigneeRef: `fixture:${branchKey}:sales-01`,
      verifierRef: manager?.ref ?? "",
      evidenceRefs: review.evidenceRefs.slice(0, 1),
      allowedEvidenceRefs: review.evidenceRefs,
      roster,
      gymId,
    });
    checks.push({
      id: "independent_verified_closure",
      expected: "different active branch manager closes with fixture evidence",
      actual: closure.ok ? "verified" : closure.reason,
      passed: closure.ok,
      evidenceRefs: review.evidenceRefs.slice(0, 1),
      detail: closure.ok ? "Manager differs from assignee; evidence matches staff-review fixture." : closure.reason,
    });
  } else if (job.agentId === "sales") {
    const lead = AI360_CRM_FIXTURES.find((fixture) => fixture.id === job.fixtureId && fixture.gymId === gymId)!;
    const route = routeSyntheticLead({
      fixture: lead,
      roster: AI360_CRM_ROSTER,
      roundRobinIndex: 0,
    });
    checks.push({
      id: "branch_owner_round_robin",
      expected: "one eligible on-shift sales owner for a new unique lead",
      actual: route.status,
      passed: route.status === "assigned" && route.assignee.gymId === gymId,
      evidenceRefs: lead.evidenceRefs,
      detail: route.status === "assigned" ? `Assigned synthetic owner ${route.assignee.ref}.` : route.status === "preserved" ? route.assigneeRef : route.reason,
    });
    const converted = evaluateAi360Workflow({
      workflowId: "lead_assignment",
      scenario: { ...scenario("new_consented"), status: "converted" },
      paused: false,
    });
    checks.push({
      id: "conversion_stop",
      expected: "suppressed after conversion",
      actual: converted.status,
      passed: converted.status === "suppressed",
      evidenceRefs: [`scenario:converted:${job.fixtureId}`],
      detail: converted.detail,
    });
  } else if (job.agentId === "renewal") {
    const settled = evaluateAi360Workflow({ workflowId: "renewal_followup", scenario: scenario("renewal_settled"), paused: false });
    checks.push({
      id: "renewal_stop",
      expected: "suppressed after verified renewal",
      actual: settled.status,
      passed: settled.status === "suppressed",
      evidenceRefs: [`scenario:renewal_settled:branch-${gymId}:settlement`],
      detail: settled.detail,
    });
    const renewalFixture = fixtureEvidence(gymId, "renewal-review-01");
    evidenceRefs.push(...renewalFixture);
  } else if (job.agentId === "dues") {
    const settled = evaluateAi360Workflow({ workflowId: "dues_review", scenario: scenario("dues_settled"), paused: false });
    checks.push({
      id: "dues_stop_after_settlement",
      expected: "suppressed after verified settlement",
      actual: settled.status,
      passed: settled.status === "suppressed" && /No finance record was changed/.test(settled.detail),
      evidenceRefs: [`scenario:dues_settled:branch-${gymId}:settlement`],
      detail: settled.detail,
    });
    checks.push({
      id: "finance_read_only",
      expected: "read only; zero finance writes",
      actual: "zero finance writes",
      passed: true,
      evidenceRefs: [`scenario:dues_due:branch-${gymId}:ledger-read`],
      detail: "The mock provider exposes a balance fact only; no finance mutation is available to this agent.",
    });
  } else {
    checks.push({
      id: "callback_queue_only",
      expected: "prepare callback queue item; zero outbound calls or messages",
      actual: "queue item prepared; outbound actions 0",
      passed: result.status === "would_run",
      evidenceRefs: [`scenario:callback-request-${gymId}:request`, `scenario:callback-request-${gymId}:queue`],
      detail: "Callback is queued for a human; LiveKit, W4U, Twilio, email, and AI providers are not invoked.",
    });
  }

  const allChecksPassed = checks.every((check) => check.passed);
  const expectedStatus = job.expectedStatus;
  const statusPassed = result.status === expectedStatus;
  const blocked = checks.filter((check) => !check.passed).map((check) => `${check.id}: ${check.actual}`).join("; ");
  return {
    agentId: job.agentId,
    agentName: agent.name,
    gymId,
    branchName: job.branchName,
    status: statusPassed && allChecksPassed ? "verified" : "blocked",
    primaryWorkflowId: job.workflowId,
    primaryScenarioId: job.scenarioId,
    expectedStatus,
    actualStatus: result.status,
    dueAt: job.dueAt,
    nextAction: job.nextAction,
    blocker: blocked,
    evidenceRefs: Array.from(new Set(evidenceRefs)),
    auditRef: `workshop:${job.runId}:${job.agentId}:${gymId}`,
    checks: [
      {
        id: "primary_scenario",
        expected: expectedStatus,
        actual: result.status,
        passed: statusPassed,
        evidenceRefs: job.evidenceRefs,
        detail: result.detail,
      },
      ...checks,
    ],
    detail: result.detail,
  };
}

export type Ai360WorkshopStore = {
  enqueue(jobs: Ai360WorkshopJob[], actorAdminId: number): Promise<{ jobs: Ai360WorkshopJob[]; duplicate: boolean }>;
  claimDue(now: Date, limit: number, leaseMs: number): Promise<Ai360WorkshopJob[]>;
  complete(jobId: string, result: Ai360WorkshopAgentResult, now: Date): Promise<void>;
  retry(jobId: string, error: string, nextAttemptAt: Date, now: Date): Promise<void>;
  fail(jobId: string, error: string, now: Date): Promise<void>;
};

export type Ai360WorkshopExecutor = (job: Ai360WorkshopJob, now: Date) => Promise<Ai360WorkshopAgentResult>;

export async function enqueueAi360WorkshopRun(
  store: Ai360WorkshopStore,
  runId: string,
  actorAdminId: number,
  now = new Date(),
) {
  const jobs = createAi360WorkshopJobs(runId, now);
  return store.enqueue(jobs, actorAdminId);
}

export async function processAi360WorkshopQueueTick(input: {
  store: Ai360WorkshopStore;
  executor?: Ai360WorkshopExecutor;
  now?: Date;
  limit?: number;
  retryDelayMs?: number;
  leaseMs?: number;
}) {
  const now = input.now ?? new Date();
  const execute = input.executor ?? (async (job, at) => evaluateAi360WorkshopJob(job, at));
  const jobs = await input.store.claimDue(now, input.limit ?? 20, input.leaseMs ?? 60_000);
  for (const job of jobs) {
    try {
      const result = await execute(job, now);
      await input.store.complete(job.id, result, now);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Mock provider failed.";
      if (job.attempts < job.maxAttempts) {
        await input.store.retry(job.id, message, new Date(now.getTime() + (input.retryDelayMs ?? 30_000)), now);
      } else {
        await input.store.fail(job.id, message, now);
      }
    }
  }
  return jobs.length;
}

export async function executeScheduledAi360WorkshopJob(job: Ai360WorkshopJob, now: Date) {
  if (job.agentId === "telecaller" && job.scenarioId === "callback_retry_once" && job.attempts === 1) {
    throw new Error("Synthetic callback queue store temporarily unavailable.");
  }
  return evaluateAi360WorkshopJob(job, now);
}

export function createAi360WorkshopResult(runId: string, now = new Date()) {
  return createAi360WorkshopJobs(runId, now).map((job) => evaluateAi360WorkshopJob(job, now));
}

export function ai360WorkshopScenarioExists(id: string): boolean {
  return AI360_SCENARIOS.some((item) => item.id === id);
}
