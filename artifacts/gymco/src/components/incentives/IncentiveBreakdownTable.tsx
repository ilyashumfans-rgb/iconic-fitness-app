import { SLAB_LABEL, inr, pct, type IncentiveBreakdown } from "@/lib/incentiveSlabs";

/** The employee incentive statement (monthly target → total incentive earned). */
export function IncentiveBreakdownTable({ b, showNote = true }: { b: IncentiveBreakdown; showNote?: boolean }) {
  const rows: [string, string, boolean?][] = [
    ["Monthly target", inr(b.targetInr)],
    ["Actual collected sales", inr(b.salesInr)],
    [`GST deduction (${pct(b.gstPct)})`, `− ${inr(b.gstDeductionInr)}`],
    ["Basic sales excluding GST", inr(b.basicSalesInr)],
    ["Target achievement", pct(b.achievementPct)],
    ["Applicable incentive slab", `${SLAB_LABEL[b.slab]} · ${pct(b.slabRatePct)}`],
    [b.slab === "at_100" || b.slab === "above_100" ? `Incentive on target (${pct(b.slabRatePct)} of ${inr(b.basicTargetInr)})` : `Incentive on sales (${pct(b.slabRatePct)} of ${inr(b.basicSalesInr)})`, inr(b.targetIncentiveInr)],
    [`Incentive on excess sales${b.basicExcessInr > 0 ? ` (on ${inr(b.basicExcessInr)})` : ""}`, inr(b.excessIncentiveInr)],
    ["Total incentive earned", inr(b.totalIncentiveInr), true],
  ];
  return (
    <div data-testid="incentive-breakdown">
      <table className="w-full text-left text-[13px]">
        <tbody>
          {rows.map(([label, value, strong], i) => (
            <tr key={label} className={`border-b border-[#eef0f2] last:border-0 ${strong ? "bg-[#fff3ea]" : ""}`}>
              <td className="px-2 py-1.5 text-[#4b5563]">{i + 1}. {label}</td>
              <td className={`px-2 py-1.5 text-right tabular-nums ${strong ? "text-[16px] font-bold text-[#ea580c]" : "font-semibold text-[#111827]"}`}>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {showNote && <p className="mt-2 text-[11px] text-[#6b7280]">10. Refunds, cancellations and payment reversals are adjusted before the final payout. Amount is before applicable payroll deductions, if any.</p>}
    </div>
  );
}
