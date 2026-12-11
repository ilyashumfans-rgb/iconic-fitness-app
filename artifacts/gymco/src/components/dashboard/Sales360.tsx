import { useId, type ReactNode } from "react";
import { Link } from "wouter";
import {
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  LabelList,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChevronRight } from "lucide-react";

export const ORANGE = "#ff6933";
export const inr = (v: number) => `₹${Math.round(v || 0).toLocaleString("en-IN")}`;
export const istDay = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};
export const istDateTime = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
};

export type Sales360Period = "daily" | "weekly" | "monthly" | "custom";
export type Sales360CustomRange = { from: string; to: string };

const istRangeLabel = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
export type Sales360Window = {
  start: string;
  end: string;
  label: string;
  days: { key: string; label: string }[];
};

function addIstCalendarDays(day: string, amount: number) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

/** Calendar window in Asia/Kolkata: today, trailing 7 days, month-to-date, or a custom from–to range. */
export function sales360Window(period: Sales360Period, now = new Date(), custom?: Sales360CustomRange): Sales360Window {
  const today = istDay(now.toISOString());
  const monthStart = `${today.slice(0, 7)}-01`;
  const isCustom = period === "custom" && !!custom && /^\d{4}-\d{2}-\d{2}$/.test(custom.from) && /^\d{4}-\d{2}-\d{2}$/.test(custom.to) && custom.from <= custom.to;
  const start = isCustom ? custom.from : period === "daily" ? today : period === "weekly" ? addIstCalendarDays(today, -6) : monthStart;
  const end = isCustom ? custom.to : today;
  const startDate = new Date(`${start}T12:00:00Z`);
  const endDate = new Date(`${end}T12:00:00Z`);
  const days: Sales360Window["days"] = [];

  for (let date = startDate; date <= endDate; date = new Date(date.getTime() + 86_400_000)) {
    const key = date.toISOString().slice(0, 10);
    days.push({
      key,
      label: new Date(`${key}T12:00:00Z`).toLocaleDateString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "numeric",
        month: "short",
      }),
    });
  }

  return {
    start,
    end,
    label: isCustom
      ? (start === end ? `${istRangeLabel(start)} (IST)` : `${istRangeLabel(start)} – ${istRangeLabel(end)} (IST)`)
      : period === "daily" || period === "custom" ? "Today (IST)" : period === "weekly" ? "Last 7 days (IST)" : "Month to date (IST)",
    days,
  };
}

export function isInSales360Window(iso: string, window: Sales360Window) {
  const day = istDay(iso);
  return !!day && day >= window.start && day <= window.end;
}

export function sales360Trend(
  rows: { amount: number; at: string }[],
  period: Sales360Period,
  window: Sales360Window,
) {
  // Single-day windows (Daily, or a one-day custom range) break down by 4-hour block.
  if (period === "daily" || window.start === window.end) {
    const labels = ["12a–4a", "4a–8a", "8a–12p", "12p–4p", "4p–8p", "8p–12a"];
    const values = labels.map(() => 0);
    for (const row of rows) {
      if (!isInSales360Window(row.at, window)) continue;
      const date = new Date(row.at);
      if (Number.isNaN(date.getTime())) continue;
      const hour = Number(new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        hourCycle: "h23",
      }).format(date));
      values[Math.min(Math.floor(hour / 4), values.length - 1)] += row.amount || 0;
    }
    return labels.map((label, index) => ({ label, value: values[index] }));
  }

  const values = new Map(window.days.map(({ key }) => [key, 0]));
  for (const row of rows) {
    const day = istDay(row.at);
    if (values.has(day)) values.set(day, (values.get(day) ?? 0) + (row.amount || 0));
  }
  return window.days.map(({ key, label }) => ({ label, value: values.get(key) ?? 0 }));
}

/** Last N IST days as YYYY-MM-DD with short labels. */
export function lastDays(n: number) {
  const out: { key: string; label: string }[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86_400_000);
    out.push({
      key: d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
      label: d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }),
    });
  }
  return out;
}

export function Sales360Heading({
  subtitle,
  right,
  staffName,
  categoryCode,
  categoryLabel,
}: {
  subtitle: string;
  right?: ReactNode;
  staffName?: string;
  categoryCode?: string | null;
  /** Full staff category, e.g. "SM — Sales Manager"; shown as a dark badge in the greeting. */
  categoryLabel?: string | null;
}) {
  const category = categoryLabel || categoryCode;
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        {staffName && (
          <p className="mb-2 text-[18px] font-extrabold leading-tight tracking-[-0.01em] text-[#1d1f24] sm:text-[20px]" data-testid="text-sales360-greeting">
            Welcome,{" "}
            <span className="text-[#ff6933]" data-testid="text-sales360-staff-name">{staffName}</span>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[30px] font-extrabold leading-none tracking-[-0.03em] text-[#1d1f24] sm:text-[36px]">
            Sales <span className="text-[#ff6933]">360</span>
          </h2>
          {staffName && category && (
            <span
              className="inline-flex items-center rounded-full border border-[#1d1f24]/25 bg-transparent px-3 py-1 text-[11.5px] font-extrabold uppercase tracking-[0.06em] text-[#1d1f24]"
              data-testid="text-sales360-staff-category"
            >
              <span className="mr-1.5 h-1.5 w-1.5 rounded-full bg-[#22c55e]" aria-hidden />
              {category}
            </span>
          )}
        </div>
        <p className="mt-1.5 text-[13px] text-[#6b7079]" data-testid="text-sales360-subtitle">{subtitle}</p>
      </div>
      {right}
    </div>
  );
}

export function StatCard({
  icon,
  label,
  value,
  detail,
  href,
  onClick,
  testId,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  href?: string;
  onClick?: () => void;
  testId: string;
}) {
  const body = (
    <div className="flex h-full items-center gap-3.5 p-4">
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#fff3ea] text-[#ff6933]">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12.5px] font-medium text-[#3a3d44]">{label}</p>
        <div className="s360-num mt-0.5 truncate text-[22px] font-extrabold leading-tight text-[#1d1f24]" data-testid={testId}>{value}</div>
        {detail && <div className="mt-0.5 truncate text-[11px] text-[#6b7079]">{detail}</div>}
      </div>
    </div>
  );
  if (onClick) {
    return <button type="button" onClick={onClick} className="s360-card block w-full text-left transition-colors hover:border-[#f7b48a]" data-testid={`button-${testId}`}>{body}</button>;
  }
  return href ? (
    <Link href={href} className="s360-card block transition-colors hover:border-[#f7b48a]" data-testid={`link-${testId}`}>{body}</Link>
  ) : (
    <div className="s360-card">{body}</div>
  );
}

export function Unavailable({ reason }: { reason: string }) {
  return <span title={reason} aria-label={`Unavailable: ${reason}`} className="text-[16px] font-semibold text-[#a3a7ae]">Unavailable</span>;
}
export function Failed({ onRetry }: { onRetry?: () => void }) {
  return (
    <span className="text-[14px] font-semibold text-red-600">
      Failed{onRetry && <button type="button" onClick={(event) => { event.preventDefault(); event.stopPropagation(); onRetry(); }} className="ml-2 text-[11px] underline">Retry</button>}
    </span>
  );
}
export const Skel = ({ w = "w-20" }: { w?: string }) => <span className={`inline-block h-5 ${w} animate-pulse rounded bg-[#f1f1f2] align-middle`} />;

export function Panel({
  title,
  icon,
  action,
  children,
  className = "",
  id,
}: {
  title: string;
  icon?: ReactNode;
  action?: { label: string; href: string };
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={`s360-card scroll-mt-24 overflow-hidden ${className}`}>
      <header className="flex items-center justify-between gap-2 px-4 pb-2 pt-3.5">
        <h3 className="flex items-center gap-2 text-[14px] font-bold text-[#1d1f24]">
          {icon && <span className="text-[#ff6933]">{icon}</span>}
          {title}
        </h3>
        {action && (
          <Link href={action.href} className="text-[12px] font-semibold text-[#ff6933] hover:underline" data-testid={`link-viewall-${title.toLowerCase().replace(/\W+/g, "-")}`}>
            {action.label}
          </Link>
        )}
      </header>
      {children}
    </section>
  );
}

export function EmptyChart({ text }: { text: string }) {
  return (
    <div className="grid h-[220px] place-items-center px-6 text-center">
      <div>
        <div className="mx-auto mb-2 h-8 w-8 rounded-full border-2 border-dashed border-[#f7c7a8]" />
        <p className="text-[12.5px] text-[#6b7079]">{text}</p>
      </div>
    </div>
  );
}

/** Short Indian-style amount for point labels: ₹950, ₹10.5K, ₹1.9L, ₹1.2Cr. */
function compactInr(v: number): string {
  if (v >= 1e7) return `₹${+(v / 1e7).toFixed(2)}Cr`;
  if (v >= 1e5) return `₹${+(v / 1e5).toFixed(2)}L`;
  if (v >= 1e3) return `₹${+(v / 1e3).toFixed(1)}K`;
  return `₹${Math.round(v)}`;
}

/** Days at or above this amount count as a "high" collection day (green line). */
const HIGH_DAY_INR = 100_000;
const GREEN = "#16a34a";

type TrendPoint = { label: string; value: number; modes?: { name: string; value: number; color: string }[] };

export function TrendChart({ data, note }: { data: TrendPoint[]; note?: string }) {
  const hasAny = data.some((d) => d.value > 0);
  // Two lines: green rises on ₹1L+ days, orange carries the days below ₹1L (and drops on ₹1L+ days).
  const rows = data.map((d) => ({
    label: d.label,
    value: d.value,
    modes: d.modes ?? [],
    high: d.value >= HIGH_DAY_INR ? d.value : 0,
    low: d.value >= HIGH_DAY_INR ? 0 : d.value,
  }));
  const label = (v: unknown) => {
    const n = Number(v);
    if (!n) return "";
    return data.length > 10 ? compactInr(n) : inr(n);
  };
  return (
    <div className="px-2 pb-3">
      {hasAny ? (
        <div className="h-[240px]">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 22, right: 14, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#f0f0f0" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#7a7e86" }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={6} />
              <YAxis tick={{ fontSize: 11, fill: "#7a7e86" }} axisLine={false} tickLine={false} width={56} tickFormatter={(v: number) => compactInr(v).replace("₹", "")} />
              <Tooltip
                cursor={{ stroke: "#f7c7a8", strokeDasharray: "4 4" }}
                content={({ active, payload, label: day }) => {
                  if (!active || !payload?.length) return null;
                  const point = payload[0].payload as { value: number; modes: NonNullable<TrendPoint["modes"]> };
                  const v = Number(point.value);
                  const high = v >= HIGH_DAY_INR;
                  return (
                    <div className="min-w-[170px] rounded-lg border border-[#eee] bg-white px-3 py-2 text-[12px] shadow-sm" data-testid="trend-tooltip">
                      <div className="font-semibold text-[#111827]">{String(day)}</div>
                      <div className="font-semibold" style={{ color: high ? GREEN : ORANGE }}>Collected: {inr(v)}</div>
                      {point.modes.length > 0 && (
                        <div className="mt-1.5 space-y-1 border-t border-[#f0f0f0] pt-1.5">
                          {point.modes.map((m) => (
                            <div key={m.name} className="flex items-center justify-between gap-3">
                              <span className="flex items-center gap-1.5 text-[#4b5563]">
                                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: m.color }} />
                                {m.name}
                              </span>
                              <span className="font-semibold text-[#111827]">{inr(m.value)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                }}
              />
              <Legend verticalAlign="top" align="right" height={22} iconType="plainline" wrapperStyle={{ fontSize: 11, top: -4 }} />
              <Line type="monotone" dataKey="low" name="Below ₹1L" stroke={ORANGE} strokeWidth={2.5} dot={{ r: 3, fill: ORANGE, strokeWidth: 0 }} activeDot={{ r: 5 }} isAnimationActive={false}>
                <LabelList dataKey="low" position="top" offset={8} formatter={label} style={{ fontSize: 10, fontWeight: 700, fill: "#c2410c" }} />
              </Line>
              <Line type="monotone" dataKey="high" name="₹1L & above" stroke={GREEN} strokeWidth={2.5} dot={{ r: 3, fill: GREEN, strokeWidth: 0 }} activeDot={{ r: 5 }} isAnimationActive={false}>
                <LabelList dataKey="high" position="top" offset={8} formatter={label} style={{ fontSize: 10, fontWeight: 700, fill: "#15803d" }} />
              </Line>
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <EmptyChart text="No paid records in this period." />
      )}
      {note ? <p className="px-2 text-[10.5px] text-[#8a8e96]">{note}</p> : null}
    </div>
  );
}

export function RankList({
  rows,
  empty,
  showAmount = true,
  showCount = true,
  barColor = ORANGE,
}: {
  rows: { name: string; value: number; count: number }[];
  empty: string;
  showAmount?: boolean;
  showCount?: boolean;
  barColor?: string;
}) {
  if (!rows.length) return <EmptyChart text={empty} />;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ol className="space-y-3 px-4 pb-4 pt-1">
      {rows.slice(0, 5).map((r, i) => (
        <li key={r.name} className="flex items-center gap-3" data-testid={`row-rank-${i}`}>
          <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-bold ${i === 0 ? "bg-[#ff6933] text-white" : "bg-[#fff3ea] text-[#e85a28]"}`}>{i + 1}</span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2 text-[12.5px]">
              <span className="truncate font-medium text-[#2a2d33]">{r.name}</span>
              {showAmount && <span className="s360-num font-bold text-[#1d1f24]">{inr(r.value)}</span>}
            </div>
            <div className="mt-1 h-2 rounded-full bg-[#f4f4f5]">
              <div className="h-2 rounded-full" style={{ width: `${Math.max(4, (r.value / max) * 100)}%`, backgroundColor: barColor }} />
            </div>
          </div>
          {showCount && <span className="w-12 shrink-0 text-right text-[11px] font-semibold text-[#2f9e55]">{r.count} paid</span>}
        </li>
      ))}
    </ol>
  );
}

const DONUT = ["#ef4444", "#f97316", "#eab308", "#22c55e", "#0ea5e9", "#6366f1", "#a855f7"];
const DONUT_RAINBOW =
  "linear-gradient(90deg, #ef4444, #f97316, #eab308, #22c55e, #0ea5e9, #6366f1, #a855f7)";
export function Donut({
  parts,
  legendParts = parts,
  empty,
  compact = false,
}: {
  parts: { name: string; value: number; color?: string }[];
  legendParts?: { name: string; value: number; color?: string }[];
  empty: string;
  /** Small donut with one-line legend rows for non-zero modes only. */
  compact?: boolean;
}) {
  const gradientId = `s360-rainbow-${useId().replace(/:/g, "")}`;
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (!total) return <EmptyChart text={empty} />;
  if (compact) {
    const shown = legendParts.map((p, i) => ({ ...p, i })).filter((p) => p.value > 0);
    return (
      <div className="flex items-center gap-4 px-4 pb-3">
        <div className="relative h-[120px] w-[120px] shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={parts} dataKey="value" innerRadius="66%" outerRadius="96%" paddingAngle={1} stroke="none">
                {parts.map((p, i) => <Cell key={p.name} fill={p.color ?? DONUT[i % DONUT.length]} />)}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
            <div>
              <p className="s360-num text-[13px] font-extrabold">{compactInr(total)}</p>
              <p className="text-[9.5px] text-[#6b7079]">Total</p>
            </div>
          </div>
        </div>
        <ul className="min-w-0 flex-1 space-y-1.5" data-testid="donut-compact-legend">
          {shown.map((p) => (
            <li key={p.name} className="flex items-center gap-2 text-[12px]">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: p.color ?? DONUT[p.i % DONUT.length] }} />
              <span className="min-w-0 flex-1 truncate text-[#3a3d44]">{p.name}</span>
              <span className="s360-num font-bold text-[#1d1f24]">{inr(p.value)}</span>
              <span className="s360-num w-11 text-right text-[11px] text-[#8a8e96]">{((p.value / total) * 100).toFixed(0)}%</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-4 px-4 pb-4 sm:flex-row">
      <div className="relative h-[190px] w-[190px] shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <defs>
              <linearGradient id={gradientId} x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#ef4444" />
                <stop offset="17%" stopColor="#f97316" />
                <stop offset="34%" stopColor="#eab308" />
                <stop offset="51%" stopColor="#22c55e" />
                <stop offset="68%" stopColor="#0ea5e9" />
                <stop offset="84%" stopColor="#6366f1" />
                <stop offset="100%" stopColor="#a855f7" />
              </linearGradient>
            </defs>
            <Pie data={parts} dataKey="value" innerRadius="64%" outerRadius="92%" paddingAngle={1} stroke="none">
              {parts.map((p, i) => (
                <Cell
                  key={p.name}
                  fill={p.color ?? (parts.length === 1 ? `url(#${gradientId})` : DONUT[i % DONUT.length])}
                />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
          <div>
            <p className="s360-num text-[18px] font-extrabold">{inr(total)}</p>
            <p className="text-[10.5px] text-[#6b7079]">Total collected</p>
          </div>
        </div>
      </div>
      <ul className="w-full space-y-2.5">
        {legendParts.map((p, i) => (
          <li key={p.name} className="flex items-start justify-between gap-2 text-[12.5px]">
            <span className="flex items-start gap-2">
              <span
                className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ background: p.color ?? (legendParts.length === 1 ? DONUT_RAINBOW : DONUT[i % DONUT.length]) }}
              />
              <span><span className="block text-[#3a3d44]">{p.name}</span><span className="s360-num font-bold">{inr(p.value)}</span></span>
            </span>
            <span className="s360-num text-[#6b7079]">{((p.value / total) * 100).toFixed(1)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ActionRow({ icon, label, count, href, onClick, testId }: { icon: ReactNode; label: string; count: ReactNode; href?: string; onClick?: () => void; testId: string }) {
  const inner = (
    <>
      <span className="text-[#ff6933]">{icon}</span>
      <span className="flex-1 text-left text-[12.5px] text-[#2a2d33]">{label}</span>
      <span className="s360-num min-w-7 rounded-md bg-[#fff3ea] px-2 py-0.5 text-center text-[12px] font-bold text-[#e85a28]" data-testid={`count-${testId}`}>{count}</span>
      <ChevronRight className="h-3.5 w-3.5 text-[#b0b3b9]" />
    </>
  );
  const cls = "flex w-full items-center gap-3 border-t border-[#f1f1f2] px-4 py-2.5 hover:bg-[#fffaf6]";
  if (href) return <Link href={href} className={cls} data-testid={`link-action-${testId}`}>{inner}</Link>;
  return <button type="button" onClick={onClick} className={cls} data-testid={`button-action-${testId}`}>{inner}</button>;
}

export const tableHead = "bg-[#fafafa] text-[11px] font-semibold text-[#6b7079]";
