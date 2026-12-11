type BillLine = { serviceName?: string; description?: string; totalInr?: number };
export type OutstandingBill = { pendingInr: number; items: BillLine[] };

/** Saved bills have bill-level payments, so split mixed-bill balances by saved net line value. */
export function pendingBillBalances(bills: OutstandingBill[]) {
  const result = {
    membership: { amountInr: 0, billCount: 0 },
    pt: { amountInr: 0, billCount: 0 },
  };
  for (const bill of bills) {
    const pending = Math.round(Number(bill.pendingInr) * 100);
    if (!Number.isFinite(pending) || pending <= 0) continue;
    let pt = 0;
    let membership = 0;
    for (const line of bill.items) {
      const amount = Number(line.totalInr);
      if (!Number.isFinite(amount) || amount <= 0) continue;
      if (/\bpt\b|personal[\s_-]*train/i.test(line.serviceName?.trim() || line.description || "")) pt += amount;
      else membership += amount;
    }
    const total = pt + membership;
    // Older bills without line amounts remain membership bills unless all lines explicitly identify PT.
    const allPt = bill.items.length > 0 && bill.items.every(line =>
      /\bpt\b|personal[\s_-]*train/i.test(line.serviceName?.trim() || line.description || ""));
    const ptCents = total > 0 ? Math.round(pending * pt / total) : allPt ? pending : 0;
    const membershipCents = pending - ptCents;
    if (ptCents > 0) {
      result.pt.amountInr += ptCents;
      result.pt.billCount++;
    }
    if (membershipCents > 0) {
      result.membership.amountInr += membershipCents;
      result.membership.billCount++;
    }
  }
  result.membership.amountInr /= 100;
  result.pt.amountInr /= 100;
  return result;
}
