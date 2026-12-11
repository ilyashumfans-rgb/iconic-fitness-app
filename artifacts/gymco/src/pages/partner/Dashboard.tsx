import { TargetIncentiveCard } from "@/components/dashboard/TargetIncentiveCard";
import { IncentiveStructureCard } from "@/components/incentives/IncentiveStructureCard";
import { staffCategoryLabel, type StaffCategory } from "@/components/admin/staffCategoryOptions";
import { MemberCheckinDialog } from "@/components/staff/MemberCheckinDialog";
import { BranchPulseDialog, type PulseList } from "@/components/dashboard/BranchPulseDialog";
import type { IncentiveStructure } from "@/lib/incentiveSlabs";
import { Children, isValidElement, useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import {
  AlertCircle,
  CalendarCheck,
  ClipboardList,
  Dumbbell,
  Hourglass,
  IndianRupee,
  LifeBuoy,
  MessageSquareText,
  Phone,
  PhoneCall,
  RefreshCcw,
  Target,
  TrendingUp,
  Trophy,
  UserPlus,
  UserRoundCheck,
  UserCheck,
  UserX,
  CalendarClock,
  Wallet,
  CircleDollarSign,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { NewJoinerGtPanel, useNewJoinerActions } from "@/components/partner/NewJoinerGtPanel";
import type { PaymentCollectionColumn, PaymentCollectionRow } from "@/components/dashboard/PaymentCollectionsTable";
import type { NewJoinerGtMember } from "@workspace/api-client-react";
import { MyAppointmentsPanel } from "@/components/partner/MyAppointmentsPanel";
import { StaffSalesDetails } from "@/components/dashboard/StaffSalesDetails";
import { TeamTargetsCard } from "@/components/dashboard/TeamTargetsCard";
import { PartnerLayout } from "@/components/partner/PartnerLayout";
import { PermissionGate, StaffLayout } from "@/components/staff/StaffLayout";
import { hasStaffPermission, isSalesWorkspaceStaff, staffApi, type BranchPulse, type StaffBranchDashboard as StaffBranchTiles, type StaffUser, type StaffRangeCollections } from "@/lib/staffApi";
import { useGetStaffSalesDashboard, getGetStaffSalesDashboardQueryKey } from "@workspace/api-client-react";
import { getPartnerBranchWorkforce, getPartnerWorkforceBranches, useGetPartnerPendingBillBalances, getGetPartnerPendingBillBalancesQueryKey, useListClientRenewals, getListClientRenewalsQueryKey, useListNewJoinerGtAssignments, getListNewJoinerGtAssignmentsQueryKey, type ClientRenewalSummary, type PartnerPendingBillBalances } from "@workspace/api-client-react";
import {
  partnerApi,
  type Partner,
  type PackageBookingRow,
  type PartnerComplaintRow,
  type PartnerStaff,
  type TrainerBookingRow,
  type PartnerBranchSalesTarget,
  type PartnerTeamPerformanceRow,
  type PartnerDeskBillCollection,
} from "@/lib/partnerApi";
import {
  ActionRow,
  Donut,
  Failed,
  Panel,
  RankList,
  Sales360Heading,
  Skel,
  StatCard as BranchStatCard,
  TrendChart,
  Unavailable,
  inr,
  isInSales360Window,
  sales360Trend,
  sales360Window,
  type Sales360Period,
  type Sales360CustomRange,
} from "@/components/dashboard/Sales360";

type Lead = Awaited<ReturnType<typeof partnerApi.leads.list>>[number];
type Load<T> = { state: "off" } | { state: "loading" } | { state: "error" } | { state: "ok"; data: T };

function useLoad<T>(enabled: boolean, fn: () => Promise<T>, deps: unknown[] = []): [Load<T>, () => void] {
  const [s, setS] = useState<Load<T>>({ state: "off" });
  const run = () => {
    if (!enabled) return setS({ state: "off" });
    setS({ state: "loading" });
    fn().then((data) => setS({ state: "ok", data })).catch(() => setS({ state: "error" }));
  };
  useEffect(run, [enabled, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  return [s, run];
}

function show<T>(s: Load<T>, render: (d: T) => ReactNode, offReason: string, retry: () => void): ReactNode {
  if (s.state === "off") return <Unavailable reason={offReason} />;
  if (s.state === "loading") return <Skel />;
  if (s.state === "error") return <Failed onRetry={retry} />;
  return render(s.data);
}

const OPEN_LEAD = new Set(["new", "contacted", "qualified"]);
const NO_ACCESS = "Not available for this account";
const RENEWAL_SUMMARY_PARAMS = { status: "all", view: "current", page: 1, pageSize: 1 } as const;
const PAYMENT_MODE_ORDER = [
  "Cash",
  "Online",
  "UPI",
  "Credit Card",
  "Debit Card",
  "Bank Transfer",
  "Cheque",
  "Wallet",
  "Mode not recorded",
];
const PAYMENT_MODE_COLORS: Record<string, string> = {
  Cash: "#ef4444",
  Online: "#f97316",
  UPI: "#eab308",
  "Credit Card": "#22c55e",
  "Debit Card": "#0ea5e9",
  "Bank Transfer": "#6366f1",
  Cheque: "#a855f7",
  Wallet: "#ec4899",
  "Mode not recorded": "#64748b",
};
const PAYMENT_MODE_LABELS: Record<string, string> = {
  Online: "Online sale",
};

type ModeSplitRow = { recordType: "booking" | "bill"; amount: number; paymentModes?: unknown };
const CANONICAL_MODES = new Map(PAYMENT_MODE_ORDER.map((mode) => [mode.toLowerCase(), mode]));

/** Splits one paid record's amount across its payment modes (bookings = hosted online gateway). */
function splitPaymentModes(row: ModeSplitRow): { mode: string; amount: number }[] {
  const amount = Math.max(0, row.amount);
  if (row.recordType !== "bill") return amount > 0 ? [{ mode: "Online", amount }] : [];
  const out: { mode: string; amount: number }[] = [];
  let remaining = amount;
  const payments = Array.isArray(row.paymentModes) ? (row.paymentModes as { mode?: unknown; amountInr?: unknown }[]) : [];
  for (const payment of payments) {
    const paymentAmount = Number(payment?.amountInr);
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0 || remaining <= 0) continue;
    const enteredMode = typeof payment.mode === "string" ? payment.mode.trim() : "";
    const mode = CANONICAL_MODES.get(enteredMode.toLowerCase()) ??
      (enteredMode ? `Other: ${enteredMode}` : "Mode not recorded");
    const allocated = Math.min(paymentAmount, remaining);
    out.push({ mode, amount: allocated });
    remaining -= allocated;
  }
  if (remaining > 0) out.push({ mode: "Mode not recorded", amount: remaining });
  return out;
}

const modeLabel = (mode: string) =>
  PAYMENT_MODE_LABELS[mode] ?? (mode.startsWith("Other: ") ? mode.replace("Other: ", "Other · ") : mode);
const modeColor = (mode: string) => PAYMENT_MODE_COLORS[mode] ?? "#64748b";

/** Headline tiles shown first on staff Sales 360; the rest sit under "More metrics". */
const STAFF_PRIMARY_STATS = [
  "stat-total-collections", "stat-employee-target", "stat-remaining-target", "stat-new-memberships",
  "stat-renewals", "stat-checkins", "stat-enquiries", "stat-sales-team",
];

function StatGrid({ staffMode, children }: { staffMode: boolean; children: ReactNode }) {
  const grid = "s360-stats grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4";
  if (!staffMode) return <div className={grid}>{children}</div>;
  const cards = Children.toArray(children).filter(isValidElement) as ReactElement<{ testId: string }>[];
  const order = (id: string) => STAFF_PRIMARY_STATS.indexOf(id);
  const primary = cards.filter((card) => order(card.props.testId) >= 0).sort((a, b) => order(a.props.testId) - order(b.props.testId));
  const more = cards.filter((card) => order(card.props.testId) < 0);
  return (
    <>
      <div className={grid} data-testid="s360-primary-stats">{primary}</div>
      {more.length > 0 && (
        <details className="group rounded-lg border border-[#eadfd8] bg-white" data-testid="s360-more-stats">
          <summary className="flex cursor-pointer items-center justify-between px-4 py-2.5 text-[13px] font-bold text-[#c94d12]">
            More metrics ({more.length}) <span className="text-[11px] font-semibold text-[#8a8e96] group-open:hidden">Club target, pending payments, PT, expiring, call tasks</span>
          </summary>
          <div className={`${grid} border-t border-[#f1ebe6] p-3`}>{more}</div>
        </details>
      )}
    </>
  );
}

export function StaffBranchDashboard() {
  return <PermissionGate perm="staff.dashboard"><BranchDashboard portal="staff" /></PermissionGate>;
}

export default function PartnerDashboard() {
  return <BranchDashboard portal="partner" />;
}

function BranchDashboard({ portal }: { portal: "partner" | "staff" }) {
  const staffMode = portal === "staff";
  const [location, navigate] = useLocation();
  const PageLayout = staffMode ? StaffLayout : PartnerLayout;
  const queryClient = useQueryClient();
  const [me, setMe] = useState<Partner | null>(null);
  const [employee, setEmployee] = useState<StaffUser | null>(null);
  const [period, setPeriod] = useState<Sales360Period>(staffMode ? "monthly" : "daily");
  const [checkinOpen, setCheckinOpen] = useState(false);
  const [checkinCount, setCheckinCount] = useState<number | null>(null);
  const todayIst = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const minCustomFromIst = useMemo(() => {
    const d = new Date(`${todayIst}T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - 3);
    return d.toISOString().slice(0, 10);
  }, [todayIst]);
  const [customRange, setCustomRange] = useState<Sales360CustomRange>({ from: todayIst, to: todayIst });
  const customValid = customRange.from >= minCustomFromIst &&
    customRange.from <= customRange.to &&
    customRange.to <= todayIst &&
    new Date(`${customRange.to}T12:00:00Z`).getTime() - new Date(`${customRange.from}T12:00:00Z`).getTime() <= 93 * 86_400_000;
  useEffect(() => {
    if (staffMode) staffApi.me().then(setEmployee).catch(() => {});
    else partnerApi.me().then(setMe).catch(() => {});
  }, [staffMode]);
  useEffect(() => {
    if (staffMode && location === "/staff" && isSalesWorkspaceStaff(employee) && hasStaffPermission(employee?.permissions ?? [], "sales.dashboard")) {
      navigate("/staff/sales", { replace: true });
    }
  }, [employee, location, navigate, staffMode]);
  const staffCan = (permission: string) => !!employee && hasStaffPermission(employee.permissions, permission);
  const staffBilling = staffMode && isSalesWorkspaceStaff(employee) && staffCan("sales.dashboard");
  const showTeamTargets = staffBilling && staffCan("sales.target") && !!employee?.gymId;
  const branchManagerOverview = staffMode &&
    (employee?.staffCategory === "club_manager" || employee?.staffCategory === "assistant_club_manager");
  const canStaffOverview = staffBilling && staffCan("sales.staff_overview");
  const [selectedStaffId, setSelectedStaffId] = useState<number | null>(null);
  const staffEnquiries = staffMode && staffCan("enquiry.manage");
  const staffRenewals = staffMode && isSalesWorkspaceStaff(employee) && staffCan("client_renewals.manage");
  const staffDashboardParams = canStaffOverview && selectedStaffId ? { staffId: selectedStaffId } : undefined;
  const staffSales = useGetStaffSalesDashboard(staffDashboardParams, {
    query: { queryKey: getGetStaffSalesDashboardQueryKey(staffDashboardParams), enabled: staffBilling, refetchInterval: 60_000 },
  });
  const viewingOtherStaff = Boolean(canStaffOverview && selectedStaffId && selectedStaffId !== employee?.id);
  // Club view = whole-branch figures (default for managers and staff-overview users).
  const clubView = staffBilling && selectedStaffId === null && (branchManagerOverview || canStaffOverview);
  const viewingStaffName = staffSales.data?.viewingStaffName || employee?.name || "Staff";
  const [branchInfo, rbranchInfo] = useLoad<StaffBranchTiles>(
    staffMode && !!employee?.gymId && staffCan("staff.dashboard"),
    () => staffApi.dashboardBranch(),
    [employee?.id],
  );
  const can = (p: string) => !!me && (!me.isStaff || (me.permissions ?? []).includes(p));
  const cb = can("bookings");
  const cc = can("classes");
  const owner = !!me && !me.isStaff;
  const month = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 7);
  const monthLabel = new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", month: "long", year: "numeric" });
  const dateWindow = sales360Window(period, undefined, customValid ? customRange : undefined);
  const staffCanAssignGt = staffMode && Boolean(employee?.gymId) &&
    staffCan("new_joiners.manage");
  const joinersKey = [...getListNewJoinerGtAssignmentsQueryKey(portal), staffMode ? employee?.id : me?.id];
  const joinersQuery = useListNewJoinerGtAssignments(portal, {
    query: { queryKey: joinersKey, enabled: staffMode ? staffCanAssignGt : owner && cb, refetchInterval: 60_000, refetchOnWindowFocus: true },
  });
  const newJoiners = (joinersQuery.data?.members ?? []).filter(member => isInSales360Window(member.joinedAt,dateWindow));
  // Sales 360 shows onboarding inline on each payment collection row.
  const joinerActions = useNewJoinerActions({
    portal,
    enabled: staffMode && staffCanAssignGt,
    refresh: () => void joinersQuery.refetch(),
    onUpdated: (data) => queryClient.setQueryData(joinersKey, data),
  });
  const joinerByCollection = useMemo(() => {
    const map = new Map<string, NewJoinerGtMember>();
    for (const member of joinersQuery.data?.members ?? []) map.set(`${member.source}:${member.sourceId}`, member);
    return map;
  }, [joinersQuery.data]);
  const collectionMemberHref = (row: PaymentCollectionRow) => {
    if (!staffCan("clients.manage") || !employee?.gymId) return null;
    const mobile = (row.mobile ?? "").replace(/\D/g, "").slice(-10);
    if (mobile.length !== 10) return null;
    return `/staff/clients/gym-${employee.gymId}/mobile-${mobile}?${row.kind === "bill" ? "billId" : "bookingId"}=${row.id}`;
  };
  const collectionColumns: PaymentCollectionColumn[] = staffCanAssignGt ? [
    { title: "Assigned services", className: "min-w-[190px]", render: (row) => {
      const member = joinerByCollection.get(`${row.kind}:${row.id}`);
      return member ? joinerActions.servicesCell(member) : <span className="text-zinc-400">—</span>;
    } },
    { title: "Onboarding", className: "min-w-[150px]", render: (row) => {
      const member = joinerByCollection.get(`${row.kind}:${row.id}`);
      return member ? joinerActions.onboardingCell(member) : <span className="text-zinc-400">—</span>;
    } },
  ] : [];
  const pendingBillsQuery = useGetPartnerPendingBillBalances({
    query: { queryKey: getGetPartnerPendingBillBalancesQueryKey(), enabled: owner && cb, refetchInterval: 60_000, refetchOnWindowFocus: true },
  });
  const pendingBills: Load<PartnerPendingBillBalances> = !owner || !cb
    ? { state: "off" }
    : pendingBillsQuery.isError
      ? { state: "error" }
      : pendingBillsQuery.data
        ? { state: "ok", data: pendingBillsQuery.data }
        : { state: "loading" };
  const retryPendingBills = () => { void pendingBillsQuery.refetch(); };
  const renewalsQuery = useListClientRenewals(portal, RENEWAL_SUMMARY_PARAMS, {
    query: {
      queryKey: getListClientRenewalsQueryKey(portal, RENEWAL_SUMMARY_PARAMS),
      enabled: cb || staffRenewals,
      refetchInterval: 60_000,
      refetchOnWindowFocus: true,
    },
  });
  const renewals: Load<ClientRenewalSummary> = !cb && !staffRenewals
    ? { state: "off" }
    : renewalsQuery.isError
      ? { state: "error" }
      : renewalsQuery.data
        ? { state: "ok", data: renewalsQuery.data.summary }
        : { state: "loading" };
  const retryRenewals = () => { void renewalsQuery.refetch(); };

  const [pulseList, setPulseList] = useState<PulseList | null>(null);
  const [pulse, rpulse] = useLoad<BranchPulse>(
    staffMode ? !!employee?.gymId && staffCan("sales.dashboard") : cb,
    () => staffMode ? staffApi.branchPulse() : partnerApi.branchPulse(),
    [portal, employee?.id, checkinCount],
  );
  const [pkg, rpkg] = useLoad<PackageBookingRow[]>(cb, () => partnerApi.packageBookings.list());
  const [pt, rpt] = useLoad<TrainerBookingRow[]>(cc, () => partnerApi.trainerBookings.list());
  const [deskBills, rdeskBills] = useLoad<PartnerDeskBillCollection[]>(
    owner && cb,
    () => partnerApi.dashboard.deskBillCollections(dateWindow.start, dateWindow.end),
    [dateWindow.start, dateWindow.end],
  );
  const [leads, rleads] = useLoad<Lead[]>(cb || staffEnquiries, () => staffMode ? staffApi.leads.list() : partnerApi.leads.list(), [portal]);
  const [cmp, rcmp] = useLoad<PartnerComplaintRow[]>(cb, () => partnerApi.complaints.list());
  const [salesTargets, rsalesTargets] = useLoad<{
    month: string;
    branches: PartnerBranchSalesTarget[];
    structure?: IncentiveStructure;
  }>(cb, () => partnerApi.dashboard.salesTargets(month));
  const [team, rteam] = useLoad<Pick<PartnerStaff, "isActive">[]>(owner, async () => {
    const [teamLogins, branches] = await Promise.all([partnerApi.staff.list(), getPartnerWorkforceBranches()]);
    const existingStaff = await Promise.all(branches.map((branch) => getPartnerBranchWorkforce({ gymId: branch.id })));
    return [...teamLogins, ...existingStaff.flat()];
  });
  const [teamPerformance, rteamPerformance] = useLoad<{
    month: string;
    staff: PartnerTeamPerformanceRow[];
  }>(owner, () => partnerApi.dashboard.teamPerformance());

  // Exclude desk bills (-999_999_999 < id < 0) from paidPkg since deskBills already includes them for collections.
  const paidPkg = useMemo(
    () => (pkg.state === "ok" ? pkg.data.filter((r) => r.status === "paid" && !(r.id < 0 && r.id > -1_000_000_000)) : []),
    [pkg],
  );
  const paidPt = useMemo(() => (pt.state === "ok" ? pt.data.filter((r) => r.status === "paid") : []), [pt]);
  const ptDeskBillTotal = useMemo(() => {
    if (deskBills.state !== "ok") return 0;
    return deskBills.data
      .filter((r) => (r.billType === "package" || /\bpt\b|personal\s*train/i.test(r.item || "")) && isInSales360Window(r.createdAt, dateWindow))
      .reduce((total, r) => total + (r.amount || 0), 0);
  }, [deskBills, dateWindow.start, dateWindow.end]);
  const sum = (rows: { amountInr: number }[]) => rows.reduce((s, r) => s + (r.amountInr || 0), 0);

  // Collections combine sources only when every permitted source loaded; a failed source blocks the total.
  const deskBillsEnabled = owner && cb;
  const sources = [cb ? pkg : null, cc ? pt : null, deskBillsEnabled ? deskBills : null].filter(Boolean) as Load<unknown>[];
  const collState: "off" | "loading" | "error" | "ok" =
    staffBilling ? staffSales.isError ? "error" : staffSales.data ? "ok" : "loading" :
    !sources.length ? "off" : sources.some((s) => s.state === "error") ? "error" : sources.some((s) => s.state === "loading" || s.state === "off") ? "loading" : "ok";
  const sourceLabel = staffMode
    ? clubView ? "Club paid memberships, including imported history, and desk bills" : "Your paid memberships and desk bills"
    : cb && cc
    ? deskBillsEnabled ? "Membership + desk bills + PT" : "Membership + PT"
    : cb
      ? deskBillsEnabled ? "Membership + desk bills" : "Membership only"
      : "PT only";
  // The main dashboard response is optimized for recent activity. Fetch the
  // selected window in full for branch managers so trends and breakdowns include
  // all branch sales, not only the recent-activity sample.
  // Always load the full selected window so totals never come from the short
  // recent-activity sample.
  const staffCustom = staffBilling && customValid;
  const salesRangeFrom = period === "custom" ? customRange.from : dateWindow.start;
  const salesRangeTo = period === "custom" ? customRange.to : dateWindow.end;
  const [staffRange, retryStaffRange] = useLoad<StaffRangeCollections>(
    staffCustom,
    () => staffApi.salesCollections(salesRangeFrom, salesRangeTo, canStaffOverview ? selectedStaffId : null),
    [staffCustom, salesRangeFrom, salesRangeTo, canStaffOverview ? selectedStaffId : null],
  );
  const staffRows = staffCustom
    ? (staffRange.state === "ok" ? { collections: staffRange.data.collections, deskBills: staffRange.data.deskBills } : { collections: [], deskBills: [] })
    : { collections: staffSales.data?.recentCollections ?? [], deskBills: staffSales.data?.recentDeskBills ?? [] };
  const collectionState: "off" | "loading" | "error" | "ok" =
    staffCustom ? staffRange.state : collState;
  const allPaid = useMemo(
    () => [
      ...(staffBilling ? staffRows.collections.map((row) => ({
        id: `s${row.id}`, recordType: "booking" as const, recordId: row.id,
        gymId: employee?.gymId ?? null, mobile: null, source: "Membership",
        member: row.memberName, branch: staffSales.data?.branchName ?? "",
        item: row.packageName, amount: row.amountInr, at: row.paidAt,
      })) : []),
      ...(staffBilling ? staffRows.deskBills.map((row) => ({
        id: `db${row.id}`, recordType: "bill" as const, recordId: row.id,
        gymId: employee?.gymId ?? null, mobile: null, source: "Desk bill",
        member: row.memberName, branch: staffSales.data?.branchName ?? "",
        item: row.item, amount: row.amountInr, at: row.paidAt,
        paymentModes: row.paymentModes as (typeof staffRows.deskBills)[number]["paymentModes"],
      })) : []),
      ...paidPkg.map((r) => ({ id: `m${r.id}`, recordType: "booking" as const, recordId: r.id, gymId: r.gymId, mobile: r.mobile, source: "Membership", member: r.memberName, branch: r.gymName, item: r.packageName, amount: r.amountInr, at: r.createdAt })),
      ...paidPt.map((r) => ({ id: `p${r.id}`, recordType: "booking" as const, recordId: r.id, gymId: r.gymId, mobile: r.mobile, source: "PT", member: r.memberName, branch: r.gymName, item: r.packageName, amount: r.amountInr, at: r.createdAt })),
      ...(deskBills.state === "ok"
        ? deskBills.data.map((r) => ({
            id: `b${r.id}`,
            recordType: "bill" as const,
            recordId: r.id,
            gymId: r.gymId,
            mobile: r.mobile,
            source: "Desk bill",
            member: r.memberName,
            branch: r.gymName,
            item: r.item || (r.billType === "package" ? "Package" : r.billType === "deal" ? "Deal" : "Service"),
            amount: r.amount,
            at: r.createdAt,
             paymentModes: r.paymentModes,
          }))
        : []),
    ].sort((a, b) => b.at.localeCompare(a.at)),
    [paidPkg, paidPt, deskBills, staffBilling, staffSales.data, staffRange, staffCustom, employee?.gymId],
  );
  const windowPaid = useMemo(
    () => allPaid.filter((r) => isInSales360Window(r.at, dateWindow)),
    [allPaid, dateWindow.start, dateWindow.end],
  );
  const paymentBreakdown = useMemo(() => {
    const totals = new Map<string, number>();
    const add = (mode: string, amount: number) => {
      if (amount > 0) totals.set(mode, (totals.get(mode) ?? 0) + amount);
    };
    for (const row of windowPaid) {
      for (const part of splitPaymentModes(row)) add(part.mode, part.amount);
    }

    const legendParts = [
      ...PAYMENT_MODE_ORDER.map((mode) => ({
        name: PAYMENT_MODE_LABELS[mode] ?? mode,
        value: totals.get(mode) ?? 0,
        color: PAYMENT_MODE_COLORS[mode],
      })),
      ...[...totals.keys()]
        .filter((mode) => !PAYMENT_MODE_ORDER.includes(mode))
        .sort((left, right) => left.localeCompare(right))
        .map((mode) => ({
          name: mode.startsWith("Other: ") ? mode.replace("Other: ", "Other · ") : mode,
          value: totals.get(mode) ?? 0,
          color: "#64748b",
        })),
    ];
    return {
      parts: legendParts.filter((part) => part.value > 0),
      legendParts,
    };
  }, [windowPaid]);
  const retryColl = () => {
    if (staffBilling) void staffSales.refetch();
    if (staffCustom) retryStaffRange();
    if (pkg.state === "error") rpkg();
    if (pt.state === "error") rpt();
    if (deskBills.state === "error") rdeskBills();
  };

  // Collection Trend always shows the current month, whatever period is picked above.
  const monthWindow = sales360Window("monthly");
  const reuseStaffRange = staffCustom && period === "monthly";
  const [staffMonth, retryStaffMonth] = useLoad<StaffRangeCollections>(
    staffBilling && !reuseStaffRange,
    () => staffApi.salesCollections(monthWindow.start, monthWindow.end, canStaffOverview ? selectedStaffId : null),
    [staffBilling, reuseStaffRange, monthWindow.start, monthWindow.end, canStaffOverview ? selectedStaffId : null],
  );
  const monthSource = reuseStaffRange ? staffRange : staffMonth;
  const monthRows = useMemo(() => {
    if (staffBilling) {
      if (monthSource.state !== "ok") return [];
      return [
        ...monthSource.data.collections.map((row) => ({ recordType: "booking" as const, amount: row.amountInr, at: row.paidAt, paymentModes: undefined as unknown })),
        ...monthSource.data.deskBills.map((row) => ({ recordType: "bill" as const, amount: row.amountInr, at: row.paidAt, paymentModes: row.paymentModes as unknown })),
      ];
    }
    return allPaid;
  }, [staffBilling, monthSource, allPaid]);
  const trendState: "off" | "loading" | "error" | "ok" = staffBilling ? monthSource.state : collState;
  const retryTrend = staffBilling ? (reuseStaffRange ? retryStaffRange : retryStaffMonth) : retryColl;
  const clubMonthCollected = clubView && monthSource.state === "ok"
    ? Math.round(monthRows.reduce((total, row) => total + (row.amount || 0), 0)) : null;
  const clubTargetInr = staffSales.data?.summary.clubTargetInr ?? null;
  const clubRemaining = clubTargetInr != null && clubMonthCollected != null ? Math.max(clubTargetInr - clubMonthCollected, 0) : null;
  // Floor to 1 dp so 99.96% never displays as 100%.
  const clubAchievementPct = clubTargetInr && clubTargetInr > 0 && clubMonthCollected != null
    ? Math.floor((clubMonthCollected / clubTargetInr) * 1000) / 10 : null;
  const trend = useMemo(() => {
    const base = sales360Trend(monthRows, "monthly", monthWindow);
    const byMode = new Map<string, { amount: number; at: string }[]>();
    for (const row of monthRows) {
      for (const part of splitPaymentModes(row)) {
        const list = byMode.get(part.mode) ?? [];
        list.push({ amount: part.amount, at: row.at });
        byMode.set(part.mode, list);
      }
    }
    const perMode = [...byMode.entries()].map(([mode, rows]) => ({ mode, points: sales360Trend(rows, "monthly", monthWindow) }));
    return base.map((point, i) => ({
      ...point,
      modes: perMode
        .map(({ mode, points }) => ({ name: modeLabel(mode), color: modeColor(mode), value: points[i]?.value ?? 0 }))
        .filter((m) => m.value > 0)
        .sort((a, b) => b.value - a.value),
    }));
  }, [monthRows, monthWindow.start, monthWindow.end]);
  const byBranch = useMemo(() => {
    const m = new Map<string, { name: string; value: number; count: number }>();
    for (const r of windowPaid) {
      const e = m.get(r.branch) ?? { name: r.branch || "Unassigned branch", value: 0, count: 0 };
      e.value += r.amount; e.count += 1; m.set(r.branch, e);
    }
    return [...m.values()].sort((a, b) => b.value - a.value);
  }, [windowPaid]);

  const anyErr = (staffBilling && staffSales.isError) || (staffCustom && staffRange.state === "error") ||
    [branchInfo, pkg, pt, deskBills, pendingBills, renewals, leads, cmp, team, salesTargets, teamPerformance].some((s) => s.state === "error");
  const retryAll = () => { retryColl(); if (branchInfo.state === "error") rbranchInfo(); if (pendingBills.state === "error") retryPendingBills(); if (renewals.state === "error") retryRenewals(); if (leads.state === "error") rleads(); if (cmp.state === "error") rcmp(); if (team.state === "error") rteam(); if (salesTargets.state === "error") rsalesTargets(); if (teamPerformance.state === "error") rteamPerformance(); };
  const targetSummary: ReactNode = show(
    salesTargets,
    (data) => {
      if (data.branches.length === 0) return <Unavailable reason="No branches are linked to this account" />;
      if (data.branches.some((branch) => branch.targetInr === null || branch.incentiveRatePct === null)) {
        return <Unavailable reason="Configure every branch target to see the combined target" />;
      }
      return inr(data.branches.reduce((total, branch) => total + (branch.targetInr ?? 0), 0));
    },
    NO_ACCESS,
    rsalesTargets,
  );
  const ico = "h-[22px] w-[22px]";
  const staffNoBranch = employee?.gymId ? "Not available for this account" : "No branch assigned to this account";
  const StatCard = (props: Parameters<typeof BranchStatCard>[0]) => {
    if (!staffMode) return <BranchStatCard {...props} />;
    const staffCards: Record<string, Partial<typeof props> | false> = {
      "stat-total-collections": staffBilling && {
        href: "/staff/sales#staff-recent-collections",
        detail: `${viewingOtherStaff ? `${viewingStaffName}'s` : clubView ? "Club" : "Your"} recent paid collections · ${dateWindow.label}`,
      },
      "stat-sales-target": staffBilling && staffCan("sales.target") && {
        label: "Club Target",
        value: staffSales.isError ? <Failed onRetry={retryColl} /> : !staffSales.data ? <Skel /> :
          staffSales.data.summary.clubTargetInr == null ? <Unavailable reason="No club target set for this month" /> : inr(staffSales.data.summary.clubTargetInr),
        detail: `${staffSales.data?.branchName?.trim() || "Your branch"} · monthly target`,
      },
      "stat-employee-target": staffBilling && staffCan("sales.target") && {
        label: viewingOtherStaff ? `${viewingStaffName}'s Target` : "My Target",
        value: staffSales.isError ? <Failed onRetry={retryColl} /> : !staffSales.data ? <Skel /> :
          staffSales.data.summary.targetInr === null ? <Unavailable reason="No target assigned" /> : inr(staffSales.data.summary.targetInr),
        detail: viewingOtherStaff ? `${viewingStaffName}'s assigned monthly target` : "Your assigned monthly target",
      },
      "stat-remaining-target": staffBilling && staffCan("sales.target") && clubView ? {
        label: "Club Remaining Target",
        value: staffSales.isError || monthSource.state === "error" ? <Failed onRetry={() => { retryColl(); retryTrend(); }} /> :
          !staffSales.data || clubMonthCollected === null ? <Skel /> :
          clubTargetInr == null ? <Unavailable reason="No club target set for this month" /> : inr(clubRemaining ?? 0),
        detail: clubAchievementPct != null
          ? `${clubAchievementPct}% of club target achieved · ${inr(clubMonthCollected ?? 0)} collected this month`
          : "Club target minus all staff collections this month",
      } : staffBilling && staffCan("sales.target") && {
        label: viewingOtherStaff ? "Remaining Target (yours)" : "Remaining Target",
        value: show(branchInfo, (data) => !data.target ? <Unavailable reason={NO_ACCESS} /> :
          data.target.mine.remainingTargetInr === null ? <Unavailable reason="No target assigned" /> : inr(data.target.mine.remainingTargetInr), staffNoBranch, rbranchInfo),
        detail: branchInfo.state === "ok" && branchInfo.data.target?.mine.achievementPct != null
          ? `${branchInfo.data.target.mine.achievementPct}% of your monthly target achieved` : "Left to reach your monthly target",
      },
      "stat-pending": staffBilling && {
        href: "/staff/sales#staff-recent-collections",
        value: staffSales.isError ? <Failed onRetry={retryColl} /> : !staffSales.data ? <Skel /> : inr(staffSales.data.summary.pendingPaymentsInr),
        detail: `${viewingOtherStaff ? `${viewingStaffName}'s` : clubView ? "Club" : "Your"} pending membership enrollments`,
      },
      "stat-new-memberships": staffBilling && {
        href: staffCan("clients.manage") ? "/staff/clients" : "/staff/sales#staff-recent-collections",
        value: staffSales.isError ? <Failed onRetry={retryColl} /> : !staffSales.data ? <Skel /> : staffSales.data.summary.paidMemberships,
        detail: `${viewingOtherStaff ? `${viewingStaffName}'s` : clubView ? "Club" : "Your"} paid memberships · current month`,
      },
      "stat-renewals": staffRenewals && { href: "/staff/client-renewals" },
      "stat-enquiries": staffEnquiries && { href: "/staff/leads" },
      "stat-new-enquiry": staffEnquiries && { href: "/staff/leads?new=1" },
      "stat-call-tasks": staffBilling && staffEnquiries && {
        href: "/staff/enquiries",
        value: staffSales.isError ? <Failed onRetry={retryColl} /> : !staffSales.data ? <Skel /> :
          `${staffSales.data.summary.callTasksDue} due`,
        detail: staffSales.data ? `${staffSales.data.summary.callTasksMissed} missed` : undefined,
      },
    };
    const branchPt = (render: (pt: NonNullable<StaffBranchTiles["pt"]>) => ReactNode) =>
      show(branchInfo, (data) => data.pt ? render(data.pt) : <Unavailable reason="Turn on Sales 360 dashboard for this account" />, staffNoBranch, rbranchInfo);
    Object.assign(staffCards, {
      "stat-pt-pending": staffBilling && {
        href: undefined,
        value: branchPt((pt) => inr(pt.pendingInr)),
        detail: branchInfo.state === "ok" && branchInfo.data.pt ? `${branchInfo.data.pt.pendingCount} pending PT bookings · your branch` : undefined,
      },
      "stat-sales-team": {
        href: undefined,
        value: show(branchInfo, (data) => data.activeTeam, staffNoBranch, rbranchInfo),
        detail: "Active staff accounts at your branch",
      },
      "stat-pt-sales": staffBilling && {
        href: undefined,
        value: branchPt((pt) => inr(sum(pt.paid.filter((row) => isInSales360Window(row.at, dateWindow))))),
        detail: `Paid PT bookings at your branch · ${dateWindow.label}`,
      },
      "stat-pt-leads": staffBilling && {
        href: undefined,
        value: branchPt((pt) => pt.leads),
        detail: "PT enquiries awaiting follow-up · your branch",
      },
      "stat-checkins": { href: undefined },
      "stat-pt-trials": {},
      "stat-expiring": {},
      "stat-irregular": {},
    });
    const overrides = staffCards[props.testId];
    if (overrides) return <BranchStatCard {...props} {...overrides} />;
    // Same tile set as the branch Sales 360; tiles whose switch is off stay visible but unavailable.
    return <BranchStatCard {...props} href={undefined} detail={undefined} value={<Unavailable reason="Not switched on for this account in Staff Management" />} />;
  };

  const chartBody = (node: ReactNode) =>
    collectionState === "loading" ? <div className="m-4 h-[220px] animate-pulse rounded-lg bg-[#f6f6f7]" /> :
    collectionState === "error" ? <div className="grid h-[220px] place-items-center"><Failed onRetry={retryColl} /></div> :
    collectionState === "off" ? <div className="grid h-[220px] place-items-center px-6 text-center text-[12.5px] text-[#6b7079]">Purchase data is not available for this account.</div> : node;

  const actionCentre = (
          <Panel title="Action Centre" icon={<ClipboardList className="h-4 w-4" />}>
            <div className="pb-1">
              {staffMode && staffCan("clients.manage") && !!employee?.gymId && <ActionRow testId="staff-member-checkin" icon={<UserCheck className="h-4 w-4" />} label="Check in member" onClick={() => setCheckinOpen(true)} count={checkinCount ?? "Open"} />}
              {staffEnquiries && <ActionRow testId="staff-open-enquiries" icon={<MessageSquareText className="h-4 w-4" />} label="Open enquiries" href="/staff/leads" count={show(leads, (rows) => rows.filter((row) => OPEN_LEAD.has(row.status)).length, NO_ACCESS, rleads)} />}
              {staffEnquiries && <ActionRow testId="staff-call-tasks" icon={<CalendarCheck className="h-4 w-4" />} label="Enquiry call tasks" href="/staff/enquiries" count="Open" />}
              {staffBilling && <ActionRow testId="staff-collections" icon={<Wallet className="h-4 w-4" />} label="Recent collections" href="/staff/sales#staff-recent-collections" count="Open" />}
              {staffBilling && <ActionRow testId="staff-pending-membership" icon={<Wallet className="h-4 w-4" />} label="Pending membership payments" href="/staff/sales#staff-recent-collections" count={staffSales.isError ? <Unavailable reason="Could not load payment totals" /> : staffSales.data?.summary.pendingPayments ?? <Skel />} />}
              {staffBilling && <ActionRow testId="staff-pending-pt" icon={<Dumbbell className="h-4 w-4" />} label="Pending PT payments" count={show(branchInfo, (data) => data.pt ? data.pt.pendingCount : <Unavailable reason={NO_ACCESS} />, staffNoBranch, rbranchInfo)} />}
              {staffRenewals && <ActionRow testId="staff-renewals" icon={<RefreshCcw className="h-4 w-4" />} label="Client renewals" href="/staff/client-renewals" count="Open" />}
              {staffMode && staffCan("pt.manage") && <ActionRow testId="staff-training" icon={<Dumbbell className="h-4 w-4" />} label="PT Training" href="/staff/pt" count="Open" />}
              {staffMode && (employee?.staffCategory === "general_trainer" || employee?.staffCategory === "self_experts") && <ActionRow testId="staff-trainer-records" icon={<Dumbbell className="h-4 w-4" />} label="My training workspace" href="/staff/general" count="Open" />}
              {cb && <ActionRow testId="open-enquiries" icon={<MessageSquareText className="h-4 w-4" />} label="Open enquiries" href="/partner/leads" count={show(leads, (d) => d.filter((l) => OPEN_LEAD.has(l.status)).length, NO_ACCESS, rleads)} />}
              {cb && <ActionRow testId="call-tasks" icon={<CalendarCheck className="h-4 w-4" />} label="Enquiry call tasks" href="/partner/enquiries" count="Open" />}
              {cb && <ActionRow testId="pending-payments" icon={<Wallet className="h-4 w-4" />} label="Pending membership payments" href="/partner/package-bookings" count={show(pkg, (d) => d.filter((r) => r.status === "pending").length, NO_ACCESS, rpkg)} />}
              {cc && <ActionRow testId="pending-pt" icon={<Dumbbell className="h-4 w-4" />} label="Pending PT payments" href="/partner/trainer-bookings" count={show(pt, (d) => d.filter((r) => r.status === "pending").length, NO_ACCESS, rpt)} />}
              {cb && <ActionRow testId="open-complaints" icon={<LifeBuoy className="h-4 w-4" />} label="Open member complaints" href="/partner/complaints" count={show(cmp, (d) => d.filter((c) => c.status !== "resolved").length, NO_ACCESS, rcmp)} />}
              <details>
                <summary className="cursor-pointer border-t border-[#f1f1f2] px-3 py-2 text-[10px] font-semibold text-[#e05a0c]">More actions</summary>
                {cb && <ActionRow testId="renewals" icon={<RefreshCcw className="h-4 w-4" />} label="Client renewals" href="/partner/client-renewals" count="Open" />}
                <ActionRow testId="tickets" icon={<LifeBuoy className="h-4 w-4" />} label="Support tickets" href={staffMode ? "/staff/tickets" : "/partner/tickets"} count="Open" />
              </details>
              {!staffMode && !cb && !cc && <p className="px-4 py-4 text-[12px] text-[#6b7079]">Ask the branch owner for access to bookings or classes.</p>}
            </div>
          </Panel>
  );
  const breakdownPanel = (
          <Panel title="Collection Breakdown" icon={<CircleDollarSign className="h-4 w-4" />}>
            {chartBody(
              <>
                <Donut compact={staffMode} parts={paymentBreakdown.parts} legendParts={paymentBreakdown.legendParts} empty="No paid purchases in this period." />
                <p className="px-4 pb-3 text-[10.5px] text-[#8a8e96]">{staffMode ? `By payment method · ${dateWindow.label}` : <>By payment method · {dateWindow.label}. Hosted membership and PT checkouts are Online; desk bills use their recorded mode.</>}</p>
              </>,
            )}
          </Panel>
  );

  return (
    <PageLayout title={staffMode ? "Sales 360" : "Dashboard"}>
      <div className="s360-home partner-sales-home mx-auto max-w-[1500px] space-y-4">
        <Sales360Heading
          subtitle={staffMode
            ? `${employee?.gymName || "Your branch"} · ${viewingOtherStaff ? `Viewing ${viewingStaffName}'s overview` : clubView ? "Club overview · all staff sales" : "Your permitted branch activity"} · ${dateWindow.label}`
            : `Live sales performance across your authorised Iconic Fitness branches · ${dateWindow.label}`}
          staffName={staffMode ? employee?.name : undefined}
          categoryLabel={staffMode && employee?.staffCategory ? staffCategoryLabel(employee.staffCategory as StaffCategory) : undefined}
          right={
            <div className="flex flex-col items-end gap-2">
            <div className="flex flex-wrap items-center justify-end gap-2">
              {canStaffOverview && (
                <select
                  aria-label="Filter dashboard by staff member"
                  data-testid="select-staff-overview"
                  value={selectedStaffId ?? ""}
                  onChange={(e) => setSelectedStaffId(e.target.value ? Number(e.target.value) : null)}
                  className="h-[42px] rounded-lg border border-[#eadfd8] bg-white px-3 text-[12px] font-bold text-[#30332f] outline-none transition-colors hover:border-[#ff6933] focus:border-[#ff6933]"
                >
                  <option value="">Club Overview ({staffSales.data?.branchName?.trim() || employee?.gymName || "Branch"})</option>
                  {employee && <option value={employee.id}>My Overview ({employee.name || "Me"})</option>}
                  {(staffSales.data?.branchStaff ?? [])
                    .filter((member) => member.id !== employee?.id)
                    .map((member) => (
                      <option key={member.id} value={member.id}>
                        {member.name}{member.staffCategory ? ` — ${staffCategoryLabel(member.staffCategory as StaffCategory).split(" — ")[0]}` : ""}
                      </option>
                    ))}
                </select>
              )}
              <div className="inline-flex rounded-lg border border-[#eadfd8] bg-white p-1" role="group" aria-label="Collection date range" data-testid="group-collection-date-range">
                {([
                  ["daily", "Daily"],
                  ["weekly", "Weekly"],
                  ["monthly", "Monthly"],
                  ["custom", "Custom"],
                ] as const).filter(([value]) => !staffMode || value !== "custom").map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={period === value}
                    data-testid={`button-date-range-${value}`}
                    onClick={() => setPeriod(value)}
                    className={`rounded-md px-3 py-2 text-[12px] font-bold transition-colors ${period === value ? "bg-[#ff6933] text-white shadow-sm" : "text-[#5f626a] hover:bg-[#fff3ea] hover:text-[#c94d12]"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {period === "custom" && (
              <div className="flex flex-wrap items-center gap-2 text-[12px] font-semibold text-[#5f626a]" data-testid="custom-date-range">
                <label className="flex items-center gap-1">From
                  <input type="date" value={customRange.from} min={minCustomFromIst} max={customRange.to || todayIst} data-testid="input-custom-from"
                    onChange={(e) => e.target.value && setCustomRange((r) => ({ ...r, from: e.target.value }))}
                    className="h-9 rounded-md border border-[#eadfd8] bg-white px-2 text-[12px] text-[#30332f]" />
                </label>
                <label className="flex items-center gap-1">To
                  <input type="date" value={customRange.to} min={customRange.from} max={todayIst} data-testid="input-custom-to"
                    onChange={(e) => e.target.value && setCustomRange((r) => ({ ...r, to: e.target.value }))}
                    className="h-9 rounded-md border border-[#eadfd8] bg-white px-2 text-[12px] text-[#30332f]" />
                </label>
                {!customValid && <span role="alert" className="text-red-600">Pick a range up to 3 months, ending today or earlier.</span>}
              </div>
            )}
            </div>
          }
        />

        {anyErr && (
          <div role="alert" className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 p-3 text-[13px] text-red-700">
            <span className="flex items-center gap-2"><AlertCircle className="h-4 w-4" /> Some figures could not be loaded and are marked Failed.</span>
            <button onClick={retryAll} data-testid="button-retry" className="font-semibold underline">Retry</button>
          </div>
        )}

        <StatGrid staffMode={staffMode}>
          <StatCard testId="stat-total-collections" icon={<IndianRupee className={ico} />} label="Total Collections"
            href={cb ? "/partner/package-bookings" : undefined}
            value={collectionState === "ok" ? inr(sum(windowPaid.map((r) => ({ amountInr: r.amount })))) : collectionState === "loading" ? <Skel /> : collectionState === "error" ? <Failed onRetry={retryColl} /> : <Unavailable reason={NO_ACCESS} />}
            detail={collectionState === "ok" ? `Paid purchases · ${dateWindow.label} · ${sourceLabel}` : undefined} />
          <StatCard testId="stat-sales-target" icon={<Target className={ico} />} label="Sales Target"
            value={targetSummary}
            detail={salesTargets.state === "ok" ? "Monthly target across all branches · see branch progress below" : undefined} />
          {staffMode && <StatCard testId="stat-employee-target" icon={<Target className={ico} />} label="My Target"
            value={<Skel />} />}
          {staffMode && <StatCard testId="stat-remaining-target" icon={<Hourglass className={ico} />} label="Remaining Target"
            value={<Skel />} />}
          <StatCard testId="stat-pending" icon={<Hourglass className={ico} />} label="Pending Membership Payments" href={owner && cb ? "/partner/members" : undefined}
            value={show(pendingBills, (d) => inr(d.membership.amountInr), NO_ACCESS, retryPendingBills)}
            detail={pendingBills.state === "ok" ? `${pendingBills.data.membership.billCount} saved membership bills with a balance · all dates` : undefined} />
          <StatCard testId="stat-pt-pending" icon={<Hourglass className={ico} />} label="Pending PT Payments" href={owner && cb ? "/partner/members" : undefined}
            value={show(pendingBills, (d) => inr(d.pt.amountInr), NO_ACCESS, retryPendingBills)}
            detail={pendingBills.state === "ok" ? `${pendingBills.data.pt.billCount} saved PT bills with a balance · all dates` : undefined} />
          <StatCard testId="stat-new-memberships" icon={<UserPlus className={ico} />} label="New Memberships" href={cb ? "/partner/members" : undefined}
            value={!owner || !cb ? <Unavailable reason={NO_ACCESS} /> : joinersQuery.isError ? <Failed onRetry={()=>void joinersQuery.refetch()} /> : !joinersQuery.data ? <Skel /> : newJoiners.length}
            detail={`First-time membership joiners · ${dateWindow.label}`} />
          <StatCard testId="stat-renewals" icon={<RefreshCcw className={ico} />} label="Renewals" href={cb ? "/partner/client-renewals" : undefined}
            value={show(renewals, (data) => inr(data.totalRenewalRevenueInr), NO_ACCESS, retryRenewals)}
            detail={renewals.state === "ok" ? `${renewals.data.renewedClients} renewed clients · Client Renewals revenue · all dates` : undefined} />
          <StatCard testId="stat-checkins" icon={<UserRoundCheck className={ico} />} label="Check-ins" href={can("checkins") ? "/partner/attendance-qr" : undefined}
            value={show(pulse, (d) => d.checkinsToday, NO_ACCESS, rpulse)}
            detail={pulse.state === "ok" ? "Members checked in today (IST)" : undefined} />
          <StatCard testId="stat-pt-trials" icon={<Dumbbell className={ico} />} label="Ongoing PT Trials"
            onClick={pulse.state === "ok" ? () => setPulseList("trials") : undefined}
            value={show(pulse, (d) => d.ongoingPtTrials.count, NO_ACCESS, rpulse)}
            detail={pulse.state === "ok" ? "Open PT trial enquiries · click to view" : undefined} />
          <StatCard testId="stat-expiring" icon={<CalendarClock className={ico} />} label="Expiring Soon"
            onClick={pulse.state === "ok" ? () => setPulseList("expiring") : undefined}
            value={show(pulse, (d) => d.expiringSoon.count, NO_ACCESS, rpulse)}
            detail={pulse.state === "ok" ? "Memberships ending in the next 7 days" : undefined} />
          <StatCard testId="stat-irregular" icon={<UserX className={ico} />} label="Irregular Clients"
            onClick={pulse.state === "ok" ? () => setPulseList("irregular") : undefined}
            value={show(pulse, (d) => d.irregular.count, NO_ACCESS, rpulse)}
            detail={pulse.state === "ok" ? `No check-in in ${pulse.data.irregular.days}+ days · click to view` : undefined} />
          <StatCard testId="stat-enquiries" icon={<MessageSquareText className={ico} />} label="Enquiries" href={cb ? "/partner/leads" : undefined}
            value={show(leads, (d) => d.length, NO_ACCESS, rleads)}
            detail={leads.state === "ok" ? `${leads.data.filter((l) => OPEN_LEAD.has(l.status)).length} open · ${leads.data.filter((l) => l.status === "converted").length} converted` : undefined} />
          <StatCard testId="stat-new-enquiry" icon={<PhoneCall className={ico} />} label="New Enquiry" href={cb ? "/partner/new-enquiries" : undefined}
            value={show(leads, (d) => d.filter((l) => l.status === "new").length, NO_ACCESS, rleads)}
            detail="New leads · click to call and assign a Sales rep" />
          {staffMode && <StatCard testId="stat-call-tasks" icon={<Phone className={ico} />} label="Call Tasks"
            href="/staff/enquiries" value={<Skel />} />}
          <StatCard testId="stat-sales-team" icon={<UserRoundCheck className={ico} />} label="Active Team" href={owner ? "/partner/staff" : undefined}
            value={show(team, (d) => d.filter((s) => s.isActive).length, "Team list is visible to the branch owner only", rteam)}
            detail={team.state === "ok" ? `${team.data.length} staff and team login accounts` : undefined} />
          <StatCard testId="stat-pt-sales" icon={<Dumbbell className={ico} />} label="PT Sales" href={cc ? "/partner/trainer-bookings" : undefined}
            value={show(pt, (d) => inr(sum(d.filter((r) => r.status === "paid" && isInSales360Window(r.createdAt, dateWindow))) + ptDeskBillTotal), NO_ACCESS, rpt)}
            detail={pt.state === "ok" ? `Paid PT bookings & bills · ${dateWindow.label}` : undefined} />
          <StatCard testId="stat-pt-leads" icon={<MessageSquareText className={ico} />} label="PT Leads" href={cc ? "/partner/trainer-bookings" : undefined}
            value={show(pt, (d) => d.filter((r) => r.status === "enquiry").length, NO_ACCESS, rpt)}
            detail={pt.state === "ok" ? "PT enquiries awaiting follow-up" : undefined} />
        </StatGrid>


        {owner && (
          <section className="overflow-hidden rounded-2xl border border-[#e8eaf0] bg-white shadow-[0_1px_3px_rgba(15,23,42,0.05)]" data-testid="active-team-performance">
            <div className="flex flex-wrap items-end justify-between gap-2 border-b border-[#eef0f3] px-4 py-3">
              <div>
                <h2 className="text-base font-bold text-[#111827]">Active Team Performance</h2>
                <p className="mt-1 text-xs text-[#6b7280]">Monthly targets and paid sales achieved month-to-date · {monthLabel}</p>
              </div>
              {teamPerformance.state === "ok" && <span className="text-xs text-[#6b7280]">{teamPerformance.data.staff.length} active staff</span>}
            </div>
            {teamPerformance.state === "loading" || teamPerformance.state === "off" ? (
              <div className="p-4"><Skel /></div>
            ) : teamPerformance.state === "error" ? (
              <div className="flex items-center justify-between gap-3 p-4 text-sm text-[#6b7280]">
                <span>Could not load team performance.</span>
                <button type="button" onClick={rteamPerformance} className="font-semibold text-primary underline">Retry</button>
              </div>
            ) : teamPerformance.data.staff.length === 0 ? (
              <p className="p-4 text-sm text-[#6b7280]">No active staff are assigned to your branches.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-sm">
                  <thead className="bg-[#f8f9fb] text-xs font-semibold uppercase tracking-wide text-[#69707d]">
                    <tr>
                      <th className="px-4 py-3">Team member</th>
                      <th className="px-4 py-3">Branch</th>
                      <th className="px-4 py-3 text-right">Monthly target</th>
                      <th className="px-4 py-3 text-right">Achieved to date</th>
                      <th className="px-4 py-3 text-right">Achievement</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef0f3]">
                    {teamPerformance.data.staff.map((member) => (
                      <tr key={member.id}>
                        <th scope="row" className="px-4 py-3 font-semibold text-[#202633]">{member.name}</th>
                        <td className="px-4 py-3 text-[#5f6673]">{member.gymName}</td>
                        <td className="px-4 py-3 text-right text-[#202633]">{member.targetInr === null ? "Not set" : inr(member.targetInr)}</td>
                        <td className="px-4 py-3 text-right font-semibold text-[#202633]">{inr(member.salesInr)}</td>
                        <td className="px-4 py-3 text-right font-semibold text-[#202633]">{member.achievementPct === null ? "—" : `${member.achievementPct}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {staffMode && staffBilling && staffCan("sales.target") && (
          branchInfo.state === "loading" ? <div className="h-40 animate-pulse rounded-2xl bg-[#f3f4f6]" role="status" aria-label="Loading sales target" />
          : branchInfo.state === "error" ? <div className="rounded-2xl border border-[#f1e4dc] bg-white p-4"><Failed onRetry={rbranchInfo} /></div>
          : clubView ? (
            <div className="grid items-stretch gap-4 xl:grid-cols-[1fr_380px] [&>section]:h-full" data-testid="staff-sales-target-band">
              {staffSales.isError || monthSource.state === "error" ? <div className="rounded-2xl border border-[#f1e4dc] bg-white p-4"><Failed onRetry={() => { retryColl(); retryTrend(); }} /></div> :
                !staffSales.data || clubMonthCollected === null ? <div className="h-40 animate-pulse rounded-2xl bg-[#f3f4f6]" role="status" aria-label="Loading club target" /> :
                <TargetIncentiveCard testId="club-target-band" title="Club Sales Target" subtitle="(All staff)" targetInr={clubTargetInr}
                  collectionInr={clubMonthCollected} achievementPct={clubAchievementPct}
                  incentiveRatePct={null} earningsInr={null} remainingInr={clubRemaining} showIncentiveMetrics={false}
                  details={<>{staffSales.data.branchName} · all staff paid memberships (including imported history) and desk bills by payment date (IST) · {monthLabel}.{clubTargetInr == null ? " The club target for this month is not configured yet." : ""}</>} />}
              {branchInfo.state === "ok" && branchInfo.data.target && <IncentiveStructureCard compact structure={branchInfo.data.target.structure} current={branchInfo.data.target.breakdown?.slab ?? null} />}
            </div>
          ) : branchInfo.state === "ok" && branchInfo.data.target ? (
            <div className="grid items-stretch gap-4 xl:grid-cols-[1fr_380px] [&>section]:h-full" data-testid="staff-sales-target-band">
              <TargetIncentiveCard testId="staff-target-band" targetInr={branchInfo.data.target.mine.targetInr}
                collectionInr={branchInfo.data.target.mine.paidSalesInr} achievementPct={branchInfo.data.target.mine.achievementPct}
                incentiveRatePct={branchInfo.data.target.mine.incentiveRatePct} earningsInr={branchInfo.data.target.mine.incentiveEarningsInr}
                remainingInr={branchInfo.data.target.mine.remainingTargetInr} showIncentiveMetrics={false}
                details={<>{branchInfo.data.gymName} · your paid online memberships and desk bills by payment date (IST) · {monthLabel}.{branchInfo.data.target.mine.targetInr === null ? " Your monthly target is not configured yet." : ""}</>} />
              <IncentiveStructureCard compact structure={branchInfo.data.target.structure} current={branchInfo.data.target.breakdown?.slab ?? null} />
            </div>
          ) : null
        )}

        {!staffMode && (salesTargets.state === "ok" && salesTargets.data.branches.length > 0 ? (
          <div className="space-y-3">
            {salesTargets.data.branches.map((branch) => (
              <TargetIncentiveCard key={branch.gymId} testId={`sales-target-branch-${branch.gymId}`}
                subtitle={salesTargets.data.branches.length > 1 ? `· ${branch.gymName}` : "(Per Branch)"}
                targetInr={branch.targetInr} collectionInr={branch.salesInr} achievementPct={branch.achievementPct}
                incentiveRatePct={branch.incentiveRatePct} earningsInr={branch.incentiveEarningsInr} remainingInr={branch.remainingTargetInr}
                showIncentiveMetrics={false}
                details={<>{branch.gymName} · paid membership and PT purchases by payment date (IST) · {monthLabel}.{branch.targetInr === null || branch.incentiveRatePct === null ? " Target or incentive rate is not configured yet." : ""}</>} />
            ))}
          </div>
        ) : <section className="partner-target-band" aria-label="Sales target and incentive performance">
          <div className="partner-target-band__heading">
            <span className="partner-target-band__mark"><Target className="h-[18px] w-[18px]" /></span>
            <div>
              <p className="partner-target-band__eyebrow">Sales performance</p>
              <h3>Sales Target &amp; Incentive</h3>
            </div>
          </div>
          {salesTargets.state === "off" ? (
            <div className="partner-target-band__empty"><span className="partner-target-band__status">Unavailable</span><p>{NO_ACCESS}</p></div>
          ) : salesTargets.state === "loading" ? (
            <div className="partner-target-band__empty"><Skel /></div>
          ) : salesTargets.state === "error" ? (
            <div className="partner-target-band__empty"><Failed onRetry={rsalesTargets} /></div>
          ) : (
            <div className="partner-target-band__empty"><span className="partner-target-band__status">Unavailable</span><p>No branches are linked to this account.</p></div>
          )}
        </section>)}

        <div className={`s360-charts grid gap-4 ${showTeamTargets ? "lg:grid-cols-2 xl:grid-cols-[1.4fr_1fr_1.4fr]" : !staffMode ? "lg:grid-cols-[1.7fr_1fr_1fr]" : staffBilling ? "lg:grid-cols-[1.7fr_1fr]" : ""}`} data-testid="s360-charts-row">
          {(!staffMode || staffBilling) && <>
          <Panel title="Collection Trend · This Month" icon={<TrendingUp className="h-4 w-4" />}>
            {trendState === "loading" ? <div className="m-4 h-[220px] animate-pulse rounded-lg bg-[#f6f6f7]" /> :
              trendState === "error" ? <div className="grid h-[220px] place-items-center"><Failed onRetry={retryTrend} /></div> :
              trendState === "off" ? <div className="grid h-[220px] place-items-center px-6 text-center text-[12.5px] text-[#6b7079]">Purchase data is not available for this account.</div> :
              <TrendChart data={trend} />}
          </Panel>
          <Panel title="Trending Branches" icon={<Trophy className="h-4 w-4" />} action={cb ? { label: "View All", href: "/partner/package-bookings" } : undefined}>
            {chartBody(
              <RankList
                rows={byBranch.slice(0, 5)}
                empty="No paid purchases in this period."
                showAmount={false}
                showCount={false}
                barColor="#16a34a"
              />,
            )}
          </Panel>
          </>}
          {!staffMode && actionCentre}
          {showTeamTargets && <TeamTargetsCard />}
        </div>

        <BranchPulseDialog list={pulseList} pulse={pulse.state === "ok" ? pulse.data : null} multiBranch={!staffMode} onClose={() => setPulseList(null)} />
        {staffMode && <MemberCheckinDialog open={checkinOpen} onOpenChange={setCheckinOpen} onChanged={setCheckinCount} />}
        {staffMode && (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,2.2fr)_minmax(280px,1fr)]" data-testid="s360-work-row">
            <div className="min-w-0">
              {staffBilling ? <StaffSalesDetails
                data={staffSales.data}
                loading={staffSales.isLoading}
                failed={staffSales.isError}
                onRetry={() => void staffSales.refetch()}
                showSales={staffBilling}
                showEnquiries={staffEnquiries}
                memberHref={collectionMemberHref}
                collectionColumns={collectionColumns}
                collectionDialogs={<>
                  {joinerActions.error && <p role="alert" className="mt-2 text-sm text-red-600">{joinerActions.error}</p>}
                  {staffCanAssignGt && joinerActions.dialogs(joinersQuery.data?.members ?? [])}
                </>}
              /> : null}
            </div>
            {actionCentre}
          </div>
        )}

        {staffMode && ["general_trainer","pt_trainer","self_experts","dietician","physiotherapist"].includes(employee?.staffCategory ?? "") && <MyAppointmentsPanel />}

        <div className={`s360-bottom grid gap-4 ${staffMode ? "" : "lg:grid-cols-[3fr_1fr]"}`}>
          {!staffMode && (owner && cb ? <NewJoinerGtPanel
            members={newJoiners}
            trainers={joinersQuery.data?.trainers ?? []}
            loading={!joinersQuery.data && !joinersQuery.isError}
            failed={joinersQuery.isError}
            refresh={()=>void joinersQuery.refetch()}
            onUpdated={data=>queryClient.setQueryData(joinersKey,data)}
          /> : <Panel title="New member joining"><p className="p-4 text-sm text-zinc-500">Open the staff app with branch membership-management access to manage new joiners.</p></Panel>)}
          {!staffMode && breakdownPanel}

        </div>
      </div>
    </PageLayout>
  );
}
