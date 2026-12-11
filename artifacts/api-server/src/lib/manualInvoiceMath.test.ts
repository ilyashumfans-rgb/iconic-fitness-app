import assert from "node:assert/strict";
import test from "node:test";
import { calculateManualInvoiceTotals } from "./manualInvoiceMath";

test("manual invoice totals calculate tax, shipping, and discount in rupees", () => {
  assert.deepEqual(
    calculateManualInvoiceTotals({
      items: [
        { qty: 2, unitPriceInr: 1000 },
        { qty: 1, unitPriceInr: 500 },
      ],
      cgstRate: 9,
      sgstRate: 9,
      shippingInr: 100,
      discountInr: 200,
    }),
    {
      subtotalInr: 2500,
      cgstInr: 225,
      sgstInr: 225,
      totalInr: 2850,
    },
  );
});

test("manual invoice totals reject discounts greater than the invoice", () => {
  assert.throws(
    () =>
      calculateManualInvoiceTotals({
        items: [{ qty: 1, unitPriceInr: 100 }],
        cgstRate: 0,
        sgstRate: 0,
        shippingInr: 0,
        discountInr: 101,
      }),
    /Discount cannot be greater/,
  );
});
