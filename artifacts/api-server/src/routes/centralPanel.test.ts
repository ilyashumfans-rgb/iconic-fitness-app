import assert from "node:assert/strict";
import test from "node:test";
import {
  centralPanelDateWindow,
  centralPanelFilterBranches,
  centralPanelLeadRows,
  centralPanelLeadTotals,
  centralPanelRevenueRows,
  centralPanelRevenueTotals,
  centralPanelTrendWindow,
  splitDeskBillSales,
} from "./centralPanel";

const branches = [
  { gymId: 1, businessName: "North Fitness", city: "North", branch: "Central" },
  { gymId: 2, businessName: "North Fitness", city: "North", branch: "East" },
  { gymId: 3, businessName: "South Fitness", city: "South", branch: "Central" },
];

test("Central Panel date ranges use Asia/Kolkata calendar days", () => {
  const now = new Date("2026-11-17T19:00:00.000Z"); // 00:30 on Nov 18 in IST

  assert.deepEqual(centralPanelDateWindow("today", now), {
    start: new Date("2026-11-17T18:30:00.000Z"),
    end: new Date("2026-11-18T18:30:00.000Z"),
  });

  assert.deepEqual(centralPanelDateWindow("week", now), {
    start: new Date("2026-11-15T18:30:00.000Z"),
    end: new Date("2026-11-22T18:30:00.000Z"),
  });

  assert.deepEqual(centralPanelDateWindow("month", now), {
    start: new Date("2026-10-31T18:30:00.000Z"),
    end: new Date("2026-11-30T18:30:00.000Z"),
  });

  assert.deepEqual(centralPanelDateWindow("all_time", now), {
    start: null,
    end: null,
  });
});

test("Central Panel assigned-today KPI uses IST edges and excludes missing timestamps", () => {
  const now = new Date("2026-11-17T19:00:00.000Z"); // 00:30 on Nov 18 in IST
  const { start, end } = centralPanelDateWindow("today", now);
  assert.ok(start && end);

  const records = [
    { assignedTo: "Staff One", assignedAt: new Date(start.getTime() - 1) },
    { assignedTo: "Staff One", assignedAt: start },
    { assignedTo: "Staff Two", assignedAt: new Date(end.getTime() - 1) },
    { assignedTo: "Staff Three", assignedAt: end },
    { assignedTo: "Legacy Staff", assignedAt: null },
    { assignedTo: "", assignedAt: start },
  ];
  const assignedToday = records.filter(
    (record) =>
      record.assignedAt !== null &&
      record.assignedAt >= start &&
      record.assignedAt < end &&
      record.assignedTo.trim() !== "",
  );

  assert.deepEqual(
    assignedToday.map((record) => record.assignedTo),
    ["Staff One", "Staff Two"],
  );
});

test("Central Panel sales trend buckets follow the selected IST period", () => {
  const now = new Date("2026-11-17T19:00:00.000Z"); // 00:30 on Nov 18 in IST

  assert.deepEqual(centralPanelTrendWindow("today", now), {
    start: new Date("2026-11-17T18:30:00.000Z"),
    end: now,
    buckets: ["2026-11-18T00:00"],
  });

  assert.deepEqual(centralPanelTrendWindow("week", now).buckets, [
    "2026-11-16",
    "2026-11-17",
    "2026-11-18",
  ]);

  assert.equal(centralPanelTrendWindow("month", now).buckets.length, 18);
  assert.deepEqual(centralPanelTrendWindow("all_time", now).buckets, [
    "2025-12",
    "2026-01",
    "2026-02",
    "2026-03",
    "2026-04",
    "2026-05",
    "2026-06",
    "2026-07",
    "2026-08",
    "2026-09",
    "2026-10",
    "2026-11",
  ]);
});

test("Central Panel revenue totals combine online checkouts and desk bills", () => {
  const selectedBranches = centralPanelFilterBranches(branches, {
    city: "North",
    gymId: 1,
  });
  const rows = centralPanelRevenueRows(
    selectedBranches,
    [
      { gymId: 1, status: "paid", amountInr: 100, kind: "membership" },
      { gymId: 1, status: "paid", amountInr: 50, kind: "pt" },
      { gymId: 1, status: "pending", amountInr: 75, kind: "membership" },
      { gymId: 1, status: "failed", amountInr: 900, kind: "pt" },
      { gymId: 2, status: "paid", amountInr: 800, kind: "membership" },
      { gymId: 3, status: "pending", amountInr: 700, kind: "pt" },
    ],
    [
      { gymId: 1, salesInr: 300, collectedInr: 200, pendingInr: 100, membershipSalesInr: 180, ptSalesInr: 120 },
      { gymId: 2, salesInr: 500, collectedInr: 500, pendingInr: 0 },
      { gymId: 3, salesInr: 400, collectedInr: 0, pendingInr: 400 },
    ],
  );

  assert.deepEqual(rows, [
    {
      ...branches[0],
      salesInr: 525,
      collectedInr: 350,
      pendingInr: 175,
      membershipSalesInr: 355,
      ptSalesInr: 170,
    },
  ]);
  assert.deepEqual(centralPanelRevenueTotals(rows), {
    salesInr: 525,
    collectedInr: 350,
    pendingInr: 175,
    membershipSalesInr: 355,
    ptSalesInr: 170,
  });

  assert.deepEqual(
    splitDeskBillSales(180000, [{ serviceName: "Personal Training", totalInr: 180000 }]),
    { membershipSalesInr: 0, ptSalesInr: 180000 },
  );
  assert.deepEqual(
    splitDeskBillSales(15000, [
      { serviceName: "Gym Membership", totalInr: 10000 },
      { serviceName: "Personal Training", totalInr: 5000 },
    ]),
    { membershipSalesInr: 10000, ptSalesInr: 5000 },
  );
});

test("Central Panel lead totals include all statuses and scheduled follow-ups", () => {
  const selectedBranches = centralPanelFilterBranches(branches, {
    city: "North",
    gymId: null,
  });
  const rows = centralPanelLeadRows(
    selectedBranches,
    [
      {
        gymId: 1,
        total: 8,
        open: 4,
        converted: 2,
        lost: 2,
        followUps: 3,
      },
      {
        gymId: 2,
        total: 5,
        open: 2,
        converted: 1,
        lost: 2,
        followUps: 1,
      },
      {
        gymId: 3,
        total: 99,
        open: 99,
        converted: 0,
        lost: 0,
        followUps: 99,
      },
    ],
    [
      { gymId: 1, count: 2 },
      { gymId: 2, count: 1 },
      { gymId: 3, count: 50 },
    ],
  );

  assert.deepEqual(
    rows.map(({ gymId, total, open, converted, followUps, assignedToday }) => ({
      gymId,
      total,
      open,
      converted,
      followUps,
      assignedToday,
    })),
    [
      {
        gymId: 1,
        total: 8,
        open: 4,
        converted: 2,
        followUps: 3,
        assignedToday: 2,
      },
      {
        gymId: 2,
        total: 5,
        open: 2,
        converted: 1,
        followUps: 1,
        assignedToday: 1,
      },
    ],
  );
  assert.deepEqual(centralPanelLeadTotals(rows), {
    total: 13,
    open: 6,
    converted: 3,
    lost: 4,
    followUps: 4,
    assignedToday: 3,
  });
});

test("Central Panel city, branch, and date scopes exclude outside records", () => {
  const northBranches = centralPanelFilterBranches(branches, {
    city: "North",
    gymId: null,
  });
  assert.deepEqual(
    northBranches.map((branch) => branch.gymId),
    [1, 2],
  );
  assert.deepEqual(
    centralPanelFilterBranches(northBranches, { city: "North", gymId: 2 }).map(
      (branch) => branch.gymId,
    ),
    [2],
  );

  const now = new Date("2026-11-17T19:00:00.000Z");
  const { start, end } = centralPanelDateWindow("today", now);
  assert.ok(start && end);
  const records = [
    { gymId: 1, createdAt: new Date(start.getTime() - 1), amountInr: 1000 },
    { gymId: 1, createdAt: start, amountInr: 100 },
    {
      gymId: 2,
      createdAt: new Date("2026-11-17T19:30:00.000Z"),
      amountInr: 200,
    },
    { gymId: 1, createdAt: new Date(end.getTime() - 1), amountInr: 300 },
    { gymId: 1, createdAt: end, amountInr: 2000 },
    {
      gymId: 3,
      createdAt: new Date("2026-11-17T19:30:00.000Z"),
      amountInr: 3000,
    },
  ];
  const inScope = records.filter(
    (record) =>
      [1, 2].includes(record.gymId) &&
      record.createdAt >= start &&
      record.createdAt < end,
  );
  assert.deepEqual(
    inScope.map((record) => record.amountInr),
    [100, 200, 300],
  );
});
