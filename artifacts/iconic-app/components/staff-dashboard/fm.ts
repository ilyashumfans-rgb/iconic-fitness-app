/** Shapes returned by the Fitness Manager desk endpoints (`/staff/fm/*`, `/staff/team-tasks/*`). */

export const TEAM_CATEGORY_LABEL: Record<string, string> = {
  pt_trainer: "PT",
  general_trainer: "General",
  self_experts: "GT/PT",
};

export function categoryShort(category: string | null | undefined): string {
  if (!category) return "Staff";
  return (
    TEAM_CATEGORY_LABEL[category] ??
    category.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

export type FmOverview = {
  today: string;
  month: string;
  target: {
    targetInr: number | null;
    achievedInr: number;
    pct: number | null;
    trainersWithTarget: number;
  };
  team: { total: number; activeToday: number; activePct: number | null };
  newClients: { month: number; lastMonth: number; changePct: number | null };
  trainers: {
    id: number;
    name: string;
    category: string;
    pct: number | null;
    salesInr: number;
    targetInr: number | null;
  }[];
  highlights: { ptPackages: number; ptSessions: number; assessments: number };
  rating: { avg: number | null; total: number; change: number | null };
  tasks: { open: number; awaitingApproval: number; overdue: number };
  pendingLeaves: number;
};

export type FmTrainer = {
  id: number;
  name: string;
  category: string;
  mobile: string | null;
  targetInr: number | null;
  salesInr: number;
  pct: number | null;
  activeClients: number;
  newClients: number;
  sessions: number;
  assessments: number;
  interactions: number;
  checkedInToday: boolean;
};

export type TeamTaskStatus =
  | "assigned"
  | "in_progress"
  | "submitted"
  | "rework"
  | "approved"
  | "cancelled";

export type TeamTask = {
  id: number;
  title: string;
  description: string;
  priority: "low" | "normal" | "high";
  dueDate: string | null;
  status: TeamTaskStatus;
  submitNote: string;
  reviewNote: string;
  createdAt: string;
  startedAt: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  assigneeId: number;
  assigneeName: string | null;
  assigneeCategory: string | null;
  createdById: number;
  createdByName: string | null;
};

export const TASK_STATUS: Record<
  TeamTaskStatus,
  { label: string; tone: "green" | "orange" | "red" | "grey" | "blue" }
> = {
  assigned: { label: "Assigned", tone: "grey" },
  in_progress: { label: "In progress", tone: "blue" },
  submitted: { label: "Awaiting approval", tone: "orange" },
  rework: { label: "Sent back", tone: "red" },
  approved: { label: "Approved", tone: "green" },
  cancelled: { label: "Cancelled", tone: "grey" },
};

export function shortDate(ymd: string | null): string {
  if (!ymd) return "";
  const d = new Date(`${ymd.slice(0, 10)}T12:00:00Z`);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]}`;
}

/** Read the error message out of a failed staff API response. */
export async function errorOf(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return body.error ?? fallback;
}
