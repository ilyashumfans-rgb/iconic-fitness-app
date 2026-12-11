/**
 * YoActiv's plan duration is the source of truth for a new enrollment.
 * Keep the supported labels explicit; unknown or malformed values must not
 * produce a guessed expiry date.
 */
export function packageDurationDays(duration: string): number | null {
  const match = /^\s*(\d+)\s*(days?|weeks?|months?|years?)\s*$/i.exec(duration);
  if (!match) return null;

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 3650) return null;

  const daysPerUnit = unit.startsWith("day")
    ? 1
    : unit.startsWith("week")
      ? 7
      : unit.startsWith("month")
        ? 30
        : 365;
  const days = amount * daysPerUnit;
  return days <= 3650 ? days : null;
}

/** Inclusive last membership date, matching the existing PT roster rule. */
export function membershipEndDate(
  startDate: string,
  durationDays: number | null,
): string | null {
  if (
    durationDays === null ||
    !Number.isSafeInteger(durationDays) ||
    durationDays < 1 ||
    durationDays > 3650 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(startDate)
  ) {
    return null;
  }

  const start = new Date(`${startDate}T00:00:00.000Z`);
  if (
    Number.isNaN(start.getTime()) ||
    start.toISOString().slice(0, 10) !== startDate
  ) {
    return null;
  }

  start.setUTCDate(start.getUTCDate() + durationDays - 1);
  return start.toISOString().slice(0, 10);
}
