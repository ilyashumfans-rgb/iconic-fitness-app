import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useLocation, useSearch } from "wouter";
import {
  useGetCentralPanelFilters,
  getGetCentralPanelFiltersQueryKey,
  useGetCentralPanelRevenue,
  getGetCentralPanelRevenueQueryKey,
  useGetCentralPanelLeads,
  getGetCentralPanelLeadsQueryKey,
  useGetCentralPanelClients,
  getGetCentralPanelClientsQueryKey,
  useGetCentralPanelCheckIns,
  getGetCentralPanelCheckInsQueryKey,
  useGetCentralPanelSupport,
  getGetCentralPanelSupportQueryKey,
  useGetCentralPanelFeedback,
  getGetCentralPanelFeedbackQueryKey,
} from "@workspace/api-client-react";
import { adminApi } from "@/lib/adminApi";
import CentralBranchSelection from "./CentralBranchSelection";
import CentralPanelDashboard from "./CentralPanelDashboard";
import CentralPanelLeaveManagement from "./CentralPanelLeaveManagement";
import AdminStaffManagement from "./StaffManagement";
import AdminLeads from "./Leads";
import { AdminEnquiryCallTaskboard } from "../EnquiryCallTaskboard";
import { MembershipsContent } from "./Memberships";
import { ReviewsContent } from "./Reviews";
import { AgencyAccountsContent } from "./Agencies";
import AdminNotifications from "./Notifications";
import AdminCommunity from "./Community";
import AdminFaqs from "./Faqs";
import AdminBlogManagement from "./BlogManagement";
import { BranchSalesTargetsContent } from "./BranchSalesTargets";
import { ReferAndEarnContent } from "./Referrals";
import { TicketsContent } from "./Tickets";
import { ComplaintsContent } from "./Complaints";
import "./central-reports-reference.css";
import { CrmLogo } from "@/components/CrmLogo";
import {
  ArrowLeft,
  BookOpen,
  ChartNoAxesCombined,
  Building2,
  CalendarDays,
  Gift,
  Gauge,
  HelpCircle,
  Images,
  Inbox,
  LogOut,
  MessageCircleWarning,
  Megaphone,
  Package,
  ShieldCheck,
  Star,
  Target,
  TicketPercent,
  UserCog,
} from "lucide-react";
import * as XLSX from "xlsx";

type ReportKey = "Revenue" | "Lead Management" | "Clients" | "Check-ins" | "Support" | "Feedback";
type Range = "today" | "week" | "month" | "all_time";
type Filters = { range: Range; city: string; gymId: number | null };
type DataRow = {
  gymId: number;
  businessName: string;
  city: string;
  branch: string;
  [key: string]: string | number | null;
};

const REPORTS: { name: ReportKey; short: string; caption: string }[] = [
  { name: "Revenue", short: "Revenue", caption: "Sales, collections and outstanding balances" },
  { name: "Lead Management", short: "Lead Management", caption: "Pipeline by branch and lead status" },
  { name: "Clients", short: "Clients", caption: "Distinct paid Iconic Fitness purchasers in the selected period" },
  { name: "Check-ins", short: "Check-ins", caption: "Recorded branch visits in the selected period" },
  { name: "Support", short: "Support", caption: "Support requests by current status" },
  { name: "Feedback", short: "Feedback", caption: "Published Iconic Fitness reviews and branch ratings" },
];

const RANGE_LABELS: Record<Range, string> = {
  today: "Today",
  week: "This week",
  month: "This month",
  all_time: "All time",
};

const plain = (value: string | number | null, key: string) =>
  value === null ? "-" : key === "averageRating" ? Number(value).toFixed(1) : String(value);

function CentralPanelReports({ embedded = false }: { embedded?: boolean } = {}) {
  const [, navigate] = useLocation();
  const [activeReport, setActiveReport] = useState<ReportKey>("Revenue");
  const [draft, setDraft] = useState<Filters>({ range: "today", city: "", gymId: null });
  const [applied, setApplied] = useState<Filters>({ range: "today", city: "", gymId: null });

  const filtersQuery = useGetCentralPanelFilters({
    query: { queryKey: getGetCentralPanelFiltersQueryKey() },
  });
  const params = useMemo(() => ({
    range: applied.range,
    ...(applied.city ? { city: applied.city } : {}),
    ...(applied.gymId ? { gymId: applied.gymId } : {}),
  }), [applied]);
  const revenueQuery = useGetCentralPanelRevenue(params, {
    query: { queryKey: getGetCentralPanelRevenueQueryKey(params) },
  });
  const leadsQuery = useGetCentralPanelLeads(params, {
    query: { queryKey: getGetCentralPanelLeadsQueryKey(params) },
  });
  const clientsQuery = useGetCentralPanelClients(params, {
    query: { queryKey: getGetCentralPanelClientsQueryKey(params) },
  });
  const checkInsQuery = useGetCentralPanelCheckIns(params, {
    query: { queryKey: getGetCentralPanelCheckInsQueryKey(params) },
  });
  const supportQuery = useGetCentralPanelSupport(params, {
    query: { queryKey: getGetCentralPanelSupportQueryKey(params) },
  });
  const feedbackQuery = useGetCentralPanelFeedback(params, {
    query: { queryKey: getGetCentralPanelFeedbackQueryKey(params) },
  });

  const cityBranches = useMemo(
    () => (filtersQuery.data?.branches ?? []).filter((branch) => !draft.city || branch.city === draft.city),
    [filtersQuery.data?.branches, draft.city],
  );
  const appliedBranch = (filtersQuery.data?.branches ?? []).find((branch) => branch.gymId === applied.gymId);
  const onCityChange = (city: string) => setDraft((current) => ({ ...current, city, gymId: null }));

  const reports: Record<ReportKey, {
    query: { isLoading: boolean; isError: boolean; error: unknown; isFetching: boolean; refetch: () => unknown };
    rows: DataRow[];
    columns: [string, string, boolean][];
    sourceNote?: string;
  }> = {
    Revenue: {
      query: revenueQuery,
      rows: (revenueQuery.data?.rows ?? []).map((row) => ({ ...row } as DataRow)),
      columns: [
        ["Sales", "salesInr", true],
        ["Collected", "collectedInr", true],
        ["Pending", "pendingInr", true],
        ["Membership Sales", "membershipSalesInr", true],
        ["PT Sales", "ptSalesInr", true],
      ] as [string, string, boolean][],
      sourceNote: revenueQuery.data?.sourceNote,
    },
    "Lead Management": {
      query: leadsQuery,
      rows: (leadsQuery.data?.rows ?? []).map((row) => ({ ...row } as DataRow)),
      columns: [["Total leads", "total", false], ["Open", "open", false], ["Converted", "converted", false], ["Lost", "lost", false]] as [string, string, boolean][],
    },
    Clients: {
      query: clientsQuery,
      rows: (clientsQuery.data?.rows ?? []).map((row) => ({ ...row } as DataRow)),
      columns: [["Paid clients", "clients", false]] as [string, string, boolean][],
      sourceNote: clientsQuery.data?.sourceNote,
    },
    "Check-ins": {
      query: checkInsQuery,
      rows: (checkInsQuery.data?.rows ?? []).map((row) => ({ ...row } as DataRow)),
      columns: [["Check-ins", "checkIns", false]] as [string, string, boolean][],
    },
    Support: {
      query: supportQuery,
      rows: (supportQuery.data?.rows ?? []).map((row) => ({ ...row } as DataRow)),
      columns: [["Raised", "raised", false], ["Open", "open", false], ["In progress", "inProgress", false], ["Resolved", "resolved", false]] as [string, string, boolean][],
    },
    Feedback: {
      query: feedbackQuery,
      rows: (feedbackQuery.data?.rows ?? []).map((row) => ({ ...row } as DataRow)),
      columns: [["Reviews", "reviews", false], ["Average rating", "averageRating", false]] as [string, string, boolean][],
    },
  };
  const current = reports[activeReport];

  const totals = useMemo(() => {
    const numericTotals: Record<string, number> = {};
    current.columns.forEach(([, key]) => {
      const values = current.rows.map((row) => row[key]).filter((value): value is number => typeof value === "number");
      numericTotals[key] = key === "averageRating"
          ? (current.rows.reduce((sum, row) => sum + (typeof row.averageRating === "number" && typeof row.reviews === "number" ? row.averageRating * row.reviews : 0), 0) /
          current.rows.reduce((sum, row) => sum + (typeof row.averageRating === "number" && typeof row.reviews === "number" ? row.reviews : 0), 0) || 0)
        : values.reduce((sum, value) => sum + value, 0);
    });
    return numericTotals;
  }, [current.columns, current.rows]);

  const exportExcel = () => {
    const exportRows = current.rows.map((row, index) => {
      const item: Record<string, string | number | null> = {
        "S.No": index + 1,
        "Business Name": "Iconic Fitness",
        City: row.city,
        Branch: row.businessName || row.branch,
      };
      current.columns.forEach(([label, key]) => { item[label] = row[key] ?? null; });
      return item;
    });
    if (exportRows.length) {
      const totalRow: Record<string, string | number | null> = {
        "S.No": "",
        "Business Name": "",
        City: "",
        Branch: "Total",
      };
      current.columns.forEach(([label, key]) => { totalRow[label] = totals[key] ?? 0; });
      exportRows.push(totalRow);
    }
    const sheet = XLSX.utils.json_to_sheet(exportRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, activeReport.slice(0, 31));
    XLSX.writeFile(workbook, `iconic-fitness-${activeReport.toLowerCase().replaceAll(" ", "-")}-${applied.range}.xlsx`);
  };

  const applyFilters = () => setApplied(draft);
  const refresh = () => void current.query.refetch();
  const logout = async () => {
    try {
      await adminApi.logout();
    } catch {
      // Keep the established admin logout destination even if the request fails.
    }
    navigate("/admin/login");
  };

  return (
    <div className={`central-reference${embedded ? " cp-reports-embedded" : ""}`} data-testid={embedded ? "central-panel-overview-reports" : "central-panel-report"}>
      {!embedded && (
      <header className="cr-topbar">
        <CrmLogo className="absolute left-4 top-[3px] h-7 w-7" />
        <h1>Central Panel</h1>
        <div className="cr-top-actions">
          <Link href="/admin/central-panel" className="cr-sales360-tab" aria-label="Sales 360: return to all branches" title="Return to all branches" data-testid="link-central-sales-360"><ChartNoAxesCombined /><span>Sales 360</span></Link>
          <button type="button" className="cr-icon-btn" onClick={logout} aria-label="Log out" title="Log out" data-testid="button-central-logout"><LogOut className="h-3.5 w-3.5" /></button>
          <span className="cr-avatar" aria-hidden="true">IF</span>
        </div>
      </header>
      )}
      {!embedded && (
      <aside className="cr-nav" aria-label="Central Panel navigation">
        <Link href="/admin/central-panel?view=dashboard" className="cr-nav-link" data-testid="link-central-nav-dashboard"><Gauge /><span>Overview</span></Link>
        <Link href="/admin/central-panel?view=memberships" className="cr-nav-link" data-testid="link-central-nav-membership-packages"><Package /><span>Memberships</span></Link>
        <Link href="/admin/central-panel?view=reviews" className="cr-nav-link" data-testid="link-central-nav-reviews"><Star /><span>Reviews</span></Link>
        <Link href="/admin/central-panel?view=reports" className="cr-nav-link active" aria-current="page" data-testid="link-central-nav-reports"><ChartNoAxesCombined /><span>Reports</span></Link>
        <Link href="/admin/central-panel?view=enquiries" className="cr-nav-link" data-testid="link-central-nav-enquiries"><Inbox /><span>Enquiries</span></Link>
        <Link href="/admin/central-panel?view=targets" className="cr-nav-link" data-testid="link-central-nav-branch-targets"><Target /><span>Branch Targets</span></Link>
        <Link href="/admin/central-panel?view=staff" className="cr-nav-link" data-testid="link-central-nav-staff-management"><UserCog /><span>Staff Management</span></Link>
        <Link href="/admin/central-panel?view=agencies" className="cr-nav-link" data-testid="link-central-nav-agencies"><Building2 /><span>Agency Accounts</span></Link>
        <Link href="/admin/central-panel?view=leaves" className="cr-nav-link" data-testid="link-central-nav-leave-management"><CalendarDays /><span>Leave Management</span></Link>
        <Link href="/admin/central-panel?view=referrals" className="cr-nav-link" data-testid="link-central-nav-referrals"><Gift /><span>Refer &amp; Earn</span></Link>
        <Link href="/admin/central-panel?view=tickets" className="cr-nav-link" data-testid="link-central-nav-tickets"><TicketPercent /><span>Tickets</span></Link>
        <Link href="/admin/central-panel?view=complaints" className="cr-nav-link" data-testid="link-central-nav-complaints"><MessageCircleWarning /><span>Complaints</span></Link>
        <Link href="/admin/central-panel?view=notifications" className="cr-nav-link" data-testid="link-central-nav-notifications"><Megaphone /><span>Notifications</span></Link>
        <Link href="/admin/central-panel?view=community" className="cr-nav-link" data-testid="link-central-nav-community"><Images /><span>Community</span></Link>
        <Link href="/admin/central-panel?view=faqs" className="cr-nav-link" data-testid="link-central-nav-faqs"><HelpCircle /><span>FAQs &amp; AI Knowledge</span></Link>
        <Link href="/admin/central-panel?view=blogs" className="cr-nav-link" data-testid="link-central-nav-blogs"><BookOpen /><span>Blog Posts</span></Link>
      </aside>
      )}
      <main className="cr-main">
        <div className="cr-breadcrumb">{embedded ? <b>Reports</b> : <><Link href="/admin" data-testid="link-central-dashboard">Home</Link><span>/</span><b>Reports</b></>}</div>
        <section className="cr-filters" aria-label="Report filters">
          <div className="cr-filter-row">
            <select aria-label="Date range" data-testid="select-central-range" value={draft.range} onChange={(event) => setDraft({ ...draft, range: event.target.value as Range })}>
              {Object.entries(RANGE_LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select>
            <select aria-label="City" data-testid="select-central-city" value={draft.city} onChange={(event) => onCityChange(event.target.value)}>
              <option value="">All Cities</option>
              {(filtersQuery.data?.cities ?? []).map((city) => <option value={city} key={city}>{city}</option>)}
            </select>
            <select
              aria-label="Location"
              data-testid="select-central-branch"
              value={draft.gymId ?? ""}
              onChange={(event) => setDraft({ ...draft, gymId: event.target.value ? Number(event.target.value) : null })}
              disabled={filtersQuery.isLoading || cityBranches.length === 0}
            >
              <option value="">All Locations</option>
              {cityBranches.map((branch) => <option value={branch.gymId} key={branch.gymId}>{branch.businessName || branch.branch}</option>)}
            </select>
            <button type="button" onClick={applyFilters} data-testid="button-central-apply" className="cr-go">Go</button>
            <button type="button" onClick={exportExcel} data-testid="button-central-export" className="cr-export" disabled={current.query.isLoading || current.query.isError || current.rows.length === 0}>Export Excel</button>
          </div>
          <nav className="cr-tabs" aria-label="Report views">
            {REPORTS.map((report) => (
              <button
                key={report.name}
                type="button"
                onClick={() => setActiveReport(report.name)}
                className={activeReport === report.name ? "active" : ""}
                data-testid={`tab-central-${report.name.toLowerCase().replaceAll(" ", "-")}`}
                aria-current={activeReport === report.name ? "page" : undefined}
              >{report.short}</button>
            ))}
          </nav>
        </section>
        {filtersQuery.isError && (
          <div className="cr-alert" role="alert" data-testid="status-central-filter-error">
            Branch filters could not be loaded. <button type="button" onClick={() => void filtersQuery.refetch()}>Retry</button>
          </div>
        )}
        <section className="cr-grid-wrap" tabIndex={0} role="region" aria-label="Report table, scroll horizontally on small screens">
          {current.query.isLoading ? (
            <div className="cr-skeleton" role="status" aria-label="Loading report"><div /><div /><div /><div /><div /></div>
          ) : current.query.isError ? (
            <div className="cr-state" role="alert" data-testid="status-central-report-error">
              Report could not be loaded. <button type="button" onClick={refresh}>Retry</button>
            </div>
          ) : current.rows.length === 0 ? (
            <div className="cr-state" data-testid="status-central-empty">No records found.</div>
          ) : (
            <table className="cr-table">
              <colgroup>
                <col style={{ width: "6.5%" }} /><col style={{ width: "26%" }} />
                <col style={{ width: "12%" }} /><col style={{ width: "25%" }} />
                {current.columns.map(([label]) => <col key={label} />)}
              </colgroup>
              <thead><tr>
                <th>S.No</th><th>Business Name</th><th>City</th><th>Branch</th>
                {current.columns.map(([label]) => <th key={label}>{label}</th>)}
              </tr></thead>
              <tbody>
                {current.rows.map((row, index) => (
                  <tr key={`${row.gymId}-${index}`} data-testid={`row-central-${row.gymId}`}>
                    <td>{index + 1}</td><td>Iconic Fitness</td><td>{row.city}</td><td>{row.businessName || row.branch}</td>
                    {current.columns.map(([label, key]) => <td key={label} data-testid={`value-central-${key}-${row.gymId}`}>{plain(row[key] ?? null, key)}</td>)}
                  </tr>
                ))}
              </tbody>
              <tfoot><tr>
                <td colSpan={4} className="cr-total-label">Total</td>
                {current.columns.map(([label, key]) => <td key={label} data-testid={`total-central-${key}`}>{key === "averageRating" ? (totals[key] ? totals[key].toFixed(1) : "-") : String(Math.round((totals[key] ?? 0) * 100) / 100)}</td>)}
              </tr></tfoot>
            </table>
          )}
        </section>
      </main>
      {!embedded && <footer className="cr-footer">www.iconicfitnessindia.com</footer>}
    </div>
  );
}

function CentralPanelDashboardPage() {
  const [, navigate] = useLocation();
  const logout = async () => {
    try {
      await adminApi.logout();
    } catch {
      // Keep the established admin logout destination even if the request fails.
    }
    navigate("/admin/login");
  };

  return (
    <div className="central-reference central-dashboard-reference" data-testid="central-panel-dashboard-page">
      <header className="cr-topbar">
        <CrmLogo className="absolute left-4 top-[3px] h-7 w-7" />
        <h1>Central Panel</h1>
        <div className="cr-top-actions">
          <Link href="/admin/central-panel" className="cr-sales360-tab" aria-label="Sales 360: return to all branches" title="Return to all branches" data-testid="link-central-dashboard-sales-360"><ChartNoAxesCombined /><span>Sales 360</span></Link>
          <button type="button" className="cr-icon-btn" onClick={logout} aria-label="Log out" title="Log out" data-testid="button-central-dashboard-logout"><LogOut className="h-3.5 w-3.5" /></button>
          <span className="cr-avatar" aria-hidden="true">IF</span>
        </div>
      </header>
      <aside className="cr-nav" aria-label="Central Panel navigation">
        <Link href="/admin/central-panel?view=dashboard" className="cr-nav-link active" aria-current="page" data-testid="link-central-nav-dashboard"><Gauge /><span>Overview</span></Link>
        <Link href="/admin/central-panel?view=memberships" className="cr-nav-link" data-testid="link-central-nav-membership-packages"><Package /><span>Memberships</span></Link>
        <Link href="/admin/central-panel?view=reviews" className="cr-nav-link" data-testid="link-central-nav-reviews"><Star /><span>Reviews</span></Link>
        <Link href="/admin/central-panel?view=reports" className="cr-nav-link" data-testid="link-central-nav-reports"><ChartNoAxesCombined /><span>Reports</span></Link>
        <Link href="/admin/central-panel?view=enquiries" className="cr-nav-link" data-testid="link-central-nav-enquiries"><Inbox /><span>Enquiries</span></Link>
        <Link href="/admin/central-panel?view=targets" className="cr-nav-link" data-testid="link-central-nav-branch-targets"><Target /><span>Branch Targets</span></Link>
        <Link href="/admin/central-panel?view=staff" className="cr-nav-link" data-testid="link-central-nav-staff-management"><UserCog /><span>Staff Management</span></Link>
        <Link href="/admin/central-panel?view=agencies" className="cr-nav-link" data-testid="link-central-nav-agencies"><Building2 /><span>Agency Accounts</span></Link>
        <Link href="/admin/central-panel?view=leaves" className="cr-nav-link" data-testid="link-central-nav-leave-management"><CalendarDays /><span>Leave Management</span></Link>
        <Link href="/admin/central-panel?view=referrals" className="cr-nav-link" data-testid="link-central-nav-referrals"><Gift /><span>Refer &amp; Earn</span></Link>
        <Link href="/admin/central-panel?view=tickets" className="cr-nav-link" data-testid="link-central-nav-tickets"><TicketPercent /><span>Tickets</span></Link>
        <Link href="/admin/central-panel?view=complaints" className="cr-nav-link" data-testid="link-central-nav-complaints"><MessageCircleWarning /><span>Complaints</span></Link>
        <Link href="/admin/central-panel?view=notifications" className="cr-nav-link" data-testid="link-central-nav-notifications"><Megaphone /><span>Notifications</span></Link>
        <Link href="/admin/central-panel?view=community" className="cr-nav-link" data-testid="link-central-nav-community"><Images /><span>Community</span></Link>
        <Link href="/admin/central-panel?view=faqs" className="cr-nav-link" data-testid="link-central-nav-faqs"><HelpCircle /><span>FAQs &amp; AI Knowledge</span></Link>
        <Link href="/admin/central-panel?view=blogs" className="cr-nav-link" data-testid="link-central-nav-blogs"><BookOpen /><span>Blog Posts</span></Link>
      </aside>
      <main className="cr-main cp-dashboard-main">
        <div className="cr-breadcrumb cp-dashboard-breadcrumb"><Link href="/admin/central-panel?view=dashboard" data-testid="link-central-dashboard-home">Home</Link><span>/</span><b>Overview</b></div>
        <CentralPanelReports embedded />
        <CentralPanelDashboard />
      </main>
    </div>
  );
}

function CentralPanelEnquiries() {
  const [activeTab, setActiveTab] = useState<"enquiries" | "calls">("enquiries");
  const tabClass = (tab: "enquiries" | "calls") =>
    `min-h-11 border-b-2 px-4 py-2 text-sm font-semibold transition-colors ${
      activeTab === tab
        ? "border-[#ff6933] text-[#e85a28]"
        : "border-transparent text-slate-600 hover:text-[#e85a28]"
    }`;

  return (
    <div className="space-y-4">
      <div className="flex gap-2 border-b border-slate-200" role="tablist" aria-label="Enquiry management">
        <button
          type="button"
          role="tab"
          id="central-enquiries-tab"
          aria-selected={activeTab === "enquiries"}
          aria-controls="central-enquiries-panel"
          className={tabClass("enquiries")}
          onClick={() => setActiveTab("enquiries")}
          data-testid="tab-central-enquiries"
        >
          Enquiries
        </button>
        <button
          type="button"
          role="tab"
          id="central-call-taskboard-tab"
          aria-selected={activeTab === "calls"}
          aria-controls="central-enquiries-panel"
          className={tabClass("calls")}
          onClick={() => setActiveTab("calls")}
          data-testid="tab-central-call-taskboard"
        >
          Enquiry Call Taskboard
        </button>
      </div>
      <div
        id="central-enquiries-panel"
        role="tabpanel"
        aria-labelledby={activeTab === "enquiries" ? "central-enquiries-tab" : "central-call-taskboard-tab"}
      >
        {activeTab === "enquiries" ? <AdminLeads embedded /> : <AdminEnquiryCallTaskboard embedded />}
      </div>
    </div>
  );
}

function CentralPanelEmbeddedSection({
  active,
  title,
  children,
}: {
  active: "memberships" | "targets" | "staff" | "leaves" | "referrals" | "tickets" | "complaints" | "reviews" | "agencies" | "notifications" | "community" | "faqs" | "blogs" | "enquiries";
  title: string;
  children: ReactNode;
}) {
  const [, navigate] = useLocation();
  const logout = async () => {
    try {
      await adminApi.logout();
    } catch {
      // Keep the established admin logout destination even if the request fails.
    }
    navigate("/admin/login");
  };

  return (
    <div className="central-reference" data-testid={`central-panel-${active}-page`}>
      <header className="cr-topbar">
        <CrmLogo className="absolute left-4 top-[3px] h-7 w-7" />
        <h1>Central Panel</h1>
        <div className="cr-top-actions">
          <Link
            href="/admin/central-panel"
            className="cr-sales360-tab"
            aria-label="Sales 360: return to all branches"
            title="Return to all branches"
            data-testid="link-central-embedded-sales-360"
          >
            <ChartNoAxesCombined />
            <span>Sales 360</span>
          </Link>
          <button type="button" className="cr-icon-btn" onClick={logout} aria-label="Log out" title="Log out">
            <LogOut className="h-3.5 w-3.5" />
          </button>
          <span className="cr-avatar" aria-hidden="true">IF</span>
        </div>
      </header>
      <aside className="cr-nav" aria-label="Central Panel navigation">
        <Link href="/admin/central-panel?view=dashboard" className="cr-nav-link" data-testid="link-central-nav-dashboard">
          <Gauge /><span>Overview</span>
        </Link>
        <Link
          href="/admin/central-panel?view=memberships"
          className={`cr-nav-link${active === "memberships" ? " active" : ""}`}
          aria-current={active === "memberships" ? "page" : undefined}
          data-testid="link-central-nav-membership-packages"
        >
          <Package /><span>Memberships</span>
        </Link>
        <Link
          href="/admin/central-panel?view=reviews"
          className={`cr-nav-link${active === "reviews" ? " active" : ""}`}
          aria-current={active === "reviews" ? "page" : undefined}
          data-testid="link-central-nav-reviews"
        >
          <Star /><span>Reviews</span>
        </Link>
        <Link href="/admin/central-panel?view=reports" className="cr-nav-link" data-testid="link-central-nav-reports">
          <ChartNoAxesCombined /><span>Reports</span>
        </Link>
        <Link
          href="/admin/central-panel?view=enquiries"
          className={`cr-nav-link${active === "enquiries" ? " active" : ""}`}
          aria-current={active === "enquiries" ? "page" : undefined}
          data-testid="link-central-nav-enquiries"
        >
          <Inbox /><span>Enquiries</span>
        </Link>
        <Link
          href="/admin/central-panel?view=targets"
          className={`cr-nav-link${active === "targets" ? " active" : ""}`}
          aria-current={active === "targets" ? "page" : undefined}
          data-testid="link-central-nav-branch-targets"
        >
          <Target /><span>Branch Targets</span>
        </Link>
        <Link
          href="/admin/central-panel?view=staff"
          className={`cr-nav-link${active === "staff" ? " active" : ""}`}
          aria-current={active === "staff" ? "page" : undefined}
          data-testid="link-central-nav-staff-management"
        >
          <UserCog /><span>Staff Management</span>
        </Link>
        <Link
          href="/admin/central-panel?view=agencies"
          className={`cr-nav-link${active === "agencies" ? " active" : ""}`}
          aria-current={active === "agencies" ? "page" : undefined}
          data-testid="link-central-nav-agencies"
        >
          <Building2 /><span>Agency Accounts</span>
        </Link>
        <Link
          href="/admin/central-panel?view=leaves"
          className={`cr-nav-link${active === "leaves" ? " active" : ""}`}
          aria-current={active === "leaves" ? "page" : undefined}
          data-testid="link-central-nav-leave-management"
        >
          <CalendarDays /><span>Leave Management</span>
        </Link>
        <Link
          href="/admin/central-panel?view=referrals"
          className={`cr-nav-link${active === "referrals" ? " active" : ""}`}
          aria-current={active === "referrals" ? "page" : undefined}
          data-testid="link-central-nav-referrals"
        >
          <Gift /><span>Refer &amp; Earn</span>
        </Link>
        <Link
          href="/admin/central-panel?view=tickets"
          className={`cr-nav-link${active === "tickets" ? " active" : ""}`}
          aria-current={active === "tickets" ? "page" : undefined}
          data-testid="link-central-nav-tickets"
        >
          <TicketPercent /><span>Tickets</span>
        </Link>
        <Link
          href="/admin/central-panel?view=complaints"
          className={`cr-nav-link${active === "complaints" ? " active" : ""}`}
          aria-current={active === "complaints" ? "page" : undefined}
          data-testid="link-central-nav-complaints"
        >
          <MessageCircleWarning /><span>Complaints</span>
        </Link>
        <Link href="/admin/central-panel?view=notifications" className={`cr-nav-link${active === "notifications" ? " active" : ""}`} aria-current={active === "notifications" ? "page" : undefined} data-testid="link-central-nav-notifications">
          <Megaphone /><span>Notifications</span>
        </Link>
        <Link href="/admin/central-panel?view=community" className={`cr-nav-link${active === "community" ? " active" : ""}`} aria-current={active === "community" ? "page" : undefined} data-testid="link-central-nav-community">
          <Images /><span>Community</span>
        </Link>
        <Link href="/admin/central-panel?view=faqs" className={`cr-nav-link${active === "faqs" ? " active" : ""}`} aria-current={active === "faqs" ? "page" : undefined} data-testid="link-central-nav-faqs">
          <HelpCircle /><span>FAQs &amp; AI Knowledge</span>
        </Link>
        <Link href="/admin/central-panel?view=blogs" className={`cr-nav-link${active === "blogs" ? " active" : ""}`} aria-current={active === "blogs" ? "page" : undefined} data-testid="link-central-nav-blogs">
          <BookOpen /><span>Blog Posts</span>
        </Link>
      </aside>
      <main className="cr-main">
        <div className="cr-breadcrumb">
          <Link href="/admin/central-panel?view=dashboard">Home</Link><span>/</span><b>{title}</b>
        </div>
        {children}
      </main>
      <footer className="cr-footer">www.iconicfitnessindia.com</footer>
    </div>
  );
}

export default function CentralPanel() {
  const [, navigate] = useLocation();
  const search = useSearch();
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  useEffect(() => {
    let mounted = true;
    adminApi.me().then((user) => {
      if (!mounted) return;
      if (user.role === "admin" || user.role === "superadmin") setAuthorized(true);
      else {
        setAuthorized(false);
        navigate("/admin");
      }
    }).catch(() => {
      if (mounted) navigate("/admin/login");
    });
    return () => { mounted = false; };
  }, [navigate]);
  // Phones show the menu as a sideways-scrolling row: keep the current page's chip in view.
  useEffect(() => {
    if (!authorized) return;
    const id = requestAnimationFrame(() => {
      document.querySelector(".cr-nav .cr-nav-link.active")?.scrollIntoView({ block: "nearest", inline: "center" });
    });
    return () => cancelAnimationFrame(id);
  }, [authorized, search]);
  if (authorized !== true) {
    return (
      <div className="theme-portal min-h-[100dvh] p-6">
        <div className="mx-auto mt-16 max-w-md rounded-2xl border border-lime-200 bg-white p-7 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#eff6e2] text-[#5a8530]"><ShieldCheck className="h-6 w-6" /></div>
          <h1 className="mt-4 text-lg font-bold text-slate-900">Checking admin access</h1>
          <p className="mt-2 text-sm text-slate-500">Central Panel is available to Iconic Fitness admins.</p>
          <Link href="/admin" className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-[#5a8530]" data-testid="link-central-return"><ArrowLeft className="h-4 w-4" /> Return to admin</Link>
        </div>
      </div>
    );
  }
  const view = new URLSearchParams(search).get("view");
  if (view === "reports") return <CentralPanelReports />;
  if (view === "dashboard") return <CentralPanelDashboardPage />;
  if (view === "enquiries") {
    return (
      <CentralPanelEmbeddedSection active="enquiries" title="Enquiries">
        <CentralPanelEnquiries />
      </CentralPanelEmbeddedSection>
    );
  }
  if (view === "memberships") {
    return (
      <CentralPanelEmbeddedSection active="memberships" title="Memberships">
        <MembershipsContent embedded />
      </CentralPanelEmbeddedSection>
    );
  }
  if (view === "reviews") {
    return (
      <CentralPanelEmbeddedSection active="reviews" title="Reviews">
        <ReviewsContent />
      </CentralPanelEmbeddedSection>
    );
  }
  if (view === "agencies") {
    return (
      <CentralPanelEmbeddedSection active="agencies" title="Agency Accounts">
        <AgencyAccountsContent embedded />
      </CentralPanelEmbeddedSection>
    );
  }
  if (view === "targets") {
    return (
      <CentralPanelEmbeddedSection active="targets" title="Branch Targets">
        <BranchSalesTargetsContent embedded />
      </CentralPanelEmbeddedSection>
    );
  }
  if (view === "staff") {
    return (
      <CentralPanelEmbeddedSection active="staff" title="Staff Management">
        <AdminStaffManagement embedded />
      </CentralPanelEmbeddedSection>
    );
  }
  if (view === "leaves") {
    return (
      <CentralPanelEmbeddedSection active="leaves" title="Leave Management">
        <CentralPanelLeaveManagement />
      </CentralPanelEmbeddedSection>
    );
  }
  if (view === "referrals") {
    return (
      <CentralPanelEmbeddedSection active="referrals" title="Refer & Earn">
        <ReferAndEarnContent />
      </CentralPanelEmbeddedSection>
    );
  }
  if (view === "tickets") {
    return (
      <CentralPanelEmbeddedSection active="tickets" title="Tickets">
        <TicketsContent embedded />
      </CentralPanelEmbeddedSection>
    );
  }
  if (view === "complaints") {
    return (
      <CentralPanelEmbeddedSection active="complaints" title="Complaints">
        <ComplaintsContent />
      </CentralPanelEmbeddedSection>
    );
  }
  if (view === "notifications") {
    return (
      <CentralPanelEmbeddedSection active="notifications" title="Notifications">
        <AdminNotifications embedded />
      </CentralPanelEmbeddedSection>
    );
  }
  if (view === "community") {
    return (
      <CentralPanelEmbeddedSection active="community" title="Community">
        <AdminCommunity embedded />
      </CentralPanelEmbeddedSection>
    );
  }
  if (view === "faqs") {
    return (
      <CentralPanelEmbeddedSection active="faqs" title="FAQs & AI Knowledge">
        <AdminFaqs embedded />
      </CentralPanelEmbeddedSection>
    );
  }
  if (view === "blogs") {
    return (
      <CentralPanelEmbeddedSection active="blogs" title="Blog Posts">
        <AdminBlogManagement embedded />
      </CentralPanelEmbeddedSection>
    );
  }
  return <CentralBranchSelection />;
}
