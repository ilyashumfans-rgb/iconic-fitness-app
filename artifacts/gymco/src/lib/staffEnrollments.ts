import type { StaffEnrollment } from "./staffApi";

export type EnrollmentKindFilter = "all" | StaffEnrollment["kind"];
export type PaymentFilter = "all" | "paid" | "pending";
export type EnrollmentSortDirection = "oldest" | "newest";

export type EnrollmentFilters = {
  kindFilter: EnrollmentKindFilter;
  paymentFilter: PaymentFilter;
  search: string;
  startDateFrom: string;
  startDateTo: string;
  sortDirection: EnrollmentSortDirection;
};

export function filterAndSortEnrollments(
  rows: StaffEnrollment[],
  {
    kindFilter,
    paymentFilter,
    search,
    startDateFrom,
    startDateTo,
    sortDirection,
  }: EnrollmentFilters,
) {
  const query = search.trim().toLocaleLowerCase();
  return rows
    .filter((row) => {
      if (kindFilter !== "all" && row.kind !== kindFilter) return false;
      if (paymentFilter !== "all" && row.paymentStatus !== paymentFilter) {
        return false;
      }
      const startDate = row.startDate.slice(0, 10);
      if (startDateFrom && startDate < startDateFrom) return false;
      if (startDateTo && startDate > startDateTo) return false;
      if (!query) return true;
      return [
        row.memberName,
        row.mobile,
        row.packageName,
        row.gymName,
      ].some((value) => value.toLocaleLowerCase().includes(query));
    })
    .sort((a, b) => {
      const comparison = a.startDate.slice(0, 10).localeCompare(
        b.startDate.slice(0, 10),
      );
      return sortDirection === "oldest" ? comparison : -comparison;
    });
}

function csvCell(value: string | number | null) {
  let text = value == null ? "" : String(value);
  if (/^[\t\r\n ]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function enrollmentsToCsv(rows: StaffEnrollment[]) {
  const csvRows = [
    [
      "Enrollment ID",
      "Member",
      "Mobile",
      "Type",
      "Package",
      "Amount (INR)",
      "Branch",
      "Start date",
      "End date",
      "Payment status",
      "Created at",
    ],
    ...rows.map((row) => [
      row.id,
      row.memberName,
      row.mobile,
      row.kind === "pt" ? "PT" : "Gym",
      row.packageName,
      row.amountInr,
      row.gymName,
      row.startDate,
      row.endDate,
      row.paymentStatus,
      row.createdAt,
    ]),
  ];
  return `\uFEFF${csvRows
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n")}\r\n`;
}
