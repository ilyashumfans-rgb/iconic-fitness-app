import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Award, BarChart3, CheckCircle2, CircleAlert, ClipboardList, Gauge, History, LockKeyhole, Plus, Target, Trash2, Wallet, X,
} from "lucide-react";
import {
  inr, perfRequest, post, put,
  type AppraisalRow, type AuditEntry, type DailyReport, type IncentiveRow, type Measure, type Overview, type PerfEmployee,
  type PerfMeta, type Scorecard, type TargetRow,
} from "./performanceApi";

type Tab = "executive" | "scorecards" | "daily" | "targets" | "appraisals" | "incentives";
const statusTone = (s: string) => s === "approved" || s === "finalized" ? "green" : s === "rejected" || s === "returned" ? "red" : "amber";
const nice = (v?: string | null) => v ? v.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "—";
const errorText = (e: unknown) => e instanceof Error ? e.message : "Something went wrong. Please try again.";

function Btn({ children, onClick, disabled, variant = "primary", testId, type = "button" }: {
  children: React.ReactNode; onClick?: () => void; disabled?: boolean; variant?: "primary" | "quiet" | "danger"; testId: string; type?: "button" | "submit";
}) {
  return <button type={type} data-testid={testId} onClick={onClick} disabled={disabled} className={`hrms-button hrms-button--${variant}`}>{children}</button>;
}
function Badge({ children, tone = "neutral" }: { children: React.ReactNode; tone?: string }) {
  return <span className={`hrms-badge hrms-badge--${tone}`}>{children}</span>;
}
function Notice({ title, detail }: { title: string; detail: string }) {
  return <div className="hrms-empty"><span><LockKeyhole size={19} /></span><strong>{title}</strong><p>{detail}</p></div>;
}
function Loading() {
  return <div role="status" aria-label="Loading" className="hrms-skeletons">{[0, 1, 2].map((i) => <div key={i} className="hrms-skeleton" />)}</div>;
}
function Failed({ error, retry }: { error: unknown; retry: () => void }) {
  return <div className="hrms-inline-error" role="alert"><CircleAlert size={16} /><span>{errorText(error)}</span><button type="button" onClick={retry}>Retry</button></div>;
}
function MonthPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <label className="hrms-filter">Month<input type="month" data-testid="input-perf-month" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} /></label>;
}

export default function PerformanceArea() {
  const metaQ = useQuery({ queryKey: ["hrms-perf-meta"], queryFn: () => perfRequest<PerfMeta>("/hrms/performance/meta") });
  const meta = metaQ.data;
  const tabs = useMemo(() => {
    if (!meta) return [];
    const all: { id: Tab; label: string; icon: typeof Gauge; ok: boolean }[] = [
      { id: "executive", label: "CEO overview", icon: Gauge, ok: meta.can.executive },
      { id: "scorecards", label: "Scorecards", icon: ClipboardList, ok: meta.can.scorecardsView },
      { id: "daily", label: "Daily reports", icon: CheckCircle2, ok: meta.can.dailyReview },
      { id: "targets", label: "Targets", icon: Target, ok: meta.can.targetsManage },
      { id: "appraisals", label: "Appraisals", icon: Award, ok: meta.can.appraisalsView },
      { id: "incentives", label: "Incentives", icon: Wallet, ok: meta.can.incentivesView },
    ];
    return all.filter((t) => t.ok);
  }, [meta]);
  const [tab, setTab] = useState<Tab | null>(null);
  const [month, setMonth] = useState("");
  useEffect(() => { if (meta && !month) setMonth(meta.month); }, [meta, month]);
  useEffect(() => { if (tabs.length && (!tab || !tabs.some((t) => t.id === tab))) setTab(tabs[0].id); }, [tabs, tab]);

  if (metaQ.isLoading) return <section className="hrms-panel"><Loading /></section>;
  if (metaQ.isError || !meta) return <section className="hrms-panel"><Failed error={metaQ.error} retry={() => void metaQ.refetch()} /></section>;
  if (!tabs.length) return <section className="hrms-panel"><Notice title="Performance access is limited" detail="Your role doesn't include scorecards, targets, appraisals or incentives." /></section>;

  return <section className="hrms-panel">
    <div className="hrms-module-tabs" role="tablist" aria-label="Performance areas">
      {tabs.map(({ id, label, icon: Icon }) => <button key={id} type="button" role="tab" aria-selected={tab === id} data-testid={`tab-perf-${id}`} className={tab === id ? "is-selected" : ""} onClick={() => setTab(id)}><Icon size={15} />{label}</button>)}
    </div>
    <div className="hrms-toolbar">
      {tab !== "scorecards" && tab !== "daily" ? <MonthPicker value={month} onChange={setMonth} /> : null}
      <span className="hrms-result-count">{meta.companyScope ? "Company-wide scope" : "Your branch"}{meta.salaryAccess ? "" : " · amounts hidden"}</span>
    </div>
    {tab === "executive" && month && <Executive month={month} />}
    {tab === "scorecards" && <Scorecards meta={meta} />}
    {tab === "daily" && <DailyReview />}
    {tab === "targets" && month && <Targets meta={meta} month={month} />}
    {tab === "appraisals" && month && <Appraisals meta={meta} month={month} />}
    {tab === "incentives" && month && <Incentives meta={meta} month={month} />}
  </section>;
}

// ── CEO overview ────────────────────────────────────────────────────────────
function Executive({ month }: { month: string }) {
  const q = useQuery({ queryKey: ["hrms-perf-overview", month], queryFn: () => perfRequest<Overview>(`/hrms/performance-overview?month=${month}`) });
  if (q.isLoading) return <Loading />;
  if (q.isError || !q.data) return <Failed error={q.error} retry={() => void q.refetch()} />;
  const t = q.data.totals;
  const cards: [string, string][] = [
    ["Headcount", String(t.headcount ?? 0)],
    ["Attended this month", String(t.attendedStaff ?? 0)],
    ["Daily reports", String(t.dailyReports ?? 0)],
    ["Awaiting review", String(t.reportsAwaitingReview ?? 0)],
    ["Appraisals finalised", `${t.finalizedAppraisals ?? 0} / ${t.appraisals ?? 0}`],
    ["Sales", inr(t.salesInr)],
    ["Approved incentives", inr(t.approvedIncentiveInr)],
  ];
  return <>
    <div className="hrms-metrics">{cards.map(([label, value]) => <article key={label} className="hrms-metric" data-testid={`metric-perf-${label.toLowerCase().replaceAll(" ", "-")}`}><div className="hrms-metric__top"><span>{label}</span><i><BarChart3 size={17} /></i></div><div className="hrms-metric__value">{value}</div></article>)}</div>
    <div className="hrms-table-wrap"><table className="hrms-table"><thead><tr><th>BRANCH</th><th>PEOPLE</th><th>ATTENDED</th><th>REPORTS</th><th>APPRAISALS</th><th>AVG SCORE</th><th>SALES / TARGET</th><th>INCENTIVES</th></tr></thead>
      <tbody>{q.data.branches.map((b) => <tr key={b.gymId ?? 0} data-testid={`row-overview-${b.gymId ?? "corporate"}`}><td>{b.gymName}</td><td>{b.headcount}</td><td>{b.attendedStaff}</td><td>{b.dailyReports}{b.reportsAwaitingReview ? <small className="hrms-subline">{b.reportsAwaitingReview} awaiting review</small> : null}</td><td>{b.finalizedAppraisals} / {b.appraisals}</td><td>{b.avgScore ?? "—"}</td><td>{inr(b.salesInr)}<small className="hrms-subline">Target {b.branchTargetInr !== null ? inr(b.branchTargetInr) : q.data.salaryAccess ? "not set" : "hidden"}</small></td><td>{b.incentivesApproved} · {inr(b.approvedIncentiveInr)}</td></tr>)}</tbody>
    </table></div>
  </>;
}

// ── Scorecards ──────────────────────────────────────────────────────────────
function Scorecards({ meta }: { meta: PerfMeta }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["hrms-scorecards"], queryFn: () => perfRequest<Scorecard[]>("/hrms/scorecards") });
  const empQ = useQuery({ queryKey: ["hrms-perf-employees"], queryFn: () => perfRequest<PerfEmployee[]>("/hrms/performance/employees"), enabled: meta.can.scorecardsManage });
  const [role, setRole] = useState(meta.roles[0]?.key ?? "");
  const [draft, setDraft] = useState<Measure[]>([]);
  const [msg, setMsg] = useState("");
  const current = q.data?.find((s) => s.roleKey === role);
  useEffect(() => { setDraft(current?.measures ?? []); }, [current]);
  useEffect(() => { setMsg(""); }, [role]);
  const save = useMutation({
    mutationFn: () => put(`/hrms/scorecards/${role}`, { measures: draft }),
    onSuccess: () => { setMsg("Scorecard saved."); void qc.invalidateQueries({ queryKey: ["hrms-scorecards"] }); },
    onError: (e) => setMsg(errorText(e)),
  });
  const assign = useMutation({
    mutationFn: ({ staffId, scorecardRole }: { staffId: number; scorecardRole: string | null }) => put(`/hrms/performance/employees/${staffId}/role`, { scorecardRole }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["hrms-perf-employees"] }),
    onError: (e) => setMsg(errorText(e)),
  });
  const edit = (i: number, patch: Partial<Measure>) => setDraft((d) => d.map((m, j) => j === i ? { ...m, ...patch } : m));
  const ro = !meta.can.scorecardsManage;
  if (q.isLoading) return <Loading />;
  if (q.isError) return <Failed error={q.error} retry={() => void q.refetch()} />;
  return <>
    <div className="hrms-toolbar">
      <label className="hrms-filter">Role<select data-testid="select-scorecard-role" value={role} onChange={(e) => setRole(e.target.value)}>{meta.roles.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select></label>
      <span className="hrms-result-count">{draft.length} measures · total weight {draft.reduce((t, m) => t + (m.weight || 0), 0)}</span>
    </div>
    {msg && <div className="hrms-locked-note" role="status">{msg}</div>}
    <div className="hrms-table-wrap"><table className="hrms-table"><thead><tr><th>KEY</th><th>MEASURE</th><th>UNIT</th><th>DEFAULT TARGET</th><th>WEIGHT</th><th /></tr></thead>
      <tbody>{draft.length ? draft.map((m, i) => <tr key={i}>
        <td><input aria-label="Measure key" data-testid={`input-measure-key-${i}`} value={m.key} disabled={ro} onChange={(e) => edit(i, { key: e.target.value })} /></td>
        <td><input aria-label="Measure label" data-testid={`input-measure-label-${i}`} value={m.label} disabled={ro} onChange={(e) => edit(i, { label: e.target.value })} /></td>
        <td><select aria-label="Unit" value={m.unit} disabled={ro} onChange={(e) => edit(i, { unit: e.target.value as Measure["unit"] })}><option value="count">Count</option><option value="inr">Rupees</option><option value="percent">Percent</option><option value="rating">Rating</option></select></td>
        <td><input aria-label="Default target" type="number" min={0} value={m.target ?? ""} disabled={ro} onChange={(e) => edit(i, { target: e.target.value === "" ? null : Number(e.target.value) })} /></td>
        <td><input aria-label="Weight" type="number" min={0} max={100} value={m.weight} disabled={ro} onChange={(e) => edit(i, { weight: Number(e.target.value) || 0 })} /></td>
        <td>{!ro && <button type="button" aria-label="Remove measure" data-testid={`button-remove-measure-${i}`} onClick={() => setDraft((d) => d.filter((_, j) => j !== i))}><Trash2 size={15} /></button>}</td>
      </tr>) : <tr><td colSpan={6}>No measures configured for this role yet.</td></tr>}</tbody></table></div>
    {!ro && <div className="hrms-form-actions">
      <Btn variant="quiet" testId="button-add-measure" onClick={() => setDraft((d) => [...d, { key: "", label: "", unit: "count", target: null, weight: 10 }])}><Plus size={15} /> Add measure</Btn>
      <Btn testId="button-save-scorecard" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save scorecard"}</Btn>
    </div>}
    <p className="hrms-subline">Tip: a measure with key <code>sales_inr</code> uses the same monthly sales target as the Sales incentive slabs.</p>
    {meta.can.scorecardsManage && <>
      <h3>Employee scorecard roles</h3>
      {empQ.isLoading ? <Loading /> : empQ.isError ? <Failed error={empQ.error} retry={() => void empQ.refetch()} /> :
        <div className="hrms-table-wrap"><table className="hrms-table"><thead><tr><th>EMPLOYEE</th><th>BRANCH</th><th>DESIGNATION</th><th>SCORECARD ROLE</th></tr></thead>
          <tbody>{(empQ.data ?? []).filter((e) => e.isActive).map((e) => <tr key={e.staffId}><td>{e.name}</td><td>{e.gymName}</td><td>{e.designation || e.staffCategory || "—"}</td>
            <td><select aria-label={`Scorecard role for ${e.name}`} data-testid={`select-role-${e.staffId}`} value={e.scorecardRole ?? ""} onChange={(ev) => assign.mutate({ staffId: e.staffId, scorecardRole: ev.target.value || null })}><option value="">Not assigned</option>{meta.roles.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select></td></tr>)}</tbody></table></div>}
    </>}
  </>;
}

// ── Daily report review ─────────────────────────────────────────────────────
function DailyReview() {
  const qc = useQueryClient();
  const [status, setStatus] = useState("submitted");
  const q = useQuery({ queryKey: ["hrms-daily", status], queryFn: () => perfRequest<DailyReport[]>(`/hrms/daily-reports${status ? `?status=${status}` : ""}`) });
  const [err, setErr] = useState("");
  const review = useMutation({
    mutationFn: ({ id, decision, note }: { id: number; decision: "approved" | "returned"; note: string }) => post(`/hrms/daily-reports/${id}/review`, { decision, note }),
    onSuccess: () => { setErr(""); void qc.invalidateQueries({ queryKey: ["hrms-daily"] }); },
    onError: (e) => setErr(errorText(e)),
  });
  return <>
    <div className="hrms-toolbar"><label className="hrms-filter">Status<select data-testid="select-daily-status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="submitted">Awaiting review</option><option value="approved">Approved</option><option value="returned">Returned</option><option value="">All</option></select></label><span className="hrms-result-count">{q.data?.length ?? 0} reports</span></div>
    {err && <div className="hrms-alert" role="alert"><CircleAlert size={16} />{err}</div>}
    {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} retry={() => void q.refetch()} /> : q.data?.length ? <div className="hrms-record-list">{q.data.map((r) => <article key={r.id} className="hrms-record" data-testid={`row-daily-${r.id}`}>
      <div className="hrms-record__date">{r.reportDate}</div>
      <div className="hrms-record__main"><strong>{r.staffName} · {r.gymName}</strong><p>{r.summary}</p>
        {r.tasks.length ? <ul>{r.tasks.map((t, i) => <li key={i}>{t.done ? "Done" : "Open"}: {t.title}</li>)}</ul> : null}
        {r.blockers ? <p><b>Blockers:</b> {r.blockers}</p> : null}{r.reviewNote ? <p><b>Review note:</b> {r.reviewNote}</p> : null}</div>
      <Badge tone={statusTone(r.status)}>{nice(r.status)}</Badge>
      {r.status === "submitted" && <div className="hrms-leave-actions">
        <Btn testId={`button-approve-daily-${r.id}`} disabled={review.isPending} onClick={() => review.mutate({ id: r.id, decision: "approved", note: "" })}>Approve</Btn>
        <Btn variant="quiet" testId={`button-return-daily-${r.id}`} disabled={review.isPending} onClick={() => { const note = window.prompt("What should be corrected?") ?? ""; if (note.trim()) review.mutate({ id: r.id, decision: "returned", note }); }}>Return</Btn>
      </div>}
    </article>)}</div> : <div className="hrms-empty"><strong>No reports here</strong><p>Daily task reports from your team will appear here.</p></div>}
  </>;
}

// ── Targets ─────────────────────────────────────────────────────────────────
function Targets({ meta, month }: { meta: PerfMeta; month: string }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<"employee" | "branch">("employee");
  const [subject, setSubject] = useState<number | "">("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const tq = useQuery({ queryKey: ["hrms-targets", month], queryFn: () => perfRequest<{ targets: TargetRow[] }>(`/hrms/targets?month=${month}`) });
  const sq = useQuery({ queryKey: ["hrms-scorecards"], queryFn: () => perfRequest<Scorecard[]>("/hrms/scorecards"), retry: false });
  const eq = useQuery({ queryKey: ["hrms-perf-employees"], queryFn: () => perfRequest<PerfEmployee[]>("/hrms/performance/employees"), retry: false });
  const employee = eq.data?.find((e) => e.staffId === subject);
  const measures = useMemo(() => {
    const list: Measure[] = [];
    const add = (m: Measure) => { if (!list.some((x) => x.key === m.key)) list.push(m); };
    if (mode === "employee") (sq.data?.find((s) => s.roleKey === employee?.scorecardRole)?.measures ?? []).forEach(add);
    else (sq.data ?? []).flatMap((s) => s.measures).forEach(add);
    add({ key: "sales_inr", label: "Sales (₹)", unit: "inr", target: null, weight: 0 });
    return list;
  }, [mode, sq.data, employee]);
  useEffect(() => {
    const existing = (tq.data?.targets ?? []).filter((t) => t.scopeType === mode && (mode === "branch" ? t.gymId === subject : t.staffId === subject));
    setValues(Object.fromEntries(existing.filter((t) => t.value !== null).map((t) => [t.measureKey, String(t.value)])));
  }, [tq.data, mode, subject]);
  useEffect(() => { setMsg(""); }, [mode, subject, month]);
  const save = useMutation({
    mutationFn: () => put("/hrms/targets", {
      month, scopeType: mode, gymId: mode === "branch" ? subject : null, staffId: mode === "employee" ? subject : null,
      targets: measures.filter((m) => meta.salaryAccess || m.unit !== "inr").map((m) => ({ measureKey: m.key, value: values[m.key] === undefined || values[m.key] === "" ? null : Number(values[m.key]) })),
    }),
    onSuccess: () => { setMsg("Targets saved."); void qc.invalidateQueries({ queryKey: ["hrms-targets"] }); },
    onError: (e) => setMsg(errorText(e)),
  });
  return <>
    <div className="hrms-toolbar">
      <label className="hrms-filter">Allocate to<select data-testid="select-target-mode" value={mode} onChange={(e) => { setMode(e.target.value as "employee" | "branch"); setSubject(""); }}><option value="employee">Employee</option>{meta.can.branchTargets && <option value="branch">Branch</option>}</select></label>
      <label className="hrms-filter">{mode === "branch" ? "Branch" : "Employee"}<select data-testid="select-target-subject" value={subject} onChange={(e) => setSubject(e.target.value ? Number(e.target.value) : "")}>
        <option value="">Choose…</option>
        {mode === "branch" ? meta.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>) : (eq.data ?? []).filter((e) => e.isActive).map((e) => <option key={e.staffId} value={e.staffId}>{e.name} · {e.gymName}</option>)}
      </select></label>
    </div>
    {msg && <div className="hrms-locked-note" role="status">{msg}</div>}
    {subject === "" ? <div className="hrms-empty"><strong>Choose who to allocate targets to</strong><p>Targets for {month} are saved per measure.</p></div> : <>
      {mode === "employee" && !employee?.scorecardRole ? <p className="hrms-subline">This employee has no scorecard role yet, so only the sales target is shown.</p> : null}
      <div className="hrms-form-grid">{measures.map((m) => <label key={m.key}>{m.label}{m.unit === "inr" && !meta.salaryAccess ? " (amount hidden)" : ""}
        <input type="number" min={0} data-testid={`input-target-${m.key}`} disabled={m.unit === "inr" && !meta.salaryAccess} value={m.unit === "inr" && !meta.salaryAccess ? "" : values[m.key] ?? ""} placeholder={m.unit === "inr" && !meta.salaryAccess ? "Hidden" : m.target !== null ? `Default ${m.target}` : "Not set"} onChange={(e) => setValues((v) => ({ ...v, [m.key]: e.target.value }))} /></label>)}</div>
      <div className="hrms-form-actions"><Btn testId="button-save-targets" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save targets"}</Btn></div>
    </>}
  </>;
}

// ── Appraisals ──────────────────────────────────────────────────────────────
function Appraisals({ meta, month }: { meta: PerfMeta; month: string }) {
  const q = useQuery({ queryKey: ["hrms-appraisals", month], queryFn: () => perfRequest<{ rows: AppraisalRow[] }>(`/hrms/appraisals?month=${month}`) });
  const [open, setOpen] = useState<AppraisalRow | null>(null);
  if (q.isLoading) return <Loading />;
  if (q.isError) return <Failed error={q.error} retry={() => void q.refetch()} />;
  return <>
    <div className="hrms-table-wrap"><table className="hrms-table"><thead><tr><th>EMPLOYEE</th><th>SCORECARD</th><th>ATTENDANCE DAYS</th><th>DAILY REPORTS</th><th>SCORE</th><th>STATUS</th><th /></tr></thead>
      <tbody>{(q.data?.rows ?? []).map((r) => <tr key={r.staffId} data-testid={`row-appraisal-${r.staffId}`}><td>{r.name}<small className="hrms-subline">{r.gymName}</small></td><td>{r.roleLabel ?? "Not assigned"}</td><td>{r.attendanceDays}</td><td>{r.dailyReports}</td><td>{r.overallScore !== null ? `${r.overallScore}%` : "—"}</td><td><Badge tone={statusTone(r.status)}>{nice(r.status)}</Badge></td>
        <td><Btn variant="quiet" testId={`button-open-appraisal-${r.staffId}`} onClick={() => setOpen(r)}>Open</Btn></td></tr>)}</tbody></table></div>
    {open && <AppraisalDialog row={open} meta={meta} month={month} onClose={() => setOpen(null)} />}
  </>;
}

function AuditTrail({ entityType, entityId }: { entityType: string; entityId: number }) {
  const q = useQuery({ queryKey: ["hrms-audit", entityType, entityId], queryFn: () => perfRequest<AuditEntry[]>(`/hrms/performance/audit?entityType=${entityType}&entityId=${entityId}`) });
  if (q.isLoading) return <Loading />;
  if (q.isError) return <Failed error={q.error} retry={() => void q.refetch()} />;
  return q.data?.length ? <ul className="hrms-record-list" data-testid="list-audit">{q.data.map((a) => <li key={a.id} className="hrms-record"><div className="hrms-record__date">{new Date(a.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</div><div className="hrms-record__main"><strong>{nice(a.action.split(".").pop())}</strong><p>by {a.actorName}{typeof a.detail.overallScore === "number" ? ` · score ${a.detail.overallScore}%` : ""}{a.detail.managerComment ? ` · ${String(a.detail.managerComment)}` : ""}{a.detail.note ? ` · ${String(a.detail.note)}` : ""}</p></div></li>)}</ul> : <p className="hrms-subline">No history yet.</p>;
}

function AppraisalDialog({ row, meta, month, onClose }: { row: AppraisalRow; meta: PerfMeta; month: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [ach, setAch] = useState<Record<string, string>>(Object.fromEntries(row.results.map((r) => [r.key, r.achieved === null ? "" : String(r.achieved)])));
  const [comment, setComment] = useState(row.managerComment);
  const [err, setErr] = useState("");
  const editable = meta.can.appraisalsManage && Boolean(row.scorecardRole) && row.status !== "finalized";
  const save = useMutation({
    mutationFn: (status: "draft" | "submitted" | "finalized") => put("/hrms/appraisals", {
      staffId: row.staffId, month, managerComment: comment, status,
      achievements: Object.fromEntries(Object.entries(ach).map(([k, v]) => [k, v === "" ? null : Number(v)])),
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["hrms-appraisals"] }); onClose(); },
    onError: (e) => setErr(errorText(e)),
  });
  return <div className="hrms-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <section className="hrms-modal" role="dialog" aria-modal="true" aria-label={`Appraisal for ${row.name}`}>
      <div className="hrms-modal__head"><div><span className="hrms-eyebrow">APPRAISAL · {month}</span><h2>{row.name}</h2></div><button type="button" aria-label="Close dialog" data-testid="button-close-appraisal" onClick={onClose}><X size={18} /></button></div>
      <div className="hrms-form">
        <div className="hrms-locked-note">{row.roleLabel ?? "No scorecard role"} · {row.attendanceDays} attendance days · {row.dailyReports} daily reports{row.systemSalesInr !== null ? ` · recorded sales ${inr(row.systemSalesInr)}` : ""}</div>
        {err && <div className="hrms-alert" role="alert"><CircleAlert size={16} />{err}</div>}
        {!row.scorecardRole ? <p>Assign a scorecard role to this employee in Scorecards before appraising.</p> :
          row.results.length ? <div className="hrms-table-wrap"><table className="hrms-table"><thead><tr><th>MEASURE</th><th>TARGET</th><th>ACHIEVED</th><th>ATTAINMENT</th><th>WEIGHT</th></tr></thead><tbody>{row.results.map((r) => {
            const hidden = r.unit === "inr" && !meta.salaryAccess;
            return <tr key={r.key}><td>{r.label}</td><td>{hidden ? "Hidden" : r.target ?? "Not set"}</td>
              <td>{hidden ? "Hidden" : <input type="number" min={0} aria-label={`${r.label} achieved`} data-testid={`input-achieved-${r.key}`} disabled={!editable} value={ach[r.key] ?? ""} onChange={(e) => setAch((a) => ({ ...a, [r.key]: e.target.value }))} />}</td>
              <td>{r.attainmentPct !== null ? `${r.attainmentPct}%` : "—"}</td><td>{r.weight}</td></tr>;
          })}</tbody></table></div> : <p>This role's scorecard has no measures yet.</p>}
        <label>Manager comment<textarea rows={3} data-testid="input-appraisal-comment" disabled={!editable} value={comment} onChange={(e) => setComment(e.target.value)} /></label>
        {row.appraisalId ? <><h3><History size={15} /> Review history</h3><AuditTrail entityType="appraisal" entityId={row.appraisalId} /></> : null}
        {editable && <div className="hrms-form-actions">
          <Btn variant="quiet" testId="button-save-appraisal-draft" disabled={save.isPending} onClick={() => save.mutate("draft")}>Save draft</Btn>
          <Btn variant="quiet" testId="button-submit-appraisal" disabled={save.isPending} onClick={() => save.mutate("submitted")}>Submit for review</Btn>
          <Btn testId="button-finalize-appraisal" disabled={save.isPending} onClick={() => save.mutate("finalized")}>Finalise</Btn>
        </div>}
      </div>
    </section>
  </div>;
}

// ── Incentives ──────────────────────────────────────────────────────────────
function Incentives({ meta, month }: { meta: PerfMeta; month: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["hrms-incentives", month], queryFn: () => perfRequest<{ rows: IncentiveRow[]; salaryAccess: boolean }>(`/hrms/incentives?month=${month}`) });
  const [err, setErr] = useState("");
  const decide = useMutation({
    mutationFn: ({ staffId, decision, note }: { staffId: number; decision: "approved" | "rejected"; note: string }) => post(`/hrms/incentives/${staffId}/decision`, { month, decision, note }),
    onSuccess: () => { setErr(""); void qc.invalidateQueries({ queryKey: ["hrms-incentives"] }); },
    onError: (e) => setErr(errorText(e)),
  });
  if (q.isLoading) return <Loading />;
  if (q.isError) return <Failed error={q.error} retry={() => void q.refetch()} />;
  return <>
    <p className="hrms-subline">Calculated with the existing Incentives Lab slabs on GST-exclusive sales. Approval records the decision only; payment is handled separately.</p>
    {err && <div className="hrms-alert" role="alert"><CircleAlert size={16} />{err}</div>}
    {q.data?.rows.length ? <div className="hrms-table-wrap"><table className="hrms-table"><thead><tr><th>EMPLOYEE</th><th>SALES</th><th>TARGET</th><th>ACHIEVEMENT</th><th>SLAB</th><th>CALCULATED</th><th>STATUS</th><th /></tr></thead>
      <tbody>{q.data.rows.map((r) => <tr key={r.staffId} data-testid={`row-incentive-${r.staffId}`}><td>{r.name}<small className="hrms-subline">{r.gymName}</small></td><td>{inr(r.salesInr)}</td><td>{inr(r.targetInr)}</td><td>{r.achievementPct !== null ? `${r.achievementPct}%` : "—"}</td><td>{nice(r.slab)}</td><td>{inr(r.calculatedInr)}{r.approvedAmountInr !== null && r.approvedAmountInr !== r.calculatedInr ? <small className="hrms-subline">Approved {inr(r.approvedAmountInr)}</small> : null}</td>
        <td><Badge tone={statusTone(r.status)}>{nice(r.status)}</Badge>{r.decisionNote ? <small className="hrms-subline">{r.decisionNote}</small> : null}</td>
        <td>{meta.can.incentivesApprove && <div className="hrms-leave-actions">
          <Btn testId={`button-approve-incentive-${r.staffId}`} disabled={decide.isPending} onClick={() => decide.mutate({ staffId: r.staffId, decision: "approved", note: "" })}>{r.status === "approved" ? "Re-approve" : "Approve"}</Btn>
          <Btn variant="quiet" testId={`button-reject-incentive-${r.staffId}`} disabled={decide.isPending} onClick={() => { const note = window.prompt("Reason for rejecting?") ?? ""; if (note.trim()) decide.mutate({ staffId: r.staffId, decision: "rejected", note }); }}>Reject</Btn>
        </div>}</td></tr>)}</tbody></table></div>
      : <div className="hrms-empty"><strong>No incentives to review</strong><p>Employees appear here once they have a monthly sales target.</p></div>}
  </>;
}

// ── Self-service: my daily reports and finalised appraisals ─────────────────
export function MyPerformance() {
  const qc = useQueryClient();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const reportsQ = useQuery({ queryKey: ["hrms-daily-mine"], queryFn: () => perfRequest<DailyReport[]>("/hrms/daily-reports/mine") });
  const apprQ = useQuery({ queryKey: ["hrms-appraisals-mine"], queryFn: () => perfRequest<{ id: number; month: string; overallScore: number | null; managerComment: string }[]>("/hrms/appraisals/mine") });
  const [date, setDate] = useState(today);
  const [summary, setSummary] = useState("");
  const [tasks, setTasks] = useState<{ title: string; done: boolean }[]>([]);
  const [taskText, setTaskText] = useState("");
  const [blockers, setBlockers] = useState("");
  const [msg, setMsg] = useState("");
  const submit = useMutation({
    mutationFn: () => post("/hrms/daily-reports/mine", { reportDate: date, summary, tasks, blockers }),
    onSuccess: () => { setMsg("Report submitted."); setSummary(""); setTasks([]); setBlockers(""); void qc.invalidateQueries({ queryKey: ["hrms-daily-mine"] }); },
    onError: (e) => setMsg(errorText(e)),
  });
  return <div className="hrms-self-grid">
    <section className="hrms-panel"><div className="hrms-panel-heading"><div><span className="hrms-eyebrow">DAILY TASK REPORT</span><h3>Submit today's report</h3></div></div>
      <form className="hrms-form" onSubmit={(e) => { e.preventDefault(); submit.mutate(); }}>
        <label>Date<input type="date" max={today} data-testid="input-daily-date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
        <label>What did you work on?<textarea rows={3} data-testid="input-daily-summary" value={summary} onChange={(e) => setSummary(e.target.value)} required minLength={3} /></label>
        <label>Tasks<div className="hrms-search"><input data-testid="input-daily-task" placeholder="Add a task and press Add" value={taskText} onChange={(e) => setTaskText(e.target.value)} /><button type="button" data-testid="button-add-daily-task" onClick={() => { if (taskText.trim()) { setTasks((t) => [...t, { title: taskText.trim(), done: true }]); setTaskText(""); } }}>Add</button></div></label>
        {tasks.length ? <ul>{tasks.map((t, i) => <li key={i}><label><input type="checkbox" checked={t.done} onChange={(e) => setTasks((list) => list.map((x, j) => j === i ? { ...x, done: e.target.checked } : x))} /> {t.title}</label> <button type="button" aria-label="Remove task" onClick={() => setTasks((list) => list.filter((_, j) => j !== i))}><X size={13} /></button></li>)}</ul> : null}
        <label>Blockers (optional)<textarea rows={2} data-testid="input-daily-blockers" value={blockers} onChange={(e) => setBlockers(e.target.value)} /></label>
        {msg && <div className="hrms-locked-note" role="status">{msg}</div>}
        <div className="hrms-form-actions"><Btn type="submit" testId="button-submit-daily" disabled={submit.isPending}>{submit.isPending ? "Submitting…" : "Submit report"}</Btn></div>
      </form>
    </section>
    <section className="hrms-panel"><div className="hrms-panel-heading"><div><span className="hrms-eyebrow">YOUR HISTORY</span><h3>Recent reports & appraisals</h3></div></div>
      {reportsQ.isLoading ? <Loading /> : reportsQ.isError ? <Failed error={reportsQ.error} retry={() => void reportsQ.refetch()} /> : reportsQ.data?.length ? <div className="hrms-record-list">{reportsQ.data.slice(0, 10).map((r) => <article key={r.id} className="hrms-record" data-testid={`row-my-daily-${r.id}`}><div className="hrms-record__date">{r.reportDate}</div><div className="hrms-record__main"><p>{r.summary}</p>{r.reviewNote ? <p><b>Note:</b> {r.reviewNote}</p> : null}</div><Badge tone={statusTone(r.status)}>{nice(r.status)}</Badge></article>)}</div> : <p className="hrms-subline">No reports submitted yet.</p>}
      {apprQ.data?.length ? <><h3>Finalised appraisals</h3><div className="hrms-record-list">{apprQ.data.map((a) => <article key={a.id} className="hrms-record"><div className="hrms-record__date">{a.month}</div><div className="hrms-record__main"><strong>{a.overallScore !== null ? `${a.overallScore}%` : "No score"}</strong><p>{a.managerComment}</p></div></article>)}</div></> : null}
    </section>
  </div>;
}
