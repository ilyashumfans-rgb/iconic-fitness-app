import { useEffect, useMemo, useRef, useState } from "react";
import {
  getGetCentralPanelFiltersQueryKey,
  getGetCentralPanelLeadsQueryKey,
  getGetCentralPanelRevenueQueryKey,
  useGetCentralPanelFilters,
  useGetCentralPanelLeads,
  useGetCentralPanelRevenue,
} from "@workspace/api-client-react";
import type { GetCentralPanelLeadsParams, GetCentralPanelRevenueParams } from "@workspace/api-client-react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  ArrowDownToLine,
  CalendarDays,
  Check,
  ChevronDown,
  CircleAlert,
  Clock3,
  Moon,
  Printer,
  RefreshCw,
  Sun,
  UsersRound,
} from "lucide-react";
import "./central-panel-dashboard.css";

type Range = "today" | "week" | "month" | "all_time";
type DashboardFilters = { range: Range; city: string; gymId: number | null };

const RANGE_LABELS: Record<Range, string> = {
  today: "Today",
  week: "This week",
  month: "This month",
  all_time: "All time",
};
const REFRESH_OPTIONS = [
  { label: "Every 5 minutes", value: 5 * 60 * 1000 },
  { label: "Every 15 minutes", value: 15 * 60 * 1000 },
  { label: "Every hour", value: 60 * 60 * 1000 },
];

const money = (value: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
const count = (value: number) => new Intl.NumberFormat("en-IN").format(value);

function formatBucket(bucket: string, range: Range) {
  const date = range === "today"
    ? new Date(`${bucket}:00+05:30`)
    : /^\d{4}-\d{2}-\d{2}$/.test(bucket)
      ? new Date(`${bucket}T12:00:00Z`)
      : new Date(`${bucket}-01T12:00:00Z`);
  if (!Number.isNaN(date.getTime())) {
    if (range === "today") return date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
    if (range === "all_time") return date.toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "Asia/Kolkata" });
    return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  }
  return bucket;
}

function downloadTrendCsv(rows: Array<{ bucket: string; salesInr: number; collectedInr: number; pendingInr: number }>) {
  const csvRows = [
    ["Bucket (IST)", "Sales (INR)", "Collected (INR)", "Pending (INR)"],
    ...rows.map((point) => [point.bucket, point.salesInr, point.collectedInr, point.pendingInr]),
  ];
  const csv = csvRows.map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "iconic-fitness-sales-trend.csv";
  link.click();
  URL.revokeObjectURL(url);
}

function DashboardTooltip({ active, payload, label, isDark }: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number; color?: string }>;
  label?: string;
  isDark: boolean;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className={`cp-tooltip${isDark ? " is-dark" : ""}`}>
      <strong>{label}</strong>
      {payload.map((item) => (
        <div className="cp-tooltip-row" key={item.name}>
          <span><i style={{ background: item.color }} />{item.name}</span>
          <b>{money(Number(item.value ?? 0))}</b>
        </div>
      ))}
    </div>
  );
}

export default function CentralPanelDashboard() {
  const [draft, setDraft] = useState<DashboardFilters>({ range: "today", city: "", gymId: null });
  const [applied, setApplied] = useState<DashboardFilters>({ range: "today", city: "", gymId: null });
  const [isDark, setIsDark] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [refreshInterval, setRefreshInterval] = useState(5 * 60 * 1000);
  const [menuOpen, setMenuOpen] = useState(false);
  const [isSpinning, setIsSpinning] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const filtersQuery = useGetCentralPanelFilters({
    query: { queryKey: getGetCentralPanelFiltersQueryKey() },
  });
  const params = useMemo(() => ({
    range: applied.range,
    ...(applied.city ? { city: applied.city } : {}),
    ...(applied.gymId ? { gymId: applied.gymId } : {}),
  }), [applied]);
  const revenueQuery = useGetCentralPanelRevenue(params as GetCentralPanelRevenueParams, {
    query: {
      queryKey: getGetCentralPanelRevenueQueryKey(params),
      staleTime: 5 * 60 * 1000,
      refetchOnWindowFocus: false,
      refetchInterval: autoRefresh ? refreshInterval : false,
    },
  });
  const leadsQuery = useGetCentralPanelLeads(params as GetCentralPanelLeadsParams, {
    query: {
      queryKey: getGetCentralPanelLeadsQueryKey(params),
      staleTime: 5 * 60 * 1000,
      refetchOnWindowFocus: false,
      refetchInterval: autoRefresh ? refreshInterval : false,
    },
  });

  const loading = revenueQuery.isLoading || leadsQuery.isLoading || revenueQuery.isFetching || leadsQuery.isFetching;
  const hasError = revenueQuery.isError || leadsQuery.isError;
  const dataUpdatedAt = Math.max(revenueQuery.dataUpdatedAt, leadsQuery.dataUpdatedAt);
  const lastRefreshed = dataUpdatedAt
    ? new Date(dataUpdatedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })
    : null;
  const branches = filtersQuery.data?.branches ?? [];
  const cityBranches = useMemo(
    () => branches.filter((branch) => !draft.city || branch.city === draft.city),
    [branches, draft.city],
  );
  const trend = revenueQuery.data?.trend ?? [];
  const chartData = useMemo(() => trend.map((point) => ({
    ...point,
    label: formatBucket(point.bucket, applied.range),
  })), [trend, applied.range]);
  useEffect(() => {
    if (loading) {
      setIsSpinning(true);
      return;
    }
    const timeout = window.setTimeout(() => setIsSpinning(false), 600);
    return () => window.clearTimeout(timeout);
  }, [loading]);

  useEffect(() => {
    const closeOnOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutside);
    return () => document.removeEventListener("mousedown", closeOnOutside);
  }, []);

  const refresh = () => {
    void Promise.all([revenueQuery.refetch(), leadsQuery.refetch()]);
  };
  const onCityChange = (city: string) => setDraft((current) => ({ ...current, city, gymId: null }));
  const metrics = [
    { label: "Total leads", value: leadsQuery.data ? count(leadsQuery.data.totals.total) : "—", note: "Created in selected period", icon: UsersRound, tone: "blue" },
    { label: "Sales", value: revenueQuery.data ? money(revenueQuery.data.totals.salesInr) : "—", note: "Membership, PT & desk bills", icon: Activity, tone: "orange" },
    { label: "Converted leads", value: leadsQuery.data ? count(leadsQuery.data.totals.converted) : "—", note: "Converted in selected period", icon: Check, tone: "violet" },
    { label: "Pending leads", value: leadsQuery.data ? count(leadsQuery.data.totals.open) : "—", note: "New, contacted or qualified", icon: CircleAlert, tone: "blue" },
    { label: "Scheduled follow-ups", value: leadsQuery.data ? count(leadsQuery.data.totals.followUps) : "—", note: "Active leads with a scheduled follow-up", icon: CalendarDays, tone: "amber" },
    { label: "Assigned today", value: leadsQuery.data ? count(leadsQuery.data.totals.assignedToday) : "—", note: "New today and already assigned", icon: Clock3, tone: "slate" },
  ];

  return (
    <section className={`central-dashboard cp-premium${isDark ? " cp-dark" : ""}`} aria-label="Central Panel dashboard">
      <div className="cp-shell">
        <header className="cp-header">
          <div className="cp-heading">
            <div className="cp-eyebrow"><span className="cp-live-dot" /> ICONIC FITNESS <span className="cp-eyebrow-divider">/</span> CENTRAL PANEL</div>
            <h1>Network overview</h1>
            <p>Sales and lead health across every branch.</p>
            <div className="cp-source-row" aria-label="Data sources">
              <span className="cp-source-label">Sources</span>
              <span className="cp-source-badge">App DB</span>
              <span className="cp-source-badge">Online checkouts</span>
              <span className="cp-source-badge">Desk bills</span>
            </div>
            <div className="cp-refreshed" aria-live="polite">
              {lastRefreshed ? <>Last refreshed <strong>{lastRefreshed}</strong></> : "Waiting for first data refresh"}
              {autoRefresh && <span className="cp-auto-label">Auto-refresh on · {REFRESH_OPTIONS.find((option) => option.value === refreshInterval)?.label}</span>}
            </div>
          </div>
          <div className="cp-actions">
            <div className="cp-refresh-wrap" ref={menuRef}>
              <div className="cp-split-refresh" aria-label="Refresh controls">
                <button type="button" className="cp-refresh-main" onClick={refresh} disabled={loading} data-testid="button-central-dashboard-refresh">
                  <RefreshCw className={isSpinning ? "cp-spin" : ""} size={15} />
                  <span>Refresh</span>
                </button>
                <span className="cp-split-divider" />
                <button type="button" className="cp-refresh-menu-trigger" onClick={() => setMenuOpen((open) => !open)} aria-label="Auto-refresh options" aria-expanded={menuOpen} data-testid="button-central-auto-menu">
                  <ChevronDown size={15} />
                </button>
              </div>
              {menuOpen && (
                <div className="cp-refresh-menu" role="menu">
                  <div className="cp-menu-title">Automatic refresh</div>
                  <button type="button" className="cp-menu-option" role="menuitem" onClick={() => { setAutoRefresh(false); setMenuOpen(false); }} data-testid="button-central-auto-off">
                    <span>Off</span>{!autoRefresh && <Check size={15} />}
                  </button>
                  {REFRESH_OPTIONS.map((option) => (
                    <button
                      type="button"
                      className="cp-menu-option"
                      role="menuitem"
                      key={option.value}
                      onClick={() => { setRefreshInterval(option.value); setAutoRefresh(true); setMenuOpen(false); }}
                      data-testid={`button-central-auto-${option.value}`}
                    >
                      <span>{option.label}</span>{autoRefresh && refreshInterval === option.value && <Check size={15} />}
                    </button>
                  ))}
                  <p className="cp-menu-footnote">Updates no more often than every 5 minutes.</p>
                </div>
              )}
            </div>
            <button type="button" className="cp-icon-action" onClick={() => window.print()} aria-label="Print or save as PDF" title="Print or save as PDF" data-testid="button-central-print">
              <Printer size={16} />
            </button>
            <button type="button" className="cp-icon-action" onClick={() => setIsDark((dark) => !dark)} aria-label={isDark ? "Switch dashboard to light mode" : "Switch dashboard to dark mode"} title={isDark ? "Light mode" : "Dark mode"} data-testid="button-central-dark-mode">
              {isDark ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          </div>
        </header>

        <section className="cp-filter-panel" aria-label="Dashboard filters">
          <div className="cp-filter-intro"><span className="cp-filter-kicker">FILTER VIEW</span><span>Set the scope, then apply all filters together.</span></div>
          <div className="cp-filter-controls">
            <label className="cp-filter-field">
              <span>Date range</span>
              <select aria-label="Date range" value={draft.range} onChange={(event) => setDraft({ ...draft, range: event.target.value as Range })} data-testid="select-central-dashboard-range">
                {Object.entries(RANGE_LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
              </select>
            </label>
            <label className="cp-filter-field">
              <span>City</span>
              <select aria-label="City" value={draft.city} onChange={(event) => onCityChange(event.target.value)} disabled={filtersQuery.isLoading || filtersQuery.isError} data-testid="select-central-dashboard-city">
                <option value="">All cities</option>
                {(filtersQuery.data?.cities ?? []).map((city) => <option value={city} key={city}>{city}</option>)}
              </select>
            </label>
            <label className="cp-filter-field cp-location-field">
              <span>Location</span>
              <select aria-label="Location" value={draft.gymId ?? ""} onChange={(event) => setDraft({ ...draft, gymId: event.target.value ? Number(event.target.value) : null })} disabled={filtersQuery.isLoading || filtersQuery.isError || cityBranches.length === 0} data-testid="select-central-dashboard-branch">
                <option value="">All locations</option>
                {cityBranches.map((branch) => <option key={branch.gymId} value={branch.gymId}>{branch.businessName || branch.branch}</option>)}
              </select>
            </label>
            <button type="button" className="cp-apply-button" onClick={() => setApplied(draft)} data-testid="button-central-dashboard-apply">Go <span aria-hidden="true">→</span></button>
          </div>
          {filtersQuery.isError && <div className="cp-filter-error" role="alert">Branch filters could not be loaded. <button type="button" onClick={() => void filtersQuery.refetch()} data-testid="button-central-dashboard-retry-filters">Retry</button></div>}
        </section>

        {hasError && (
          <div className="cp-error-banner" role="alert" data-testid="status-central-dashboard-error">
            <CircleAlert size={18} />
            <div><strong>Some dashboard data could not be loaded.</strong><span>Retry to reload sales and lead metrics for this view.</span></div>
            <button type="button" onClick={refresh}>Retry</button>
          </div>
        )}

        <div className="cp-section-heading">
          <div><span className="cp-section-index">01</span><h2>At a glance</h2></div>
          <span className="cp-period-chip">{RANGE_LABELS[applied.range]}{applied.city ? ` · ${applied.city}` : ""}</span>
        </div>
        <div className="cp-metrics-grid">
          {metrics.map((metric, index) => {
            const Icon = metric.icon;
            const unavailable = (index === 1 ? revenueQuery.isError : leadsQuery.isError);
            return (
              <article className={`cp-metric-card cp-tone-${metric.tone}`} key={metric.label} data-testid={`card-central-metric-${metric.label.toLowerCase().replaceAll(" ", "-")}`}>
                <div className="cp-metric-top"><span>{metric.label}</span><span className="cp-metric-icon"><Icon size={17} /></span></div>
                {loading && !unavailable ? <div className="cp-skeleton cp-value-skeleton" aria-label={`Loading ${metric.label}`} /> : (
                  <strong className={unavailable ? "cp-unavailable" : ""}>{unavailable ? "—" : metric.value}</strong>
                )}
                <p>{metric.note}</p>
              </article>
            );
          })}
        </div>

        <section className="cp-chart-panel" aria-labelledby="cp-chart-title">
          <div className="cp-chart-header">
            <div>
              <div className="cp-chart-overline">02 <span>SALES PERFORMANCE</span></div>
              <h2 id="cp-chart-title">Sales over time</h2>
              <p>{revenueQuery.data?.trendNote || "Sales trend for the selected date range, in Indian Standard Time."}</p>
            </div>
            <button type="button" className="cp-export-button" onClick={() => downloadTrendCsv(trend)} disabled={loading || hasError || trend.length === 0} data-testid="button-central-chart-csv">
              <ArrowDownToLine size={15} /><span>Export CSV</span>
            </button>
          </div>
          <div className="cp-chart-legend" aria-label="Chart series">
            <span><i className="legend-sales" />Sales</span>
            <span><i className="legend-collected" />Collected</span>
            <span><i className="legend-pending" />Pending</span>
          </div>
          {loading ? (
            <div className="cp-chart-skeleton" role="status" aria-label="Loading sales trend">
              <div className="cp-chart-skeleton-grid"><i /><i /><i /><i /></div><div className="cp-chart-skeleton-line" />
            </div>
          ) : revenueQuery.isError ? (
            <div className="cp-chart-state"><CircleAlert size={21} /><strong>Sales trend unavailable</strong><button type="button" onClick={() => void revenueQuery.refetch()}>Retry chart</button></div>
          ) : trend.length === 0 ? (
            <div className="cp-chart-state"><Activity size={22} /><strong>No sales trend for this view</strong><span>Try another date range or branch.</span></div>
          ) : (
            <div className="cp-chart" role="img" aria-label={`Sales, collected and pending revenue trend. ${revenueQuery.data?.trendNote ?? ""}`}>
              <ResponsiveContainer width="100%" height={290} debounce={0}>
                <ComposedChart data={chartData} margin={{ top: 10, right: 12, bottom: 4, left: 4 }}>
                  <defs>
                    <linearGradient id="cpSalesFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#5577a6" stopOpacity={0.18} />
                      <stop offset="100%" stopColor="#5577a6" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke={isDark ? "rgba(189, 202, 221, .14)" : "#e8edf4"} strokeDasharray="3 5" />
                  <XAxis dataKey="label" axisLine={false} tickLine={false} minTickGap={28} tick={{ fontSize: 11, fill: isDark ? "#a9b5c6" : "#657287" }} />
                  <YAxis axisLine={false} tickLine={false} width={58} tickFormatter={(value: number) => `₹${new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(value)}`} tick={{ fontSize: 11, fill: isDark ? "#a9b5c6" : "#657287" }} />
                  <Tooltip content={<DashboardTooltip isDark={isDark} />} cursor={{ stroke: isDark ? "#8194af" : "#a7b3c3", strokeDasharray: "3 3" }} />
                  <Area type="monotone" dataKey="salesInr" name="Sales" stroke="#5577a6" strokeWidth={3} fill="url(#cpSalesFill)" activeDot={{ r: 5, fill: "#5577a6", stroke: isDark ? "#263244" : "#ffffff", strokeWidth: 2 }} isAnimationActive={false} />
                  <Line type="monotone" dataKey="collectedInr" name="Collected" stroke="#cc795d" strokeWidth={2.4} dot={false} activeDot={{ r: 4, fill: "#cc795d" }} isAnimationActive={false} />
                  <Line type="monotone" dataKey="pendingInr" name="Pending" stroke={isDark ? "#9caac0" : "#8c99aa"} strokeWidth={2} strokeDasharray="5 4" dot={false} activeDot={{ r: 4, fill: isDark ? "#9caac0" : "#8c99aa" }} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="cp-chart-footnote"><span>Sales include online membership/PT checkouts and desk bills; failed online payments are excluded.</span><span>Grouped by record creation time (IST), which may differ from payment time.</span></div>
        </section>

        <footer className="cp-footer"><span>ICONIC FITNESS · CENTRAL OPERATIONS</span><span>Data shown for {RANGE_LABELS[applied.range].toLowerCase()} · Source figures reflect the applied filters</span></footer>
      </div>
    </section>
  );
}
