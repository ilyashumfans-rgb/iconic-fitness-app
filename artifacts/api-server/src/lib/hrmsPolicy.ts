export type HrmsCandidateStage =
  | "hr_screening"
  | "department"
  | "coo"
  | "md"
  | "selected"
  | "rejected"
  | "offer_released"
  | "onboarding";

export type HrmsCandidateApproval = "pending" | "approved" | "rejected";
export type HrmsCandidateMdDecision = "pending" | "selected" | "rejected";

export type CandidateDecision = {
  stage: "hr_screening" | "department" | "coo" | "md" | "cfo_budget";
  decision: "approved" | "selected" | "rejected";
  note: string;
  scheduledAt: Date | null;
};

export type CandidateStateForDecision = {
  stage: HrmsCandidateStage;
  hrDecision: HrmsCandidateApproval;
  departmentDecision: HrmsCandidateApproval;
  cooDecision: HrmsCandidateApproval;
  mdDecision: HrmsCandidateMdDecision;
  cfoBudgetDecision: HrmsCandidateApproval;
  offerStatus: "not_ready" | "released";
};

export type CandidateDecisionPatch =
  | { column: "hr_decision"; noteColumn: "hr_note"; nextStage: HrmsCandidateStage }
  | { column: "department_decision"; noteColumn: "department_note"; interviewColumn: "department_interview_at"; nextStage: HrmsCandidateStage }
  | { column: "coo_decision"; noteColumn: "coo_note"; interviewColumn: "coo_interview_at"; nextStage: HrmsCandidateStage }
  | { column: "md_decision"; noteColumn: "md_note"; interviewColumn: "md_interview_at"; nextStage: HrmsCandidateStage }
  | { column: "cfo_budget_decision"; noteColumn: "cfo_budget_note"; nextStage: HrmsCandidateStage };

export type CandidateDecisionResult =
  | { ok: true; patch: CandidateDecisionPatch }
  | { ok: false; error: string };

const NEXT_STAGE: Record<CandidateDecision["stage"], CandidateStateForDecision["stage"]> = {
  hr_screening: "hr_screening",
  department: "department",
  coo: "coo",
  md: "md",
  cfo_budget: "md",
};

export function candidateDecisionPermission(stage: CandidateDecision["stage"]): string {
  return ({
    hr_screening: "hr.recruitment.screen",
    department: "hr.recruitment.department",
    coo: "hr.recruitment.coo",
    md: "hr.recruitment.md",
    cfo_budget: "hr.recruitment.budget",
  })[stage];
}

export function evaluateCandidateDecision(
  candidate: CandidateStateForDecision,
  decision: CandidateDecision,
): CandidateDecisionResult {
  if (decision.stage === "cfo_budget") {
    if (candidate.cooDecision !== "approved" ||
      (candidate.stage !== "md" && candidate.stage !== "selected")) {
      return { ok: false, error: "CFO review is available only after COO recommendation." };
    }
    if (decision.decision === "selected") {
      return { ok: false, error: "CFO budget review must be approved or rejected." };
    }
    if (decision.decision === "rejected" && decision.note.trim().length < 2) {
      return { ok: false, error: "Add a short reason when rejecting the salary budget." };
    }
    return {
      ok: true,
      patch: {
        column: "cfo_budget_decision",
        noteColumn: "cfo_budget_note",
        nextStage: candidate.stage,
      },
    };
  }

  if (candidate.stage !== NEXT_STAGE[decision.stage]) {
    return { ok: false, error: "Complete the previous hiring stage before recording this decision." };
  }
  if (decision.stage === "department" && candidate.hrDecision !== "approved") {
    return { ok: false, error: "HR screening approval is required first." };
  }
  if (decision.stage === "coo" && candidate.departmentDecision !== "approved") {
    return { ok: false, error: "Department Head approval is required first." };
  }
  if (decision.stage === "md" && candidate.cooDecision !== "approved") {
    return { ok: false, error: "COO recommendation is required before the MD final interview." };
  }
  if (decision.decision === "selected" && decision.stage !== "md") {
    return { ok: false, error: "Only the MD has final candidate selection authority." };
  }
  if (decision.stage === "md" && decision.decision === "approved") {
    return { ok: false, error: "The MD must record a final selection or rejection." };
  }
  if (decision.decision === "rejected" && decision.note.trim().length < 2) {
    return { ok: false, error: "Add a short reason when rejecting a candidate." };
  }
  if (
    (decision.stage === "department" || decision.stage === "coo" || decision.stage === "md") &&
    decision.scheduledAt === null
  ) {
    return { ok: false, error: "Record the interview date and time before saving this evaluation." };
  }

  const nextStage = decision.decision === "rejected"
    ? "rejected"
    : decision.stage === "hr_screening"
      ? "department"
      : decision.stage === "department"
        ? "coo"
        : decision.stage === "coo"
          ? "md"
          : "selected";

  if (decision.stage === "hr_screening") {
    return {
      ok: true,
      patch: { column: "hr_decision", noteColumn: "hr_note", nextStage },
    };
  }
  if (decision.stage === "department") {
    return {
      ok: true,
      patch: {
        column: "department_decision",
        noteColumn: "department_note",
        interviewColumn: "department_interview_at",
        nextStage,
      },
    };
  }
  if (decision.stage === "coo") {
    return {
      ok: true,
      patch: {
        column: "coo_decision",
        noteColumn: "coo_note",
        interviewColumn: "coo_interview_at",
        nextStage,
      },
    };
  }
  return {
    ok: true,
    patch: {
      column: "md_decision",
      noteColumn: "md_note",
      interviewColumn: "md_interview_at",
      nextStage,
    },
  };
}

export function canReleaseCandidateOffer(candidate: CandidateStateForDecision): boolean {
  return candidate.stage === "selected" &&
    candidate.mdDecision === "selected" &&
    candidate.cfoBudgetDecision === "approved" &&
    candidate.offerStatus === "not_ready";
}

export function normalizePhoneForIdentityMatch(phone: string): string {
  return phone.replace(/\D/g, "").slice(-10);
}
