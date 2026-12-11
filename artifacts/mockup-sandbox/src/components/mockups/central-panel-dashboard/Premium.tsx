import { useEffect, useMemo, useRef, useState } from "react";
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
import "./_group.css";

type Range = "today" | "week" | "month" | "all_time";
type DashboardFilters = { range: Range; city: string; gymId: number | null };
type MockParams = { range?: Range; city?: string; gymId?: number };
type MockBranch = { gymId: number; businessName: string; city: string; branch: string };

// Static illustrative data matching the generated API response contracts.
const MOCK_UPDATED_AT = new Date("2026-11-30T11:21:00Z").getTime();
const MOCK_BRANCHES: MockBranch[] = [
  { gymId: 101, businessName: "Iconic Fitness — Indiranagar", city: "Bengaluru", branch: "Indiranagar" },
  { gymId: 102, businessName: "Iconic Fitness — HSR Layout", city: "Bengaluru", branch: "HSR Layout" },
  { gymId: 103, businessName: "Iconic Fitness — Bandra", city: "Mumbai", branch: "Bandra West" },
];
const MOCK_REVENUE_ROWS = [
  { ...MOCK_BRANCHES[0], salesInr: 11_000, collectedInr: 8_300, pendingInr: 2_700 },
  { ...MOCK_BRANCHES[1], salesInr: 8_759, collectedInr: 6_200, pendingInr: 2_559 },
  { ...MOCK_BRANCHES[2], salesInr: 7_600, collectedInr: 5_800, pendingInr: 1_800 },
];
const MOCK_LEAD_ROWS = [
  { ...MOCK_BRANCHES[0], total: 18, open: 11, converted: 7, followUps: 4, assignedToday: 2 },
  { ...MOCK_BRANCHES[1], total: 14, open: 9, converted: 5, followUps: 3, assignedToday: 2 },
  { ...MOCK_BRANCHES[2], total: 11, open: 7, converted: 4, followUps: 2, assignedToday: 1 },
];
const MOCK_TRENDS: Record<Range, Array<{ bucket: string; salesInr: number; collectedInr: number; pendingInr: number }>> = {
  today: [
    { bucket: "08:00", salesInr: 1_200, collectedInr: 900, pendingInr: 300 },
    { bucket: "09:00", salesInr: 2_200, collectedInr: 1_600, pendingInr: 600 },
    { bucket: "10:00", salesInr: 3_100, collectedInr: 2_300, pendingInr: 800 },
    { bucket: "11:00", salesInr: 3_600, collectedInr: 2_700, pendingInr: 900 },
    { bucket: "12:00", salesInr: 4_200, collectedInr: 3_100, pendingInr: 1_100 },
    { bucket: "13:00", salesInr: 3_359, collectedInr: 2_500, pendingInr: 859 },
    { bucket: "14:00", salesInr: 4_800, collectedInr: 3_500, pendingInr: 1_300 },
    { bucket: "15:00", salesInr: 4_900, collectedInr: 3_700, pendingInr: 1_200 },
  ],
  week: [
    { bucket: "2026-11-24", salesInr: 2_100, collectedInr: 1_560, pendingInr: 540 },
    { bucket: "2026-11-25", salesInr: 3_050, collectedInr: 2_260, pendingInr: 790 },
    { bucket: "2026-11-26", salesInr: 3_600, collectedInr: 2_670, pendingInr: 930 },
    { bucket: "2026-11-27", salesInr: 4_150, collectedInr: 3_070, pendingInr: 1_080 },
    { bucket: "2026-11-28", salesInr: 4_300, collectedInr: 3_190, pendingInr: 1_110 },
    { bucket: "2026-11-29", salesInr: 4_559, collectedInr: 3_380, pendingInr: 1_179 },
    { bucket: "2026-11-30", salesInr: 5_600, collectedInr: 4_170, pendingInr: 1_430 },
  ],
  month: [
    { bucket: "2026-11-01", salesInr: 1_100, collectedInr: 820, pendingInr: 280 },
    { bucket: "2026-11-04", salesInr: 1_650, collectedInr: 1_220, pendingInr: 430 },
    { bucket: "2026-11-07", salesInr: 2_300, collectedInr: 1_700, pendingInr: 600 },
    { bucket: "2026-11-10", salesInr: 2_850, collectedInr: 2_110, pendingInr: 740 },
    { bucket: "2026-11-13", salesInr: 3_400, collectedInr: 2_520, pendingInr: 880 },
    { bucket: "2026-11-16", salesInr: 3_750, collectedInr: 2_780, pendingInr: 970 },
    { bucket: "2026-11-19", salesInr: 4_200, collectedInr: 3_110, pendingInr: 1_090 },
    { bucket: "2026-11-22", salesInr: 4_559, collectedInr: 3_380, pendingInr: 1_179 },
    { bucket: "2026-11-25", salesInr: 5_550, collectedInr: 4_110, pendingInr: 1_440 },
  ],
  all_time: [
    { bucket: "2026-04", salesInr: 1_100, collectedInr: 820, pendingInr: 280 },
    { bucket: "2026-05", salesInr: 1_650, collectedInr: 1_220, pendingInr: 430 },
    { bucket: "2026-06", salesInr: 2_300, collectedInr: 1_700, pendingInr: 600 },
    { bucket: "2026-07", salesInr: 2_850, collectedInr: 2_110, pendingInr: 740 },
    { bucket: "2026-08", salesInr: 3_400, collectedInr: 2_520, pendingInr: 880 },
    { bucket: "2026-09", salesInr: 3_750, collectedInr: 2_780, pendingInr: 970 },
    { bucket: "2026-10", salesInr: 4_200, collectedInr: 3_110, pendingInr: 1_090 },
    { bucket: "2026-11", salesInr: 10_109, collectedInr: 7_480, pendingInr: 2_629 },
  ],
};

function filterMockRows<T extends MockBranch>(rows: T[], params: MockParams = {}) {
  return rows.filter((row) => (!params.city || row.city === params.city) && (!params.gymId || row.gymId === params.gymId));
}

function useGetCentralPanelFilters() {
  const [dataUpdatedAt, setDataUpdatedAt] = useState(MOCK_UPDATED_AT);
  return {
    data: { cities: ["Bengaluru", "Mumbai"], branches: MOCK_BRANCHES },
    isLoading: false,
    isError: false,
    dataUpdatedAt,
    refetch: async () => { setDataUpdatedAt(Date.now()); },
  };
}

function useGetCentralPanelRevenue(params: MockParams = {}) {
  const [dataUpdatedAt, setDataUpdatedAt] = useState(MOCK_UPDATED_AT);
  const rows = filterMockRows(MOCK_REVENUE_ROWS, params);
  return {
    data: {
      totals: { salesInr: rows.reduce((sum, row) => sum + row.salesInr, 0) },
      rows,
      trend: MOCK_TRENDS[params.range ?? "today"],
      trendNote: params.range === "today"
        ? "Hourly sales trend for today (IST)."
        : `Sales trend for ${RANGE_LABELS[params.range ?? "today"].toLowerCase()} (IST).`,
    },
    isLoading: false,
    isFetching: false,
    isError: false,
    dataUpdatedAt,
    refetch: async () => { setDataUpdatedAt(Date.now()); },
  };
}

function useGetCentralPanelLeads(params: MockParams = {}) {
  const [dataUpdatedAt, setDataUpdatedAt] = useState(MOCK_UPDATED_AT);
  const rows = filterMockRows(MOCK_LEAD_ROWS, params);
  return {
    data: {
      totals: {
        total: rows.reduce((sum, row) => sum + row.total, 0),
        converted: rows.reduce((sum, row) => sum + row.converted, 0),
        open: rows.reduce((sum, row) => sum + row.open, 0),
        followUps: rows.reduce((sum, row) => sum + row.followUps, 0),
        assignedToday: rows.reduce((sum, row) => sum + row.assignedToday, 0),
      },
      rows,
    },
    isLoading: false,
    isFetching: false,
    isError: false,
    dataUpdatedAt,
    refetch: async () => { setDataUpdatedAt(Date.now()); },
  };
}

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

export function Premium() {
  const [draft, setDraft] = useState<DashboardFilters>({ range: "today", city: "", gymId: null });
  const [applied, setApplied] = useState<DashboardFilters>({ range: "today", city: "", gymId: null });
  const [isDark, setIsDark] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [refreshInterval, setRefreshInterval] = useState(5 * 60 * 1000);
  const [menuOpen, setMenuOpen] = useState(false);
  const [isSpinning, setIsSpinning] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const filtersQuery = useGetCentralPanelFilters();
  const params = useMemo(() => ({
    range: applied.range,
    ...(applied.city ? { city: applied.city } : {}),
    ...(applied.gymId ? { gymId: applied.gymId } : {}),
  }), [applied]);
  const revenueQuery = useGetCentralPanelRevenue(params);
  const leadsQuery = useGetCentralPanelLeads(params);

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
  const branchRows = useMemo(() => {
    const revenueRows = revenueQuery.data?.rows ?? [];
    const leadRows = leadsQuery.data?.rows ?? [];
    const leadByGym = new Map(leadRows.map((row) => [row.gymId, row]));
    const revenueByGym = new Map(revenueRows.map((row) => [row.gymId, row]));
    const gymIds = new Set([...revenueByGym.keys(), ...leadByGym.keys()]);
    return Array.from(gymIds, (gymId) => {
      const revenue = revenueByGym.get(gymId);
      const lead = leadByGym.get(gymId);
      return {
        gymId,
        businessName: revenue?.businessName ?? lead?.businessName ?? "",
        city: revenue?.city ?? lead?.city ?? "",
        branch: revenue?.branch ?? lead?.branch ?? "",
        salesInr: revenue?.salesInr ?? 0,
        collectedInr: revenue?.collectedInr ?? 0,
        pendingInr: revenue?.pendingInr ?? 0,
        leads: lead,
      };
    }).sort((a, b) => b.salesInr - a.salesInr);
  }, [revenueQuery.data?.rows, leadsQuery.data?.rows]);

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
  useEffect(() => {
    if (!autoRefresh) return;
    const interval = window.setInterval(() => {
      void Promise.all([revenueQuery.refetch(), leadsQuery.refetch()]);
    }, refreshInterval);
    return () => window.clearInterval(interval);
  }, [autoRefresh, refreshInterval]);
  const onCityChange = (city: string) => setDraft((current) => ({ ...current, city, gymId: null }));
  const metrics = [
    { label: "Total leads", value: leadsQuery.data ? count(leadsQuery.data.totals.total) : "—", note: "Created in selected period", icon: UsersRound, tone: "lime" },
    { label: "Sales", value: revenueQuery.data ? money(revenueQuery.data.totals.salesInr) : "—", note: "Membership, PT & desk bills", icon: Activity, tone: "orange" },
    { label: "Converted leads", value: leadsQuery.data ? count(leadsQuery.data.totals.converted) : "—", note: "Converted in selected period", icon: Check, tone: "green" },
    { label: "Pending leads", value: leadsQuery.data ? count(leadsQuery.data.totals.open) : "—", note: "New, contacted or qualified", icon: CircleAlert, tone: "blue" },
    { label: "Scheduled follow-ups", value: leadsQuery.data ? count(leadsQuery.data.totals.followUps) : "—", note: "Active leads with a scheduled follow-up", icon: CalendarDays, tone: "amber" },
    { label: "Assigned today", value: leadsQuery.data ? count(leadsQuery.data.totals.assignedToday) : "—", note: "New today and already assigned", icon: Clock3, tone: "slate" },
  ];

  return (
    <section className={`central-dashboard cp-premium${isDark ? " cp-dark" : ""}`} aria-label="Central Panel dashboard">
      <style>{`
        .cp-premium {
          --cp-page: #edf0e8; --cp-surface: #fbfcf7; --cp-surface-soft: #f2f5ec;
          --cp-ink: #17221d; --cp-muted: #68776d; --cp-line: #d9e0d4;
          --cp-lime: #b8f04b; --cp-lime-dark: #436b25; --cp-lime-wash: #edf7d9;
          --cp-orange: #e8754e; --cp-shadow: 0 14px 40px rgba(35, 52, 40, .07);
          min-height: 100%; padding: 30px clamp(16px, 3vw, 48px) 28px;
          font-family: "Plus Jakarta Sans", "DM Sans", sans-serif;
          background:
            radial-gradient(ellipse at 91% 0%, rgba(184,240,75,.13), transparent 23rem),
            var(--cp-page);
          font-size: 13px;
        }
        .cp-premium.cp-dark {
          --cp-page: #101b17; --cp-surface: #17241e; --cp-surface-soft: #202f26;
          --cp-ink: #f1f5e8; --cp-muted: #a4b2a5; --cp-line: #304238;
          --cp-lime: #c5f66b; --cp-lime-dark: #c5f66b; --cp-lime-wash: #293b26;
          --cp-orange: #f18a61; --cp-shadow: 0 14px 40px rgba(0,0,0,.18);
        }
        .cp-premium .cp-shell { width: min(100%, 1540px); }
        .cp-premium .cp-header { align-items: center; padding: 8px 0 27px; }
        .cp-premium .cp-eyebrow { color: #71816e; font-size: 9px; letter-spacing: .16em; }
        .cp-premium .cp-live-dot { width: 8px; height: 8px; background: #8bbd43; box-shadow: 0 0 0 4px rgba(139,189,67,.14); }
        .cp-premium .cp-heading h1 { margin: 14px 0 5px; font-size: clamp(31px, 3.5vw, 45px); font-weight: 800; letter-spacing: -.065em; line-height: 1.02; }
        .cp-premium .cp-heading > p { font-size: 14px; }
        .cp-premium .cp-source-row { margin-top: 17px; gap: 7px; }
        .cp-premium .cp-source-label { font-size: 10px; text-transform: uppercase; letter-spacing: .09em; font-weight: 700; }
        .cp-premium .cp-source-badge { border-radius: 99px; padding: 5px 10px; font-size: 9px; }
        .cp-premium .cp-source-badge:first-of-type { color: #79401f; background: #fff0df; border-color: #f0dac5; }
        .cp-premium .cp-refreshed { margin-top: 12px; font-size: 10px; }
        .cp-premium .cp-actions { gap: 9px; padding-top: 0; }
        .cp-premium .cp-split-refresh { height: 42px; border-radius: 9px; background: var(--cp-ink); color: var(--cp-surface); border-color: var(--cp-ink); box-shadow: 0 7px 18px rgba(23,34,29,.14); }
        .cp-premium .cp-refresh-main, .cp-premium .cp-refresh-menu-trigger { color: inherit; }
        .cp-premium .cp-refresh-main { padding: 0 15px; font-weight: 700; }
        .cp-premium .cp-refresh-main:hover, .cp-premium .cp-refresh-menu-trigger:hover { background: rgba(255,255,255,.12); }
        .cp-premium .cp-split-divider { background: rgba(255,255,255,.25); }
        .cp-premium .cp-icon-action { width: 42px; height: 42px; border-radius: 9px; }
        .cp-premium .cp-filter-panel { margin-bottom: 27px; padding: 18px 20px 20px; border-radius: 13px; box-shadow: 0 8px 25px rgba(35,52,40,.045); }
        .cp-premium .cp-filter-intro { margin-bottom: 14px; }
        .cp-premium .cp-filter-kicker { font-size: 9px; letter-spacing: .14em; }
        .cp-premium .cp-filter-controls { grid-template-columns: minmax(145px, 190px) minmax(145px, 190px) minmax(190px, 1fr) auto; gap: 12px; }
        .cp-premium .cp-filter-field { gap: 7px; font-size: 10px; }
        .cp-premium .cp-filter-field select { height: 42px; padding-inline: 12px; border-radius: 8px; background-color: var(--cp-surface-soft); }
        .cp-premium .cp-apply-button { height: 42px; min-width: 92px; border-radius: 8px; color: #19251a; background: #b8f04b; font-weight: 800; }
        .cp-premium .cp-apply-button:hover { background: #a8df3e; }
        .cp-premium .cp-section-heading { margin-bottom: 13px; }
        .cp-premium .cp-section-index { color: #688a43; letter-spacing: .1em; }
        .cp-premium .cp-section-heading h2 { font-size: 17px; font-weight: 800; letter-spacing: -.04em; }
        .cp-premium .cp-period-chip { border-radius: 99px; padding: 6px 11px; background: var(--cp-surface); }
        .cp-premium .cp-metrics-grid { grid-template-columns: repeat(6, minmax(0,1fr)); gap: 11px; margin-bottom: 25px; }
        .cp-premium .cp-metric-card { position: relative; min-height: 135px; padding: 15px 15px 13px; border-radius: 11px; box-shadow: 0 6px 19px rgba(35,52,40,.035); transition: transform .18s ease, box-shadow .18s ease; }
        .cp-premium .cp-metric-card:hover { transform: translateY(-2px); box-shadow: 0 11px 26px rgba(35,52,40,.09); }
        .cp-premium .cp-metric-top { font-size: 10px; letter-spacing: .01em; }
        .cp-premium .cp-metric-icon { width: 32px; height: 32px; border-radius: 9px; }
        .cp-premium .cp-metric-card > strong { margin-top: 17px; font-size: clamp(21px, 2vw, 29px); font-weight: 800; letter-spacing: -.06em; }
        .cp-premium .cp-metric-card:nth-child(2) { overflow: hidden; color: #f2f7e8; border-color: #1d382d; background: #183128; }
        .cp-premium .cp-metric-card:nth-child(2)::after { position: absolute; content: ""; width: 110px; height: 110px; right: -28px; bottom: -48px; border: 1px solid rgba(184,240,75,.24); border-radius: 50%; box-shadow: 0 0 0 13px rgba(184,240,75,.04), 0 0 0 27px rgba(184,240,75,.03); }
        .cp-premium .cp-metric-card:nth-child(2) .cp-metric-top, .cp-premium .cp-metric-card:nth-child(2) p { color: #b5c4b5; }
        .cp-premium .cp-metric-card:nth-child(2) .cp-metric-icon { color: #c6f674; background: rgba(198,246,116,.13); }
        .cp-premium .cp-metric-card:nth-child(2) > strong { position: relative; z-index: 1; color: #c6f674; }
        .cp-premium .cp-metric-card p { font-size: 9px; }
        .cp-premium .cp-chart-panel { margin-bottom: 26px; padding: 22px 23px 14px; overflow: hidden; border-radius: 14px; color: #f3f5ec; border-color: #23392e; background: #17251f; box-shadow: 0 16px 40px rgba(25,43,32,.13); }
        .cp-premium .cp-chart-overline { color: #c2ef72; letter-spacing: .14em; }
        .cp-premium .cp-chart-header h2 { margin: 8px 0 4px; font-size: 21px; font-weight: 800; letter-spacing: -.045em; }
        .cp-premium .cp-chart-header p { color: #a5b6a7; font-size: 11px; }
        .cp-premium .cp-export-button { border-color: #405448; border-radius: 8px; color: #e8eee3; background: #22342b; }
        .cp-premium .cp-export-button:hover:not(:disabled) { color: #d4f993; border-color: #a1d951; }
        .cp-premium .cp-chart-legend { margin-top: 13px; color: #bdcabb; }
        .cp-premium .legend-sales { background: #c1f265; }
        .cp-premium .legend-collected { background: #ee8058; }
        .cp-premium .legend-pending { background: repeating-linear-gradient(90deg, #a3b0a4 0 4px, transparent 4px 7px); }
        .cp-premium .cp-chart { height: 330px; margin-top: 1px; }
        .cp-premium .cp-chart-footnote { color: #a5b4a6; border-color: #33463a; font-size: 9px; }
        .cp-premium .cp-chart-state { color: #a5b4a6; }
        .cp-premium .cp-chart-state strong { color: #f3f5ec; }
        .cp-premium .cp-branch-heading h2 { font-size: 17px; }
        .cp-premium .cp-branch-caption { font-size: 10px; }
        .cp-premium .cp-table-scroll { border-radius: 11px; }
        .cp-premium .cp-branch-table th { height: 43px; font-size: 9px; letter-spacing: .08em; }
        .cp-premium .cp-branch-table td { height: 56px; font-size: 11px; }
        .cp-premium .cp-branch-table tbody tr:hover { background: color-mix(in srgb, var(--cp-lime-wash) 55%, transparent); }
        .cp-premium .cp-branch-table td:first-child strong { font-size: 11px; }
        .cp-premium .cp-data-definitions { padding: 12px 14px; border: 1px solid var(--cp-line); border-radius: 9px; background: color-mix(in srgb, var(--cp-surface) 70%, transparent); font-size: 9px; }
        .cp-premium .cp-footer { margin-top: 21px; font-size: 8px; }
        .cp-premium .cp-tooltip { border-radius: 9px; }
        @media (max-width: 1100px) {
          .cp-premium .cp-metrics-grid { grid-template-columns: repeat(3,minmax(0,1fr)); }
          .cp-premium .cp-filter-controls { grid-template-columns: repeat(2,minmax(0,1fr)); }
        }
        @media (max-width: 767px) {
          .cp-premium { padding: 20px 13px 22px; }
          .cp-premium .cp-header { display: block; padding: 3px 0 19px; }
          .cp-premium .cp-heading h1 { font-size: 34px; }
          .cp-premium .cp-actions { padding-top: 17px; }
          .cp-premium .cp-filter-panel { padding: 14px; margin-bottom: 21px; }
          .cp-premium .cp-filter-controls { grid-template-columns: repeat(2,minmax(0,1fr)); }
          .cp-premium .cp-location-field { grid-column: 1/-1; }
          .cp-premium .cp-apply-button { width: 100%; }
          .cp-premium .cp-metrics-grid { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 8px; }
          .cp-premium .cp-metric-card { min-height: 123px; padding: 12px 11px 10px; }
          .cp-premium .cp-metric-card > strong { margin-top: 12px; font-size: clamp(20px, 7vw, 26px); }
          .cp-premium .cp-chart-panel { padding: 17px 13px 12px; }
          .cp-premium .cp-chart-header h2 { font-size: 18px; }
          .cp-premium .cp-chart { height: 260px; }
          .cp-premium .cp-chart-state, .cp-premium .cp-chart-skeleton { min-height: 260px; height: 260px; }
          .cp-premium .cp-chart-legend { justify-content: flex-start; gap: 13px; }
          .cp-premium .cp-chart-footnote { display: grid; line-height: 1.5; }
          .cp-premium .cp-branch-heading { display: grid; }
          .cp-premium .cp-branch-caption { padding-left: 28px; }
          .cp-premium .cp-data-definitions { display: grid; gap: 5px; }
          .cp-premium .cp-footer { display: grid; line-height: 1.6; }
        }
        @media (max-width: 390px) {
          .cp-premium .cp-filter-controls { grid-template-columns: 1fr; }
          .cp-premium .cp-location-field { grid-column: auto; }
          .cp-premium .cp-metric-icon { display: none; }
        }
        @media print {
          .cp-premium { background: #fff; }
          .cp-premium .cp-chart-panel { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
        }
      `}</style>
      <div className="cp-shell">
        <header className="cp-header">
          <div className="cp-heading">
            <div className="cp-eyebrow"><span className="cp-live-dot" /> ICONIC FITNESS <span className="cp-eyebrow-divider">/</span> CENTRAL PANEL</div>
            <h1>Network overview</h1>
            <p>Sales and lead health across every branch.</p>
            <div className="cp-source-row" aria-label="Data sources">
              <span className="cp-source-label">Sources</span>
              <span className="cp-source-badge">Illustrative preview data</span>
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
                      <stop offset="0%" stopColor="#78b83d" stopOpacity={0.22} />
                      <stop offset="100%" stopColor="#78b83d" stopOpacity={0.015} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="rgba(215,231,208,.12)" strokeDasharray="3 5" />
                  <XAxis dataKey="label" axisLine={false} tickLine={false} minTickGap={28} tick={{ fontSize: 11, fill: "#a5b6a7" }} />
                  <YAxis axisLine={false} tickLine={false} width={58} tickFormatter={(value: number) => `₹${new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(value)}`} tick={{ fontSize: 11, fill: "#a5b6a7" }} />
                  <Tooltip content={<DashboardTooltip isDark={true} />} cursor={{ stroke: "#6f856e", strokeDasharray: "3 3" }} />
                  <Area type="monotone" dataKey="salesInr" name="Sales" stroke="#c1f265" strokeWidth={3.5} fill="url(#cpSalesFill)" activeDot={{ r: 5, fill: "#c1f265", stroke: "#17251f", strokeWidth: 2 }} isAnimationActive={false} />
                  <Line type="monotone" dataKey="collectedInr" name="Collected" stroke="#ee8058" strokeWidth={2.4} dot={false} activeDot={{ r: 4, fill: "#ee8058" }} isAnimationActive={false} />
                  <Line type="monotone" dataKey="pendingInr" name="Pending" stroke="#a3b0a4" strokeWidth={2} strokeDasharray="5 4" dot={false} activeDot={{ r: 4, fill: "#a3b0a4" }} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="cp-chart-footnote"><span>Sales include online membership/PT checkouts and desk bills; failed online payments are excluded.</span><span>Grouped by record creation time (IST), which may differ from payment time.</span></div>
        </section>

        <section className="cp-branch-section" aria-labelledby="cp-branches-title">
          <div className="cp-section-heading cp-branch-heading">
            <div><span className="cp-section-index">03</span><h2 id="cp-branches-title">Branch pulse</h2></div>
            <span className="cp-branch-caption">Actual sales and pipeline counts by location</span>
          </div>
          {loading ? (
            <div className="cp-table-skeleton" role="status" aria-label="Loading branch data">{[0, 1, 2, 3].map((row) => <div key={row}><i /><i /><i /><i /></div>)}</div>
          ) : revenueQuery.isError || leadsQuery.isError ? (
            <div className="cp-table-state">Branch summary is unavailable while one or more data sources are offline.</div>
          ) : branchRows.length === 0 ? (
            <div className="cp-table-state"><strong>No branch data in this view</strong><span>There are no sales records for the filters currently applied.</span></div>
          ) : (
            <div className="cp-table-scroll" tabIndex={0} role="region" aria-label="Branch performance table, scroll horizontally on small screens">
              <table className="cp-branch-table">
                <thead><tr><th>Branch</th><th>City</th><th>Sales</th><th>Collected</th><th>Pending</th><th>Total leads</th><th>Open</th><th>Converted</th></tr></thead>
                <tbody>
                  {branchRows.map((row) => (
                    <tr key={row.gymId} data-testid={`row-central-dashboard-branch-${row.gymId}`}>
                      <td><strong>{row.businessName || row.branch}</strong><small>{row.branch}</small></td>
                      <td>{row.city}</td>
                      <td className="cp-number-cell">{money(row.salesInr)}</td>
                      <td className="cp-number-cell">{money(row.collectedInr)}</td>
                      <td className="cp-number-cell">{money(row.pendingInr)}</td>
                      <td className="cp-number-cell">{row.leads ? count(row.leads.total) : "—"}</td>
                      <td className="cp-number-cell">{row.leads ? count(row.leads.open) : "—"}</td>
                      <td className="cp-number-cell">{row.leads ? count(row.leads.converted) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="cp-data-definitions">
            <span><b>Open</b> means new, contacted or qualified.</span>
            <span><b>Follow-ups</b> are active leads with a scheduled follow-up.</span>
            <span><b>Assigned today</b> counts new leads created today with an assignee, not reassignment history.</span>
          </div>
        </section>
        <footer className="cp-footer"><span>ICONIC FITNESS · CENTRAL OPERATIONS</span><span>Data shown for {RANGE_LABELS[applied.range].toLowerCase()} · Source figures reflect the applied filters</span></footer>
      </div>
    </section>
  );
}
