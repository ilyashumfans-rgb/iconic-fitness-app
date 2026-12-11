const BASE = "/api";

export async function perfRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(options.headers ?? {}) },
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch { /* keep default */ }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export const put = <T>(path: string, body: unknown) => perfRequest<T>(path, { method: "PUT", body: JSON.stringify(body) });
export const post = <T>(path: string, body: unknown) => perfRequest<T>(path, { method: "POST", body: JSON.stringify(body) });

export type MeasureUnit = "count" | "inr" | "percent" | "rating";
export type Measure = { key: string; label: string; unit: MeasureUnit; target: number | null; weight: number };
export type PerfMeta = {
  roles: { key: string; label: string }[];
  branches: { id: number; name: string }[];
  month: string;
  companyScope: boolean;
  salaryAccess: boolean;
  can: {
    scorecardsView: boolean; scorecardsManage: boolean; dailyReview: boolean; targetsManage: boolean; branchTargets: boolean;
    appraisalsView: boolean; appraisalsManage: boolean; incentivesView: boolean; incentivesApprove: boolean; executive: boolean;
  };
};
export type Scorecard = { roleKey: string; label: string; measures: Measure[]; updatedAt: string | null };
export type PerfEmployee = {
  staffId: number; name: string; employeeCode: string | null; staffCategory: string | null; gymId: number | null; gymName: string;
  isActive: boolean; designation: string; department: string; scorecardRole: string | null;
};
export type DailyReport = {
  id: number; staffId: number; staffName: string; gymName: string; reportDate: string; summary: string;
  tasks: { title: string; done: boolean }[]; blockers: string; status: "submitted" | "approved" | "returned"; reviewNote: string;
};
export type TargetRow = { id: number; scopeType: "branch" | "employee"; gymId: number | null; staffId: number | null; measureKey: string; value: number | null };
export type AppraisalRow = {
  staffId: number; name: string; gymName: string; scorecardRole: string | null; roleLabel: string | null; appraisalId: number | null;
  status: string; managerComment: string; overallScore: number | null; attendanceDays: number; dailyReports: number; systemSalesInr: number | null;
  results: (Measure & { achieved: number | null; attainmentPct: number | null })[];
};
export type IncentiveRow = {
  staffId: number; name: string; gymName: string; salesInr: number | null; targetInr: number | null; achievementPct: number | null;
  slab: string | null; calculatedInr: number | null; status: string; approvedAmountInr: number | null; decisionNote: string;
};
export type AuditEntry = { id: number; action: string; detail: Record<string, unknown>; createdAt: string; actorName: string };
export type Overview = {
  month: string; salaryAccess: boolean;
  totals: Record<string, number | null>;
  branches: {
    gymId: number | null; gymName: string; headcount: number; attendedStaff: number; dailyReports: number; reportsAwaitingReview: number;
    appraisals: number; finalizedAppraisals: number; avgScore: number | null; incentivesApproved: number;
    approvedIncentiveInr: number | null; salesInr: number | null; branchTargetInr: number | null; staffTargetInr: number | null;
  }[];
};

export const inr = (value: number | null | undefined) => value === null || value === undefined ? "Hidden" : `₹${Math.round(value).toLocaleString("en-IN")}`;
