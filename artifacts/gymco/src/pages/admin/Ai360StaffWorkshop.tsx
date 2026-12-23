import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAi360StaffWorkshopJobsQueryKey,
  useGetAi360StaffWorkshopJobs,
  useScheduleAi360StaffWorkshop,
  type Ai360WorkshopJob,
  type Ai360WorkshopJobAgentId,
  type Ai360WorkshopJobGymId,
  type Ai360WorkshopJobStatus,
} from "@workspace/api-client-react";
import { AlertTriangle, ArrowUpRight, CheckCircle2, Clock3, RefreshCw, ShieldCheck, UsersRound } from "lucide-react";
import { toast } from "sonner";

const AGENTS: Array<{ id: Ai360WorkshopJobAgentId; name: string; role: string; purpose: string }> = [
  { id: "ai_head", name: "AI Head", role: "Coordinator", purpose: "Validates closure evidence and escalates verified exceptions." },
  { id: "sales", name: "Sales", role: "Enquiry owner", purpose: "Reconciles ownership, routes new leads, and stops after conversion." },
  { id: "renewal", name: "Renewal", role: "Expiry reviewer", purpose: "Queues verified expiries and stops after renewal." },
  { id: "dues", name: "Dues", role: "Read-only reviewer", purpose: "Flags unpaid balances without changing finance records." },
  { id: "telecaller", name: "Telecaller", role: "Callback queue", purpose: "Prepares human callbacks; never calls or messages." },
];

const BRANCHES: Array<{ id: Ai360WorkshopJobGymId; name: string }> = [
  { id: 15, name: "Brookefield AECS" },
  { id: 20, name: "Indiranagar 80 Feet Road" },
];

type Filter = "all" | "verified" | "attention" | "queued";
const STATUS_LABELS: Record<Ai360WorkshopJobStatus, string> = {
  queued: "Queued",
  processing: "Running",
  retry_wait: "Retry scheduled",
  verified: "Verified",
  blocked: "Blocked",
  failed: "Failed",
};

function time(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(date);
}

function statusTone(status: Ai360WorkshopJobStatus) {
  if (status === "verified") return "border-emerald-200 bg-emerald-50 text-emerald-800";
  if (status === "blocked" || status === "failed") return "border-red-200 bg-red-50 text-red-800";
  if (status === "retry_wait") return "border-amber-200 bg-amber-50 text-amber-800";
  if (status === "processing") return "border-blue-200 bg-blue-50 text-blue-800";
  return "border-slate-200 bg-slate-50 text-slate-700";
}

function matchesFilter(job: Ai360WorkshopJob, filter: Filter) {
  if (filter === "verified") return job.status === "verified";
  if (filter === "attention") return job.status === "blocked" || job.status === "failed" || job.status === "retry_wait";
  if (filter === "queued") return job.status === "queued" || job.status === "processing";
  return true;
}

export default function Ai360StaffWorkshop() {
  const queryClient = useQueryClient();
  const [branchFilter, setBranchFilter] = useState<Ai360WorkshopJobGymId | "all">("all");
  const [agentFilter, setAgentFilter] = useState<Ai360WorkshopJobAgentId | "all">("all");
  const [filter, setFilter] = useState<Filter>("all");
  const [runId, setRunId] = useState<string | null>(null);
  const params = { limit: 200 };
  const jobsQuery = useGetAi360StaffWorkshopJobs(params, {
    query: { queryKey: getGetAi360StaffWorkshopJobsQueryKey(params) },
  });
  const schedule = useScheduleAi360StaffWorkshop({
    mutation: {
      onSuccess: (result) => {
        setRunId(result.runId);
        toast.success(result.duplicate ? "Existing workshop run loaded." : "Ten synthetic jobs queued across branches 15 and 20.");
        void queryClient.invalidateQueries({ queryKey: getGetAi360StaffWorkshopJobsQueryKey(params) });
      },
      onError: (error) => toast.error(error instanceof Error ? error.message : "Workshop scheduling failed."),
    },
  });

  const jobs = jobsQuery.data?.jobs ?? [];
  const latestRunId = runId ?? jobs[0]?.runId ?? null;
  const latestRunJobs = useMemo(
    () => latestRunId ? jobs.filter((job) => job.runId === latestRunId) : [],
    [jobs, latestRunId],
  );
  const counts = useMemo(() => ({
    all: latestRunJobs.length,
    verified: latestRunJobs.filter((job) => job.status === "verified").length,
    attention: latestRunJobs.filter((job) => ["blocked", "failed", "retry_wait"].includes(job.status)).length,
    queued: latestRunJobs.filter((job) => ["queued", "processing"].includes(job.status)).length,
  }), [latestRunJobs]);
  const visibleJobs = latestRunJobs
    .filter((job) => branchFilter === "all" || job.gymId === branchFilter)
    .filter((job) => agentFilter === "all" || job.agentId === agentFilter)
    .filter((job) => matchesFilter(job, filter));

  const queueRun = () => {
    if (!globalThis.crypto?.randomUUID) {
      toast.error("This browser cannot create a secure workshop request key.");
      return;
    }
    schedule.mutate({ data: { requestKey: globalThis.crypto.randomUUID() } });
  };

  return (
    <section className="space-y-5" data-testid="ai360-staff-workshop">
      <header className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-amber-50 p-5 sm:p-7">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl">
            <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-emerald-800">
              <ShieldCheck className="h-4 w-4" /> Private development workshop
            </div>
            <h2 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl" data-testid="text-workshop-title">Five AI staff roles, two synthetic branches</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
              The server schedules and records the scenarios for Brookefield AECS (15) and Indiranagar 80 Feet Road (20).
              No customer records, live providers, calls, messages, finance writes, or policy activation are used.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="button-refresh-workshop"
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-white px-3 text-xs font-bold hover:bg-muted disabled:opacity-50"
              onClick={() => void jobsQuery.refetch()}
              disabled={jobsQuery.isFetching}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${jobsQuery.isFetching ? "animate-spin" : ""}`} />
              Refresh queue
            </button>
            <button
              type="button"
              data-testid="button-queue-workshop"
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-700 px-4 text-xs font-extrabold text-white hover:bg-emerald-800 disabled:opacity-50"
              onClick={queueRun}
              disabled={schedule.isPending}
            >
              <UsersRound className="h-4 w-4" />
              {schedule.isPending ? "Scheduling…" : "Queue workshop"}
            </button>
          </div>
        </div>
        <div className="mt-5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["all", "Workshop jobs", counts.all, "text-slate-800"],
            ["verified", "Verified", counts.verified, "text-emerald-800"],
            ["attention", "Retry or blocked", counts.attention, "text-amber-800"],
            ["queued", "Waiting or running", counts.queued, "text-blue-800"],
          ].map(([key, label, count, tone]) => (
            <button
              key={key}
              type="button"
              data-testid={`card-workshop-filter-${key}`}
              onClick={() => setFilter(key as Filter)}
              aria-pressed={filter === key}
              className={`rounded-xl border bg-white/90 p-3 text-left transition hover:border-emerald-400 ${filter === key ? "border-emerald-500 ring-2 ring-emerald-100" : "border-white"}`}
            >
              <span className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{label}</span>
              <span className={`mt-1 block text-xl font-black ${tone}`} data-testid={`text-workshop-count-${key}`}>{count}</span>
            </button>
          ))}
        </div>
      </header>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {AGENTS.map((agent) => (
          <button
            key={agent.id}
            type="button"
            data-testid={`card-workshop-agent-${agent.id}`}
            onClick={() => setAgentFilter(agentFilter === agent.id ? "all" : agent.id)}
            aria-pressed={agentFilter === agent.id}
            className={`rounded-xl border bg-card p-4 text-left transition hover:border-emerald-400 ${agentFilter === agent.id ? "border-emerald-500 ring-2 ring-emerald-100" : "border-border"}`}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="font-extrabold">{agent.name}</span>
              <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" />
            </span>
            <span className="mt-1 block text-[10px] font-bold uppercase tracking-wider text-emerald-800">{agent.role}</span>
            <span className="mt-2 block text-xs leading-5 text-muted-foreground">{agent.purpose}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button type="button" data-testid="button-workshop-branch-all" onClick={() => setBranchFilter("all")} aria-pressed={branchFilter === "all"} className={`rounded-full border px-3 py-1.5 text-[11px] font-bold ${branchFilter === "all" ? "border-emerald-700 bg-emerald-700 text-white" : "border-border bg-card"}`}>Both branches</button>
          {BRANCHES.map((branch) => (
            <button key={branch.id} type="button" data-testid={`button-workshop-branch-${branch.id}`} onClick={() => setBranchFilter(branch.id)} aria-pressed={branchFilter === branch.id} className={`rounded-full border px-3 py-1.5 text-[11px] font-bold ${branchFilter === branch.id ? "border-emerald-700 bg-emerald-700 text-white" : "border-border bg-card"}`}>
              {branch.id} · {branch.name}
            </button>
          ))}
        </div>
        {latestRunId && <p className="break-all text-[10px] text-muted-foreground" data-testid="text-workshop-latest-run">Run ID: <code>{latestRunId}</code></p>}
      </div>

      {jobsQuery.isLoading ? (
        <div className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground" data-testid="status-workshop-loading">Loading workshop queue…</div>
      ) : jobsQuery.isError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-900" role="alert" data-testid="status-workshop-error">
          <div className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><p>Workshop data is unavailable. This view requires the development API and MD superadmin access.</p></div>
          <button type="button" data-testid="button-retry-workshop" onClick={() => void jobsQuery.refetch()} className="mt-3 underline">Retry</button>
        </div>
      ) : visibleJobs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center" data-testid="status-workshop-empty">
          <Clock3 className="mx-auto h-6 w-6 text-muted-foreground" />
          <p className="mt-2 font-bold">No matching workshop jobs</p>
          <p className="mt-1 text-xs text-muted-foreground">Queue a synthetic run or change the filters. Jobs resume on the development server after a restart.</p>
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {visibleJobs.map((job) => (
            <article key={job.id} data-testid={`card-workshop-job-${job.id}`} className="rounded-xl border border-border bg-card p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-extrabold" data-testid={`text-workshop-agent-${job.id}`}>{job.agentName}</h3>
                    <span className="text-[10px] text-muted-foreground" data-testid={`text-workshop-branch-${job.id}`}>Branch {job.gymId} · {job.branchName}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">{job.workflowId.replaceAll("_", " ")} · {job.fixtureId}</p>
                </div>
                <span data-testid={`status-workshop-job-${job.id}`} className={`rounded-full border px-2.5 py-1 text-[10px] font-extrabold ${statusTone(job.status)}`}>
                  {STATUS_LABELS[job.status]}
                </span>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-[9px] font-extrabold uppercase tracking-wider text-muted-foreground">Expected → actual</p>
                  <p className="mt-1 text-xs font-bold">{job.expectedStatus.replaceAll("_", " ")} <span className="text-muted-foreground">→</span> {job.actualStatus?.replaceAll("_", " ") ?? "pending"}</p>
                </div>
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-[9px] font-extrabold uppercase tracking-wider text-muted-foreground">Staff deadline · attempts</p>
                  <p className="mt-1 text-xs font-bold">{time(job.dueAt)} · {job.attempts}/{job.maxAttempts}</p>
                </div>
              </div>
              <p className="mt-3 text-xs leading-5">{job.nextAction}</p>
              {job.checks.length > 0 && (
                <details className="mt-3 rounded-lg border border-border bg-muted/20">
                  <summary className="cursor-pointer px-3 py-2 text-[10px] font-extrabold">
                    Verification checks ({job.checks.filter((check) => check.passed).length}/{job.checks.length} passed)
                  </summary>
                  <div className="space-y-2 border-t border-border px-3 py-2">
                    {job.checks.map((check) => (
                      <div key={check.id} data-testid={`check-workshop-${job.id}-${check.id}`} className="text-[10px] leading-4">
                        <p className={`font-bold ${check.passed ? "text-emerald-800" : "text-red-800"}`}>{check.passed ? "Passed" : "Gap"} · {check.id.replaceAll("_", " ")}</p>
                        <p className="text-muted-foreground">Expected: {check.expected} · Actual: {check.actual}</p>
                        <p className="text-muted-foreground">{check.detail}</p>
                      </div>
                    ))}
                  </div>
                </details>
              )}
              {job.blocker && <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900"><strong>Blocker:</strong> {job.blocker}</p>}
              {job.lastError && <p className="mt-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-[11px] text-red-900"><strong>Retry note:</strong> {job.lastError}</p>}
              <div className="mt-3">
                <p className="text-[9px] font-extrabold uppercase tracking-wider text-muted-foreground">Evidence references</p>
                <p className="mt-1 break-words text-[10px] leading-4 text-muted-foreground" data-testid={`text-workshop-evidence-${job.id}`}>{job.evidenceRefs.join(" · ")}</p>
              </div>
              {job.auditRef && <p className="mt-2 break-all text-[10px] text-muted-foreground">Audit: <code>{job.auditRef}</code></p>}
              <p className="mt-2 text-[10px] text-muted-foreground">Scheduled {time(job.scheduledAt)}{job.completedAt ? ` · updated ${time(job.completedAt)}` : ""}</p>
              {job.status === "verified" && <CheckCircle2 className="sr-only" aria-label="Verified" />}
            </article>
          ))}
        </div>
      )}
      <p className="text-[10px] leading-5 text-muted-foreground">
        Queue refresh is manual; the development server owns job claiming, idempotency, retries, and restart recovery. The telecaller only creates a callback queue entry for a human.
      </p>
    </section>
  );
}
