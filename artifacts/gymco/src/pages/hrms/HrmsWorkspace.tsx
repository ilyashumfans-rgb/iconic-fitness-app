import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  Activity, ArrowDownRight, Award, ArrowUpRight, BadgeCheck, BriefcaseBusiness, CalendarDays,
  Check, CheckCircle2, ChevronDown, CircleAlert, Clock3, FileText, Fingerprint,
  HeartHandshake, LayoutDashboard, ListFilter, LockKeyhole, Plus, Search, Send,
  ShieldCheck, Sparkles, Users, X,
} from "lucide-react";
import {
  getGetHrmsDashboardQueryKey, getGetHrmsSelfQueryKey,
  getListHrmsOnboardingStaffQueryKey,
  getListHrmsAttendanceQueryKey, getListHrmsCandidatesQueryKey,
  getListHrmsEmployeesQueryKey, getListHrmsLeavesQueryKey,
  getListHrmsRecordsQueryKey, getListHrmsSelfServiceRequestsQueryKey,
  useCreateHrmsCandidate, useCreateHrmsRecord, useCreateHrmsSelfServiceRequest,
  useDecideHrmsCandidateStage, useGetHrmsDashboard, useGetHrmsSelf,
  useListHrmsOnboardingStaff, useOnboardHrmsCandidate,
  useListHrmsAttendance, useListHrmsCandidates, useListHrmsEmployees,
  useListHrmsLeaves, useListHrmsRecords, useListHrmsSelfServiceRequests,
  useReleaseHrmsCandidateOffer, useReviewHrmsLeave, useUpdateHrmsEmployeeProfile,
  useUpdateHrmsRecord,
} from "@workspace/api-client-react";
import type {
  HrmsCandidate, HrmsEmployee, HrmsRecord, HrmsRecordInputModule,
} from "@workspace/api-client-react";
import "./hrms.css";
import PerformanceArea, { MyPerformance } from "./PerformanceArea";

type Area = "overview" | "employees" | "hiring" | "operations" | "performance" | "attendance" | "leave";
const modules: { id: HrmsRecordInputModule; title: string; icon: typeof BriefcaseBusiness; permission: string }[] = [
  { id: "onboarding", title: "Onboarding", icon: BadgeCheck, permission: "onboarding" },
  { id: "shifts", title: "Shifts", icon: CalendarDays, permission: "shifts" },
  { id: "payroll", title: "Payroll", icon: FileText, permission: "payroll" },
  { id: "salary", title: "Salary & incentives", icon: LockKeyhole, permission: "salary" },
  { id: "performance", title: "Performance", icon: Activity, permission: "performance" },
  { id: "probation", title: "Probation", icon: Clock3, permission: "probation" },
  { id: "training", title: "Training", icon: Sparkles, permission: "training" },
  { id: "grievance", title: "Grievances", icon: HeartHandshake, permission: "grievance" },
  { id: "exit", title: "Exits", icon: ArrowDownRight, permission: "exit" },
];
const nice = (value?: string | null) => value ? value.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "—";
const dateOnly = (value?: string | null) => value && /^\d{4}-\d{2}-\d{2}(?:T00:00:00(?:\.000)?Z)?$/.test(value) ? value.slice(0, 10) : value;
const dateLabel = (value?: string | null) => value ? new Date(dateOnly(value) === value ? `${value}T12:00:00+05:30` : value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "Not set";
const dateInput = (value?: string | null) => dateOnly(value)?.slice(0, 10) ?? "";
const errorText = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Please try again.";

function Button({ children, onClick, disabled, variant = "primary", testId, type = "button" }: {
  children: React.ReactNode; onClick?: () => void; disabled?: boolean; variant?: "primary" | "quiet" | "danger"; testId: string; type?: "button" | "submit";
}) {
  return <button type={type} data-testid={testId} onClick={onClick} disabled={disabled} className={`hrms-button hrms-button--${variant}`}>{children}</button>;
}
function Skeleton({ rows = 3 }: { rows?: number }) {
  return <div role="status" aria-label="Loading HR workspace" className="hrms-skeletons">{Array.from({ length: rows }, (_, i) => <div key={i} className="hrms-skeleton" />)}</div>;
}
function Empty({ title, detail, icon: Icon = FileText }: { title: string; detail: string; icon?: typeof FileText }) {
  return <div className="hrms-empty"><span><Icon size={19} /></span><strong>{title}</strong><p>{detail}</p></div>;
}
function Badge({ children, tone = "neutral" }: { children: React.ReactNode; tone?: string }) {
  return <span className={`hrms-badge hrms-badge--${tone}`} data-testid="status-badge">{children}</span>;
}
function Metric({ label, value, detail, icon: Icon, trend }: { label: string; value: number; detail: string; icon: typeof Users; trend?: boolean }) {
  return <article className="hrms-metric" data-testid={`metric-${label.toLowerCase().replaceAll(" ", "-")}`}>
    <div className="hrms-metric__top"><span>{label}</span><i><Icon size={17} /></i></div>
    <div className="hrms-metric__value">{value.toLocaleString()}</div>
    <div className="hrms-metric__detail">{trend ? <ArrowUpRight size={14} /> : null}{detail}</div>
  </article>;
}
function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="hrms-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <section className="hrms-modal" role="dialog" aria-modal="true" aria-label={title}>
      <div className="hrms-modal__head"><div><span className="hrms-eyebrow">ICONIC PEOPLE</span><h2>{title}</h2></div><button type="button" data-testid="button-close-dialog" aria-label="Close dialog" onClick={onClose}><X size={18} /></button></div>
      {children}
    </section>
  </div>;
}

export default function HrmsWorkspace() {
  const [path] = useLocation();
  const selfService = path.startsWith("/staff/my-hr");
  const queryClient = useQueryClient();
  const dashboardQ = useGetHrmsDashboard({ query: { enabled: !selfService, queryKey: getGetHrmsDashboardQueryKey() } });
  const dashboard = dashboardQ.data;
  const selfQ = useGetHrmsSelf({ query: { enabled: selfService, queryKey: getGetHrmsSelfQueryKey() } });
  const requestsQ = useListHrmsSelfServiceRequests({ query: { enabled: selfService, queryKey: getListHrmsSelfServiceRequestsQueryKey() } });
  const [area, setArea] = useState<Area>("overview");
  const [module, setModule] = useState<HrmsRecordInputModule>("onboarding");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [toast, setToast] = useState("");
  const [employee, setEmployee] = useState<HrmsEmployee | null>(null);
  const [recordDialog, setRecordDialog] = useState(false);
  const [candidateDialog, setCandidateDialog] = useState(false);
  const [offeringCandidate, setOfferingCandidate] = useState<HrmsCandidate | null>(null);
  const [onboardingCandidate, setOnboardingCandidate] = useState<HrmsCandidate | null>(null);
  const [requestDialog, setRequestDialog] = useState(false);
  const [editingRecord, setEditingRecord] = useState<HrmsRecord | null>(null);
  const [error, setError] = useState("");
  const employeeSave = useUpdateHrmsEmployeeProfile();
  const candidateCreate = useCreateHrmsCandidate();
  const candidateDecision = useDecideHrmsCandidateStage();
  const offerRelease = useReleaseHrmsCandidateOffer();
  const onboardCandidate = useOnboardHrmsCandidate();
  const recordCreate = useCreateHrmsRecord();
  const recordUpdate = useUpdateHrmsRecord();
  const leaveReview = useReviewHrmsLeave();
  const selfRequest = useCreateHrmsSelfServiceRequest();

  const permissions = dashboard?.permissions ?? [];
  const isAdmin = permissions.includes("admin");
  const has = (key: string) => {
    if (isAdmin) return true;
    const legacyKeyMap: Record<string, string> = {
      "hiring.view": "hr.recruitment.view",
      "candidates.view": "hr.recruitment.view",
      "hiring.manage": "hr.recruitment.manage",
      "candidates.manage": "hr.recruitment.manage",
      "leaves.review": "hr.leave.manage",
      "leave.review": "hr.leave.manage",
    };
    const exact = key.startsWith("hr.") ? key : legacyKeyMap[key] ?? `hr.${key}`;
    if (permissions.includes(exact) || permissions.includes(key) || permissions.includes(`hrms.${key}`) || permissions.includes("*")) return true;
    if (key === "hiring.approve" || key === "candidates.approve") {
      return ["hr.recruitment.screen", "hr.recruitment.department", "hr.recruitment.coo", "hr.recruitment.md"].some((permission) => permissions.includes(permission));
    }
    if (key === "budget.approve" || key === "cfo_budget.approve") return permissions.includes("hr.recruitment.budget");
    if (key === "records.view") return modules.some((item) => permissions.includes(`hr.${item.permission}.view`));
    if (key === "records.manage") return modules.some((item) => permissions.includes(`hr.${item.permission}.manage`));
    return false;
  };
  const canReadEmployees = has("employees.view") || has("employee.view") || has("employees.manage") || has("employee.manage");
  const canEditEmployees = has("employees.manage") || has("employee.manage") || has("employee.profile.manage");
  const canHiring = has("candidates.view") || has("hiring.view") || has("candidates.manage") || has("hiring.manage");
  const canLeave = has("leaves.review") || has("leave.review") || has("leave.manage");
  const canAttendance = has("attendance.view") || has("attendance.manage");
  const canPerformance = ["scorecards.view", "scorecards.manage", "daily_reports.review", "targets.manage", "appraisals.view", "appraisals.manage", "incentives.view", "incentives.approve", "executive.view"].some((key) => has(key));
  const canModule = (id: string) => (id === "salary" && Boolean(dashboard?.salaryAccess || has("salary.manage"))) || has(`${id}.view`) || has(`${id}.manage`) || has("records.view") || has("records.manage");
  const canManageSalary = has("salary.manage");
  const canOffer = Boolean(dashboard?.salaryAccess && canManageSalary && has("offers.manage"));
  const onboardingStaffQ = useListHrmsOnboardingStaff(onboardingCandidate?.id ?? 0, {
    query: {
      enabled: Boolean(onboardingCandidate && has("onboarding.manage")),
      queryKey: getListHrmsOnboardingStaffQueryKey(onboardingCandidate?.id ?? 0),
    },
  });
  useEffect(() => {
    const firstAllowed = modules.find((item) => canModule(item.id));
    if (firstAllowed && !canModule(module)) setModule(firstAllowed.id);
  }, [dashboard, module]);

  const employeeQ = useListHrmsEmployees({ query: { enabled: !selfService && !!dashboard && area === "employees" && canReadEmployees, queryKey: getListHrmsEmployeesQueryKey() } });
  const candidateQ = useListHrmsCandidates({ query: { enabled: !selfService && !!dashboard && area === "hiring" && canHiring, queryKey: getListHrmsCandidatesQueryKey() } });
  const leavesQ = useListHrmsLeaves({ query: { enabled: !selfService && !!dashboard && area === "leave" && canLeave, queryKey: getListHrmsLeavesQueryKey() } });
  const attendanceQ = useListHrmsAttendance({}, { query: { enabled: !selfService && !!dashboard && area === "attendance" && canAttendance, queryKey: getListHrmsAttendanceQueryKey({}) } });
  const recordQ = useListHrmsRecords({ module }, { query: { enabled: !selfService && area === "operations" && canModule(module) && (module !== "salary" || Boolean(dashboard?.salaryAccess)), queryKey: getListHrmsRecordsQueryKey({ module }) } });
  const invalidate = (keys: readonly (readonly unknown[])[]) => {
    keys.forEach((queryKey) => { void queryClient.invalidateQueries({ queryKey }); });
    setToast("Saved. The workspace is up to date.");
    window.setTimeout(() => setToast(""), 3200);
  };
  const employees = employeeQ.data ?? [];
  const filteredEmployees = useMemo(() => employees.filter((item) => {
    const searchText = `${item.name} ${item.email} ${item.department} ${item.designation} ${item.gymName ?? ""}`.toLowerCase();
    return searchText.includes(query.toLowerCase()) && (statusFilter === "all" || (statusFilter === "active" ? item.isActive : !item.isActive));
  }), [employees, query, statusFilter]);
  const candidates = candidateQ.data ?? [];
  const filteredCandidates = candidates.filter((c) => `${c.name} ${c.position} ${c.email}`.toLowerCase().includes(query.toLowerCase()));
  const records = recordQ.data ?? [];
  const filteredRecords = records.filter((r) => `${r.title} ${r.employeeName} ${r.description} ${r.status}`.toLowerCase().includes(query.toLowerCase()));

  const alertError = (reason: unknown) => setError(errorText(reason));
  const saveEmployee = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!employee) return;
    const fd = new FormData(event.currentTarget);
    const value = (key: string) => String(fd.get(key) ?? "");
    employeeSave.mutate({ staffId: employee.staffId, data: {
      department: value("department"), designation: value("designation"), employmentType: value("employmentType") as "full_time" | "part_time" | "contract" | "intern",
      dateOfBirth: value("dateOfBirth") || null, address: value("address"), emergencyContactName: value("emergencyContactName"), emergencyContactPhone: value("emergencyContactPhone"),
      joiningDate: value("joiningDate") || null, probationEndDate: value("probationEndDate") || null, notes: value("notes"),
    } }, { onSuccess: () => { setEmployee(null); invalidate([getListHrmsEmployeesQueryKey()]); }, onError: alertError });
  };
  const makeCandidate = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    candidateCreate.mutate({ data: { name: String(fd.get("name")), email: String(fd.get("email")), phone: String(fd.get("phone")), position: String(fd.get("position")), source: String(fd.get("source")), expectedSalary: canManageSalary && fd.get("expectedSalary") ? Number(fd.get("expectedSalary")) : null, branchId: Number(fd.get("branchId")) || null } }, {
      onSuccess: () => { setCandidateDialog(false); invalidate([getListHrmsCandidatesQueryKey(), getGetHrmsDashboardQueryKey()]); }, onError: alertError,
    });
  };
  const makeRecord = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const data = { title: String(fd.get("title")), description: String(fd.get("description")), status: String(fd.get("status")), entryDate: String(fd.get("entryDate")) || null, amount: canManageSalary && (module === "salary" || module === "payroll") && fd.get("amount") ? Number(fd.get("amount")) : null, metadata: {} };
    const onSuccess = () => { setRecordDialog(false); setEditingRecord(null); invalidate([getListHrmsRecordsQueryKey({ module }), getGetHrmsDashboardQueryKey()]); };
    if (editingRecord) recordUpdate.mutate({ recordId: editingRecord.id, data }, { onSuccess, onError: alertError });
    else recordCreate.mutate({ data: { ...data, module, employeeId: Number(fd.get("employeeId")) } }, { onSuccess, onError: alertError });
  };
  const makeRequest = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    selfRequest.mutate({ data: { title: String(fd.get("title")), description: String(fd.get("description")) } }, {
      onSuccess: () => { setRequestDialog(false); invalidate([getListHrmsSelfServiceRequestsQueryKey()]); }, onError: alertError,
    });
  };
  const reviewLeave = (id: number, status: "approved" | "rejected") => {
    leaveReview.mutate({ leaveId: id, data: { status } }, { onSuccess: () => invalidate([getListHrmsLeavesQueryKey(), getGetHrmsDashboardQueryKey()]), onError: alertError });
  };
  const decideCandidate = (candidate: HrmsCandidate, stage: "hr_screening" | "department" | "coo" | "md" | "cfo_budget", decision: "approved" | "selected" | "rejected", scheduledAt: string | null = null, note = "") => {
    candidateDecision.mutate({ candidateId: candidate.id, data: { stage, decision, note, scheduledAt } }, { onSuccess: () => invalidate([getListHrmsCandidatesQueryKey(), getGetHrmsDashboardQueryKey()]), onError: alertError });
  };
  const releaseOffer = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!offeringCandidate || !dashboard?.salaryAccess) return;
    const amount = Number(new FormData(event.currentTarget).get("offeredSalary"));
    if (!Number.isFinite(amount) || amount < 1) return;
    offerRelease.mutate({ candidateId: offeringCandidate.id, data: { offeredSalary: amount } }, { onSuccess: () => { setOfferingCandidate(null); invalidate([getListHrmsCandidatesQueryKey()]); }, onError: alertError });
  };
  const startOnboarding = (staffId: number) => {
    if (!onboardingCandidate) return;
    onboardCandidate.mutate({ candidateId: onboardingCandidate.id, data: { staffId } }, {
      onSuccess: () => {
        setOnboardingCandidate(null);
        invalidate([
          getListHrmsCandidatesQueryKey(),
          getListHrmsRecordsQueryKey({ module: "onboarding" }),
          getGetHrmsDashboardQueryKey(),
        ]);
      },
      onError: alertError,
    });
  };

  if (dashboardQ.isLoading || (selfService && selfQ.isLoading)) return <main className="hrms-shell"><Skeleton rows={5} /></main>;
  if (dashboardQ.isError) return <main className="hrms-shell"><div className="hrms-error"><CircleAlert /><h2>We couldn’t load people operations</h2><p>{errorText(dashboardQ.error)}</p><Button testId="button-retry-dashboard" onClick={() => void dashboardQ.refetch()}>Try again</Button></div></main>;
  if (selfService && selfQ.isError) return <main className="hrms-shell"><div className="hrms-error"><CircleAlert /><h2>Your HR profile isn’t available</h2><p>{errorText(selfQ.error)}</p><Button testId="button-retry-self" onClick={() => void selfQ.refetch()}>Try again</Button></div></main>;

  const navItems = [
    { id: "overview", label: "Overview", icon: LayoutDashboard, permission: true },
    { id: "employees", label: "People", icon: Users, permission: canReadEmployees },
    { id: "hiring", label: "Hiring", icon: BriefcaseBusiness, permission: canHiring },
    { id: "operations", label: "Workforce", icon: Activity, permission: modules.some((m) => canModule(m.id)) },
    { id: "performance", label: "Performance", icon: Award, permission: canPerformance },
    { id: "leave", label: "Leave desk", icon: CalendarDays, permission: canLeave },
    { id: "attendance", label: "Attendance", icon: Fingerprint, permission: canAttendance },
  ] as const;
  const nav = navItems.filter((item) => item.permission);

  return <main className="hrms-shell">
    <header className="hrms-topbar">
      <div className="hrms-brand-mark" aria-hidden="true">IF</div>
      <div className="hrms-brand"><b>Iconic Fitness</b><span>PEOPLE OPERATIONS</span></div>
      <span className="hrms-topbar__divider" />
      <span className="hrms-product">{selfService ? "My HR" : "Iconic People"}</span>
      <div className="hrms-topbar__right"><span className="hrms-live-dot" /> Connected to CRM <span className="hrms-topbar__date">{new Date().toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}</span></div>
    </header>
    {selfService ? <SelfServicePage employee={selfQ.data} requests={requestsQ.data ?? []} requestsLoading={requestsQ.isLoading} requestsError={requestsQ.isError ? errorText(requestsQ.error) : ""} onRetryRequests={() => void requestsQ.refetch()} onCreate={() => setRequestDialog(true)} />
      : <div className="hrms-layout">
        <aside className="hrms-sidebar">
          <div className="hrms-sidebar__caption">WORKSPACE</div>
          <nav aria-label="People operations">
            {nav.map(({ id, label, icon: Icon }) => <button type="button" key={id} data-testid={`nav-${id}`} className={`hrms-nav-item ${area === id ? "is-active" : ""}`} onClick={() => { setArea(id); setQuery(""); }}>
              <Icon size={17} /><span>{label}</span>{id === "leave" && dashboard?.pendingLeaves ? <i>{dashboard.pendingLeaves}</i> : null}
            </button>)}
          </nav>
          <div className="hrms-sidebar__bottom"><ShieldCheck size={16} /><span>Access follows your CRM role and branch scope.</span></div>
        </aside>
        <section className="hrms-content">
          <div className="hrms-page-head">
            <div><div className="hrms-eyebrow">ICONIC PEOPLE / {area.toUpperCase()}</div><h1>{area === "overview" ? "People, in good shape." : area === "employees" ? "Employee directory" : area === "hiring" ? "Hiring approvals" : area === "operations" ? "Workforce operations" : area === "performance" ? "Performance management" : area === "leave" ? "Leave desk" : "Attendance log"}</h1>
              <p>{area === "overview" ? "A clear view of the people behind every Iconic Fitness club." : "One connected workspace for the team that keeps Iconic moving."}</p></div>
            {area === "hiring" && canHiring && (has("hiring.manage") || has("candidates.manage")) ? <Button testId="button-add-candidate" onClick={() => setCandidateDialog(true)}><Plus size={16} /> Add candidate</Button> : null}
            {area === "operations" && canModule(module) && (has(`${module}.manage`) || has("records.manage")) ? <Button testId="button-add-record" onClick={() => { setEditingRecord(null); setRecordDialog(true); }}><Plus size={16} /> New {nice(module).toLowerCase()} record</Button> : null}
          </div>
          {error && <div className="hrms-alert" role="alert"><CircleAlert size={16} />{error}<button type="button" data-testid="button-dismiss-error" aria-label="Dismiss error" onClick={() => setError("")}><X size={15} /></button></div>}
          {toast && <div className="hrms-toast" role="status"><CheckCircle2 size={16} />{toast}</div>}
          {area === "overview" && <Overview dashboard={dashboard} onNavigate={setArea} canLeave={canLeave} canHiring={canHiring} />}
          {area === "employees" && <section className="hrms-panel">
            <div className="hrms-toolbar"><div className="hrms-search"><Search size={16} /><input aria-label="Search employees" data-testid="input-employee-search" placeholder="Search name, role, branch…" value={query} onChange={(e) => setQuery(e.target.value)} /></div><div className="hrms-filter"><ListFilter size={15} /><select aria-label="Filter employee status" data-testid="select-employee-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="all">All people</option><option value="active">Active</option><option value="inactive">Inactive</option></select><ChevronDown size={13} /></div><span className="hrms-result-count">{filteredEmployees.length} people</span></div>
            {employeeQ.isLoading ? <Skeleton /> : employeeQ.isError ? <ErrorInline text={errorText(employeeQ.error)} retry={() => void employeeQ.refetch()} testId="button-retry-employees" /> : !canReadEmployees ? <Empty title="Directory access is limited" detail="Your CRM role doesn’t include access to the employee directory." icon={LockKeyhole} /> : filteredEmployees.length ? <div className="hrms-table-wrap"><table className="hrms-table"><thead><tr><th>EMPLOYEE</th><th>ROLE</th><th>BRANCH</th><th>TYPE</th><th>STATUS</th><th /></tr></thead><tbody>{filteredEmployees.map((person) => <tr key={person.staffId} data-testid={`row-employee-${person.staffId}`}><td><div className="hrms-person"><Avatar name={person.name} /><div><strong data-testid={`text-employee-name-${person.staffId}`}>{person.name}</strong><small>{person.email}</small></div></div></td><td>{person.designation || "Role not set"}<small className="hrms-subline">{person.department || "Unassigned department"}</small></td><td>{person.gymName || "Corporate"}</td><td>{nice(person.employmentType)}</td><td><Badge tone={person.isActive ? "green" : "neutral"}>{person.isActive ? "Active" : "Inactive"}</Badge></td><td>{canEditEmployees && <Button testId={`button-edit-employee-${person.staffId}`} variant="quiet" onClick={() => setEmployee(person)}>Edit profile</Button>}</td></tr>)}</tbody></table></div> : <Empty title={query ? "No people match this search" : "No employees to show"} detail="Try adjusting your search or status filter." icon={Users} />}
          </section>}
           {area === "hiring" && <section className="hrms-panel">
            <div className="hrms-toolbar"><div className="hrms-search"><Search size={16} /><input aria-label="Search candidates" data-testid="input-candidate-search" placeholder="Search candidate or position…" value={query} onChange={(e) => setQuery(e.target.value)} /></div><span className="hrms-result-count">{filteredCandidates.length} candidates</span></div>
             {candidateQ.isLoading ? <Skeleton /> : candidateQ.isError ? <ErrorInline text={errorText(candidateQ.error)} retry={() => void candidateQ.refetch()} testId="button-retry-candidates" /> : !canHiring ? <Empty title="Hiring access is limited" detail="Your CRM role doesn’t include hiring approvals." icon={LockKeyhole} /> : filteredCandidates.length ? <div className="hrms-candidate-list">{filteredCandidates.map((candidate) => <CandidateCard key={candidate.id} candidate={candidate} salaryAccess={Boolean(dashboard?.salaryAccess)} canDecideStage={(stage) => has(`recruitment.${stage === "hr_screening" ? "screen" : stage}`)} canBudget={has("recruitment.budget") && Boolean(dashboard?.salaryAccess)} canOffer={Boolean(canOffer)} canOnboard={has("onboarding.manage")} deciding={candidateDecision.isPending || offerRelease.isPending || onboardCandidate.isPending} onDecision={(stage, decision, time, note) => decideCandidate(candidate, stage, decision, time, note)} onOffer={() => setOfferingCandidate(candidate)} onOnboard={() => setOnboardingCandidate(candidate)} />)}</div> : <Empty title="Hiring pipeline is clear" detail="New candidates will appear here as they enter the approval process." icon={BriefcaseBusiness} />}
          </section>}
          {area === "operations" && <section className="hrms-panel">
            <div className="hrms-module-tabs" role="tablist" aria-label="Workforce modules">{modules.filter((m) => canModule(m.id) || (m.id === "salary" && dashboard?.salaryAccess)).map(({ id, title, icon: Icon }) => <button key={id} type="button" role="tab" aria-selected={module === id} data-testid={`tab-module-${id}`} className={module === id ? "is-selected" : ""} onClick={() => { setModule(id); setQuery(""); }}><Icon size={15} />{title}</button>)}</div>
            {module === "salary" && !dashboard?.salaryAccess ? <Empty title="Salary details are restricted" detail="Salary and incentive information is hidden for your account." icon={LockKeyhole} /> : !canModule(module) ? <Empty title={`${nice(module)} access is limited`} detail="Your CRM role doesn’t include this workforce module." icon={LockKeyhole} /> : <>
              <div className="hrms-toolbar"><div className="hrms-search"><Search size={16} /><input aria-label={`Search ${module} records`} data-testid="input-record-search" placeholder="Search records…" value={query} onChange={(e) => setQuery(e.target.value)} /></div><span className="hrms-result-count">{filteredRecords.length} records</span></div>
              {recordQ.isLoading ? <Skeleton /> : recordQ.isError ? <ErrorInline text={errorText(recordQ.error)} retry={() => void recordQ.refetch()} testId="button-retry-records" /> : filteredRecords.length ? <div className="hrms-record-list">{filteredRecords.map((record) => <RecordRow key={record.id} record={record} salaryAccess={Boolean(dashboard?.salaryAccess)} onEdit={() => { setEditingRecord(record); setRecordDialog(true); }} canEdit={has(`${module}.manage`) || has("records.manage")} />)}</div> : <Empty title={`No ${nice(module).toLowerCase()} records yet`} detail="Create a record to keep this part of the employee journey moving." icon={FileText} />}
            </>}
          </section>}
          {area === "performance" && <PerformanceArea />}
          {area === "leave" && <LeaveDesk query={leavesQ.data?.requests ?? []} loading={leavesQ.isLoading} error={leavesQ.isError ? errorText(leavesQ.error) : ""} retry={() => void leavesQ.refetch()} canReview={canLeave} reviewPending={leaveReview.isPending} onReview={reviewLeave} />}
          {area === "attendance" && <AttendanceDesk events={attendanceQ.data ?? []} loading={attendanceQ.isLoading} error={attendanceQ.isError ? errorText(attendanceQ.error) : ""} retry={() => void attendanceQ.refetch()} canView={canAttendance} />}
        </section>
      </div>}
    {employee && <Modal title={`Edit ${employee.name}`} onClose={() => setEmployee(null)}><form className="hrms-form" onSubmit={saveEmployee}>
      <div className="hrms-locked-note"><LockKeyhole size={15} /> Linked staff account · Employee code and branch assignment are managed in CRM.</div>
       <div className="hrms-form-grid"><Field label="Department" name="department" defaultValue={employee.department} required /><Field label="Designation" name="designation" defaultValue={employee.designation} required /><label>Employment type<select name="employmentType" defaultValue={employee.employmentType || "full_time"} data-testid="select-employment-type"><option value="full_time">Full time</option><option value="part_time">Part time</option><option value="contract">Contract</option><option value="intern">Intern</option></select></label><Field label="Date of birth" name="dateOfBirth" type="date" defaultValue={dateInput(employee.dateOfBirth)} /><Field label="Joining date" name="joiningDate" type="date" defaultValue={dateInput(employee.joiningDate)} /><Field label="Probation end" name="probationEndDate" type="date" defaultValue={dateInput(employee.probationEndDate)} /><Field label="Emergency contact" name="emergencyContactName" defaultValue={employee.emergencyContactName} /><Field label="Emergency phone" name="emergencyContactPhone" defaultValue={employee.emergencyContactPhone} /></div>
      <label>Address<textarea name="address" defaultValue={employee.address} rows={2} data-testid="input-employee-address" /></label><label>HR notes<textarea name="notes" defaultValue={employee.notes} rows={3} data-testid="input-employee-notes" /></label>
      <div className="hrms-form-actions"><Button variant="quiet" testId="button-cancel-employee" onClick={() => setEmployee(null)}>Cancel</Button><Button type="submit" testId="button-save-employee" disabled={employeeSave.isPending}>{employeeSave.isPending ? "Saving…" : "Save profile"}</Button></div>
    </form></Modal>}
        {candidateDialog && <Modal title="Add candidate" onClose={() => setCandidateDialog(false)}><form className="hrms-form" onSubmit={makeCandidate}>
      <div className="hrms-locked-note"><ShieldCheck size={15} /> Candidates enter at HR screening. All approvals and the final MD selection are mandatory.</div>
      <div className="hrms-form-grid"><Field label="Full name" name="name" required /><Field label="Email" name="email" type="email" /><Field label="Phone" name="phone" required /><Field label="Position" name="position" required /><Field label="Source" name="source" placeholder="Referral, careers page…" /></div>
       {dashboard?.branches?.length ? <label>Hiring branch<select name="branchId" required data-testid="select-candidate-branch" defaultValue={dashboard.branches.length === 1 ? String(dashboard.branches[0].id) : ""}><option value="" disabled>Select branch</option>{dashboard.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label> : <div role="alert" className="hrms-inline-error">Assign a branch before adding a candidate.</div>}
       {canManageSalary && <Field label="Expected salary" name="expectedSalary" type="number" min="0" />}
       <div className="hrms-form-actions"><Button variant="quiet" testId="button-cancel-candidate" onClick={() => setCandidateDialog(false)}>Cancel</Button><Button type="submit" testId="button-save-candidate" disabled={candidateCreate.isPending || !dashboard?.branches.length}>{candidateCreate.isPending ? "Adding…" : "Add to screening"}</Button></div>
    </form></Modal>}
    {recordDialog && <Modal title={`${editingRecord ? "Edit" : "New"} ${nice(module).toLowerCase()} record`} onClose={() => setRecordDialog(false)}><form className="hrms-form" onSubmit={makeRecord}>
       <div className="hrms-form-grid">{!editingRecord && <label>Employee<select name="employeeId" required data-testid="select-record-employee"><option value="">Select linked staff account</option>{employees.map((p) => <option key={p.staffId} value={p.staffId}>{p.name} · {p.gymName || "Corporate"}</option>)}</select></label>}<Field label="Title" name="title" defaultValue={editingRecord?.title} required /><Field label="Date" name="entryDate" type="date" defaultValue={dateInput(editingRecord?.entryDate)} /><label>Status<select name="status" defaultValue={editingRecord?.status || "pending"} data-testid="select-record-status"><option value="pending">Pending</option><option value="in_progress">In progress</option><option value="approved">Approved</option><option value="completed">Completed</option><option value="closed">Closed</option></select></label></div>
       {canManageSalary && (module === "salary" || module === "payroll") && <Field label="Amount" name="amount" type="number" min="0" defaultValue={editingRecord?.amount ?? ""} />}
      <label>Description<textarea name="description" rows={4} defaultValue={editingRecord?.description ?? ""} data-testid="input-record-description" /></label>
      <div className="hrms-form-actions"><Button variant="quiet" testId="button-cancel-record" onClick={() => setRecordDialog(false)}>Cancel</Button><Button type="submit" testId="button-save-record" disabled={recordCreate.isPending || recordUpdate.isPending}>{recordCreate.isPending || recordUpdate.isPending ? "Saving…" : "Save record"}</Button></div>
    </form></Modal>}
    {requestDialog && <Modal title="Send an HR request" onClose={() => setRequestDialog(false)}><form className="hrms-form" onSubmit={makeRequest}><Field label="Request title" name="title" required /><label>What do you need help with?<textarea name="description" rows={5} required minLength={2} data-testid="input-request-description" /></label><div className="hrms-form-actions"><Button variant="quiet" testId="button-cancel-request" onClick={() => setRequestDialog(false)}>Cancel</Button><Button type="submit" testId="button-submit-request" disabled={selfRequest.isPending}><Send size={15} />{selfRequest.isPending ? "Sending…" : "Submit request"}</Button></div></form></Modal>}
     {offeringCandidate && canOffer && <Modal title={`Release offer · ${offeringCandidate.name}`} onClose={() => setOfferingCandidate(null)}><form className="hrms-form" onSubmit={releaseOffer}><div className="hrms-locked-note"><BadgeCheck size={15} /> MD selection and CFO budget approval are complete. This offer can now be released.</div><Field label="Approved offer amount" name="offeredSalary" type="number" min="1" required /><div className="hrms-form-actions"><Button variant="quiet" testId="button-cancel-release-offer" onClick={() => setOfferingCandidate(null)}>Cancel</Button><Button type="submit" testId="button-submit-release-offer" disabled={offerRelease.isPending}>{offerRelease.isPending ? "Releasing…" : "Release offer"}</Button></div></form></Modal>}
     {onboardingCandidate && <Modal title={`Start onboarding · ${onboardingCandidate.name}`} onClose={() => setOnboardingCandidate(null)}>
       <div className="hrms-form">
         <div className="hrms-locked-note"><ShieldCheck size={15} /> Link this hire to an existing staff login. New accounts are created in Staff Management, not here.</div>
         {onboardingStaffQ.isLoading ? <Skeleton rows={2} /> : onboardingStaffQ.isError ? <ErrorInline text={errorText(onboardingStaffQ.error)} retry={() => void onboardingStaffQ.refetch()} testId="button-retry-onboarding-matches" /> : onboardingStaffQ.data?.length ? <div className="hrms-onboarding-matches">{onboardingStaffQ.data.map((staff) => <div className="hrms-record" key={staff.staffId} data-testid={`row-onboarding-match-${staff.staffId}`}><div className="hrms-record__main"><strong>{staff.name}</strong><small>{staff.email} · {staff.gymId ? `Branch ${staff.gymId}` : "Corporate"}</small></div><Button testId={`button-link-onboarding-${staff.staffId}`} disabled={onboardCandidate.isPending} onClick={() => startOnboarding(staff.staffId)}>Link existing account</Button></div>)}</div> : <Empty title="No matching account found" detail="Create or verify the staff login in Staff Management, then return here. The candidate will not be used to create a duplicate account." icon={Users} />}
         <div className="hrms-form-actions"><Button variant="quiet" testId="button-close-onboarding" onClick={() => setOnboardingCandidate(null)}>Close</Button></div>
       </div>
     </Modal>}
  </main>;
}

function Field({ label, name, defaultValue, type = "text", required = false, placeholder, min }: { label: string; name: string; defaultValue?: string | number | null; type?: string; required?: boolean; placeholder?: string; min?: string }) {
  return <label>{label}<input name={name} type={type} defaultValue={defaultValue ?? ""} required={required} placeholder={placeholder} min={min} data-testid={`input-${name}`} /></label>;
}
function Avatar({ name }: { name: string }) {
  return <span className="hrms-avatar" aria-hidden="true">{name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span>;
}
function ErrorInline({ text, retry, testId }: { text: string; retry: () => void; testId: string }) {
  return <div className="hrms-inline-error" role="alert"><CircleAlert size={16} /><span>{text}</span><button type="button" data-testid={testId} onClick={retry}>Retry</button></div>;
}
function Overview({ dashboard, onNavigate, canLeave, canHiring }: { dashboard?: { employeeCount: number; activeEmployees: number; candidateCount: number; pendingLeaves: number; pendingApprovals: number; attendanceToday: number; openGrievances: number }; onNavigate: (area: Area) => void; canLeave: boolean; canHiring: boolean }) {
  if (!dashboard) return <Skeleton />;
  return <div className="hrms-overview">
    <div className="hrms-overview-banner"><div><span className="hrms-overview-banner__eyebrow">THE PEOPLE PULSE</span><h2>Good teams make<br />stronger clubs.</h2><p>Your people operations, connected to the Iconic Fitness CRM.</p></div><div className="hrms-ring"><span>{dashboard.employeeCount}</span><small>TEAM<br />MEMBERS</small></div><div className="hrms-banner-lines" aria-hidden="true" /></div>
    <div className="hrms-metrics">
      <Metric label="Active team" value={dashboard.activeEmployees} detail={`${dashboard.employeeCount} linked staff accounts`} icon={Users} trend />
      <Metric label="Here today" value={dashboard.attendanceToday} detail="Attendance events today" icon={Activity} />
      <Metric label="Needs a decision" value={dashboard.pendingApprovals} detail={`${dashboard.pendingLeaves} leave requests`} icon={Clock3} />
      <Metric label="Open grievances" value={dashboard.openGrievances} detail="Handled with care" icon={HeartHandshake} />
    </div>
    <div className="hrms-overview-bottom"><section className="hrms-panel hrms-focus"><div className="hrms-panel-heading"><div><span className="hrms-eyebrow">TODAY’S FOCUS</span><h3>Keep things moving</h3></div><Badge tone="green">Live</Badge></div>
      <button type="button" className="hrms-focus-row" data-testid="button-open-leaves" onClick={() => onNavigate(canLeave ? "leave" : "overview")}><span className="hrms-focus-icon amber"><CalendarDays size={17} /></span><span><strong>Leave requests</strong><small>{canLeave ? "Review requests from your team" : "No review access on this account"}</small></span><b>{dashboard.pendingLeaves}</b></button>
      <button type="button" className="hrms-focus-row" data-testid="button-open-hiring" onClick={() => onNavigate(canHiring ? "hiring" : "overview")}><span className="hrms-focus-icon green"><BriefcaseBusiness size={17} /></span><span><strong>Hiring pipeline</strong><small>{canHiring ? "Candidates in review" : "No hiring access on this account"}</small></span><b>{dashboard.candidateCount}</b></button>
      <button type="button" className="hrms-focus-row" data-testid="button-open-people" onClick={() => onNavigate("employees")}><span className="hrms-focus-icon ink"><Users size={17} /></span><span><strong>Employee directory</strong><small>Existing CRM staff accounts</small></span><b>{dashboard.employeeCount}</b></button>
    </section>
    <section className="hrms-panel hrms-insight"><span className="hrms-eyebrow">WORKFORCE SNAPSHOT</span><h3>People are the<br /><em>real</em> performance metric.</h3><p>Onboarding, shifts, probation, development, and wellbeing—kept in one place and grounded in your existing staff records.</p><div className="hrms-insight-foot"><span><span className="hrms-live-dot" /> CRM connected</span><span>Branch-scoped access</span></div></section></div>
  </div>;
}
function CandidateCard({ candidate: c, salaryAccess, canDecideStage, canBudget, canOffer, canOnboard, deciding, onDecision, onOffer, onOnboard }: {
  candidate: HrmsCandidate; salaryAccess: boolean; canDecideStage: (stage: "hr_screening" | "department" | "coo" | "md") => boolean; canBudget: boolean; canOffer: boolean; canOnboard: boolean; deciding: boolean; onDecision: (stage: "hr_screening" | "department" | "coo" | "md" | "cfo_budget", decision: "approved" | "selected" | "rejected", time: string | null, note: string) => void; onOffer: () => void; onOnboard: () => void;
}) {
  const stages = [
    { label: "HR screening", key: "hr_screening" as const, decision: c.hrDecision, stage: c.stage === "hr_screening" },
    { label: "Department head", key: "department" as const, decision: c.departmentDecision, stage: c.stage === "department" },
    { label: "COO", key: "coo" as const, decision: c.cooDecision, stage: c.stage === "coo" },
    { label: "MD interview & selection", key: "md" as const, decision: c.mdDecision, stage: c.stage === "md" },
  ];
  const next = stages.find((stage) => stage.stage && stage.decision === "pending");
  const [note, setNote] = useState("");
  const [schedule, setSchedule] = useState("");
  const [offer, setOffer] = useState(false);
  const eligibleOffer = c.stage === "selected" && c.mdDecision === "selected" && c.cfoBudgetDecision === "approved" && c.offerStatus !== "released" && salaryAccess && canOffer;
  const canDecideNext = next ? canDecideStage(next.key) : false;
  const interviewRequired = next?.key === "department" || next?.key === "coo" || next?.key === "md";
  const hasRequiredNoteForReject = note.trim().length >= 2;
  return <article className="hrms-candidate" data-testid={`card-candidate-${c.id}`}>
    <div className="hrms-candidate__top"><div className="hrms-person"><Avatar name={c.name} /><div><strong data-testid={`text-candidate-name-${c.id}`}>{c.name}</strong><small>{c.position} · {c.branchName || "Branch not set"}</small></div></div><Badge tone={c.stage === "rejected" ? "red" : c.stage === "selected" || c.offerStatus === "released" ? "green" : "amber"}>{nice(c.stage)}</Badge></div>
    <div className="hrms-candidate-meta"><span>{c.email}</span><span>{c.phone}</span><span>Source · {c.source || "Not specified"}</span></div>
    <div className="hrms-pipeline">{stages.map((stage, i) => <div key={stage.key} className={`hrms-pipeline-step ${stage.decision === "approved" || stage.decision === "selected" ? "is-done" : stage.stage ? "is-current" : ""}`}><i>{stage.decision === "approved" || stage.decision === "selected" ? <Check size={12} /> : i + 1}</i><span>{stage.label}</span></div>)}</div>
    <div className="hrms-candidate-footer"><div className="hrms-candidate-facts"><span>CFO budget <Badge tone={c.cfoBudgetDecision === "approved" ? "green" : c.cfoBudgetDecision === "rejected" ? "red" : "amber"}>{nice(c.cfoBudgetDecision)}</Badge></span><span>Department interview · {dateLabel(c.departmentInterviewAt)}</span><span>COO interview · {dateLabel(c.cooInterviewAt)}</span><span>MD final interview · {dateLabel(c.mdInterviewAt)}</span><span>Interview location · Corporate Office</span>{salaryAccess && c.expectedSalary !== null ? <span>Expected · {new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(c.expectedSalary)}</span> : null}</div>
      <div className="hrms-candidate-actions">
        {next && canDecideNext && <>
          {interviewRequired && <><input aria-label={`${next.label} interview date and time`} data-testid={`input-candidate-interview-${c.id}`} type="datetime-local" required value={schedule} onChange={(e) => setSchedule(e.target.value)} />{next.key === "md" && <span className="hrms-interview-location">Mandatory final interview · Corporate Office</span>}</>}
          <input aria-label={`Note for ${next.label}`} data-testid={`input-candidate-note-${c.id}`} value={note} onChange={(e) => setNote(e.target.value)} placeholder={`${next.label} note`} />
          <div className="hrms-candidate-decision-actions">
            <Button testId={`button-approve-${next.key}-${c.id}`} disabled={deciding || (interviewRequired && !schedule)} onClick={() => onDecision(next.key, next.key === "md" ? "selected" : "approved", schedule ? new Date(schedule).toISOString() : null, note)}>{next.key === "md" ? "Select after MD interview" : `Approve ${next.label}`}</Button>
            <Button variant="danger" testId={`button-reject-${next.key}-${c.id}`} disabled={deciding || !hasRequiredNoteForReject || (interviewRequired && !schedule)} onClick={() => onDecision(next.key, "rejected", schedule ? new Date(schedule).toISOString() : null, note)}>Reject with reason</Button>
          </div>
        </>}
        {c.cfoBudgetDecision === "pending" && c.cooDecision === "approved" && (c.stage === "md" || c.stage === "selected") && canBudget && <div className="hrms-budget-controls"><span>CFO budget gate · independent</span><Button testId={`button-cfo-approve-${c.id}`} disabled={deciding} onClick={() => onDecision("cfo_budget", "approved", null, "")}>Approve budget</Button><Button testId={`button-cfo-reject-${c.id}`} variant="danger" disabled={deciding} onClick={() => onDecision("cfo_budget", "rejected", null, "Budget not approved")}>Reject budget</Button></div>}
        {eligibleOffer && <Button testId={`button-release-offer-${c.id}`} disabled={deciding} onClick={() => setOffer(true)}>Release offer</Button>}
        {c.offerStatus === "released" && c.stage === "offer_released" && canOnboard && <Button testId={`button-start-onboarding-${c.id}`} disabled={deciding} onClick={onOnboard}>Link existing staff & start onboarding</Button>}
        {c.offerStatus === "released" && <Badge tone="green">Offer released</Badge>}
        {c.mdDecision === "selected" && c.cfoBudgetDecision === "approved" && c.offerStatus !== "released" && !canOffer && <small className="hrms-permission-note"><LockKeyhole size={13} /> Offer and salary permissions are required to release an offer.</small>}
        {!canDecideNext && next && <small className="hrms-permission-note"><LockKeyhole size={13} /> {next.label} approval permission required</small>}
      </div>
    </div>
    {offer && <div className="hrms-offer-confirm"><span>MD selection and CFO budget approved. Release offer now?</span><div><Button variant="quiet" testId={`button-cancel-offer-${c.id}`} onClick={() => setOffer(false)}>Cancel</Button><Button testId={`button-confirm-offer-${c.id}`} disabled={deciding} onClick={() => { setOffer(false); onOffer(); }}>Continue</Button></div></div>}
    {c.cfoBudgetDecision === "pending" && <div className="hrms-gate-note"><LockKeyhole size={14} /> CFO budget approval is independent and mandatory before offer release. MD selection is also required.</div>}
    {c.cfoBudgetDecision === "pending" && c.offerStatus !== "released" && !canBudget && <div className="hrms-gate-note"><LockKeyhole size={14} /> Awaiting mandatory independent CFO budget approval before an offer can be released.</div>}
  </article>;
}
function RecordRow({ record, salaryAccess, onEdit, canEdit }: { record: HrmsRecord; salaryAccess: boolean; onEdit: () => void; canEdit: boolean }) {
  const sensitive = record.module === "salary" || record.module === "payroll";
  return <article className="hrms-record" data-testid={`row-record-${record.id}`}><div className="hrms-record__date">{dateLabel(record.entryDate)}</div><div className="hrms-record__main"><strong data-testid={`text-record-title-${record.id}`}>{record.title}</strong><p>{record.description || "No additional details."}</p><small>{record.employeeName} · {record.branchId ? `Branch ${record.branchId}` : "Corporate"}</small></div><Badge tone={record.status === "approved" || record.status === "completed" ? "green" : record.status === "rejected" ? "red" : "amber"}>{nice(record.status)}</Badge>{salaryAccess && sensitive && record.amount !== null ? <strong className="hrms-record-amount" data-testid={`text-record-amount-${record.id}`}>{new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(record.amount)}</strong> : null}{canEdit && <Button variant="quiet" testId={`button-edit-record-${record.id}`} onClick={onEdit}>Edit</Button>}</article>;
}
function LeaveDesk({ query, loading, error, retry, canReview, reviewPending, onReview }: { query: { id: number; staffName: string; gymName: string | null; leaveDate: string; reason: string; status: string }[]; loading: boolean; error: string; retry: () => void; canReview: boolean; reviewPending: boolean; onReview: (id: number, status: "approved" | "rejected") => void }) {
  if (!canReview) return <section className="hrms-panel"><Empty title="Leave review access is limited" detail="Your CRM role doesn’t include reviewing leave requests." icon={LockKeyhole} /></section>;
  if (loading) return <section className="hrms-panel"><Skeleton /></section>;
  if (error) return <section className="hrms-panel"><ErrorInline text={error} retry={retry} testId="button-retry-leaves" /></section>;
  if (!query.length) return <section className="hrms-panel"><Empty title="No leave requests" detail="New team requests will appear here for review." icon={CalendarDays} /></section>;
  return <section className="hrms-panel"><div className="hrms-panel-heading"><div><span className="hrms-eyebrow">EXISTING CRM LEAVE REQUESTS</span><h3>Review team requests</h3></div><span className="hrms-result-count">{query.filter((r) => r.status === "pending").length} pending</span></div><div className="hrms-record-list">{query.map((leave) => <article className="hrms-record hrms-leave-row" key={leave.id} data-testid={`row-leave-${leave.id}`}><Avatar name={leave.staffName} /><div className="hrms-record__main"><strong data-testid={`text-leave-name-${leave.id}`}>{leave.staffName}</strong><p>{leave.reason}</p><small>{leave.gymName || "Branch not assigned"} · {dateLabel(leave.leaveDate)}</small></div><Badge tone={leave.status === "approved" ? "green" : leave.status === "rejected" ? "red" : "amber"}>{nice(leave.status)}</Badge>{leave.status === "pending" && <div className="hrms-leave-actions"><Button testId={`button-approve-leave-${leave.id}`} disabled={reviewPending} onClick={() => onReview(leave.id, "approved")}><Check size={14} /> Approve</Button><Button testId={`button-reject-leave-${leave.id}`} disabled={reviewPending} variant="danger" onClick={() => onReview(leave.id, "rejected")}>Decline</Button></div>}</article>)}</div></section>;
}
function AttendanceDesk({ events, loading, error, retry, canView }: { events: { id: number; staffId: number; staffName: string; gymId: number; deviceCode: string; occurredAt: string; direction: string; punchCode: string }[]; loading: boolean; error: string; retry: () => void; canView: boolean }) {
  if (!canView) return <section className="hrms-panel"><Empty title="Attendance access is limited" detail="Your CRM role doesn’t include biometric attendance events." icon={LockKeyhole} /></section>;
  if (loading) return <section className="hrms-panel"><Skeleton /></section>;
  if (error) return <section className="hrms-panel"><ErrorInline text={error} retry={retry} testId="button-retry-attendance" /></section>;
  if (!events.length) return <section className="hrms-panel"><Empty title="No attendance events yet" detail="Biometric events will appear here when a linked staff account punches in." icon={Fingerprint} /></section>;
   return <section className="hrms-panel"><div className="hrms-panel-heading"><div><span className="hrms-eyebrow">BIOMETRIC EVENTS</span><h3>Attendance log</h3></div><Badge tone="green">{events.length} events</Badge></div><div className="hrms-record-list">{events.map((event) => <article className="hrms-record" key={event.id} data-testid={`row-attendance-${event.id}`}><Avatar name={event.staffName} /><div className="hrms-record__main"><strong data-testid={`text-attendance-name-${event.id}`}>{event.staffName}</strong><p>{nice(event.direction)} · {event.punchCode}</p><small>Device {event.deviceCode} · Gym {event.gymId}</small></div><time>{new Date(event.occurredAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })}</time></article>)}</div></section>;
}
function SelfServicePage({ employee, requests, requestsLoading, requestsError, onRetryRequests, onCreate }: { employee?: HrmsEmployee; requests: HrmsRecord[]; requestsLoading: boolean; requestsError: string; onRetryRequests: () => void; onCreate: () => void }) {
  return <section className="hrms-self">
    <div className="hrms-self-hero"><div><span className="hrms-eyebrow">YOUR PEOPLE PROFILE</span><h1>Welcome, {employee?.name?.split(" ")[0] || "team member"}.</h1><p>Your personal HR details and requests, all in one place.</p></div><Avatar name={employee?.name || "IF"} /></div>
    <div className="hrms-self-grid"><section className="hrms-panel hrms-profile-panel"><div className="hrms-panel-heading"><div><span className="hrms-eyebrow">YOUR PROFILE</span><h3>Employee details</h3></div><Badge tone="green">{employee?.isActive ? "Active" : "Inactive"}</Badge></div>
      <div className="hrms-profile-name"><Avatar name={employee?.name || "IF"} /><div><strong data-testid="text-self-name">{employee?.name}</strong><small>{employee?.designation || "Role not set"} · {employee?.department || "Department not set"}</small></div></div>
      <dl className="hrms-profile-details"><dt>Work email</dt><dd data-testid="text-self-email">{employee?.email || "—"}</dd><dt>Branch</dt><dd data-testid="text-self-branch">{employee?.gymName || "Corporate"}</dd><dt>Employment</dt><dd>{nice(employee?.employmentType)}</dd><dt>Joined</dt><dd>{dateLabel(employee?.joiningDate)}</dd><dt>Probation ends</dt><dd>{dateLabel(employee?.probationEndDate)}</dd><dt>Emergency contact</dt><dd>{employee?.emergencyContactName || "Not provided"} {employee?.emergencyContactPhone ? `· ${employee.emergencyContactPhone}` : ""}</dd></dl>
      <div className="hrms-self-note"><LockKeyhole size={14} /> For changes to your assigned branch, employee code, or account access, contact your manager.</div>
    </section>
    <section className="hrms-panel hrms-requests-panel"><div className="hrms-panel-heading"><div><span className="hrms-eyebrow">PRIVATE TO YOU</span><h3>My HR requests</h3></div><Button testId="button-new-self-request" onClick={onCreate}><Plus size={15} /> New request</Button></div>
      {requestsLoading ? <Skeleton /> : requestsError ? <div className="hrms-inline-error" role="alert"><CircleAlert size={16} /><span>{requestsError}</span><button type="button" data-testid="button-retry-self-requests" onClick={onRetryRequests}>Retry</button></div> : requests.length ? <div className="hrms-record-list">{requests.map((request) => <article className="hrms-record" key={request.id} data-testid={`row-self-request-${request.id}`}><div className="hrms-record__date">{dateLabel(request.createdAt)}</div><div className="hrms-record__main"><strong data-testid={`text-request-title-${request.id}`}>{request.title}</strong><p>{request.description}</p></div><Badge tone={request.status === "approved" || request.status === "completed" ? "green" : request.status === "rejected" ? "red" : "amber"}>{nice(request.status)}</Badge></article>)}</div> : <Empty title="Your request list is clear" detail="Use a request to ask HR for help with personal employee details." icon={Send} />}
    </section></div>
    <MyPerformance />
  </section>;
}
