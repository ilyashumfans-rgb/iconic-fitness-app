import { Fragment, useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  exportClientRenewals,
  getListClientRenewalFollowupsQueryKey,
  getListClientRenewalHistoryQueryKey,
  getListClientRenewalPlansQueryKey,
  getListClientRenewalsQueryKey,
  useCreateClientRenewalCheckout,
  useCreateClientRenewalFollowup,
  useListClientRenewalFollowups,
  useListClientRenewalHistory,
  useListClientRenewalPlans,
  useListClientRenewals,
  type ClientRenewalFollowupOutcome,
  type ClientRenewalCheckout,
  type ClientRenewalRow,
  type ListClientRenewalsParams,
} from "@workspace/api-client-react";
import { useForm } from "react-hook-form";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { AlertTriangle, ArrowDownToLine, ArrowLeft, CalendarClock, Check, ChevronDown, ChevronRight, CircleDollarSign, Download, FileSpreadsheet, History, LoaderCircle, MessageSquareText, Phone, Search, ShieldCheck, X } from "lucide-react";
import * as XLSX from "xlsx";

type Portal = "admin" | "partner" | "staff";
type Filters = { status: NonNullable<ListClientRenewalsParams["status"]>; view: "current" | "history" };
type FollowupForm = { outcome: ClientRenewalFollowupOutcome; note: string; nextFollowupAt: string };
type CheckoutForm = { packageId: string; couponCode: string; remarks: string };

const outcomeLabels: Record<ClientRenewalFollowupOutcome, string> = {
  called_interested: "Interested",
  called_not_interested: "Not interested",
  will_renew_later: "Will renew later",
  payment_pending: "Payment pending",
  follow_up_required: "Follow-up required",
  no_response: "No response",
  renewed: "Renewed",
  not_renewing: "Not renewing",
};
const money = (amount?: number | null) => amount == null ? "—" : `₹${amount.toLocaleString("en-IN")}`;
const date = (value?: string | null) => value ? new Date(value.slice(0, 10) + "T12:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const stamp = (value?: string | null) => value ? new Date(value).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
const statusName = (status: string) => status.replaceAll("_", " ");

function Metric({ label, value, note, tone = "green" }: { label: string; value: string | number; note: string; tone?: "green" | "amber" | "red" | "dark" }) {
  return <article className={`renewal-metric metric-${tone}`}><span>{label}</span><strong>{value}</strong><small>{note}</small></article>;
}

function SkeletonRows() {
  return <div className="renewal-skeleton" role="status" aria-label="Loading renewal records">{[0, 1, 2, 3, 4].map((n) => <div key={n}><i /><span /><span /><b /></div>)}</div>;
}

function toWorkbook(rows: ClientRenewalRow[]) {
  const workbook = XLSX.utils.book_new();
  const records = rows.map((row) => ({
    "Client Key": row.clientKey, "Branch ID": row.gymId, "Branch": row.gymName, "Member ID": row.memberId,
    "Client Name": row.name, Mobile: row.mobile, Email: row.email, "Plan Name": row.membership.planName,
    "Service Name": row.membership.serviceName, "Membership Status": row.membership.status,
    "Start Date": row.membership.startDate, "Expiry Date": row.membership.expiryDate,
    "Amount INR": row.membership.amountInr, "Discount INR": row.membership.discountInr,
    "Invoice Date": row.membership.invoiceDate, "Sessions Total": row.membership.sessionsTotal,
    "Sessions Used": row.membership.sessionsUsed, "Source Bill ID": row.membership.sourceBillId,
    "Membership Count": row.membershipCount, "Days Remaining": row.daysRemaining,
    "Renewal Status": row.renewalStatus, "Previous Membership Amount": row.previousMembershipAmount,
    "Assigned Employee": row.assignedEmployee, "Last Follow-up": row.lastFollowupAt,
    "Next Follow-up": row.nextFollowupAt, "Last Follow-up Outcome": row.lastFollowupOutcome,
    "Payment Status": row.paymentStatus, "Payment Mode": row.paymentMode,
    "Payment Reference": row.paymentReference, "Overdue Follow-up": row.overdueFollowup,
  }));
  XLSX.utils.book_append_sheet(workbook, records.length ? XLSX.utils.json_to_sheet(records) : XLSX.utils.aoa_to_sheet([["No renewal records"]]), "Renewals");
  return workbook;
}

export function ClientRenewals({ portal, fixedBranchName }: { portal: Portal; fixedBranchName?: string | null }) {
  const queryClient = useQueryClient();
  const [gymId, setGymId] = useState<number | undefined>();
  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Filters>({ status: "all", view: "current" });
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<ClientRenewalRow | null>(null);
  const [expandedRenewalKey, setExpandedRenewalKey] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [checkoutResult, setCheckoutResult] = useState<ClientRenewalCheckout | null>(null);
  const params = useMemo<ListClientRenewalsParams>(() => ({
    ...(gymId ? { gymId } : {}),
    ...(search ? { search } : {}),
    status: filters.status,
    view: filters.view,
    page,
    pageSize: 25,
  }), [gymId, search, filters, page]);
  const renewals = useListClientRenewals(portal, params, { query: { queryKey: getListClientRenewalsQueryKey(portal, params) } });
  const data = renewals.data;
  const branches = data?.branches ?? [];
  const activeGymId = gymId ?? (portal === "staff" ? branches[0]?.gymId : undefined);
  const activeBranch = branches.find((branch) => branch.gymId === activeGymId);
  const rows = data?.rows ?? [];
  const selectedClient = selected && rows.find((row) =>
    row.clientKey === selected.clientKey &&
    row.membership.sourceBillId === selected.membership.sourceBillId &&
    row.membership.expiryDate === selected.membership.expiryDate,
  ) || selected;
  const selectedGymId = selectedClient?.gymId ?? 0;
  const sourceBillId = selectedClient?.membership.sourceBillId ?? "";
  const history = useListClientRenewalHistory(portal, selectedGymId, selectedClient?.clientKey ?? "", {
    query: { enabled: !!selectedClient, queryKey: getListClientRenewalHistoryQueryKey(portal, selectedGymId, selectedClient?.clientKey ?? "") },
  });
  const followupParams = { sourceBillId };
  const followups = useListClientRenewalFollowups(portal, selectedGymId, selectedClient?.clientKey ?? "", followupParams, {
    query: { enabled: !!selectedClient, queryKey: getListClientRenewalFollowupsQueryKey(portal, selectedGymId, selectedClient?.clientKey ?? "", followupParams) },
  });
  const plans = useListClientRenewalPlans(portal, selectedGymId, {
    query: { enabled: !!selectedClient, queryKey: getListClientRenewalPlansQueryKey(portal, selectedGymId) },
  });
  const createFollowup = useCreateClientRenewalFollowup();
  const createCheckout = useCreateClientRenewalCheckout();
  const followupForm = useForm<FollowupForm>({ defaultValues: { outcome: "follow_up_required", note: "", nextFollowupAt: "" } });
  const checkoutForm = useForm<CheckoutForm>({ defaultValues: { packageId: "", couponCode: "", remarks: "" } });

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    setSearch(searchDraft.trim());
    setPage(1);
  };
  const exportRows = async (format: "xlsx" | "csv") => {
    setError(""); setNotice(""); setExporting(true);
    try {
      const exportParams = { ...(gymId ? { gymId } : {}), ...(search ? { search } : {}), status: filters.status, view: filters.view };
      const result = await exportClientRenewals(portal, exportParams);
      if (format === "xlsx") XLSX.writeFile(toWorkbook(result), `iconic-renewals-${new Date().toISOString().slice(0, 10)}.xlsx`);
      else {
        const csv = XLSX.utils.sheet_to_csv(toWorkbook(result).Sheets.Renewals);
        const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
        const anchor = document.createElement("a"); anchor.href = url; anchor.download = `iconic-renewals-${new Date().toISOString().slice(0, 10)}.csv`; anchor.click(); URL.revokeObjectURL(url);
      }
      setNotice(`${result.length} renewal records exported.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Export could not be completed."); }
    finally { setExporting(false); }
  };
  const submitFollowup = followupForm.handleSubmit((form) => {
    if (!selectedClient) return;
    setError(""); setNotice("");
    createFollowup.mutate({
      portal, gymId: selectedClient.gymId, clientKey: selectedClient.clientKey,
      params: { sourceBillId: selectedClient.membership.sourceBillId },
      data: { outcome: form.outcome, note: form.note.trim(), nextFollowupAt: form.nextFollowupAt || null },
    }, {
      onSuccess: async () => {
        setNotice("Follow-up saved to this membership record.");
        followupForm.reset({ outcome: "follow_up_required", note: "", nextFollowupAt: "" });
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: getListClientRenewalFollowupsQueryKey(portal, selectedClient.gymId, selectedClient.clientKey, { sourceBillId: selectedClient.membership.sourceBillId }) }),
          queryClient.invalidateQueries({ queryKey: getListClientRenewalsQueryKey(portal, params) }),
        ]);
      },
      onError: (cause) => setError(cause instanceof Error ? cause.message : "Follow-up could not be saved."),
    });
  });
  const submitCheckout = checkoutForm.handleSubmit((form) => {
    if (!selectedClient) return;
    setError(""); setNotice("");
    createCheckout.mutate({
      portal, gymId: selectedClient.gymId, clientKey: selectedClient.clientKey,
      params: { sourceBillId: selectedClient.membership.sourceBillId },
      data: { packageId: form.packageId, ...(form.couponCode.trim() ? { couponCode: form.couponCode.trim() } : {}), ...(form.remarks.trim() ? { remarks: form.remarks.trim() } : {}) },
    }, {
      onSuccess: (result) => {
        setCheckoutResult(result);
        setNotice("Payment link created. This renewal remains pending until payment is confirmed.");
        void queryClient.invalidateQueries({ queryKey: getListClientRenewalsQueryKey(portal, params) });
      },
      onError: (cause) => setError(cause instanceof Error ? cause.message : "Checkout could not be created."),
    });
  });

  const setStatus = (status: Filters["status"]) => { setFilters((f) => ({ ...f, status })); setPage(1); };
  const quickFilters: [Filters["status"], string][] = [
    ["all", "All"], ["expiring_today", "Due today"], ["expiring_1_7", "1–7 days"], ["expiring_8_15", "8–15 days"],
    ["expiring_16_30", "16–30 days"], ["expired", "Expired"], ["renewed", "Renewed"], ["overdue_followup", "Overdue follow-up"],
  ];
  return <section className={`renewals-shell${portal === "partner" ? " renewal-directory-mode" : ""}${portal === "staff" ? " renewal-staff-theme" : ""}`} data-testid={`client-renewals-${portal}`}>
    <div className="renewals-heading">
      <div>
        <div className="renewals-eyebrow"><span className="renewals-pulse" /> MEMBERSHIP DESK <span>/</span> {portal === "admin" ? "NETWORK VIEW" : portal === "partner" ? "OWNED BRANCHES" : "ASSIGNED BRANCH"}</div>
        <h2>Client renewals</h2>
        <p>Work the renewal queue, keep every follow-up attached to its source membership.</p>
      </div>
      <div className="renewals-heading-actions">
        {portal !== "staff" ? <label className="renewal-branch-picker"><span>Branch scope</span><select aria-label="Select branch" data-testid="select-renewal-branch" value={gymId ?? ""} onChange={(event) => { setGymId(Number(event.target.value) || undefined); setPage(1); }}>
          <option value="">All authorized branches</option>{branches.map((branch) => <option key={branch.gymId} value={branch.gymId}>{branch.gymName}</option>)}
        </select></label> : <div className="renewal-fixed-branch"><span>Assigned branch</span><strong>{activeBranch?.gymName ?? fixedBranchName ?? "Assigned branch"}</strong></div>}
        <div className="renewal-export-group">
          <button type="button" onClick={() => void exportRows("xlsx")} disabled={exporting} data-testid="button-renewals-export-xlsx"><FileSpreadsheet size={15} />{exporting ? "Exporting" : "Excel"}<ChevronDown size={13} /></button>
          <button type="button" className="renewal-csv" onClick={() => void exportRows("csv")} disabled={exporting} data-testid="button-renewals-export-csv"><Download size={14} />CSV</button>
        </div>
      </div>
    </div>

    {notice && <div className="renewal-alert success" role="status" data-testid="status-renewal-notice"><Check size={16} />{notice}<button aria-label="Dismiss message" onClick={() => setNotice("")} data-testid="button-dismiss-renewal-notice"><X size={15} /></button></div>}
    {error && <div className="renewal-alert failure" role="alert" data-testid="status-renewal-error"><AlertTriangle size={16} />{error}<button aria-label="Dismiss error" onClick={() => setError("")} data-testid="button-dismiss-renewal-error"><X size={15} /></button></div>}

    {data && <div className="renewal-metrics">
      <Metric label="Due in 7 days" value={data.summary.due7Days} note={`${data.summary.dueToday} due today · ${data.summary.dueTomorrow} tomorrow`} />
      <Metric label="Recently expired" value={data.summary.recentlyExpired} note={`${data.summary.expiredMemberships} expired overall`} tone="amber" />
      <Metric label="Renewal revenue" value={money(data.summary.totalRenewalRevenueInr)} note={`${data.summary.renewedClients} renewed clients`} tone="dark" />
      <Metric label="Follow-ups overdue" value={data.summary.overdueFollowups} note={`${money(data.summary.pendingRenewalAmountInr)} pending value`} tone={data.summary.overdueFollowups ? "red" : "green"} />
    </div>}

    {portal === "admin" && data?.branchPerformance.length ? <section className="renewal-performance" aria-label="Branch renewal performance">
      <div className="renewal-section-title"><div><span>NETWORK PULSE</span><h3>Branch performance</h3></div><span>{data.branchPerformance.length} authorized branches</span></div>
      <div className="renewal-performance-list">{data.branchPerformance.filter((branch) => !gymId || branch.gymId === gymId).map((branch) => <article key={branch.gymId} data-testid={`card-renewal-branch-${branch.gymId}`}>
        <div className="performance-branch"><strong>{branch.gymName}</strong><small>{branch.totalDue} due · {branch.conversionPercent}% conversion</small></div>
        <div className="performance-bar"><i style={{ width: `${Math.min(Math.max(branch.conversionPercent, 0), 100)}%` }} /></div>
        <div className="performance-numbers"><span><b>{branch.successfulRenewals}</b> renewed</span><span><b>{branch.pendingRenewals}</b> pending</span><span><b>{money(branch.revenueInr)}</b> revenue</span></div>
        <div className="performance-staff">{branch.employeePerformance.slice(0, 3).map((employee) => <span key={employee.employeeName}>{employee.employeeName}<b>{employee.renewals}</b></span>)}</div>
      </article>)}</div>
    </section> : null}

    {branches.some((branch) => !branch.membershipDataAvailable) && <div className="renewal-integration-note" role="status" data-testid="status-renewal-integration"><ShieldCheck size={16} /><div><strong>Membership checkout integration unavailable</strong><p>{branches.filter((branch) => !branch.membershipDataAvailable).map((branch) => branch.gymName).join(", ")} has no connected membership data. Records and checkout actions are not fabricated for these branches.</p></div></div>}
    {portal === "admin" && (data?.unmappedSourceBranches.length ?? 0) > 0 && <div className="renewal-integration-note renewal-unmapped-note" role="status" data-testid="status-unmapped-renewal-sources"><AlertTriangle size={16} /><div><strong>Imported directory data is not linked to configured gyms</strong><p>{data!.unmappedSourceBranches.length} source branch IDs contain {data!.unmappedSourceBranches.reduce((sum, source) => sum + source.clientRows, 0).toLocaleString("en-IN")} client rows and {data!.unmappedSourceBranches.reduce((sum, source) => sum + source.membershipTerms, 0).toLocaleString("en-IN")} membership terms. They stay out of renewal actions until the correct gym mapping is confirmed; none are combined with another branch.</p><details><summary data-testid="button-view-unmapped-renewal-sources">View source IDs</summary><ul>{data!.unmappedSourceBranches.map((source) => <li key={source.branchId} data-testid={`unmapped-renewal-source-${source.branchId}`}>ID {source.branchId} · {source.clientRows.toLocaleString("en-IN")} clients · {source.membershipTerms.toLocaleString("en-IN")} terms</li>)}</ul></details></div></div>}

    <div className={`renewal-workspace${selectedClient ? " has-detail" : " no-detail"}${portal === "partner" ? selectedClient ? " partner-has-detail" : " partner-directory" : ""}`}>
      <main className="renewal-queue">
        <div className="renewal-toolbar">
          <div className="renewal-tabs" role="tablist" aria-label="Membership view">
            <button role="tab" aria-selected={filters.view === "current"} className={filters.view === "current" ? "active" : ""} onClick={() => { setFilters((f) => ({ ...f, view: "current" })); setPage(1); }} data-testid="tab-renewal-current"><span className="tab-mark" />Current queue</button>
            <button role="tab" aria-selected={filters.view === "history"} className={filters.view === "history" ? "active" : ""} onClick={() => { setFilters((f) => ({ ...f, view: "history" })); setPage(1); }} data-testid="tab-renewal-history"><History size={14} />All membership terms</button>
          </div>
          <div className="renewal-queue-count"><b>{data?.total ?? 0}</b> records</div>
        </div>
        <div className="renewal-quick-filters" role="group" aria-label="Quick renewal filters">
          {quickFilters.map(([value, label]) => <button key={value} type="button" aria-pressed={filters.status === value}
            className={filters.status === value ? "active" : ""} onClick={() => setStatus(value)} data-testid={`button-renewal-quick-${value}`}>{label}</button>)}
        </div>
        {data && <div className="renewal-amount-summary" data-testid="status-renewal-total-amount">
          <div><span>Total amount</span><strong>{money(data.totalAmountInr)}</strong></div>
          <div><span>Members</span><strong>{data.total.toLocaleString("en-IN")}</strong></div>
          <p>{quickFilters.find(([value]) => value === filters.status)?.[1] ?? statusName(filters.status)} · {filters.view === "history" ? "all membership terms" : "current queue"}{search ? ` · “${search}”` : ""}
            {data.rowsWithoutAmount > 0 ? ` · ${data.rowsWithoutAmount} without a recorded amount` : ""}</p>
        </div>}
        <div className="renewal-filters">
          <form className="renewal-search" onSubmit={submitSearch}>
            <Search size={16} /><input value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)} placeholder="Name, mobile, email or member ID" aria-label="Search renewals" data-testid="input-renewal-search" />
            {searchDraft && <button type="button" aria-label="Clear search" onClick={() => { setSearchDraft(""); setSearch(""); setPage(1); }} data-testid="button-clear-renewal-search"><X size={14} /></button>}
            <button type="submit" data-testid="button-submit-renewal-search">Search</button>
          </form>
          <label className="renewal-status-filter"><span>Status</span><select value={filters.status} onChange={(event) => setStatus(event.target.value as Filters["status"])} data-testid="select-renewal-status">
            <option value="all">All statuses</option><option value="active">Active</option><option value="expiring_today">Due today</option><option value="expiring_1_7">Due in 1–7 days</option><option value="expiring_8_15">Due in 8–15 days</option><option value="expiring_16_30">Due in 16–30 days</option><option value="expired">Expired</option><option value="renewed">Renewed</option><option value="missing_expiry">Missing expiry</option><option value="overdue_followup">Overdue follow-up</option>
          </select></label>
        </div>
        {renewals.isLoading ? <SkeletonRows /> : renewals.isError ? <div className="renewal-state error-state" role="alert" data-testid="status-renewals-load-error"><AlertTriangle /><strong>Renewal records could not be loaded</strong><p>Check your connection and try again.</p><button onClick={() => void renewals.refetch()} data-testid="button-retry-renewals">Retry</button></div> : rows.length === 0 ? <div className="renewal-state empty-state" data-testid="status-renewals-empty"><div className="empty-icon"><History /></div><strong>No renewal records in this view</strong><p>{search ? "Try another search or clear your filters." : "When imported membership records are available, they will appear here."}</p></div> : <>
          <div className="renewal-table-wrap"><table className={`renewal-table${portal === "partner" ? " renewal-directory-table" : ""}`}>
            {portal === "partner" ? <>
              <thead><tr><th className="directory-expand-head" aria-label="Expand row"></th><th>Photo</th><th>Name</th><th>Mobile</th><th>Email</th><th>Source</th><th>Status</th><th>Profile</th></tr></thead>
              <tbody>{rows.map((row) => {
                const rowKey = `${row.clientKey}-${row.membership.sourceBillId}-${row.membership.expiryDate ?? "no-expiry"}`;
                const expanded = expandedRenewalKey === rowKey;
                const timing = row.daysRemaining == null ? "Expiry not recorded" : row.daysRemaining < 0 ? `${Math.abs(row.daysRemaining)} days ago` : row.daysRemaining === 0 ? "Due today" : `${row.daysRemaining} days left`;
                return <Fragment key={rowKey}>
                  <tr className={selectedClient?.clientKey === row.clientKey ? "selected" : ""} data-testid={`row-renewal-${row.clientKey}`}>
                    <td className="directory-chevron-cell"><button className={`directory-chevron${expanded ? " is-open" : ""}`} aria-label={`${expanded ? "Collapse" : "Expand"} renewal details for ${row.name}`} aria-expanded={expanded} onClick={() => setExpandedRenewalKey((current) => current === rowKey ? null : rowKey)} data-testid={`button-expand-renewal-${row.clientKey}`}><ChevronRight size={16} /></button></td>
                    <td><span className="renewal-directory-avatar" aria-hidden="true">{row.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "—"}</span></td>
                    <td><button className="directory-name-action" onClick={() => { setSelected(row); setCheckoutResult(null); setError(""); }} data-testid={`button-open-renewal-${row.clientKey}`}><strong>{row.name || "Unnamed client"}</strong><small>{row.memberId == null ? "Member ID unavailable" : `ID ${row.memberId}`}</small></button></td>
                    <td>{row.mobile || "—"}</td>
                    <td>{row.email || "—"}</td>
                    <td><span className="directory-source-badge">Members</span></td>
                    <td><span className={`renewal-status-badge status-${row.renewalStatus}`}>{statusName(row.renewalStatus)}</span><small className={`directory-status-note${row.daysRemaining != null && row.daysRemaining < 0 ? " is-expired" : ""}`}>{timing}</small></td>
                    <td><button className="directory-profile-action" onClick={() => { setSelected(row); setCheckoutResult(null); setError(""); }} data-testid={`button-view-renewal-${row.clientKey}`}>View profile<ChevronRight size={13} /></button></td>
                  </tr>
                  {expanded && <tr className="directory-expanded-row" data-testid={`row-renewal-details-${row.clientKey}`}><td colSpan={8}><div className="directory-renewal-summary">
                    <div><span>Membership</span><strong>{row.membership.planName || row.membership.serviceName || "Membership"}</strong><small>{row.gymName} · {row.membershipCount} term{row.membershipCount === 1 ? "" : "s"}</small></div>
                    <div><span>Expiry</span><strong>{date(row.membership.expiryDate)}</strong><small className={row.daysRemaining != null && row.daysRemaining < 0 ? "text-expired" : ""}>{timing}</small></div>
                    <div><span>Follow-up</span><strong className={row.overdueFollowup ? "followup-overdue" : ""}>{row.overdueFollowup ? "Overdue" : row.nextFollowupAt ? date(row.nextFollowupAt) : "Not scheduled"}</strong><small>{row.nextFollowupAt ? "Next follow-up" : "No follow-up date"}</small></div>
                    <div><span>Payment</span><strong><span className={`payment-state payment-${row.paymentStatus}`}>{statusName(row.paymentStatus)}</span></strong><small>{row.paymentReference || "No payment reference"}</small>{row.paymentStatus === "pending" && row.paymentUrl && <a className="renewal-payment-link" href={row.paymentUrl} target="_blank" rel="noopener noreferrer" data-testid={`link-renewal-payment-${row.clientKey}`}>Continue payment</a>}</div>
                  </div></td></tr>}
                </Fragment>;
              })}</tbody>
            </> : <>
              <thead><tr><th>Client</th><th>Membership</th><th className="cell-amount">Amount</th><th>Expiry</th><th>Renewal</th><th>Follow-up</th><th>Payment</th><th /></tr></thead>
              <tbody>{rows.map((row) => <tr key={`${row.clientKey}-${row.membership.sourceBillId}`} className={selectedClient?.clientKey === row.clientKey ? "selected" : ""} data-testid={`row-renewal-${row.clientKey}`}>
                <td><button className="renewal-client-cell" onClick={() => { setSelected(row); setCheckoutResult(null); setError(""); }} data-testid={`button-open-renewal-${row.clientKey}`}><span className="client-initials">{row.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "—"}</span><span><strong>{row.name}</strong><small>{row.memberId == null ? row.mobile : `ID ${row.memberId} · ${row.mobile}`}</small></span></button></td>
                <td><strong className="cell-plan">{row.membership.planName || row.membership.serviceName || "Membership record"}</strong><small className="cell-sub">{row.gymName} · {row.membershipCount} term{row.membershipCount === 1 ? "" : "s"}</small></td>
                <td className="cell-amount"><strong>{money(row.membership.amountInr)}</strong>{row.membership.discountInr ? <small className="cell-sub">{money(row.membership.discountInr)} off</small> : null}</td>
                <td><strong>{date(row.membership.expiryDate)}</strong><small className={row.daysRemaining != null && row.daysRemaining < 0 ? "text-expired" : "cell-sub"}>{row.daysRemaining == null ? "Expiry not recorded" : row.daysRemaining < 0 ? `${Math.abs(row.daysRemaining)} days ago` : row.daysRemaining === 0 ? "Today" : `${row.daysRemaining} days left`}</small></td>
                <td><span className={`renewal-status-badge status-${row.renewalStatus}`}>{statusName(row.renewalStatus)}</span></td>
                <td><span className={row.overdueFollowup ? "followup-overdue" : "cell-sub"}>{row.overdueFollowup ? "Overdue" : row.nextFollowupAt ? date(row.nextFollowupAt) : "Not scheduled"}</span></td>
                <td><span className={`payment-state payment-${row.paymentStatus}`}>{statusName(row.paymentStatus)}</span>{row.paymentReference && <small className="cell-sub">{row.paymentReference}</small>}{row.paymentStatus === "pending" && row.paymentUrl && <a className="renewal-payment-link" href={row.paymentUrl} target="_blank" rel="noopener noreferrer" data-testid={`link-renewal-payment-${row.clientKey}`}>Continue payment</a>}</td>
                <td><button className="row-open" aria-label={`Open ${row.name}`} onClick={() => { setSelected(row); setCheckoutResult(null); setError(""); }} data-testid={`button-view-renewal-${row.clientKey}`}><ArrowLeft size={15} /></button></td>
              </tr>)}</tbody>
            </>}
          </table></div>
          <div className="renewal-pagination"><span>Page {data?.page ?? page} of {Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 25)))}</span><div><button disabled={page <= 1} onClick={() => setPage((v) => Math.max(1, v - 1))} data-testid="button-renewal-prev">Previous</button><button disabled={page * (data?.pageSize ?? 25) >= (data?.total ?? 0)} onClick={() => setPage((v) => v + 1)} data-testid="button-renewal-next">Next</button></div></div>
        </>}
      </main>
      {selectedClient && <aside className="renewal-detail" aria-label={`${selectedClient.name} membership details`} data-testid={`panel-renewal-detail-${selectedClient.clientKey}`}>
        <header className="detail-header"><div><span className="renewals-eyebrow">MEMBER FILE · {selectedClient.gymName}</span><button aria-label="Close member file" onClick={() => setSelected(null)} data-testid="button-close-renewal-detail"><X size={17} /></button></div><h3>{selectedClient.name}</h3><p><Phone size={13} />{selectedClient.mobile}{selectedClient.email ? <span>{selectedClient.email}</span> : null}</p></header>
         <div className="detail-membership"><div className="detail-plan"><span>{filters.view === "history" ? "Selected term" : "Current term"}</span><strong>{selectedClient.membership.planName || selectedClient.membership.serviceName || "Membership"}</strong></div><div className="detail-facts"><div><small>Amount</small><b>{money(selectedClient.membership.amountInr)}</b></div><div><small>Expiry</small><b>{date(selectedClient.membership.expiryDate)}</b></div><div><small>Previous term</small><b>{money(selectedClient.previousMembershipAmount)}</b></div><div><small>Assigned</small><b>{selectedClient.assignedEmployee || "Unassigned"}</b></div></div><small className="detail-source">Source bill · {selectedClient.membership.sourceBillId}</small></div>
         {(checkoutResult || (selectedClient.paymentStatus === "pending" && selectedClient.paymentUrl)) && <div className="checkout-pending" role="status" data-testid="status-checkout-pending"><CircleDollarSign size={17} /><div><strong>Payment initiated · pending</strong><span>{checkoutResult ? `${checkoutResult.planName} · ${money(checkoutResult.amountInr)} · Ref ${checkoutResult.paymentReference}` : `${selectedClient.paymentMode ?? "Hosted"} · Ref ${selectedClient.paymentReference ?? "pending"}`}</span><small>{checkoutResult ? `${date(checkoutResult.startDate)} → ${date(checkoutResult.expiryDate)}` : "Payment not confirmed"}</small>{(checkoutResult?.paymentUrl || selectedClient.paymentUrl) && <a className="renewal-primary-action" href={checkoutResult?.paymentUrl ?? selectedClient.paymentUrl ?? undefined} target="_blank" rel="noopener noreferrer" data-testid="link-open-renewal-payment">Continue to payment</a>}</div></div>}

        <div className="detail-section">
          <div className="detail-section-title"><History size={15} /><h4>Membership history</h4><span>{history.data?.length ?? selectedClient.membershipCount}</span></div>
          {history.isLoading ? <div className="detail-loading"><i /><i /></div> : history.isError ? <p className="detail-inline-error" role="alert">History could not load. <button onClick={() => void history.refetch()} data-testid="button-retry-renewal-history">Retry</button></p> : <div className="history-list">{(history.data ?? []).map((term, index) => <article key={`${term.membership.sourceBillId}-${term.membership.startDate ?? "no-start"}-${index}`} data-testid={`history-term-${term.gymId}-${term.clientKey}-${index}`}><div><strong>{term.membership.planName || term.membership.serviceName || "Membership term"}</strong><span>{date(term.membership.startDate)} – {date(term.membership.expiryDate)}</span></div><b>{money(term.membership.amountInr)}</b><small>{term.membership.status} · bill {term.membership.sourceBillId || "not recorded"}</small></article>)}</div>}
        </div>

        <div className="detail-section">
          <div className="detail-section-title"><MessageSquareText size={15} /><h4>Follow-up activity</h4><span>{followups.data?.length ?? 0}</span></div>
          {followups.isLoading ? <div className="detail-loading"><i /></div> : followups.isError ? <p className="detail-inline-error" role="alert">Follow-up history unavailable. <button onClick={() => void followups.refetch()} data-testid="button-retry-renewal-followups">Retry</button></p> : (followups.data ?? []).length ? <div className="followup-list">{followups.data?.map((entry) => <article key={entry.id} data-testid={`followup-entry-${entry.id}`}><span className="followup-timeline-dot" /><div><div className="followup-meta"><strong>{outcomeLabels[entry.outcome]}</strong><time>{stamp(entry.createdAt)}</time></div><p>{entry.note || "No note recorded."}</p><small>{entry.employeeName}{entry.nextFollowupAt ? ` · next ${stamp(entry.nextFollowupAt)}` : ""}</small></div></article>)}</div> : <div className="followup-empty">No follow-ups recorded for this membership.</div>}
          <Form {...followupForm}><form className="renewal-form" onSubmit={submitFollowup}>
            <FormField control={followupForm.control} name="outcome" rules={{ required: true }} render={({ field }) => <FormItem><FormLabel>Call outcome</FormLabel><FormControl><select {...field} data-testid="select-followup-outcome">{Object.entries(outcomeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></FormControl><FormMessage /></FormItem>} />
            <FormField control={followupForm.control} name="note" rules={{ maxLength: { value: 2000, message: "Keep the note under 2,000 characters." } }} render={({ field }) => <FormItem><FormLabel>Note</FormLabel><FormControl><textarea {...field} rows={2} placeholder="What did the client say?" data-testid="input-followup-note" /></FormControl><FormMessage /></FormItem>} />
            <FormField control={followupForm.control} name="nextFollowupAt" render={({ field }) => <FormItem><FormLabel>Next follow-up</FormLabel><FormControl><input {...field} type="date" data-testid="input-next-followup-date" /></FormControl><FormMessage /></FormItem>} />
            <button className="renewal-primary-action" type="submit" disabled={createFollowup.isPending} data-testid="button-save-followup">{createFollowup.isPending ? <LoaderCircle className="spin" size={15} /> : <CalendarClock size={15} />}Save follow-up</button>
          </form></Form>
        </div>

        <div className="detail-section checkout-section">
          <div className="detail-section-title"><CircleDollarSign size={15} /><h4>Hosted checkout</h4></div>
          {!branches.find((branch) => branch.gymId === selectedClient.gymId)?.membershipDataAvailable ? <div className="checkout-unavailable"><ShieldCheck size={16} /><span>Checkout is unavailable for this branch because membership integration is not connected.</span></div> : plans.isLoading ? <div className="detail-loading"><i /></div> : plans.isError ? <p className="detail-inline-error" role="alert">Plans could not be loaded. <button onClick={() => void plans.refetch()} data-testid="button-retry-renewal-plans">Retry</button></p> : (plans.data ?? []).length === 0 ? <div className="checkout-unavailable">No renewal plans are available for this branch.</div> : <Form {...checkoutForm}><form className="renewal-form" onSubmit={submitCheckout}>
            <FormField control={checkoutForm.control} name="packageId" rules={{ required: "Choose a plan." }} render={({ field }) => <FormItem><FormLabel>Renewal plan</FormLabel><FormControl><select {...field} data-testid="select-checkout-plan"><option value="">Select a plan</option>{plans.data?.map((plan) => <option key={plan.packageId} value={plan.packageId}>{plan.name} · {money(plan.listedPriceInr)} · {plan.durationDays} days</option>)}</select></FormControl><FormMessage /></FormItem>} />
            <FormField control={checkoutForm.control} name="couponCode" render={({ field }) => <FormItem><FormLabel>Coupon code</FormLabel><FormControl><input {...field} placeholder="Optional" data-testid="input-checkout-coupon" /></FormControl></FormItem>} />
            <FormField control={checkoutForm.control} name="remarks" render={({ field }) => <FormItem><FormLabel>Remarks</FormLabel><FormControl><input {...field} placeholder="Optional note" data-testid="input-checkout-remarks" /></FormControl></FormItem>} />
            <button className="renewal-primary-action checkout-action" type="submit" disabled={createCheckout.isPending} data-testid="button-create-checkout">{createCheckout.isPending ? <LoaderCircle className="spin" size={15} /> : <ArrowDownToLine size={15} />}Create payment link</button>
          </form></Form>}
        </div>
      </aside>}
    </div>
    {data && <footer className="renewal-data-footer"><span><ShieldCheck size={14} /> Imported source records remain unchanged; checkout stays pending until provider confirmation.</span><span>Updated from live membership records</span></footer>}
  </section>;
}
