export type LeaveReviewDecision = "approved" | "rejected";

export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function istToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function canRequestLeaveDate(value: string, now = new Date()): boolean {
  return isCalendarDate(value) && value >= istToday(now);
}

export function normalizeReviewNote(
  decision: LeaveReviewDecision,
  reviewerNote: string | undefined,
): string | null {
  const note = reviewerNote?.trim() ?? "";
  if (decision === "rejected" && !note) return null;
  return note || null;
}
