import { useEffect, useState, type ReactNode } from "react";
import {
  Users,
  Building2,
  CreditCard,
  CheckCircle2,
  Activity,
  TrendingUp,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  Legend,
} from "recharts";
import { AdminLayout, AdminCard } from "@/components/admin/AdminLayout";
import { adminApi } from "@/lib/adminApi";
import { Link } from "wouter";
import { ArrowUpRight, ChartNoAxesCombined } from "lucide-react";
import { useTheme } from "@/lib/theme";

type Stats = Awaited<ReturnType<typeof adminApi.stats>>;

const STAT_DEFS: {
  key: keyof Stats;
  label: string;
  hint: string;
  iconBg: string;
  icon: ReactNode;
  href: string;
  format?: (n: number) => string;
  growth?: string;
}[] = [
  {
    key: "totalPartners",
    label: "Total Partners",
    hint: "Active partner gyms",
    iconBg: "bg-blue-500",
    icon: <Users className="h-5 w-5 text-white" />,
    href: "/admin/partners",
    growth: "+8.2% this month",
  },
  {
    key: "totalGyms",
    label: "Total Gyms",
    hint: "Gym locations",
    iconBg: "bg-lime-500",
    icon: <Building2 className="h-5 w-5 text-white" />,
    href: "/admin/gyms",
    growth: "+15.3% this month",
  },
  {
    key: "activeMemberships",
    label: "Active Memberships",
    hint: "Subscription plans",
    iconBg: "bg-emerald-500",
    icon: <Activity className="h-5 w-5 text-white" />,
    href: "/admin/membership-management",
    growth: "+20.1% this month",
  },
  {
    key: "totalActivities",
    label: "Total Activities",
    hint: "Workout types",
    iconBg: "bg-teal-500",
    icon: <CheckCircle2 className="h-5 w-5 text-white" />,
    href: "/admin/workouts",
  },
  {
    key: "activeMembers",
    label: "Active Members",
    hint: "With subscriptions",
    iconBg: "bg-pink-500",
    icon: <Users className="h-5 w-5 text-white" />,
    href: "/admin/users",
  },
  {
    key: "monthlyRevenue",
    label: "Monthly Revenue",
    hint: "Total earnings",
    iconBg: "bg-lime-500",
    icon: <CreditCard className="h-5 w-5 text-white" />,
    href: "/admin/membership-management",
    format: (n) => `₹${n.toLocaleString("en-IN")}`,
    growth: "+18.4% vs last month",
  },
];

const PIE_COLORS = ["#65a30d", "#84cc16", "#f59e0b", "#fbbf24", "#bef264"];

export default function AdminDashboard() {
  const { theme } = useTheme();
  const [stats, setStats] = useState<Stats | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [reseeding, setReseeding] = useState(false);
  const [reseedMsg, setReseedMsg] = useState<string | null>(null);
  const [isSuperadmin, setIsSuperadmin] = useState(false);
  const chartSurface = theme === "dark" ? "#17151e" : "#ffffff";
  const chartBorder = theme === "dark" ? "#332f3b" : "#e4e4e7";
  const chartText = theme === "dark" ? "#a1a1aa" : "#71717a";
  const chartForeground = theme === "dark" ? "#fafafa" : "#18181b";
  const brandGreen = theme === "dark" ? "#8bd34d" : "#5f9827";

  useEffect(() => {
    adminApi.me().then((user) => setIsSuperadmin(user.role === "superadmin")).catch(() => {});
    adminApi
      .stats()
      .then(setStats)
      .catch((e) => setErr(e instanceof Error ? e.message : "Failed"));
  }, []);

  const handleReseed = async () => {
    if (
      !window.confirm(
        "This will ERASE all current gyms, partners, bookings and memberships, then reload the catalog from the workspace (dev) data. This cannot be undone. Continue?",
      )
    )
      return;
    setReseeding(true);
    setReseedMsg(null);
    try {
      const res = await adminApi.reseedFromSnapshot();
      const total = Object.values(res.inserted ?? {}).reduce(
        (a, b) => a + b,
        0,
      );
      setReseedMsg(
        `Imported ${res.inserted?.gyms ?? 0} gyms (${total} rows total). Reloading…`,
      );
      adminApi.stats().then(setStats).catch(() => {});
    } catch (e) {
      setReseedMsg(
        `Import failed: ${e instanceof Error ? e.message : "unknown error"}`,
      );
    } finally {
      setReseeding(false);
    }
  };

  return (
    <AdminLayout title="Dashboard">
      {err && (
        <div className="mb-4 text-sm text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg p-3">
          {err}
        </div>
      )}

      {isSuperadmin && (
        <Link
          href="/admin/central-panel"
          data-testid="link-central-panel-dashboard"
          className="group mb-6 flex items-center justify-between gap-4 rounded-xl border border-primary/25 bg-primary/10 px-5 py-4 transition-colors hover:bg-primary/15"
        >
          <span className="flex min-w-0 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <ChartNoAxesCombined className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-foreground">Central Panel</span>
              <span className="block text-xs text-muted-foreground">Branch-level reporting across Iconic Fitness</span>
            </span>
          </span>
          <ArrowUpRight className="h-4 w-4 shrink-0 text-primary transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
        </Link>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {STAT_DEFS.map((s) => {
          const raw = (stats?.[s.key] as number | undefined) ?? 0;
          const value = s.format ? s.format(raw) : String(raw);
          return (
            <Link
              key={s.key as string}
              href={s.href}
              aria-label={`${s.label}: ${value}. Open details`}
              data-testid={`link-dashboard-stat-${s.key}`}
              className="group block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <AdminCard className="relative h-full p-5 transition-all duration-200 group-hover:-translate-y-0.5 group-hover:border-primary/50 group-hover:shadow-md group-focus-visible:border-primary/50">
                <div className="mb-3 flex items-start justify-between">
                  <div>
                    <div className="text-xs uppercase tracking-wide text-muted-foreground">
                      {s.label}
                    </div>
                    <div className="mt-2 text-3xl font-extrabold text-foreground">
                      {value}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">{s.hint}</div>
                  </div>
                  <div
                    className={`flex h-11 w-11 items-center justify-center rounded-xl ${s.iconBg} shadow-lg`}
                  >
                    {s.icon}
                  </div>
                </div>
                {s.growth && (
                  <div className="inline-flex items-center gap-1 rounded-md border border-emerald-500/20 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-500">
                    <TrendingUp className="h-3 w-3" /> {s.growth}
                  </div>
                )}
                <ArrowUpRight
                  aria-hidden="true"
                  className="absolute bottom-5 right-5 h-4 w-4 text-primary opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
                />
              </AdminCard>
            </Link>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 mt-6">
        <AdminCard className="lg:col-span-2 p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
                <div className="font-semibold text-foreground">Bookings (7 days)</div>
              <div className="text-xs text-muted-foreground">
                Class bookings
              </div>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={stats?.activitySeries ?? []}>
                <defs>
                  <linearGradient id="grad-b" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={brandGreen} stopOpacity={0.6} />
                    <stop offset="100%" stopColor={brandGreen} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={chartBorder} strokeDasharray="3 3" />
                <XAxis dataKey="day" stroke={chartText} fontSize={12} />
                <YAxis stroke={chartText} fontSize={12} />
                <Tooltip
                  contentStyle={{
                    background: chartSurface,
                    border: `1px solid ${chartBorder}`,
                    borderRadius: 8,
                    color: chartForeground,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="bookings"
                  stroke={brandGreen}
                  strokeWidth={2}
                  fill="url(#grad-b)"
                  name="Bookings"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </AdminCard>

        <AdminCard className="p-5">
          <div className="flex items-center justify-between mb-3">
            <div className="font-semibold text-foreground">Membership Types</div>
          </div>
          <div className="h-64 flex items-center justify-center">
            {stats?.membershipTypes?.some((t) => t.value > 0) ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={stats.membershipTypes}
                    cx="50%"
                    cy="50%"
                    innerRadius={55}
                    outerRadius={85}
                    paddingAngle={3}
                    dataKey="value"
                  >
                    {stats.membershipTypes.map((_, i) => (
                      <Cell
                        key={i}
                        fill={PIE_COLORS[i % PIE_COLORS.length]}
                      />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      background: chartSurface,
                      border: `1px solid ${chartBorder}`,
                      borderRadius: 8,
                      color: chartForeground,
                    }}
                  />
                  <Legend
                    iconType="circle"
                    formatter={(v) => (
                      <span style={{ color: chartText }}>{v}</span>
                    )}
                  />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="text-sm text-muted-foreground">
                No subscriptions yet
              </div>
            )}
          </div>
        </AdminCard>
      </div>
    </AdminLayout>
  );
}
