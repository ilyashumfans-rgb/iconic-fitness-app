export function calculateManualInvoiceTotals(input: {
  items: Array<{ qty: number; unitPriceInr: number }>;
  cgstRate: number;
  sgstRate: number;
  shippingInr: number;
  discountInr: number;
}) {
  const subtotalInr = input.items.reduce(
    (sum, item) => sum + item.qty * item.unitPriceInr,
    0,
  );
  const cgstInr = Math.round((subtotalInr * input.cgstRate) / 100);
  const sgstInr = Math.round((subtotalInr * input.sgstRate) / 100);
  const beforeDiscount = subtotalInr + cgstInr + sgstInr + input.shippingInr;
  if (input.discountInr > beforeDiscount) {
    throw new Error("Discount cannot be greater than the invoice amount.");
  }
  return {
    subtotalInr,
    cgstInr,
    sgstInr,
    totalInr: beforeDiscount - input.discountInr,
  };
}
