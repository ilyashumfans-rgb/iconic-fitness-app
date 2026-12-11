import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isInSales360Window,
  sales360Trend,
  sales360Window,
} from "./Sales360";

const beforeMidnightIst = new Date("2026-10-28T18:29:00Z");

test("daily, weekly, and monthly windows follow IST calendar dates", () => {
  const daily = sales360Window("daily", beforeMidnightIst);
  const weekly = sales360Window("weekly", beforeMidnightIst);
  const monthly = sales360Window("monthly", beforeMidnightIst);

  assert.deepEqual([daily.start, daily.end], ["2026-10-28", "2026-10-28"]);
  assert.deepEqual([weekly.start, weekly.end], ["2026-10-22", "2026-10-28"]);
  assert.deepEqual([monthly.start, monthly.end], ["2026-10-01", "2026-10-28"]);
  assert.equal(isInSales360Window("2026-10-27T18:29:59Z", daily), false);
  assert.equal(isInSales360Window("2026-10-27T18:30:00Z", daily), true);
  assert.equal(isInSales360Window("2026-10-28T18:30:00Z", daily), false);
});

test("daily trend buckets paid bookings by IST hour and preserves the window total", () => {
  const daily = sales360Window("daily", beforeMidnightIst);
  const rows = [
    { at: "2026-10-27T18:30:00Z", amount: 120 }, // 12:00 AM IST
    { at: "2026-10-28T04:30:00Z", amount: 300 }, // 10:00 AM IST
    { at: "2026-10-28T18:29:59Z", amount: 80 }, // 11:59 PM IST
    { at: "2026-10-28T18:30:00Z", amount: 900 }, // Next IST day
  ];

  const trend = sales360Trend(rows, "daily", daily);
  assert.deepEqual(trend.map((point) => point.value), [120, 0, 300, 0, 0, 80]);
  assert.equal(trend.reduce((total, point) => total + point.value, 0), 500);
});

test("weekly and monthly trends aggregate the same IST booking dates as their windows", () => {
  const weekly = sales360Window("weekly", beforeMidnightIst);
  const monthly = sales360Window("monthly", beforeMidnightIst);
  const rows = [
    { at: "2026-10-21T18:29:59Z", amount: 100 }, // Before the 7-day window
    { at: "2026-10-21T18:30:00Z", amount: 200 }, // First day of the 7-day window
    { at: "2026-10-27T18:30:00Z", amount: 300 }, // Last day of the 7-day window
  ];

  const weeklyTrend = sales360Trend(rows, "weekly", weekly);
  const monthlyTrend = sales360Trend(rows, "monthly", monthly);
  assert.equal(weeklyTrend.reduce((total, point) => total + point.value, 0), 500);
  assert.equal(monthlyTrend.reduce((total, point) => total + point.value, 0), 600);
});
