import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { istMonthWindow, redactMoney, scoreAppraisal, scorecardBodySchema, targetsBodySchema } from "./hrmsPerformance";

describe("scoreAppraisal", () => {
  const measures = [
    { key: "pt_sales", label: "PT sales", unit: "count" as const, target: 10, weight: 60 },
    { key: "reviews", label: "Reviews", unit: "rating" as const, target: 5, weight: 40 },
    { key: "unset", label: "No target", unit: "count" as const, target: null, weight: 50 },
  ];

  it("weights attainment, caps over-achievement at 100% and skips measures without targets", () => {
    const { results, overallScore } = scoreAppraisal(measures, {}, { pt_sales: 20, reviews: 2.5, unset: 3 });
    assert.equal(results[0]!.attainmentPct, 200);
    assert.equal(results[2]!.attainmentPct, null);
    assert.equal(overallScore, 80); // (60*1 + 40*0.5) / 100
  });

  it("prefers allocated monthly targets over the scorecard default", () => {
    const { results } = scoreAppraisal(measures, { pt_sales: 40 }, { pt_sales: 20 });
    assert.equal(results[0]!.target, 40);
    assert.equal(results[0]!.attainmentPct, 50);
  });

  it("returns no score when nothing is measurable", () => {
    assert.equal(scoreAppraisal(measures, {}, {}).overallScore, null);
  });
});

describe("redactMoney", () => {
  it("nulls money fields without salary access and keeps them with access", () => {
    const row = { name: "A", salesInr: 100, approvedAmountInr: 5, breakdown: { x: 1 }, status: "pending" };
    assert.deepEqual(redactMoney(row, false), { name: "A", salesInr: null, approvedAmountInr: null, breakdown: null, status: "pending" });
    assert.equal(redactMoney(row, true), row);
  });
});

describe("schemas", () => {
  it("rejects duplicate scorecard measure keys", () => {
    const m = { key: "a_b", label: "AB", unit: "count", target: 1, weight: 1 };
    assert.equal(scorecardBodySchema.safeParse({ measures: [m, m] }).success, false);
  });
  it("requires a branch for branch targets and an employee for employee targets", () => {
    assert.equal(targetsBodySchema.safeParse({ month: "2026-12", scopeType: "branch", gymId: null, staffId: null, targets: [] }).success, false);
    assert.equal(targetsBodySchema.safeParse({ month: "2026-12", scopeType: "employee", gymId: null, staffId: 4, targets: [] }).success, true);
  });
  it("uses IST month boundaries", () => {
    const { start, end } = istMonthWindow("2026-12");
    assert.equal(start.toISOString(), "2026-11-30T18:30:00.000Z");
    assert.equal(end.toISOString(), "2026-12-31T18:30:00.000Z");
  });
});
