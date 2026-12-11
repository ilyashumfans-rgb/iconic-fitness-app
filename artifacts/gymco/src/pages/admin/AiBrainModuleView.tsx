import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { aiBrainApi, type AiBrainModuleKey, type AiBrainRange, type ModuleData } from "@/lib/aiBrainApi";
import type { BrainModule } from "./AiBrain";
import { AutomationPanel, MODULE_AUTOMATION } from "./AiBrainAutomations";
import { AiCallingPanel } from "./AiCallingPanel";
import { AiSupportPanel } from "./AiSupportPanel";

export const inr = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : `₹${Math.round(n).toLocaleString("en-IN")}`;
const num = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n.toLocaleString("en-IN"));
const pct = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${n}%`);
const istDate = (value: string | null | undefined) =>
  value ? new Date(value.length === 10 ? `${value}T12:00:00+05:30` : value).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }) : "—";

const RANGE_MODULES: AiBrainModuleKey[] = ["lead_generation", "whatsapp_automation", "md_dashboard"];
const BRANCH_MODULES: AiBrainModuleKey[] = [
  "ai_calling",
  "lead_generation",
  "whatsapp_automation",
  "lead_distribution",
  "sales_intelligence",
  "membership_management",
  "retention_agent",
  "employee_performance",
];

function Kpi({ label, value, tone }: { label: string; value: ReactNode; tone?: "warn" | "good" }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{label}</p>
      <p className={`mt-1 text-2xl font-extrabold ${tone === "warn" ? "text-amber-600 dark:text-amber-400" : tone === "good" ? "text-green-600 dark:text-[#4ade80]" : "text-foreground"}`}>{value}</p>
    </div>
  );
}

function Table({ title, head, rows, empty }: { title: string; head: string[]; rows: ReactNode[][]; empty: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <h4 className="mb-3 text-sm font-bold text-foreground">{title}</h4>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-border text-[11px] uppercase tracking-[0.06em] text-muted-foreground">
                {head.map((h) => <th key={h} className="py-2 pr-3 font-semibold">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((cells, i) => (
                <tr key={i} className="border-b border-border text-foreground last:border-0">
                  {cells.map((c, j) => <td key={j} className="py-2 pr-3">{c}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ModuleBody({ module, d }: { module: AiBrainModuleKey; d: ModuleData }) {
  switch (module) {
    case "lead_generation":
      return (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="Total leads" value={num(d.totalLeads)} />
            <Kpi label="Converted" value={num(d.byStatus?.converted ?? 0)} tone="good" />
            <Kpi label="Conversion" value={pct(d.conversionPct)} />
            <Kpi label="Leads without branch" value={num(d.leadsWithoutBranch)} tone={d.leadsWithoutBranch ? "warn" : undefined} />
          </div>
          <Table title="Lead sources" head={["Source", "Leads", "Converted", "Conversion"]} empty="No leads in this period."
            rows={(d.bySource ?? []).map((r: ModuleData) => [r.source, num(r.leads), num(r.converted), pct(r.conversionPct)])} />
          <Table title="By branch" head={["Branch", "Leads", "Open", "Converted", "Conversion"]} empty="No branch leads in this period."
            rows={(d.byBranch ?? []).map((r: ModuleData) => [r.branch, num(r.leads), num(r.open), num(r.converted), pct(r.conversionPct)])} />
        </>
      );
    case "lead_distribution":
      return (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Kpi label="Open leads" value={num(d.totals?.openLeads)} />
            <Kpi label="Unassigned" value={num(d.totals?.unassigned)} tone={d.totals?.unassigned ? "warn" : "good"} />
            <Kpi label={`Stale ${d.staleDays}+ days`} value={num(d.totals?.staleOpen)} tone={d.totals?.staleOpen ? "warn" : "good"} />
          </div>
          <Table title="Branches needing attention" head={["Branch", "Open", "Unassigned", "Stale"]} empty="No open leads."
            rows={(d.byBranch ?? []).map((r: ModuleData) => [r.branch, num(r.openLeads), num(r.unassigned), num(r.staleOpen)])} />
          <Table title="Oldest unassigned leads" head={["Name", "Branch", "Status", "Age (days)", "Last update"]} empty="Every open lead is assigned."
            rows={(d.oldestUnassigned ?? []).map((r: ModuleData) => [r.name, r.branch, r.status, num(r.ageDays), `${r.lastUpdateDaysAgo} days ago`])} />
        </>
      );
    case "sales_intelligence":
      return (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="Sales" value={inr(d.totals?.salesInr)} tone="good" />
            <Kpi label="Target (set branches)" value={inr(d.totals?.targetInr)} />
            <Kpi label="Achievement" value={pct(d.totals?.achievementPct)} />
            <Kpi label="Month progress" value={<span className="text-base">{d.monthProgress}</span>} />
          </div>
          {d.branchesWithoutTarget?.length > 0 && (
            <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[13px] text-amber-700 dark:text-amber-200">
              {d.branchesWithoutTarget.length} branch{d.branchesWithoutTarget.length === 1 ? "" : "es"} have no target set for {d.period}.
            </p>
          )}
          <Table title="Branch sales vs target (furthest behind first)" head={["Branch", "Sales", "Target", "Achieved", "Gap", "Behind pace", "Lead conv."]} empty="No branches."
            rows={(d.byBranch ?? []).map((r: ModuleData) => [r.branch, inr(r.salesInr), inr(r.targetInr), pct(r.achievementPct), inr(r.gapToTargetInr), inr(r.behindPaceInr), pct(r.leadConversionPct)])} />
        </>
      );
    case "membership_management":
      return (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="Active memberships" value={num(d.summary?.activeMemberships)} tone="good" />
            <Kpi label="Expiring in 7 days" value={num(d.summary?.due7Days)} tone="warn" />
            <Kpi label="Expiring in 30 days" value={num(d.summary?.due30Days)} />
            <Kpi label="Renewals pending (₹)" value={inr(d.summary?.pendingRenewalAmountInr)} />
          </div>
          <Table title="Expiring in the next 7 days" head={["Member", "Branch", "Plan", "Expiry", "Days left", "Owner"]} empty="No memberships expire in the next 7 days."
            rows={(d.expiringNext7Days ?? []).map((r: ModuleData) => [r.name, r.branch, r.plan, istDate(r.expiryDate), num(r.daysLeft), r.assignedEmployee ?? "Unassigned"])} />
          <Table title="Renewals by branch" head={["Branch", "Due / expired", "Renewed", "Conversion", "Expired", "Renewal revenue"]} empty="No renewals due."
            rows={(d.byBranch ?? []).map((r: ModuleData) => [r.branch, num(r.dueIn30DaysOrExpired), num(r.renewed), pct(r.renewalConversionPct), num(r.expiredClients), inr(r.renewalRevenueInr)])} />
        </>
      );
    case "retention_agent":
      return (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Kpi label={`Inactive ${d.inactiveDays}+ days`} value={num(d.inactiveMembers)} tone={d.inactiveMembers ? "warn" : "good"} />
            <Kpi label="Check-ins today" value={num(d.checkinsToday)} />
            <Kpi label="Ongoing PT trials" value={num(d.ongoingPtTrials)} />
          </div>
          <p className="text-[12.5px] text-muted-foreground">{d.note}</p>
          <Table title="Inactive members by branch" head={["Branch", "Inactive members"]} empty="No inactive members."
            rows={(d.inactiveByBranch ?? []).map((r: ModuleData) => [r.branch, num(r.count)])} />
          <Table title="Longest inactive" head={["Member", "Branch", "Last check-in"]} empty="No inactive members."
            rows={(d.longestInactive ?? []).map((r: ModuleData) => [r.name, r.branch, r.lastCheckIn === "never recorded" ? "Never recorded" : istDate(r.lastCheckIn)])} />
        </>
      );
    case "employee_performance":
      return (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Kpi label="Active staff" value={num(d.activeStaff)} />
            <Kpi label="Staff with sales" value={num(d.staffWithSales)} tone="good" />
            <Kpi label="Staff without target" value={num(d.staffWithoutTarget)} tone={d.staffWithoutTarget ? "warn" : undefined} />
          </div>
          <Table title="Staff ranked by sales" head={["Staff", "Branch", "Sales", "Target", "Achieved", "Slab", "Est. incentive", "Leads conv."]} empty="No active staff."
            rows={(d.staff ?? []).map((r: ModuleData) => [r.name, r.branch, inr(r.salesInr), inr(r.targetInr), pct(r.achievementPct), r.incentiveSlab?.replace(/_/g, " ") ?? "—", inr(r.estimatedIncentiveInr), `${r.leadsConverted}/${r.leadsAssigned}`])} />
        </>
      );
    case "whatsapp_automation":
      return (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Kpi label="Messages" value={num(d.totalMessages)} />
            <Kpi label="Failed" value={num(d.failed)} tone={d.failed ? "warn" : "good"} />
            <Kpi label="Failure rate" value={pct(d.failureRatePct)} />
          </div>
          <Table title="Delivery breakdown" head={["Channel", "Type", "Status", "Count"]} empty="No messages in this period."
            rows={(d.breakdown ?? []).map((r: ModuleData) => [r.channel, r.type, r.status, num(r.count)])} />
        </>
      );
    case "md_dashboard":
      return (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="Sales this month" value={inr(d.sales?.salesInr)} tone="good" />
            <Kpi label="Target achievement" value={pct(d.sales?.achievementPct)} />
            <Kpi label="Leads" value={num(d.leads?.total)} />
            <Kpi label="Lead conversion" value={pct(d.leads?.conversionPct)} />
            <Kpi label="Unassigned leads" value={num(d.pipeline?.unassigned)} tone={d.pipeline?.unassigned ? "warn" : undefined} />
            <Kpi label="Expiring in 7 days" value={num(d.renewals?.due7Days)} tone="warn" />
            <Kpi label="Pending renewals" value={inr(d.renewals?.pendingRenewalAmountInr)} />
            <Kpi label={`Inactive ${d.retention?.inactiveDays}+ days`} value={num(d.retention?.inactiveMembers)} />
          </div>
          <Table title="Branches furthest behind target" head={["Branch", "Sales", "Target", "Achieved", "Behind pace"]} empty="No branch has a target this month."
            rows={(d.sales?.furthestBehind ?? []).map((r: ModuleData) => [r.branch, inr(r.salesInr), inr(r.targetInr), pct(r.achievementPct), inr(r.behindPaceInr)])} />
        </>
      );
    default:
      return null;
  }
}

function InsightPanel({ module, range, gymId }: { module: AiBrainModuleKey; range: AiBrainRange; gymId: number | null }) {
  const q = useQuery({
    queryKey: ["ai-brain-insight", module, range, gymId],
    queryFn: () => aiBrainApi.insights(module, { range, gymId }),
    staleTime: 10 * 60_000,
    retry: false,
  });
  return (
    <div className="rounded-2xl border border-[#22c55e]/30 bg-gradient-to-br from-green-50 to-card dark:from-[#0f2a17] dark:to-[#111312] p-4" data-testid="panel-ai-insight">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-sm font-bold text-green-600 dark:text-[#4ade80]"><Sparkles className="h-4 w-4" /> AI insights</h4>
        <button type="button" onClick={() => void q.refetch()} disabled={q.isFetching}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-foreground/80 hover:bg-muted disabled:opacity-50" data-testid="button-refresh-insight">
          <RefreshCw className={`h-3.5 w-3.5 ${q.isFetching ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>
      {q.isLoading ? (
        <p className="flex items-center gap-2 text-sm text-foreground/80"><Loader2 className="h-4 w-4 animate-spin" /> Reading the latest CRM data…</p>
      ) : q.isError ? (
        <p className="text-sm text-red-600 dark:text-red-300">{(q.error as Error).message} <button type="button" className="underline" onClick={() => void q.refetch()}>Retry</button></p>
      ) : (
        <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-foreground">{q.data?.insight ?? "No insights for this module yet."}</p>
      )}
    </div>
  );
}

export function ModuleView({
  module,
  range,
  gymId,
  branches,
  onRange,
  onBranch,
  onBack,
}: {
  module: BrainModule;
  range: AiBrainRange;
  gymId: number | null;
  branches: { gymId: number; name: string }[];
  onRange: (r: AiBrainRange) => void;
  onBranch: (g: number | null) => void;
  onBack: () => void;
}) {
  const showRange = RANGE_MODULES.includes(module.key);
  const showBranch = BRANCH_MODULES.includes(module.key);
  const effectiveGym = showBranch ? gymId : null;
  const q = useQuery({
    queryKey: ["ai-brain-module", module.key, range, effectiveGym],
    queryFn: () => aiBrainApi.module(module.key, { range, gymId: effectiveGym }),
    enabled: module.status !== "next_phase",
  });
  const Icon = module.icon;
  const automation = MODULE_AUTOMATION[module.key];
  const branchName = effectiveGym ? branches.find((b) => b.gymId === effectiveGym)?.name ?? "Selected branch" : "All branches";

  return (
    <div className="space-y-4" data-testid={`view-module-${module.key}`}>
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-sm text-foreground/80 hover:text-foreground" data-testid="button-back-modules">
        <ArrowLeft className="h-4 w-4" /> All modules
      </button>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-[#22c55e]/15 text-green-600 dark:text-[#4ade80]"><Icon className="h-5 w-5" /></span>
          <div>
            <p className="text-xs font-semibold text-muted-foreground">{module.no}</p>
            <h3 className="text-2xl font-extrabold text-foreground">{module.title}</h3>
          </div>
        </div>
        {module.status !== "next_phase" && (
          <div className="flex flex-wrap gap-2">
            {showBranch && (
              <select value={gymId ?? ""} onChange={(e) => onBranch(e.target.value ? Number(e.target.value) : null)}
                className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground" data-testid="select-ai-brain-branch">
                <option value="">All branches</option>
                {branches.map((b) => <option key={b.gymId} value={b.gymId}>{b.name}</option>)}
              </select>
            )}
            {showRange && (
              <div className="inline-flex rounded-lg border border-border bg-card p-1" role="group">
                {(["today", "week", "month", "all_time"] as AiBrainRange[]).map((r) => (
                  <button key={r} type="button" onClick={() => onRange(r)} data-testid={`button-range-${r}`}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold ${range === r ? "bg-[#22c55e] text-black" : "text-foreground/80 hover:text-foreground"}`}>
                    {r === "all_time" ? "All time" : r === "week" ? "This week" : r === "month" ? "This month" : "Today"}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {module.status === "next_phase" ? (
        <div className="rounded-2xl border border-dashed border-border bg-card p-8 text-center" data-testid="text-next-phase">
          <p className="text-lg font-bold text-foreground">Coming in next phase</p>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">{module.nextPhase}</p>
        </div>
      ) : q.isLoading ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-24 animate-pulse rounded-2xl bg-muted" />)}
        </div>
      ) : q.isError ? (
        <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-600 dark:text-red-200">
          Could not load this module: {(q.error as Error).message}{" "}
          <button type="button" className="font-semibold underline" onClick={() => void q.refetch()} data-testid="button-retry-module">Retry</button>
        </div>
      ) : q.data?.data ? (
        <>
          <p className="text-[12.5px] text-muted-foreground" data-testid="text-module-scope">
            <span className="font-semibold text-foreground">{q.data.data.branch}</span> · {q.data.data.period}
          </p>
          {module.status === "partial" && module.nextPhase && (
            <p className="rounded-xl border border-border bg-muted px-3 py-2 text-[12.5px] text-foreground/80">Insights are live. {module.nextPhase}</p>
          )}
          {module.key === "ai_calling" ? <AiCallingPanel d={q.data.data} gymId={effectiveGym} />
            : module.key === "customer_support" ? <AiSupportPanel d={q.data.data} />
            : (
              <>
                <InsightPanel module={module.key} range={range} gymId={effectiveGym} />
                {automation && <AutomationPanel automation={automation} gymId={effectiveGym} branchName={branchName} />}
                <ModuleBody module={module.key} d={q.data.data} />
              </>
            )}
          {q.data.data.note && module.key !== "retention_agent" && <p className="text-[12px] text-muted-foreground">{q.data.data.note}</p>}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">No data available for this module.</p>
      )}
    </div>
  );
}
