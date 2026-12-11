import assert from "node:assert/strict";
import { test } from "node:test";
import type { StaffEnrollment } from "./staffApi";
import {
  enrollmentsToCsv,
  filterAndSortEnrollments,
  type EnrollmentFilters,
} from "./staffEnrollments";

const enrollment = (
  id: number,
  overrides: Partial<StaffEnrollment> = {},
): StaffEnrollment => ({
  id,
  kind: "gym",
  memberName: `Member ${id}`,
  mobile: `987654321${id}`,
  gymId: 1,
  gymName: "Central",
  packageName: "Monthly",
  amountInr: 1000,
  paymentStatus: "paid",
  startDate: `2026-01-${String(id).padStart(2, "0")}T00:00:00.000Z`,
  endDate: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

const defaultFilters: EnrollmentFilters = {
  kindFilter: "all",
  paymentFilter: "all",
  search: "",
  startDateFrom: "",
  startDateTo: "",
  sortDirection: "oldest",
};

test("trainer enrollment list sorts oldest-first and newest-first", () => {
  const rows = [
    enrollment(3, { startDate: "2026-03-15T00:00:00.000Z" }),
    enrollment(1, { startDate: "2026-01-05T00:00:00.000Z" }),
    enrollment(2, { startDate: "2026-02-10T00:00:00.000Z" }),
  ];

  assert.deepEqual(
    filterAndSortEnrollments(rows, defaultFilters).map((row) => row.id),
    [1, 2, 3],
  );
  assert.deepEqual(
    filterAndSortEnrollments(rows, {
      ...defaultFilters,
      sortDirection: "newest",
    }).map((row) => row.id),
    [3, 2, 1],
  );
});

test("CSV rows preserve selected order after enrollment filters", () => {
  const rows = [
    enrollment(4, {
      memberName: "Dana",
      startDate: "2026-04-01T00:00:00.000Z",
      kind: "pt",
      paymentStatus: "paid",
    }),
    enrollment(2, {
      memberName: "Alex",
      startDate: "2026-02-01T00:00:00.000Z",
      kind: "gym",
      paymentStatus: "paid",
    }),
    enrollment(3, {
      memberName: "Casey",
      startDate: "2026-03-01T00:00:00.000Z",
      kind: "gym",
      paymentStatus: "pending",
    }),
    enrollment(1, {
      memberName: "Blair",
      startDate: "2026-01-01T00:00:00.000Z",
      kind: "gym",
      paymentStatus: "paid",
    }),
  ];
  const visibleRows = filterAndSortEnrollments(rows, {
    ...defaultFilters,
    kindFilter: "gym",
    paymentFilter: "paid",
    startDateFrom: "2026-01-01",
    startDateTo: "2026-03-31",
    sortDirection: "newest",
  });
  const csvDataRows = enrollmentsToCsv(visibleRows)
    .replace(/^\uFEFF/, "")
    .trim()
    .split("\r\n")
    .slice(1);

  assert.deepEqual(
    visibleRows.map((row) => row.id),
    [2, 1],
  );
  assert.equal(csvDataRows.length, visibleRows.length);
  assert.match(csvDataRows[0], /^"2","Alex"/);
  assert.match(csvDataRows[1], /^"1","Blair"/);
});
