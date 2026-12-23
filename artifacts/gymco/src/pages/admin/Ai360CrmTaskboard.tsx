import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAi360CrmStagingBoardQueryKey,
  getGetAi360CrmStagingWorkItemEventsQueryKey,
  useActOnAi360CrmStagingWorkItem,
  useCreateAi360CrmStagingWorkItem,
  useGetAi360CrmStagingBoard,
  useGetAi360CrmStagingWorkItemEvents,
  useRouteAi360CrmStagingLead,
  useSetAi360CrmStagingSettings,
  type Ai360CrmWorkItem,
} from "@workspace/api-client-react";
import { AlertTriangle, Check, Clock3, LockKeyhole, RefreshCw, ShieldCheck, UserRound } from "lucide-react";
import { toast } from "sonner";
import "./Ai360CrmTaskboard.css";

type PilotGymId = 15 | 20;
type TaskFilter = "all" | "open" | "overdue" | "missed_next_actions" | "renewal_reviews" | "closed";
const PILOT_BRANCHES: { id: PilotGymId; name: string }[] = [
  { id: 15, name: "Brookefield AECS" },
  { id: 20, name: "Indiranagar 80 Feet Road" },
];

function errorText(error: unknown) {
  if (error && typeof error === "object") {
    const value = error as { message?: unknown; data?: unknown };
    if (typeof value.message === "string") return value.message;
    if (value.data && typeof value.data === "object" && typeof (value.data as { error?: unknown }).error === "string") {
      return (value.data as { error: string }).error;
    }
  }
  return "The staging request failed. Try again.";
}

function istDateTimeInput(date = new Date()) {
  const shifted = new Date(date.getTime() + 330 * 60_000);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(shifted.getUTCDate()).padStart(2, "0")}T${String(shifted.getUTCHours()).padStart(2, "0")}:${String(shifted.getUTCMinutes()).padStart(2, "0")}`;
}

function fromIstDateTimeInput(value: string) {
  return new Date(`${value}:00+05:30`).toISOString();
}

function displayIst(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(date);
}

function taskKindFor(kind: "lead" | "renewal" | "staff_review"): "staff_review" | "lead_followup" | "renewal_review" {
  if (kind === "staff_review") return "staff_review";
  if (kind === "renewal") return "renewal_review";
  return "lead_followup";
}

export default function Ai360CrmTaskboard() {
  const [gymId, setGymId] = useState<PilotGymId>(15);
  const [fixtureId, setFixtureId] = useState("");
  const [title, setTitle] = useState("");
  const [assigneeRef, setAssigneeRef] = useState("");
  const [dueAt, setDueAt] = useState(() => istDateTimeInput(new Date(Date.now() + 24 * 60 * 60_000)));
  const [nextAction, setNextAction] = useState("Review the fixture and record the next step.");
  const [blockers, setBlockers] = useState<Record<string, string>>({});
  const [nextActions, setNextActions] = useState<Record<string, string>>({});
  const [auditTaskId, setAuditTaskId] = useState("");
  const [taskFilter, setTaskFilter] = useState<TaskFilter>("all");
  const queryClient = useQueryClient();
  const params = useMemo(() => ({ gymId }), [gymId]);
  const boardQuery = useGetAi360CrmStagingBoard(params, {
    query: { queryKey: getGetAi360CrmStagingBoardQueryKey(params), refetchOnWindowFocus: true },
  });
  const board = boardQuery.data;
  const visibleTasks = board?.tasks.filter((task) => {
    if (taskFilter === "open") return !["closed", "cancelled"].includes(task.status);
    if (taskFilter === "overdue") return task.overdue;
    if (taskFilter === "missed_next_actions") return task.fixtureId === "lead-next-action-overdue-01";
    if (taskFilter === "renewal_reviews") return task.fixtureId === "renewal-review-01";
    if (taskFilter === "closed") return task.status === "closed";
    return true;
  }) ?? [];
  const selectedFixture = board?.fixtures.find((fixture) => fixture.id === fixtureId) ?? board?.fixtures[0];
  const selectedEvidence = selectedFixture?.evidenceRefs[0] ? [selectedFixture.evidenceRefs[0]] : [];
  const eventsParams = { gymId, taskId: auditTaskId || "0" };
  const eventsQuery = useGetAi360CrmStagingWorkItemEvents(eventsParams, {
    query: {
      queryKey: getGetAi360CrmStagingWorkItemEventsQueryKey(eventsParams),
      enabled: Boolean(auditTaskId),
    },
  });
  const enablePilot = useSetAi360CrmStagingSettings();
  const createTask = useCreateAi360CrmStagingWorkItem();
  const actOnTask = useActOnAi360CrmStagingWorkItem();
  const routeLead = useRouteAi360CrmStagingLead();

  useEffect(() => {
    if (!board) return;
    if (!board.fixtures.some((fixture) => fixture.id === fixtureId)) {
      const first = board.fixtures[0];
      setFixtureId(first?.id ?? "");
      setTitle(first?.label.replace(" · synthetic", "") ?? "");
    }
  }, [board, fixtureId]);

  useEffect(() => {
    setFixtureId("");
    setAuditTaskId("");
    setTaskFilter("all");
    setAssigneeRef("");
    setBlockers({});
    setNextActions({});
  }, [gymId]);

  const refresh = async (message: string) => {
    await queryClient.invalidateQueries({ queryKey: getGetAi360CrmStagingBoardQueryKey(params) });
    if (auditTaskId) await queryClient.invalidateQueries({ queryKey: getGetAi360CrmStagingWorkItemEventsQueryKey(eventsParams) });
    toast.success(message);
  };

  const togglePilot = () => {
    enablePilot.mutate({ data: { enabled: !board?.enabled } }, {
      onSuccess: async (result) => {
        await queryClient.invalidateQueries({ queryKey: getGetAi360CrmStagingBoardQueryKey(params) });
        toast.success(result.enabled ? "Private staging fixture pilot enabled." : "Private staging fixture pilot disabled.");
      },
      onError: (error) => toast.error(errorText(error)),
    });
  };

  const submitTask = () => {
    if (!selectedFixture || !dueAt.trim() || !nextAction.trim()) return;
    createTask.mutate({
      data: {
        gymId,
        fixtureId: selectedFixture.id,
        taskKind: taskKindFor(selectedFixture.kind),
        title: title.trim() || selectedFixture.label,
        ...(assigneeRef ? { assigneeRef } : {}),
        dueAt: fromIstDateTimeInput(dueAt),
        nextAction: nextAction.trim(),
        evidenceRefs: selectedEvidence,
      },
    }, {
      onSuccess: () => {
        void refresh("Fixture-only task created with an audit entry.");
        setTitle("");
      },
      onError: (error) => toast.error(errorText(error)),
    });
  };

  const act = (
    task: Ai360CrmWorkItem,
    action: "acknowledge" | "block" | "resume" | "update" | "close",
    actorRef: string,
    extra: { blocker?: string; nextAction?: string; evidenceRefs?: string[]; verifierRef?: string } = {},
  ) => {
    actOnTask.mutate({
      taskId: task.id,
      data: { gymId, action, actorRef, ...extra },
    }, {
      onSuccess: () => {
        setAuditTaskId(task.id);
        void refresh(action === "close" ? "Independent closure recorded." : "Task action recorded.");
      },
      onError: (error) => toast.error(errorText(error)),
    });
  };

  return <section className="crm360 space-y-4" data-testid="ai360-crm-taskboard">
    <header className="crm360__header flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <div className="crm360__eyebrow flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-primary"><ShieldCheck size={14} /> CRM 360 · private staging</div>
        <h2 className="mt-2 text-xl font-black">Fixture taskboard and routing</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">Only synthetic records and roster entries are used. No live CRM changes, background agent runs, staff notifications, calls, messages, or outreach occur.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="crm360__branch-label text-xs font-bold">Branch
          <select className="ml-2 rounded-lg border border-input bg-background px-2 py-1.5 text-sm" value={gymId} onChange={(event) => setGymId(Number(event.target.value) as PilotGymId)} data-testid="select-ai360-crm-branch" aria-label="Pilot branch">
            {PILOT_BRANCHES.map((branch) => <option key={branch.id} value={branch.id}>{branch.name} · {branch.id}</option>)}
          </select>
        </label>
        <button type="button" className="crm360__button rounded-lg border border-border px-3 py-2 text-xs font-bold" onClick={() => void boardQuery.refetch()} disabled={boardQuery.isFetching} data-testid="button-ai360-crm-refresh"><RefreshCw size={13} className="mr-1 inline" />{boardQuery.isFetching ? "Refreshing" : "Refresh"}</button>
      </div>
    </header>

    <div className="crm360__safety flex flex-col gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:bg-amber-950/30 dark:text-amber-100" role="note">
      <div className="flex gap-3"><LockKeyhole size={18} className="mt-0.5 shrink-0" /><div><strong>{board?.enabled ? "Staging fixture controls are on" : "Staging fixture controls are off by default"}</strong><p className="mt-1">This switch only enables synthetic tasks and routing simulations in development. Production execution and real-world side effects remain unavailable.</p></div></div>
      <button type="button" className={`crm360__button crm360__toggle shrink-0 rounded-lg bg-foreground px-3 py-2 text-xs font-bold text-background disabled:opacity-50 ${board?.enabled ? "is-enabled" : ""}`} onClick={togglePilot} disabled={enablePilot.isPending || boardQuery.isLoading} data-testid="button-ai360-staging-toggle">
        {enablePilot.isPending ? "Saving setting…" : board?.enabled ? "Turn staging off" : "Enable staging fixtures"}
      </button>
    </div>
    {Boolean(board?.controlEvents.length) && <div className="rounded-xl border border-border bg-card px-4 py-3 text-xs text-muted-foreground">
      <b className="text-foreground">Staging control history:</b> {board!.controlEvents.slice(0, 3).map((event) => `${event.event.replaceAll("_", " ")} by ${event.actorRef} · ${displayIst(event.createdAt)}`).join("  |  ")}
    </div>}

    {boardQuery.isError && <div role="alert" className="crm360__error rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800"><div><strong>Could not load CRM 360 staging data</strong><p>{errorText(boardQuery.error)}</p></div><button type="button" className="crm360__button" onClick={() => void boardQuery.refetch()} disabled={boardQuery.isFetching} data-testid="button-ai360-crm-retry">Retry</button></div>}
    {boardQuery.isLoading && <div className="crm360__loading rounded-xl border border-border bg-card p-6" role="status" aria-label="Loading synthetic fixtures"><span /><span /><span /></div>}

    {board && <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5" aria-label="CRM 360 report metrics">
        {[
          ["Open tasks", board.report.openTasks, "open"],
          ["Overdue tasks", board.report.overdueTasks, "overdue"],
          ["Missed next actions", board.report.missedNextActions, "missed_next_actions"],
          ["Renewal reviews due", board.report.renewalReviewsDue, "renewal_reviews"],
          ["Closed tasks", board.report.closedTasks, "closed"],
        ].map(([label, value, filter]) => <button key={label} type="button" onClick={() => {
          setTaskFilter(filter as TaskFilter);
          document.getElementById("ai360-crm-task-list")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }} className={`crm360__metric rounded-xl border border-border bg-card p-3 text-left ${taskFilter === filter ? "is-active" : ""}`} aria-label={`Show ${String(label).toLowerCase()}`} data-testid={`metric-ai360-${String(label).toLowerCase().replaceAll(" ", "-")}`}>
          <div className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{label}</div>
          <div className="mt-1 text-2xl font-black">{value}</div>
          <span className="crm360__metric-hint">View related tasks</span>
        </button>)}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="rounded-2xl border border-border bg-card p-4">
          <div className="mb-3 flex items-start justify-between gap-2"><div><h3 className="font-extrabold">New fixture task</h3><p className="text-xs text-muted-foreground">Named assignment, next action, evidence, and IST due time.</p></div><UserRound size={17} /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-bold">Synthetic record
              <select className="mt-1 w-full rounded-lg border border-input bg-background px-2 py-2 text-sm" value={selectedFixture?.id ?? ""} onChange={(event) => {
                const selected = board.fixtures.find((item) => item.id === event.target.value);
                setFixtureId(event.target.value);
                setTitle(selected?.label.replace(" · synthetic", "") ?? "");
              }} data-testid="select-ai360-fixture">
                {board.fixtures.map((fixture) => <option key={fixture.id} value={fixture.id}>{fixture.label}</option>)}
              </select>
            </label>
            <label className="text-xs font-bold">Assign to
              <select className="mt-1 w-full rounded-lg border border-input bg-background px-2 py-2 text-sm" value={assigneeRef} onChange={(event) => setAssigneeRef(event.target.value)} data-testid="select-ai360-assignee">
                <option value="">Resolve by fixture rules</option>
                {board.roster.filter((person) => person.active && person.gymId === gymId).map((person) => <option key={person.ref} value={person.ref}>{person.name} · {person.role.replaceAll("_", " ")}</option>)}
              </select>
            </label>
            <label className="text-xs font-bold sm:col-span-2">Task title
              <input className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} data-testid="input-ai360-task-title" />
            </label>
            <label className="text-xs font-bold">Deadline · IST
              <input type="datetime-local" className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm" value={dueAt} onChange={(event) => setDueAt(event.target.value)} data-testid="input-ai360-deadline-ist" />
            </label>
            <label className="text-xs font-bold">Next action
              <input className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm" value={nextAction} onChange={(event) => setNextAction(event.target.value)} maxLength={1000} data-testid="input-ai360-new-next-action" />
            </label>
            <div className="text-xs text-muted-foreground sm:col-span-2">Evidence attached: {selectedEvidence[0] ?? "None available"} · only fixture record references are accepted.</div>
          </div>
          <button type="button" className="crm360__button crm360__primary mt-3 rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50" onClick={submitTask} disabled={!board.enabled || !selectedFixture || !selectedEvidence.length || createTask.isPending} data-testid="button-ai360-create-task">
            {createTask.isPending ? "Creating…" : "Create staging task"}
          </button>
        </section>

        <section className="rounded-2xl border border-border bg-card p-4">
          <div className="mb-3 flex items-start justify-between gap-2"><div><h3 className="font-extrabold">Fixture lead routing</h3><p className="text-xs text-muted-foreground">Owner checks run before assignment; existing owners stay unchanged.</p></div><Clock3 size={17} /></div>
          {board.routing.filter((item) => ["lead-new-01", "lead-new-02", "lead-new-20-01", "lead-owned-01", "lead-backlog-01", "lead-duplicate-01", "lead-optout-01", "lead-owner-conflict-01"].includes(item.fixtureId)).length === 0 ? <p className="crm360__empty">No synthetic routing previews are available for this branch.</p> : board.routing.filter((item) => ["lead-new-01", "lead-new-02", "lead-new-20-01", "lead-owned-01", "lead-backlog-01", "lead-duplicate-01", "lead-optout-01", "lead-owner-conflict-01"].includes(item.fixtureId)).map((item) => <div key={item.fixtureId} className="crm360__route flex flex-col gap-2 border-t border-border py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0"><div className="text-sm font-bold">{item.label}</div><div className="text-xs text-muted-foreground">{item.status.replaceAll("_", " ")} · {item.suggestedAssignee?.name ?? item.detail}</div></div>
             <button type="button" className="crm360__button shrink-0 rounded-lg border border-border px-3 py-1.5 text-xs font-bold disabled:opacity-50" onClick={() => routeLead.mutate({ data: { gymId, fixtureId: item.fixtureId } }, {
              onSuccess: () => void refresh("Synthetic routing result recorded."),
              onError: (error) => toast.error(errorText(error)),
             })} disabled={!board.enabled || routeLead.isPending} data-testid={`button-ai360-route-${item.fixtureId}`}>{routeLead.isPending ? "Simulating…" : "Simulate route"}</button>
          </div>)}
          {board.routingEvents.length > 0 && <details className="crm360__routing-audit mt-3 border-t border-border pt-3">
            <summary className="cursor-pointer text-xs font-bold">Recent immutable routing events ({board.routingEvents.length})</summary>
            <div className="mt-2 space-y-2">{board.routingEvents.map((event, index) => <div key={`${event.fixtureId}-${event.createdAt}-${index}`} className="crm360__event border-b border-border py-2 last:border-0" data-testid={`routing-event-ai360-${event.fixtureId}-${index}`}>
              <div className="flex justify-between gap-2 text-xs"><b>{event.result.replaceAll("_", " ")} · {event.fixtureId}</b><time>{displayIst(event.createdAt)}</time></div>
              <p className="text-xs text-muted-foreground">{event.actorRef} · {event.detail}</p>
            </div>)}</div>
          </details>}
        </section>
      </div>

      <section id="ai360-crm-task-list" className="scroll-mt-5 rounded-2xl border border-border bg-card p-4">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-extrabold">Assigned work and audit history</h3><p className="text-xs text-muted-foreground">Closure requires a different active manager and fixture evidence. All changes append an event.</p></div><div className="flex items-center gap-2"><span className="crm360__filter-label">{taskFilter === "all" ? "All tasks" : taskFilter.replaceAll("_", " ")}</span><button type="button" className="crm360__button" onClick={() => setTaskFilter("all")} disabled={taskFilter === "all"} data-testid="button-ai360-clear-filter">Clear filter</button><ShieldCheck size={17} /></div></div>
        {board.rosterExceptions.map((exception) => <div key={exception.code} className="mb-3 flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"><AlertTriangle size={15} className="shrink-0" />{exception.detail}</div>)}
        {visibleTasks.length === 0 ? <p className="rounded-lg bg-muted p-4 text-sm text-muted-foreground">{board.tasks.length === 0 ? "No fixture tasks yet. Staff reviews #18 and #19 are available in their respective branch fixtures." : "No tasks match this report tile. New next-action and renewal review fixtures can be selected above."}</p> : <div className="space-y-3">
          {visibleTasks.map((task) => {
            const manager = board.roster.find((person) => person.role === "club_manager" && person.active && person.gymId === gymId);
            const actionValue = nextActions[task.id] ?? task.nextAction;
            return <article key={task.id} className="rounded-xl border border-border p-3" data-testid={`ai360-task-${task.id}`}>
              <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
                <div><div className="flex flex-wrap items-center gap-2"><h4 className="font-bold">{task.title}</h4><span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${task.overdue ? "bg-red-100 text-red-700" : "bg-muted text-muted-foreground"}`}>{task.overdue ? "Overdue" : task.status}</span></div>
                  <p className="mt-1 text-xs text-muted-foreground">{task.assigneeName} · {task.assigneeRole.replaceAll("_", " ")} · Due {displayIst(task.dueAt)}</p>
                  <p className="mt-1 text-xs"><b>Next:</b> {task.nextAction}</p>
                  {task.blocker && <p className="mt-1 text-xs text-amber-700"><b>Blocked:</b> {task.blocker}</p>}
                  <p className="mt-1 text-[11px] text-muted-foreground">Evidence: {task.evidenceRefs.join(", ") || "none"}</p>
                  {task.closedAt && <p className="mt-1 text-xs text-emerald-700">Closed by {task.closedBy}; independently verified by {task.verifiedBy} at {displayIst(task.closedAt)}.</p>}
                </div>
             {task.status !== "closed" && task.status !== "cancelled" && <div className="crm360__actions flex flex-wrap gap-2">
                  {task.status === "open" && <button type="button" className="crm360__button rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold disabled:opacity-50" onClick={() => act(task, "acknowledge", task.assigneeRef)} disabled={!board.enabled || actOnTask.isPending} data-testid={`button-ai360-ack-${task.id}`}>Acknowledge</button>}
                  {task.status === "blocked" && <button type="button" className="crm360__button rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold disabled:opacity-50" onClick={() => act(task, "resume", task.assigneeRef)} disabled={!board.enabled || actOnTask.isPending} data-testid={`button-ai360-resume-${task.id}`}>Resume</button>}
                  <button type="button" className="crm360__button rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold disabled:opacity-50" onClick={() => act(task, "update", task.assigneeRef, { nextAction: actionValue, evidenceRefs: task.evidenceRefs })} disabled={!board.enabled || actOnTask.isPending} data-testid={`button-ai360-save-next-${task.id}`}>Save next action</button>
                  {manager && manager.ref !== task.assigneeRef && <button type="button" className="crm360__button crm360__verify rounded-lg bg-emerald-700 px-2.5 py-1.5 text-xs font-bold text-white disabled:opacity-50" onClick={() => act(task, "close", manager.ref, { verifierRef: manager.ref, evidenceRefs: task.evidenceRefs })} disabled={!board.enabled || actOnTask.isPending || !task.evidenceRefs.length} data-testid={`button-ai360-verify-close-${task.id}`}><Check size={12} className="mr-1 inline" />Verify closure</button>}
                </div>}
              </div>
              {task.status !== "closed" && task.status !== "cancelled" && <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <input className="rounded-lg border border-input bg-background px-3 py-2 text-xs" value={actionValue} onChange={(event) => setNextActions((current) => ({ ...current, [task.id]: event.target.value }))} aria-label={`Next action for ${task.title}`} data-testid={`input-ai360-next-action-${task.id}`} />
                <div className="flex gap-2"><input className="min-w-0 flex-1 rounded-lg border border-input bg-background px-3 py-2 text-xs" placeholder="Blocker reason" value={blockers[task.id] ?? ""} onChange={(event) => setBlockers((current) => ({ ...current, [task.id]: event.target.value }))} aria-label={`Blocker for ${task.title}`} data-testid={`input-ai360-blocker-${task.id}`} /><button type="button" className="rounded-lg border border-border px-3 py-2 text-xs font-bold disabled:opacity-50" onClick={() => act(task, "block", task.assigneeRef, { blocker: blockers[task.id] })} disabled={!board.enabled || !blockers[task.id]?.trim() || actOnTask.isPending} data-testid={`button-ai360-block-${task.id}`}>Block</button></div>
              </div>}
               <button type="button" className="crm360__audit-toggle mt-2 text-xs font-bold text-primary underline" onClick={() => setAuditTaskId(auditTaskId === task.id ? "" : task.id)} data-testid={`button-ai360-audit-${task.id}`}>{auditTaskId === task.id ? "Hide" : "View"} immutable event history</button>
              {auditTaskId === task.id && <div className="mt-2 rounded-lg bg-muted p-3">
                  {eventsQuery.isLoading ? <p className="text-xs" role="status">Loading event history…</p> : eventsQuery.isError ? <div className="text-xs text-destructive" role="alert">Could not load event history. <button type="button" className="underline" onClick={() => void eventsQuery.refetch()} data-testid={`button-ai360-audit-retry-${task.id}`}>Retry</button></div> : eventsQuery.data?.events.length ? eventsQuery.data.events.map((event) => <div key={event.id} className="crm360__event border-b border-border py-2 last:border-0" data-testid={`event-ai360-${event.id}`}><div className="flex justify-between gap-2 text-xs"><b>{event.event.replaceAll("_", " ")}</b><time>{displayIst(event.createdAt)}</time></div><p className="text-xs text-muted-foreground">{event.actorRef} · {event.detail}</p>{event.evidenceRefs.length > 0 && <p className="text-[10px] text-muted-foreground">Evidence: {event.evidenceRefs.join(", ")}</p>}</div>) : <p className="text-xs text-muted-foreground">No event history available.</p>}
              </div>}
            </article>;
          })}
        </div>}
      </section>

      <section className="rounded-2xl border border-border bg-card p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"><div><h3 className="font-extrabold">Staffed-time escalation simulator</h3><p className="text-xs text-muted-foreground">Thresholds are preview-only. Contact attempts or closure stop the ladder; reassignment never resets its clock.</p></div><div className="flex flex-wrap gap-2">{board.report.staffedEscalationThresholds.map((threshold, index) => <span key={threshold} className="rounded-full bg-muted px-3 py-1 text-xs font-bold">{threshold} min · {["Sales exec", "Sales manager", "Club manager", "COO", "Private MD"][index]}</span>)}</div></div>
      </section>
      <p className="text-xs text-muted-foreground">All timestamps are displayed in {board.timezone}. Reports use fixtures only and do not schedule or send escalations.</p>
    </>}
  </section>;
}
