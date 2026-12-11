export type DateRange = "all" | "today" | "last7" | "last30";

export const DATE_RANGE_LABELS: Record<DateRange, string> = {
  all: "All time",
  today: "Today",
  last7: "Last 7 days",
  last30: "Last 30 days",
};

const fmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Calendar day (YYYY-MM-DD) in Asia/Kolkata, or null if unparseable. */
export function kolkataDayKey(input: string | Date): string | null {
  const d = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return null;
  return fmt.format(d);
}

export function shiftDayKey(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

export function inDateRange(
  createdAt: string,
  range: DateRange,
  now: Date = new Date(),
): boolean {
  if (range === "all") return true;
  const key = kolkataDayKey(createdAt);
  const today = kolkataDayKey(now);
  if (!key || !today) return false;
  if (key > today) return false;
  if (range === "today") return key === today;
  const span = range === "last7" ? 6 : 29;
  return key >= shiftDayKey(today, -span);
}

export function pageCount(total: number, size: number): number {
  return Math.max(1, Math.ceil(total / size));
}

export function clampPage(page: number, total: number, size: number): number {
  const n = pageCount(total, size);
  if (!Number.isFinite(page)) return 1;
  return Math.min(n, Math.max(1, Math.trunc(page)));
}
