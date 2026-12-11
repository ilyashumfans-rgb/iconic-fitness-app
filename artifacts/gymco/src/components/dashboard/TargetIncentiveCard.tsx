import { useState, type ReactNode } from "react";
import { ArrowRight, Trophy } from "lucide-react";

const money = (v: number) => `₹ ${Math.round(v || 0).toLocaleString("en-IN")}`;

type Tone = "slate" | "green" | "orange" | "red";
const TONES: Record<Tone, { box: string; label: string; value: string }> = {
  slate: { box: "bg-[#f3f4f7] border-[#e6e8ee]", label: "text-[#1f2937]", value: "text-[#111827]" },
  green: { box: "bg-[#eefaf0] border-[#d9f2de]", label: "text-[#15803d]", value: "text-[#16a34a]" },
  orange: { box: "bg-[#fff3ea] border-[#ffe2cf]", label: "text-[#ea580c]", value: "text-[#f97316]" },
  red: { box: "bg-[#fff0ee] border-[#ffdcd6]", label: "text-[#ea580c]", value: "text-[#f04e23]" },
};

function Tile({ label, value, tone, testId }: { label: string; value: ReactNode; tone: Tone; testId?: string }) {
  const t = TONES[tone];
  return (
    <div className={`min-w-0 rounded-xl border px-4 py-3 ${t.box}`} data-testid={testId}>
      <p className={`truncate text-[13px] font-medium ${t.label}`}>{label}</p>
      <p className={`mt-1 truncate text-[22px] font-bold leading-tight tracking-tight ${t.value}`}>{value}</p>
    </div>
  );
}

/**
 * "Sales Target & Incentive" card: six metric tiles and an orange progress bar.
 * Null values render as "—" (target or incentive rate not configured).
 */
export function TargetIncentiveCard({
  title = "Sales Target & Incentive",
  subtitle = "(Per Executive)",
  targetInr,
  collectionInr,
  achievementPct,
  incentiveRatePct,
  earningsInr,
  remainingInr,
  showIncentiveMetrics = true,
  details,
  testId,
}: {
  title?: string;
  subtitle?: string;
  targetInr: number | null;
  collectionInr: number;
  achievementPct: number | null;
  incentiveRatePct: number | null;
  earningsInr: number | null;
  remainingInr: number | null;
  showIncentiveMetrics?: boolean;
  /** Shown when "View Details" is clicked. */
  details?: ReactNode;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const pct = achievementPct ?? 0;
  const bar = Math.min(Math.max(pct, 0), 100);
  const balancePct = Math.round(Math.max(100 - pct, 0) * 100) / 100;
  return (
    <section className="rounded-2xl border border-[#f1e4dc] bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.06)]" data-testid={testId}>
      <div className="mb-3 flex items-center gap-3">
        <Trophy className="h-6 w-6 shrink-0 text-[#f97316]" fill="#f97316" strokeWidth={1.6} />
        <h3 className="flex-1 text-[17px] font-semibold text-[#111827]">
          {title} {subtitle && <span className="font-normal text-[#374151]">{subtitle}</span>}
        </h3>
        {details && (
          <button type="button" onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#f97316] hover:text-[#ea580c]" data-testid={testId ? `${testId}-details` : undefined}>
            {open ? "Hide Details" : "View Details"} <ArrowRight className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-90" : ""}`} />
          </button>
        )}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
        <Tile label="Monthly Target" tone="slate" value={targetInr === null ? "—" : money(targetInr)} />
        <Tile label="Current Collection" tone="green" value={money(collectionInr)} />
        <Tile label="Achievement" tone="orange" value={achievementPct === null ? "—" : `${achievementPct}%`} />
        {showIncentiveMetrics && <Tile label="Applicable Incentive" tone="green" value={incentiveRatePct === null ? "—" : `${incentiveRatePct}%`} />}
        {showIncentiveMetrics && <Tile label="Estimated Earnings" tone="red" value={earningsInr === null ? "—" : money(earningsInr)} />}
        <Tile label="Remaining Target" tone="slate" value={remainingInr === null ? "—" : money(remainingInr)} />
      </div>
      <div className="mt-4 flex items-center gap-3">
        <div className="h-4 flex-1 overflow-hidden rounded-full bg-[#e5e7eb]" role="progressbar" aria-valuenow={bar} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-[#f97316] transition-[width]" style={{ width: `${bar}%` }} />
        </div>
        <span className="whitespace-nowrap text-right text-[15px] font-medium text-[#f97316]" data-testid={testId ? `${testId}-balance-pct` : undefined}>{achievementPct === null ? "—" : `${balancePct}%`}</span>
      </div>
      {open && details && <div className="mt-3 rounded-lg bg-[#fafafa] px-3 py-2 text-xs text-[#4b5563]">{details}</div>}
    </section>
  );
}
