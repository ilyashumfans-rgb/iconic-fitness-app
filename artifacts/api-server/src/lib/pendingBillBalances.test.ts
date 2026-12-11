import assert from "node:assert/strict";
import test from "node:test";
import { pendingBillBalances } from "./pendingBillBalances";

test("membership and PT use outstanding balances, not full bill values", () => {
  assert.deepEqual(pendingBillBalances([
    { pendingInr: 200, items: [{ serviceName: "Gym", totalInr: 1000 }] },
    { pendingInr: 300, items: [{ serviceName: "Personal Training", totalInr: 2000 }] },
    { pendingInr: 0, items: [{ serviceName: "PT", totalInr: 5000 }] },
    { pendingInr: -5, items: [] },
  ]), { membership: { amountInr: 200, billCount: 1 }, pt: { amountInr: 300, billCount: 1 } });
});

test("mixed bills allocate the saved balance by net line amounts without double counting", () => {
  assert.deepEqual(pendingBillBalances([
    { pendingInr: 100.01, items: [
      { serviceName: "Membership", totalInr: 100 },
      { serviceName: "PT", totalInr: 200 },
    ] },
  ]), { membership: { amountInr: 33.34, billCount: 1 }, pt: { amountInr: 66.67, billCount: 1 } });
});

test("classification uses saved service first, with legacy description fallback", () => {
  assert.deepEqual(pendingBillBalances([
    { pendingInr: 10, items: [{ description: "PT monthly" }] },
    { pendingInr: 20, items: [{ serviceName: "Membership", description: "Membership with free PT", totalInr: 50 }] },
    { pendingInr: 30, items: [{ serviceName: "Personal_training", totalInr: 100 }] },
  ]), { membership: { amountInr: 20, billCount: 1 }, pt: { amountInr: 40, billCount: 2 } });
});

test("empty data and invalid balances do not create dues", () => {
  assert.deepEqual(pendingBillBalances([
    { pendingInr: NaN, items: [] }, { pendingInr: Infinity, items: [] },
  ]), { membership: { amountInr: 0, billCount: 0 }, pt: { amountInr: 0, billCount: 0 } });
});
