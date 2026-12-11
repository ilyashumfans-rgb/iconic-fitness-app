import { useCallback, useEffect, useState } from "react";
import { PermissionGate, StaffLayout } from "@/components/staff/StaffLayout";
import { TargetIncentiveCard } from "@/components/dashboard/TargetIncentiveCard";
import { IncentiveStructureCard } from "@/components/incentives/IncentiveStructureCard";
import { IncentiveBreakdownTable } from "@/components/incentives/IncentiveBreakdownTable";
import { request, type StaffBranchDashboard } from "@/lib/staffApi";

type SalesTargetResponse = NonNullable<StaffBranchDashboard["target"]> & { gymId: number; gymName: string; month: string };

const monthLabel = (month: string) =>
  new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" });

function SalesTargetInner() {
  const [data, setData] = useState<SalesTargetResponse | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setError("");
    request<SalesTargetResponse>("/staff/sales-target").then(setData).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  return (
    <StaffLayout title="Sales Target & Incentive">
      {error ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error} <button type="button" onClick={load} className="ml-2 font-semibold underline">Retry</button>
        </div>
      ) : !data ? (
        <div className="h-40 animate-pulse rounded-2xl bg-[#f3f4f6]" role="status" aria-label="Loading sales target" />
      ) : (
        <div className="space-y-4" data-testid="staff-sales-target-page">
          <p className="text-sm text-[#6b7280]">{data.gymName} · {monthLabel(data.month)} · your paid online memberships and desk bills (IST).</p>
          <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
            <TargetIncentiveCard testId="staff-target-band" targetInr={data.mine.targetInr} collectionInr={data.mine.paidSalesInr}
              achievementPct={data.mine.achievementPct} incentiveRatePct={data.mine.incentiveRatePct}
              earningsInr={data.mine.incentiveEarningsInr} remainingInr={data.mine.remainingTargetInr}
              showIncentiveMetrics={false} />
            <IncentiveStructureCard structure={data.structure} current={data.breakdown?.slab ?? null} />
          </div>
          <section className="rounded-2xl border border-[#eceef2] bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.05)]">
            <h3 className="mb-2 text-[16px] font-bold text-[#111827]">Incentive statement</h3>
            {data.breakdown
              ? <IncentiveBreakdownTable b={data.breakdown} />
              : <p className="text-sm text-[#6b7280]">Your monthly target is not configured yet. Ask Admin to set it in Branch Sales Targets.</p>}
          </section>
        </div>
      )}
    </StaffLayout>
  );
}

export default function StaffSalesTarget() {
  return (
    <PermissionGate perm="sales.target">
      <SalesTargetInner />
    </PermissionGate>
  );
}
