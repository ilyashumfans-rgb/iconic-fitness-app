import { z } from "zod";

const calendarDate = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Dates must use YYYY-MM-DD.")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "Enter a valid calendar date.");

export const biometricReconciliationFilters = z.object({
  gymId: z.coerce.number().int().positive().max(2147483647).optional(),
  from: calendarDate,
  to: calendarDate,
}).strict().superRefine((filters, ctx) => {
  if (filters.from > filters.to) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["to"],
      message: "The start date must be on or before the end date.",
    });
    return;
  }
  const spanDays = (Date.parse(`${filters.to}T00:00:00.000Z`) -
    Date.parse(`${filters.from}T00:00:00.000Z`)) / 86_400_000;
  if (spanDays > 30) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["to"],
      message: "Choose a date range of 31 days or less.",
    });
  }
});

export const biometricOverlapReviewInput = z.object({
  gymId: z.number().int().positive().max(2147483647),
  date: calendarDate,
  userId: z.number().int().positive().max(2147483647),
  decision: z.enum(["duplicate", "separate", "follow_up"]),
  note: z.string().max(1000).default(""),
}).strict();

export function istDayStart(date: string): Date {
  return new Date(`${date}T00:00:00.000+05:30`);
}

export function istDayAfter(date: string): Date {
  return new Date(istDayStart(date).getTime() + 86_400_000);
}

export type ReconciliationBranch = { id: number; name: string };

export type QrDayAggregate = {
  date: string;
  gymId: number;
  qrVisits: number;
  qrCheckouts: number;
};

export type BiometricDayAggregate = {
  date: string;
  gymId: number;
  biometricPunches: number;
  biometricIn: number;
  biometricOut: number;
  biometricUnknown: number;
  mappedPunches: number;
  unresolvedPunches: number;
};

export type OverlapDayAggregate = {
  date: string;
  gymId: number;
  possibleSameDayOverlaps: number;
};

export type BiometricReconciliationDay = {
  date: string;
  gymId: number;
  branchName: string;
  qrVisits: number;
  qrCheckouts: number;
  biometricPunches: number;
  biometricIn: number;
  biometricOut: number;
  biometricUnknown: number;
  mappedPunches: number;
  unresolvedPunches: number;
  possibleSameDayOverlaps: number;
};

export type BiometricReconciliationSummary = Omit<
  BiometricReconciliationDay,
  "date" | "gymId" | "branchName"
>;

export function buildBiometricReconciliation(args: {
  from: string;
  to: string;
  branches: ReconciliationBranch[];
  qr: QrDayAggregate[];
  biometric: BiometricDayAggregate[];
  overlaps: OverlapDayAggregate[];
}) {
  const branchNames = new Map(args.branches.map((branch) => [branch.id, branch.name]));
  const rows = new Map<string, BiometricReconciliationDay>();
  const getRow = (date: string, gymId: number) => {
    const key = `${gymId}:${date}`;
    let row = rows.get(key);
    if (!row) {
      row = {
        date,
        gymId,
        branchName: branchNames.get(gymId) ?? `Branch #${gymId}`,
        qrVisits: 0,
        qrCheckouts: 0,
        biometricPunches: 0,
        biometricIn: 0,
        biometricOut: 0,
        biometricUnknown: 0,
        mappedPunches: 0,
        unresolvedPunches: 0,
        possibleSameDayOverlaps: 0,
      };
      rows.set(key, row);
    }
    return row;
  };

  for (const entry of args.qr) {
    const row = getRow(entry.date, entry.gymId);
    row.qrVisits += Number(entry.qrVisits);
    row.qrCheckouts += Number(entry.qrCheckouts);
  }
  for (const entry of args.biometric) {
    const row = getRow(entry.date, entry.gymId);
    row.biometricPunches += Number(entry.biometricPunches);
    row.biometricIn += Number(entry.biometricIn);
    row.biometricOut += Number(entry.biometricOut);
    row.biometricUnknown += Number(entry.biometricUnknown);
    row.mappedPunches += Number(entry.mappedPunches);
    row.unresolvedPunches += Number(entry.unresolvedPunches);
  }
  for (const entry of args.overlaps) {
    getRow(entry.date, entry.gymId).possibleSameDayOverlaps += Number(entry.possibleSameDayOverlaps);
  }

  const byDay = [...rows.values()].sort((a, b) =>
    b.date.localeCompare(a.date) || a.branchName.localeCompare(b.branchName),
  );
  const summary = byDay.reduce<BiometricReconciliationSummary>((totals, row) => ({
    qrVisits: totals.qrVisits + row.qrVisits,
    qrCheckouts: totals.qrCheckouts + row.qrCheckouts,
    biometricPunches: totals.biometricPunches + row.biometricPunches,
    biometricIn: totals.biometricIn + row.biometricIn,
    biometricOut: totals.biometricOut + row.biometricOut,
    biometricUnknown: totals.biometricUnknown + row.biometricUnknown,
    mappedPunches: totals.mappedPunches + row.mappedPunches,
    unresolvedPunches: totals.unresolvedPunches + row.unresolvedPunches,
    possibleSameDayOverlaps: totals.possibleSameDayOverlaps + row.possibleSameDayOverlaps,
  }), {
    qrVisits: 0,
    qrCheckouts: 0,
    biometricPunches: 0,
    biometricIn: 0,
    biometricOut: 0,
    biometricUnknown: 0,
    mappedPunches: 0,
    unresolvedPunches: 0,
    possibleSameDayOverlaps: 0,
  });

  return { from: args.from, to: args.to, summary, byDay };
}
