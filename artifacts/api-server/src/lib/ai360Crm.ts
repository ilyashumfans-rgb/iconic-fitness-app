export const AI360_CRM_BRANCHES = [
  { gymId: 15, name: "Brookefield AECS", expectedName: /brookefield.*aecs/i },
  { gymId: 20, name: "Indiranagar 80 Feet Road", expectedName: /indiranagar.*80\s*feet/i },
] as const;

export type Ai360FixtureRole =
  | "sales_executive"
  | "sales_manager"
  | "club_manager"
  | "coo"
  | "private_md";

export type Ai360RosterPerson = {
  ref: string;
  name: string;
  gymId: number;
  role: Ai360FixtureRole;
  active: boolean;
  onShift: boolean;
};

export type Ai360CrmFixture = {
  id: string;
  label: string;
  gymId: number;
  kind: "lead" | "renewal" | "staff_review";
  createdAt: string;
  ownerRef: string | null;
  ownerEvidence: "none" | "confirmed" | "conflict" | "missing";
  duplicate: boolean;
  optedOut: boolean;
  backlog: boolean;
  renewalDue: boolean;
  nextActionDue: boolean;
  evidenceRefs: string[];
};

const branchPeople = (gymId: number, branchKey: string): Ai360RosterPerson[] => [
  {
    ref: `fixture:${branchKey}:club-manager`,
    name: `${branchKey} Club Manager`,
    gymId,
    role: "club_manager",
    active: true,
    onShift: true,
  },
  {
    ref: `fixture:${branchKey}:sales-manager`,
    name: `${branchKey} Sales Manager`,
    gymId,
    role: "sales_manager",
    active: true,
    onShift: true,
  },
  {
    ref: `fixture:${branchKey}:sales-01`,
    name: `${branchKey} Sales Executive 1`,
    gymId,
    role: "sales_executive",
    active: true,
    onShift: true,
  },
  {
    ref: `fixture:${branchKey}:sales-02`,
    name: `${branchKey} Sales Executive 2`,
    gymId,
    role: "sales_executive",
    active: true,
    onShift: true,
  },
];

export const AI360_CRM_ROSTER: readonly Ai360RosterPerson[] = [
  ...branchPeople(15, "brookefield"),
  ...branchPeople(20, "indiranagar"),
];

const FIXTURE_EVIDENCE = (id: string) => [`fixture:${id}:record`, `fixture:${id}:attempt`, `fixture:${id}:review`];

export const AI360_CRM_FIXTURES: readonly Ai360CrmFixture[] = [
  {
    id: "staff-review-18",
    label: "Staff review #18 · synthetic",
    gymId: 15,
    kind: "staff_review",
    createdAt: "2026-12-22T04:00:00.000Z",
    ownerRef: null,
    ownerEvidence: "none",
    duplicate: false,
    optedOut: false,
    backlog: false,
    renewalDue: false,
    nextActionDue: false,
    evidenceRefs: FIXTURE_EVIDENCE("staff-review-18"),
  },
  {
    id: "staff-review-19",
    label: "Staff review #19 · synthetic",
    gymId: 20,
    kind: "staff_review",
    createdAt: "2026-12-22T04:15:00.000Z",
    ownerRef: null,
    ownerEvidence: "none",
    duplicate: false,
    optedOut: false,
    backlog: false,
    renewalDue: false,
    nextActionDue: false,
    evidenceRefs: FIXTURE_EVIDENCE("staff-review-19"),
  },
  {
    id: "lead-new-01",
    label: "New unique lead · synthetic",
    gymId: 15,
    kind: "lead",
    createdAt: "2026-12-22T04:30:00.000Z",
    ownerRef: null,
    ownerEvidence: "none",
    duplicate: false,
    optedOut: false,
    backlog: false,
    renewalDue: false,
    nextActionDue: false,
    evidenceRefs: FIXTURE_EVIDENCE("lead-new-01"),
  },
  {
    id: "lead-new-02",
    label: "Second new unique lead · synthetic",
    gymId: 15,
    kind: "lead",
    createdAt: "2026-12-22T04:35:00.000Z",
    ownerRef: null,
    ownerEvidence: "none",
    duplicate: false,
    optedOut: false,
    backlog: false,
    renewalDue: false,
    nextActionDue: false,
    evidenceRefs: FIXTURE_EVIDENCE("lead-new-02"),
  },
  {
    id: "lead-new-20-01",
    label: "New unique lead · synthetic",
    gymId: 20,
    kind: "lead",
    createdAt: "2026-12-22T04:37:00.000Z",
    ownerRef: null,
    ownerEvidence: "none",
    duplicate: false,
    optedOut: false,
    backlog: false,
    renewalDue: false,
    nextActionDue: false,
    evidenceRefs: FIXTURE_EVIDENCE("lead-new-20-01"),
  },
  {
    id: "lead-owned-01",
    label: "Existing owner · synthetic",
    gymId: 20,
    kind: "lead",
    createdAt: "2026-12-22T03:00:00.000Z",
    ownerRef: "fixture:indiranagar:sales-01",
    ownerEvidence: "confirmed",
    duplicate: false,
    optedOut: false,
    backlog: false,
    renewalDue: false,
    nextActionDue: false,
    evidenceRefs: FIXTURE_EVIDENCE("lead-owned-01"),
  },
  {
    id: "lead-backlog-01",
    label: "Existing backlog · synthetic",
    gymId: 15,
    kind: "lead",
    createdAt: "2026-12-20T04:00:00.000Z",
    ownerRef: null,
    ownerEvidence: "missing",
    duplicate: false,
    optedOut: false,
    backlog: true,
    renewalDue: false,
    nextActionDue: false,
    evidenceRefs: FIXTURE_EVIDENCE("lead-backlog-01"),
  },
  {
    id: "lead-duplicate-01",
    label: "Possible duplicate · synthetic",
    gymId: 20,
    kind: "lead",
    createdAt: "2026-12-22T04:40:00.000Z",
    ownerRef: null,
    ownerEvidence: "none",
    duplicate: true,
    optedOut: false,
    backlog: false,
    renewalDue: false,
    nextActionDue: false,
    evidenceRefs: FIXTURE_EVIDENCE("lead-duplicate-01"),
  },
  {
    id: "lead-optout-01",
    label: "Opted-out lead · synthetic",
    gymId: 20,
    kind: "lead",
    createdAt: "2026-12-22T04:45:00.000Z",
    ownerRef: null,
    ownerEvidence: "none",
    duplicate: false,
    optedOut: true,
    backlog: false,
    renewalDue: false,
    nextActionDue: false,
    evidenceRefs: FIXTURE_EVIDENCE("lead-optout-01"),
  },
  {
    id: "lead-owner-conflict-01",
    label: "Conflicting ownership evidence · synthetic",
    gymId: 20,
    kind: "lead",
    createdAt: "2026-12-22T04:50:00.000Z",
    ownerRef: null,
    ownerEvidence: "conflict",
    duplicate: false,
    optedOut: false,
    backlog: false,
    renewalDue: false,
    nextActionDue: false,
    evidenceRefs: FIXTURE_EVIDENCE("lead-owner-conflict-01"),
  },
  {
    id: "lead-next-action-overdue-01",
    label: "Missed next action · synthetic",
    gymId: 15,
    kind: "lead",
    createdAt: "2026-12-21T04:00:00.000Z",
    ownerRef: "fixture:brookefield:sales-01",
    ownerEvidence: "confirmed",
    duplicate: false,
    optedOut: false,
    backlog: false,
    renewalDue: false,
    nextActionDue: true,
    evidenceRefs: FIXTURE_EVIDENCE("lead-next-action-overdue-01"),
  },
  {
    id: "renewal-review-01",
    label: "Renewal review due · synthetic",
    gymId: 20,
    kind: "renewal",
    createdAt: "2026-12-21T04:00:00.000Z",
    ownerRef: "fixture:indiranagar:sales-02",
    ownerEvidence: "confirmed",
    duplicate: false,
    optedOut: false,
    backlog: false,
    renewalDue: true,
    nextActionDue: true,
    evidenceRefs: FIXTURE_EVIDENCE("renewal-review-01"),
  },
  {
    id: "renewal-review-15",
    label: "Renewal review due · synthetic",
    gymId: 15,
    kind: "renewal",
    createdAt: "2026-12-21T04:10:00.000Z",
    ownerRef: "fixture:brookefield:sales-02",
    ownerEvidence: "confirmed",
    duplicate: false,
    optedOut: false,
    backlog: false,
    renewalDue: true,
    nextActionDue: true,
    evidenceRefs: FIXTURE_EVIDENCE("renewal-review-15"),
  },
];

export type Ai360AssignmentResult =
  | { status: "assigned"; assignee: Ai360RosterPerson; nextIndex: number }
  | { status: "preserved"; assigneeRef: string }
  | { status: "manager_review"; reason: string; manager: Ai360RosterPerson | null }
  | { status: "suppressed"; reason: string };

export function resolveUniqueBranchManager(
  roster: readonly Ai360RosterPerson[],
  gymId: number,
): { manager: Ai360RosterPerson | null; exception: "missing_manager" | "ambiguous_manager" | null } {
  const managers = roster.filter(
    (person) => person.gymId === gymId && person.active && person.role === "club_manager",
  );
  if (managers.length === 1) return { manager: managers[0]!, exception: null };
  return {
    manager: null,
    exception: managers.length === 0 ? "missing_manager" : "ambiguous_manager",
  };
}

export function routeSyntheticLead(input: {
  fixture: Ai360CrmFixture;
  roster: readonly Ai360RosterPerson[];
  roundRobinIndex: number;
  existingAssigneeRef?: string | null;
}): Ai360AssignmentResult {
  const { fixture, roster } = input;
  if (fixture.kind !== "lead") return { status: "suppressed", reason: "Only synthetic lead fixtures can enter lead routing." };
  if (input.existingAssigneeRef || fixture.ownerRef) {
    return { status: "preserved", assigneeRef: input.existingAssigneeRef || fixture.ownerRef! };
  }
  if (fixture.duplicate) return { status: "suppressed", reason: "Possible duplicate requires manager review; no second assignment is created." };
  if (fixture.optedOut) return { status: "suppressed", reason: "Opt-out suppresses automated routing and contact." };
  const { manager, exception } = resolveUniqueBranchManager(roster, fixture.gymId);
  if (!manager) {
    return {
      status: "manager_review",
      reason: exception === "missing_manager" ? "Unique active branch manager is missing." : "Active branch manager roster is ambiguous.",
      manager: null,
    };
  }
  if (fixture.backlog) {
    return { status: "manager_review", reason: "Pre-existing backlog is review-only.", manager };
  }
  if (fixture.ownerEvidence !== "none") {
    return { status: "manager_review", reason: "Ownership evidence is missing or conflicting.", manager };
  }

  const eligible = roster
    .filter((person) => person.gymId === fixture.gymId && person.active && person.onShift && person.role === "sales_executive")
    .sort((a, b) => a.ref.localeCompare(b.ref));
  if (eligible.length) {
    const index = ((input.roundRobinIndex % eligible.length) + eligible.length) % eligible.length;
    return { status: "assigned", assignee: eligible[index]!, nextIndex: (index + 1) % eligible.length };
  }
  return { status: "manager_review", reason: "No eligible on-shift sales executive.", manager };
}

export const AI360_STAFFED_THRESHOLDS = [5, 15, 30, 60, 120] as const;

export function reachedAi360StaffedThresholds(minutes: number): number[] {
  return AI360_STAFFED_THRESHOLDS.filter((threshold) => minutes >= threshold);
}

export function ai360TaskIsOverdue(task: { dueAt: string; status: string }, now: Date): boolean {
  return !["closed", "cancelled"].includes(task.status) && new Date(task.dueAt).getTime() < now.getTime();
}

export function canCloseAi360Task(input: {
  assigneeRef: string;
  verifierRef: string;
  evidenceRefs: string[];
  allowedEvidenceRefs: readonly string[];
  roster: readonly Ai360RosterPerson[];
  gymId: number;
}): { ok: true } | { ok: false; reason: string } {
  if (!input.evidenceRefs.length || input.evidenceRefs.some((ref) => !input.allowedEvidenceRefs.includes(ref))) {
    return { ok: false, reason: "Closure requires at least one valid synthetic evidence reference." };
  }
  if (input.verifierRef === input.assigneeRef) {
    return { ok: false, reason: "The assignee cannot independently verify their own closure." };
  }
  const verifier = input.roster.find(
    (person) => person.ref === input.verifierRef && person.gymId === input.gymId && person.active,
  );
  if (!verifier || !["sales_manager", "club_manager", "coo", "private_md"].includes(verifier.role)) {
    return { ok: false, reason: "Closure verifier must be an active manager or executive in the same branch." };
  }
  const { manager, exception } = resolveUniqueBranchManager(input.roster, input.gymId);
  if (!manager) return { ok: false, reason: exception === "missing_manager" ? "Unique branch manager is missing." : "Branch manager roster is ambiguous." };
  return { ok: true };
}

export function canAccessAi360Branch(input: {
  gymId: number;
  role: "admin" | "superadmin" | "ai_head";
  scopes?: readonly string[];
  requiredScope?: "read" | "write";
}): boolean {
  if (![15, 20].includes(input.gymId)) return false;
  if (input.role === "superadmin") return true;
  if (input.role === "ai_head") {
    return Boolean(input.scopes?.includes("mcp") && input.scopes.includes(input.requiredScope ?? "read"));
  }
  return false;
}
