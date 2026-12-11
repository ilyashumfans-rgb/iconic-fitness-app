import type { FeatherName } from "./shared";

/** Shapes returned by the General Trainer desk endpoints (`/staff/gt/*`). */

export type GtKind =
  | "assist"
  | "assessment"
  | "bca"
  | "followup"
  | "workout_plan"
  | "floor_check"
  | "review";

export type GtOverview = {
  today: string;
  target: { goal: number; done: number; pct: number };
  assisted: { today: number; yesterday: number; last7: number[] };
  plans: { thisWeek: number; lastWeek: number; last7: number[] };
  followUpsDue: number;
  followUpsOpen: number;
  openReviewTasks: number;
  appointments: { open: number; assessment: number; bca: number };
  floorCheck: { done: boolean; issues: number; updatedAt: string | null };
  reviews: { total: number; avg: number | null; untaken: number };
  recent: {
    id: number;
    kind: GtKind;
    memberName: string;
    title: string;
    createdAt: string;
  }[];
};

export type GtInteraction = {
  id: number;
  kind: GtKind;
  memberName: string;
  memberMobile: string;
  title: string;
  note: string;
  followUpDate: string | null;
  followUpDoneAt: string | null;
  createdAt: string;
};

export type GtReview = {
  id: number;
  reviewerName: string;
  rating: number;
  text: string;
  aboutTrainer: boolean;
  createdAt: string;
  taskId: number | null;
  takenById: number | null;
  takenByName: string | null;
  taskStatus: "open" | "resolved" | null;
  taskNote: string | null;
  takenAt: string | null;
  resolvedAt: string | null;
  mine: boolean;
};

export const GT_KIND: Record<GtKind, { label: string; icon: FeatherName }> = {
  assist: { label: "Member assisted", icon: "users" },
  assessment: { label: "Fitness assessment", icon: "clipboard" },
  bca: { label: "BCA / body analysis", icon: "percent" },
  followup: { label: "Follow-up done", icon: "phone-call" },
  workout_plan: { label: "Workout plan", icon: "file-text" },
  floor_check: { label: "Floor check", icon: "tool" },
  review: { label: "Review resolved", icon: "star" },
};

export function istClock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

export function istShortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
  });
}

/** "+15%" style change, or null when there is nothing to compare against. */
export function changeLabel(
  now: number,
  before: number,
): { text: string; up: boolean } | null {
  if (before <= 0) return now > 0 ? { text: `+${now} new`, up: true } : null;
  const pct = Math.round(((now - before) / before) * 100);
  return { text: `${pct >= 0 ? "+" : ""}${pct}%`, up: pct >= 0 };
}
