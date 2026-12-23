import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAi360WorkflowCentreQueryKey,
  useApproveAi360WorkflowRun,
  useGetAi360WorkflowCentre,
  useRunAi360WorkflowDryRun,
  useSetAi360WorkflowControl,
  type Ai360WorkflowCentre,
  type Ai360WorkflowRun,
  type GetAi360WorkflowCentreParams,
} from "@workspace/api-client-react";
import { Activity, AlertTriangle, Check, Clock3, LockKeyhole, RefreshCw, ShieldCheck, SlidersHorizontal, Sparkles } from "lucide-react";
import "./Ai360WorkflowCentre.css";

type GymId = GetAi360WorkflowCentreParams["gymId"];
type Scope = "all" | "ready" | "dependency" | "live";
const BRANCHES: { id: GymId; name: string }[] = [
  { id: 15, name: "Brookefield AECS" },
  { id: 20, name: "Indiranagar 80 Feet Road" },
];
const ROLE_FILTERS = [
  "Sales executive",
  "Assigned sales executive",
  "Sales manager",
  "Club manager",
  "COO",
  "Private MD",
  "MD",
  "Finance staff",
  "Marketing manager",
];

function requestError(error: unknown) {
  if (error && typeof error === "object") {
    const item = error as { message?: unknown; status?: unknown; body?: unknown; data?: unknown };
    if (typeof item.message === "string" && item.message.trim()) return item.message;
    if (typeof item.body === "string" && item.body.trim()) return item.body;
    if (item.body && typeof item.body === "object") {
      const body = item.body as { message?: unknown; error?: unknown };
      if (typeof body.message === "string") return body.message;
      if (typeof body.error === "string") return body.error;
    }
    if (item.data && typeof item.data === "object") {
      const data = item.data as { message?: unknown; error?: unknown };
      if (typeof data.message === "string") return data.message;
      if (typeof data.error === "string") return data.error;
    }
    if (typeof item.status === "number") return `Request failed (${item.status}).`;
  }
  return "Request failed. Please retry.";
}
function stamp(value: string, timezone: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(date);
}
function friendly(value: string) { return value.replaceAll("_", " "); }

export default function Ai360WorkflowCentre() {
  const [gymId, setGymId] = useState<GymId>(15);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [role, setRole] = useState("");
  const [scenario, setScenario] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [runStatus, setRunStatus] = useState("");
  const [toast, setToast] = useState<{ message: string; error?: boolean } | null>(null);
  const queryClient = useQueryClient();
  const params = useMemo<GetAi360WorkflowCentreParams>(() => ({
    gymId,
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(role ? { role } : {}),
    limit: 200,
  }), [gymId, from, to, role]);
  const centreQuery = useGetAi360WorkflowCentre(params, { query: { queryKey: getGetAi360WorkflowCentreQueryKey(params) } });
  const runDryRun = useRunAi360WorkflowDryRun();
  const setControl = useSetAi360WorkflowControl();
  const approveRun = useApproveAi360WorkflowRun();
  const centre = centreQuery.data as Ai360WorkflowCentre | undefined;
  const workflows = centre?.workflows ?? [];
  const roles = useMemo(() => Array.from(new Set([
    ...ROLE_FILTERS,
    ...(centre?.runs ?? []).map((run) => run.assignedRole).filter((value): value is string => Boolean(value)),
  ])).sort(), [centre?.runs]);
  const scenarios = centre?.scenarios ?? [];
  const selectedScenario = scenarios.find((item) => item.id === scenario) ?? scenarios[0];
  const controls = centre?.controls ?? [];
  const runs = (centre?.runs ?? []).filter((run) => !runStatus || run.status === runStatus);
  const audit = centre?.audit ?? [];
  const filteredWorkflows = workflows.filter((workflow) => {
    if (scope === "ready" && workflow.dryRunStatus !== "ready") return false;
    if (scope === "dependency" && (workflow.dryRunStatus !== "blocked" || !workflow.blockedReason)) return false;
    if (scope === "live" && workflow.liveExecution !== "blocked") return false;
    return true;
  });
  const grouped = useMemo(() => {
    const map = new Map<string, typeof filteredWorkflows>();
    filteredWorkflows.forEach((item) => map.set(item.group, [...(map.get(item.group) ?? []), item]));
    return Array.from(map.entries());
  }, [filteredWorkflows]);

  const refreshAfterMutation = async (message: string) => {
    await queryClient.invalidateQueries({ queryKey: getGetAi360WorkflowCentreQueryKey(params) });
    setToast({ message });
    window.setTimeout(() => setToast(null), 3800);
  };
  const runScenario = (workflowId: string) => {
    if (!selectedScenario) return;
    runDryRun.mutate({ data: { gymId, workflowId, scenarioId: selectedScenario.id, requestKey: crypto.randomUUID() } }, {
      onSuccess: () => { void refreshAfterMutation("Preview run recorded. No live action occurred."); },
      onError: (error) => setToast({ message: requestError(error), error: true }),
    });
  };
  const toggleControl = (workflowId: string, paused: boolean) => {
    setControl.mutate({ workflowId, data: { gymId, paused } }, {
      onSuccess: () => { void refreshAfterMutation(paused ? "Workflow paused for this branch." : "Workflow resumed for this branch. Staging-only controls remain in force."); },
      onError: (error) => setToast({ message: requestError(error), error: true }),
    });
  };
  const approve = (run: Ai360WorkflowRun) => {
    if (run.status !== "approval_required") return;
    approveRun.mutate({ runId: run.id, data: { note: "Approved for private staging review only; no production action authorized." } }, {
      onSuccess: () => { void refreshAfterMutation("Staging approval recorded. This did not authorize a live action."); },
      onError: (error) => setToast({ message: requestError(error), error: true }),
    });
  };

  return <div className="aiwc" data-testid="ai360-workflow-centre">
    <header className="aiwc-hero">
      <div><div className="aiwc-eyebrow"><Sparkles size={13} /> ICONIC AI 360 · PRIVATE OPERATIONS</div><h1>Workflow<br />control centre</h1><p>Branch-specific workflow evidence, scenario previews and control history. Every run is synthetic and every live execution path is blocked.</p></div>
      <div className="aiwc-mode"><i />PRIVATE DEVELOPMENT · STAGING ONLY</div>
    </header>
    <div className="aiwc-banner" role="note"><LockKeyhole /><div><strong>NO PRODUCTION EXECUTION · NO CUSTOMER DATA</strong><p>This view never reads live leads, customer identities, finance records or real staff rosters. All controls begin paused; missing providers and dependencies stay blocked. No successful live action has occurred.</p></div></div>
    <section className="aiwc-filters" aria-label="Workflow evidence filters">
      <label>Branch<select data-testid="select-aiwc-branch" value={gymId} onChange={(event) => { setGymId(Number(event.target.value) as GymId); setScenario(""); }}>{BRANCHES.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.id}</option>)}</select></label>
      <label>From date<input aria-label="From date" type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
      <label>To date<input aria-label="To date" type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
      <label>Role scope<select data-testid="select-aiwc-role" value={role} onChange={(event) => setRole(event.target.value)}><option value="">All roles</option>{roles.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
      <button className="aiwc-refresh" type="button" onClick={() => void centreQuery.refetch()} disabled={centreQuery.isFetching} data-testid="button-aiwc-refresh"><RefreshCw size={13} />{centreQuery.isFetching ? "Refreshing" : "Refresh"}</button>
    </section>

    {centreQuery.isError ? <div className="aiwc-error" role="alert">Workflow centre could not load: {requestError(centreQuery.error)} <button type="button" onClick={() => void centreQuery.refetch()}>Retry</button></div> : centreQuery.isLoading ? <div className="aiwc-skeleton" role="status" aria-label="Loading workflow evidence" /> : centre && <>
      <section className="aiwc-summary" aria-label="Workflow summary">
        <button className="aiwc-tile" type="button" onClick={() => { setScope("all"); setRunStatus(""); }} data-testid="tile-aiwc-total"><span>CATALOGUE</span><strong>{centre.counts.total}</strong><small>All branch workflows</small></button>
        <button className="aiwc-tile" type="button" onClick={() => { setScope("ready"); setRunStatus(""); }} data-testid="tile-aiwc-ready"><span>DRY-RUN READY</span><strong>{centre.counts.dryRunReady}</strong><small>Selectable preview workflows</small></button>
        <button className="aiwc-tile" type="button" onClick={() => { setScope("dependency"); setRunStatus(""); }} data-testid="tile-aiwc-dependency-blocked"><span>DEPENDENCY BLOCKED</span><strong>{centre.counts.dependencyBlocked}</strong><small>Provider / evidence gap</small></button>
        <button className="aiwc-tile" type="button" onClick={() => { setScope("live"); setRunStatus(""); }} data-testid="tile-aiwc-live-blocked"><span>LIVE EXECUTION</span><strong>{centre.counts.liveBlocked}</strong><small>Blocked across this catalogue</small></button>
      </section>
      <div className="aiwc-layout">
       <section className="aiwc-panel" id="aiwc-catalogue">
          <div className="aiwc-panel-head"><div><div className="aiwc-kicker">BRANCH CONTROL · {centre.branch.gymId}</div><h2>{centre.branch.name} workflows</h2><p>Grouped catalogue · {workflows.length} available in this response</p></div><span className="aiwc-filter-chip"><SlidersHorizontal size={11} /> {scope === "all" ? "All workflows" : scope === "ready" ? "Dry-run ready" : scope === "dependency" ? "Dependency blocked" : "Live blocked"}</span></div>
          <div className="aiwc-panel-body">
            {grouped.length ? <div className="aiwc-groups">{grouped.map(([group, items]) => <section className="aiwc-group" key={group}>
              <div className="aiwc-group-head"><span>{group}</span><span>{items.length} workflows</span></div>
              {items.map((workflow) => {
                const control = controls.find((item) => item.workflowId === workflow.id);
                const paused = control?.paused ?? true;
                return <article className="aiwc-workflow" key={workflow.id} data-testid={`workflow-row-${workflow.id}`}>
                  <div><h3>{workflow.name}</h3><p><b>Trigger</b> · {workflow.trigger} &nbsp; <b>Outcome</b> · {workflow.outcome}</p><p><b>Role</b> · {workflow.role} &nbsp; <b>Evidence</b> · {workflow.source}{workflow.extends ? ` · extends ${workflow.extends}` : ""}</p>
                    <div className="aiwc-meta"><span className={`aiwc-tag ${workflow.dryRunStatus}`}>{workflow.dryRunStatus === "ready" ? "PREVIEW READY" : "DEPENDENCY BLOCKED"}</span><span className="aiwc-tag">{paused ? "PAUSED" : "RESUMED · STAGING"}</span></div>
                    {workflow.blockedReason && <span className="aiwc-live-block">Blocked: {workflow.blockedReason}</span>}
                    <span className="aiwc-live-block">LIVE EXECUTION BLOCKED · private staging only</span>
                  </div>
                  <aside><button className="aiwc-small-btn" type="button" onClick={() => runScenario(workflow.id)} disabled={!selectedScenario || runDryRun.isPending} data-testid={`button-aiwc-run-${workflow.id}`}><Activity size={12} />Preview run</button><button className={`aiwc-small-btn ${paused ? "pause" : ""}`} type="button" onClick={() => toggleControl(workflow.id, !paused)} disabled={setControl.isPending} data-testid={`button-aiwc-control-${workflow.id}`}>{paused ? "Resume staging" : "Pause"}</button></aside>
                </article>;
              })}
            </section>)}</div> : <div className="aiwc-empty">No workflows match this filtered view.</div>}
          </div>
          <div className="aiwc-disclaimer">Safety boundaries: 09:00–21:00 IST only; opt-out and consent are mandatory; one contact per person per day; maximum 25 actions per run. Backlog is review-only, owner evidence is required, and escalation time pauses off-shift and on holidays. These are policy boundaries for future review, not active execution.</div>
        </section>

        <div className="aiwc-side-stack">
          <section className="aiwc-panel"><div className="aiwc-panel-head"><div><div className="aiwc-kicker">SYNTHETIC INPUT</div><h2>Choose a scenario</h2><p>Only generated test cases are available here</p></div></div><div className="aiwc-panel-body"><div className="aiwc-scenario-list">{scenarios.map((item) => <button type="button" key={item.id} className={`aiwc-scenario ${(selectedScenario?.id === item.id) ? "active" : ""}`} onClick={() => setScenario(item.id)} data-testid={`button-aiwc-scenario-${item.id}`}><i />{item.label}</button>)}</div><p className="aiwc-helper">Run a preview on any workflow; unavailable integrations return a blocked result. Each request uses a fresh retry key and appears in branch history.</p></div></section>
          <section className="aiwc-panel"><div className="aiwc-panel-head"><div><div className="aiwc-kicker">ROLE-SCOPED QUEUE</div><h2>Preview queue</h2><p>Filtered by branch, date and role</p></div><Clock3 size={17} /></div><div className="aiwc-panel-body">
            {runs.length ? <div className="aiwc-runlist">{Array.from(new Set(runs.map((run) => run.assignedRole || "Unassigned role"))).map((queueRole) => <div key={queueRole}><div className="aiwc-queue-role">{queueRole}</div>{runs.filter((run) => (run.assignedRole || "Unassigned role") === queueRole).map((run) => <div className="aiwc-run" key={run.id}><div className="aiwc-run-top"><strong>{friendly(run.status)}</strong><time>{stamp(run.createdAt, centre.timezone)}</time></div><p>{run.workflowId} · {run.scenario} · synthetic case {run.syntheticId}</p><p>{run.detail}</p>{run.status === "approval_required" && <button className="aiwc-small-btn" type="button" onClick={() => approve(run)} disabled={approveRun.isPending} data-testid={`button-aiwc-approve-${run.id}`}><Check size={12} />Approve staging preview</button>}</div>)}</div>)}</div> : <div className="aiwc-empty">No preview runs in this branch and filter window yet.<br />Choose a synthetic scenario, then run a ready workflow.</div>}
          </div><div className="aiwc-disclaimer">Approve only records staging approval for an approval_required row. It cannot send, spend, publish, call, alert staff, or update production.</div></section>
          <section className="aiwc-panel"><div className="aiwc-panel-head"><div><div className="aiwc-kicker">CONTROL RECORD</div><h2>Audit timeline</h2><p>Branch-specific staging events</p></div><ShieldCheck size={17} /></div><div className="aiwc-panel-body">{audit.length ? <div className="aiwc-audit-list">{audit.map((item) => <div className="aiwc-audit" key={item.id}><div><div className="aiwc-run-top"><strong>{item.event}</strong><time>{stamp(item.createdAt, centre.timezone)}</time></div><p>{item.detail} · {item.actor}{item.workflowId ? ` · ${item.workflowId}` : ""}</p></div></div>)}</div> : <div className="aiwc-empty">No audit events recorded for this filter.</div>}</div></section>
        </div>
      </div>
       <section className="aiwc-panel"><div className="aiwc-panel-head"><div><div className="aiwc-kicker">MD ROLLOUT CHECKLIST</div><h2>Evidence before any rollout discussion</h2><p>Checklist only · this console does not activate workflows</p></div><AlertTriangle size={18} /></div><div className="aiwc-panel-body"><div className="aiwc-checklist">
        <div className="aiwc-check"><strong>Leadership approvals</strong>MD approval for sensitive changes and campaigns, COO sign-off, privacy review and named branch-owner acceptance.</div>
        <div className="aiwc-check"><strong>Provider and consent evidence</strong>Validate existing W4U rules, webhook contracts, channel consent, opt-out suppression, failure handling and provider ownership. Missing providers remain blocked.</div>
        <div className="aiwc-check"><strong>Calendar evidence</strong>Branch calendar, staffed-time coverage and availability proof for 09:00–21:00 IST; no unattended execution.</div>
        <div className="aiwc-check"><strong>CRM source and owner</strong>Auditable source mapping, owner evidence, one-contact/person/day dedupe, backlog-review-only policy and opt-out suppression test.</div>
        <div className="aiwc-check"><strong>Finance boundary</strong>Keep financial actions CFO-only with existing Finance approvals; this workflow preview cannot post, bill, debit, refund or settle.</div>
      </div></div></section>
      <p className="aiwc-helper">Mode: {centre.mode} · Time zone: {centre.timezone}. Every row is a preview; production activation is unavailable in this development-only surface.</p>
    </>}
    {toast && <div className={`aiwc-toast${toast.error ? " error" : ""}`} role={toast.error ? "alert" : "status"} data-testid="status-aiwc-action">{toast.message}</div>}
  </div>;
}
