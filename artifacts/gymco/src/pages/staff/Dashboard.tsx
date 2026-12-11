import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { useLocation } from "wouter";
import {
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock3,
  CreditCard,
  Dumbbell,
  Download,
  FileText,
  KeyRound,
  LoaderCircle,
  MessageCircle,
  Phone,
  RefreshCw,
  Search,
  UserPlus,
  Users as UsersIcon,
} from "lucide-react";
import { StaffLayout, StaffCard } from "@/components/staff/StaffLayout";
import {
  hasStaffPermission,
  isSalesWorkspaceStaff,
  staffApi,
  type StaffEnrollment,
  type StaffUser,
  PERMISSION_LABELS,
} from "@/lib/staffApi";
import {
  enrollmentsToCsv,
  filterAndSortEnrollments,
  type EnrollmentKindFilter,
  type EnrollmentSortDirection,
  type PaymentFilter,
} from "@/lib/staffEnrollments";
import { staffCategoryLabel } from "@/components/admin/staffCategoryOptions";
import OperationsDashboard from "./OperationsDashboard";

const TILES = [
  {
    perm: "partner.onboard",
    href: "/staff/partner-onboarding",
    label: "Partner Onboarding",
    desc: "Create new partner gym or vendor accounts.",
    icon: <UserPlus className="h-6 w-6" />,
  },
  {
    perm: "partner.view",
    href: "/staff/partners",
    label: "View Branches",
    desc: "Browse and look up branch owner accounts.",
    icon: <UsersIcon className="h-6 w-6" />,
  },
  {
    perm: "partner.document_upload",
    href: "/staff/partner-documents",
    label: "Partner Documents",
    desc: "Upload contracts, KYC and other docs to a partner.",
    icon: <FileText className="h-6 w-6" />,
  },
  {
    perm: "partner.assign_login",
    href: "/staff/reset-partner-password",
    label: "Reset Partner Password",
    desc: "Issue a new login password to a partner.",
    icon: <KeyRound className="h-6 w-6" />,
  },
  {
    perm: "gym.manage",
    href: "/staff/gym-management",
    label: "Gym Management",
    desc: "Edit any partner gym — details, pricing, and map location.",
    icon: <Building2 className="h-6 w-6" />,
  },
];

const ENROLLMENT_SORT_STORAGE_PREFIX = "staff-enrollment-sort:";

function readEnrollmentSortDirection(
  staffId: number,
): EnrollmentSortDirection {
  try {
    const saved = window.localStorage.getItem(
      `${ENROLLMENT_SORT_STORAGE_PREFIX}${staffId}`,
    );
    return saved === "newest" ? "newest" : "oldest";
  } catch {
    return "oldest";
  }
}

function digits10(mobile: string) {
  return mobile.replace(/\D/g, "").slice(-10);
}

function StatCard({
  label,
  value,
  icon,
  accent,
}: {
  label: string;
  value: number;
  icon: React.ReactNode;
  accent: string;
}) {
  return (
    <StaffCard className="p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            {label}
          </div>
          <div className="mt-1 text-2xl font-black text-slate-900" data-testid={`text-${label.toLowerCase().replaceAll(" ", "-")}-count`}>
            {value}
          </div>
        </div>
        <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${accent}`}>
          {icon}
        </div>
      </div>
    </StaffCard>
  );
}

function paymentStyle(status: StaffEnrollment["paymentStatus"]) {
  return status === "paid"
    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
    : "border-amber-200 bg-amber-50 text-amber-700";
}

function downloadEnrollmentsCsv(rows: StaffEnrollment[]) {
  const blobUrl = URL.createObjectURL(
    new Blob([enrollmentsToCsv(rows)], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = blobUrl;
  const today = new Date();
  const date = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, "0"),
    String(today.getDate()).padStart(2, "0"),
  ].join("-");
  link.download = `my-enrollments-${date}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 0);
}

function TrainerDashboard({ staff }: { staff: StaffUser }) {
  const [rows, setRows] = useState<StaffEnrollment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<EnrollmentKindFilter>("all");
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>("all");
  const [search, setSearch] = useState("");
  const [startDateFrom, setStartDateFrom] = useState("");
  const [startDateTo, setStartDateTo] = useState("");
  const [sortDirection, setSortDirection] = useState<EnrollmentSortDirection>(
    () => readEnrollmentSortDirection(staff.id),
  );
  useEffect(() => {
    try {
      window.localStorage.setItem(
        `${ENROLLMENT_SORT_STORAGE_PREFIX}${staff.id}`,
        sortDirection,
      );
    } catch {
      // Keep the dashboard usable when browser storage is unavailable.
    }
  }, [staff.id, sortDirection]);

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const loadEnrollments = () => {
    setLoading(true);
    setError(null);
    staffApi.enrollments
      .list()
      .then(setRows)
      .catch((e) =>
        setError(
          e instanceof Error
            ? e.message
            : "Could not load your member enrollments.",
        ),
      )
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadEnrollments();
  }, []);

  const counts = useMemo(
    () => ({
      total: rows.length,
      paid: rows.filter((row) => row.paymentStatus === "paid").length,
      pending: rows.filter((row) => row.paymentStatus === "pending").length,
    }),
    [rows],
  );

  const visibleRows = useMemo(
    () =>
      filterAndSortEnrollments(rows, {
        kindFilter,
        paymentFilter,
        search,
        startDateFrom,
        startDateTo,
        sortDirection,
      }),
    [
      rows,
      kindFilter,
      paymentFilter,
      search,
      startDateFrom,
      startDateTo,
      sortDirection,
    ],
  );

  const exportVisibleRows = async () => {
    setExporting(true);
    setExportError(null);
    try {
      // Do not include staff identity or branch in the request: the API reads
      // both from the authenticated staff account and records them server-side.
      await staffApi.enrollments.recordDownload();
      downloadEnrollmentsCsv(visibleRows);
    } catch (e) {
      setExportError(
        e instanceof Error
          ? e.message
          : "Could not record this roster download. Please try again.",
      );
    } finally {
      setExporting(false);
    }
  };

  const categoryLabel =
    staff.staffCategory === "self_experts"
      ? "GT/PT — General Trainer / Personal Trainer"
      : "GT — General Trainer";

  return (
    <StaffLayout title={`${categoryLabel} Dashboard`}>
      <div className="space-y-6">
        <section className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-[0.16em] text-lime-700">
              {categoryLabel}
            </div>
            <h1 className="mt-1 text-2xl font-black text-slate-900">
              Welcome, {staff.name}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              View members you enrolled at your assigned branch.
            </p>
          </div>
          <button
            type="button"
            onClick={loadEnrollments}
            disabled={loading}
            data-testid="button-refresh-enrollments"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 transition hover:border-lime-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </section>

        <section
          aria-label="Enrollment summary"
          className="grid grid-cols-1 gap-3 sm:grid-cols-3"
        >
          <StatCard
            label="My enrollments"
            value={counts.total}
            icon={<UsersIcon className="h-5 w-5" />}
            accent="bg-lime-100 text-lime-700"
          />
          <StatCard
            label="Paid"
            value={counts.paid}
            icon={<CheckCircle2 className="h-5 w-5" />}
            accent="bg-emerald-100 text-emerald-700"
          />
          <StatCard
            label="Payment pending"
            value={counts.pending}
            icon={<Clock3 className="h-5 w-5" />}
            accent="bg-amber-100 text-amber-700"
          />
        </section>

        <StaffCard>
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Member enrollments
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {visibleRows.length} of {rows.length} records
                </p>
              </div>
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                <label className="relative w-full sm:max-w-xs">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <span className="sr-only">Search your enrollments</span>
                  <input
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search member or package"
                    data-testid="input-search-enrollments"
                    className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-lime-500 focus:ring-2 focus:ring-lime-500/20"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => void exportVisibleRows()}
                  disabled={loading || Boolean(error) || exporting || visibleRows.length === 0}
                  aria-label={`Download ${visibleRows.length} visible enrollments as CSV`}
                  data-testid="button-export-enrollments"
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 transition hover:border-lime-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Download className="h-4 w-4" />
                  {exporting ? "Recording…" : "Download CSV"}
                </button>
              </div>
              {exportError && (
                <p role="alert" className="text-sm text-red-700">
                  {exportError}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap gap-1.5" aria-label="Enrollment type">
                {(
                  [
                    ["all", "All types"],
                    ["gym", "Gym"],
                    ["pt", "PT"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setKindFilter(value)}
                    aria-pressed={kindFilter === value}
                    data-testid={`button-filter-kind-${value}`}
                    className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                      kindFilter === value
                        ? "border-lime-600 bg-lime-600 text-white"
                        : "border-slate-200 bg-white text-slate-600 hover:border-lime-400"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="hidden h-5 w-px bg-slate-200 sm:block" />
              <div className="flex flex-wrap gap-1.5" aria-label="Payment status">
                {(
                  [
                    ["all", "Any payment"],
                    ["paid", "Paid"],
                    ["pending", "Pending"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setPaymentFilter(value)}
                    aria-pressed={paymentFilter === value}
                    data-testid={`button-filter-payment-${value}`}
                    className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                      paymentFilter === value
                        ? "border-slate-800 bg-slate-800 text-white"
                        : "border-slate-200 bg-white text-slate-600 hover:border-slate-400"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="hidden h-5 w-px bg-slate-200 sm:block" />
              <fieldset className="flex flex-wrap items-center gap-2">
                <legend className="sr-only">Membership start date range</legend>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                  <span>Start date from</span>
                  <input
                    type="date"
                    value={startDateFrom}
                    onChange={(event) => setStartDateFrom(event.target.value)}
                    aria-label="Start date from"
                    data-testid="input-start-date-from"
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none focus:border-lime-500 focus:ring-2 focus:ring-lime-500/20"
                  />
                </label>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                  <span>Start date to</span>
                  <input
                    type="date"
                    value={startDateTo}
                    onChange={(event) => setStartDateTo(event.target.value)}
                    aria-label="Start date to"
                    data-testid="input-start-date-to"
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none focus:border-lime-500 focus:ring-2 focus:ring-lime-500/20"
                  />
                </label>
              </fieldset>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                <span>Sort by start date</span>
                <select
                  value={sortDirection}
                  onChange={(event) =>
                    setSortDirection(
                      event.target.value as EnrollmentSortDirection,
                    )
                  }
                  aria-label="Sort enrollments by start date"
                  data-testid="select-sort-enrollments-by-start-date"
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none focus:border-lime-500 focus:ring-2 focus:ring-lime-500/20"
                >
                  <option value="oldest">Oldest first</option>
                  <option value="newest">Newest first</option>
                </select>
              </label>
            </div>
          </div>

          {error ? (
            <div
              role="alert"
              data-testid="status-enrollments-error"
              className="m-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
            >
              <span>
                {error.toLowerCase().includes("assigned branch")
                  ? "An admin needs to assign a branch to your staff account before member records can appear."
                  : error}
              </span>
              <button
                type="button"
                onClick={loadEnrollments}
                className="font-bold underline underline-offset-2"
                data-testid="button-retry-enrollments"
              >
                Try again
              </button>
            </div>
          ) : loading ? (
            <div
              className="flex items-center justify-center gap-2 p-12 text-sm text-slate-500"
              role="status"
              data-testid="status-enrollments-loading"
            >
              <LoaderCircle className="h-5 w-5 animate-spin" />
              Loading your enrollments…
            </div>
          ) : visibleRows.length === 0 ? (
            <div
              className="p-12 text-center"
              data-testid="status-enrollments-empty"
            >
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-lime-50 text-lime-700">
                <UsersIcon className="h-6 w-6" />
              </div>
              <h3 className="mt-3 text-sm font-bold text-slate-900">
                {rows.length === 0
                  ? "No member enrollments yet"
                  : "No matching enrollments"}
              </h3>
              <p className="mx-auto mt-1 max-w-sm text-sm text-slate-500">
                {rows.length === 0
                  ? "Enrollments you create at your assigned branch will appear here."
                  : "Try changing your search or filters."}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              <div className="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.75fr)_minmax(0,0.75fr)_minmax(0,1fr)] gap-4 bg-slate-50 px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-500 md:grid">
                <span>Member</span>
                <span>Package</span>
                <span>Branch</span>
                <span>Start date</span>
                <span>Expiry date</span>
                <span>Payment and contact</span>
              </div>
              {visibleRows.map((row) => {
                const mobileDigits = digits10(row.mobile);
                return (
                  <article
                    key={`${row.kind}-${row.id}`}
                    data-testid={`row-enrollment-${row.kind}-${row.id}`}
                    className="grid grid-cols-1 gap-3 px-4 py-4 transition-colors hover:bg-lime-50/30 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.75fr)_minmax(0,0.75fr)_minmax(0,1fr)] md:items-center md:gap-4"
                  >
                    <div>
                      <div className="font-bold text-slate-900" data-testid={`text-enrollment-member-${row.id}`}>
                        {row.memberName}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                        <span>{row.mobile}</span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          <Dumbbell className="h-3 w-3" />
                          {row.kind === "pt" ? "PT" : "Gym"}
                        </span>
                      </div>
                    </div>
                    <div>
                      <div className="text-sm font-medium text-slate-800">
                        {row.packageName}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        ₹{Math.round(row.amountInr).toLocaleString("en-IN")}
                      </div>
                    </div>
                    <div className="flex items-start gap-1.5 text-sm text-slate-700">
                      <Building2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span>{row.gymName}</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-sm text-slate-700">
                      <CalendarDays className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span>{row.startDate.slice(0, 10)}</span>
                    </div>
                    <div
                      className="flex items-center gap-1.5 text-sm text-slate-700"
                      data-testid={`text-enrollment-expiry-${row.id}`}
                    >
                      <CalendarDays className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span>
                        <span className="mr-1 text-xs text-slate-500 md:hidden">
                          Expires:
                        </span>
                        {row.endDate ? row.endDate.slice(0, 10) : "Unavailable"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        data-testid={`status-enrollment-payment-${row.id}`}
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[10px] font-bold uppercase ${paymentStyle(row.paymentStatus)}`}
                      >
                        {row.paymentStatus === "paid" ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <CreditCard className="h-3 w-3" />
                        )}
                        {row.paymentStatus}
                      </span>
                      {mobileDigits.length === 10 ? (
                        <div className="flex items-center gap-1.5">
                          <a
                            href={`tel:${mobileDigits}`}
                            aria-label={`Call ${row.memberName}`}
                            data-testid={`link-call-member-${row.id}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:border-lime-400 hover:text-lime-700"
                          >
                            <Phone className="h-4 w-4" />
                          </a>
                          <a
                            href={`https://wa.me/91${mobileDigits}`}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Message ${row.memberName} on WhatsApp`}
                            data-testid={`link-whatsapp-member-${row.id}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 transition hover:bg-emerald-100"
                          >
                            <MessageCircle className="h-4 w-4" />
                          </a>
                        </div>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </StaffCard>
      </div>
    </StaffLayout>
  );
}

export default function StaffDashboard() {
  const [, navigate] = useLocation();
  const [me, setMe] = useState<StaffUser | null>(null);
  const [loadError, setLoadError] = useState(false);
  useEffect(() => {
    let live = true;
    staffApi.me().then((user) => {
      if (!live) return;
      setMe(user);
      if (isSalesWorkspaceStaff(user)) {
        const home = hasStaffPermission(user.permissions, "sales.dashboard")
          ? "/staff/sales"
          : hasStaffPermission(user.permissions, "enquiry.manage")
            ? "/staff/leads"
            : hasStaffPermission(user.permissions, "clients.manage")
              ? "/staff/clients"
              : hasStaffPermission(user.permissions, "client_renewals.manage")
                ? "/staff/client-renewals"
                : null;
        if (home) { navigate(home, { replace: true }); return; }
      }
      if (user.staffCategory === "pt_trainer") navigate("/staff/pt", { replace: true });
      else if (user.staffCategory === "general_trainer" || user.staffCategory === "self_experts") navigate("/staff/general", { replace: true });
    }).catch(() => { if (live) setLoadError(true); });
    return () => { live = false; };
  }, [navigate]);

  if (me?.staffCategory === "general_trainer" || me?.staffCategory === "self_experts") {
    return <TrainerDashboard staff={me} />;
  }

  const allowed = me ? TILES.filter((t) => me.permissions.includes(t.perm)) : [];
  const dashboardTitle = me?.staffCategory
    ? `${staffCategoryLabel(me.staffCategory)} Dashboard`
    : "Dashboard";

  if (
    me?.staffCategory === "maintenance" ||
    me?.staffCategory === "technicians"
  ) {
    return <OperationsDashboard staff={me} />;
  }

  return (
    <StaffLayout title={dashboardTitle}>
      <div className="mb-6">
        <p className="text-sm text-slate-500">
          Welcome{me ? `, ${me.name}` : ""}. Here's what you have access to.
        </p>
      </div>
      {loadError ? <StaffCard className="max-w-xl p-6"><h2 className="font-bold text-slate-900">Dashboard unavailable</h2><p className="mt-1 text-sm text-slate-500">We couldn't verify your staff access. Refresh to try again.</p><button data-testid="button-retry-staff-dashboard" onClick={() => window.location.reload()} className="mt-4 rounded-lg bg-lime-700 px-4 py-2 text-sm font-bold text-white">Retry</button></StaffCard> : null}
      {allowed.length === 0 ? (
        <StaffCard className="max-w-xl p-8">
          <h2 className="mb-2 text-lg font-bold text-slate-900">
            No features assigned yet
          </h2>
          <p className="text-sm text-slate-500">
            Ask an admin to grant you permissions in the Admin → Staff
            Management panel.
          </p>
        </StaffCard>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {allowed.map((tile) => (
            <Link key={tile.href} href={tile.href} className="group">
              <StaffCard className="h-full p-5 transition-colors hover:border-lime-500/50">
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-lime-200 bg-gradient-to-br from-lime-500/20 to-lime-400/10 text-lime-700">
                  {tile.icon}
                </div>
                <div className="mb-1 text-base font-bold text-slate-900">
                  {tile.label}
                </div>
                <div className="text-xs text-slate-500">{tile.desc}</div>
              </StaffCard>
            </Link>
          ))}
        </div>
      )}

      {me && me.permissions.length > 0 ? (
        <div className="mt-8">
          <div className="mb-2 text-xs uppercase tracking-wider text-slate-500">
            Your permissions
          </div>
          <div className="flex flex-wrap gap-1.5">
            {me.permissions.map((permission) => (
              <span
                key={permission}
                className="rounded-md border border-lime-200 bg-lime-100 px-2 py-0.5 text-[11px] text-lime-700"
              >
                {PERMISSION_LABELS[permission] ?? permission}
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </StaffLayout>
  );
}
