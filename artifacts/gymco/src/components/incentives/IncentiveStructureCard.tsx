import { Info } from "lucide-react";
import { DEFAULT_INCENTIVE_STRUCTURE, pct, type IncentiveSlab, type IncentiveStructure } from "@/lib/incentiveSlabs";

const ROWS: { slab: IncentiveSlab; label: string; dot: string; cell: string; key: keyof IncentiveStructure }[] = [
  { slab: "up_to_70", label: "Up to 70%", dot: "bg-[#f7a8a8]", cell: "bg-[#fdecec] text-[#dc2626]", key: "upTo70Pct" },
  { slab: "below_100", label: "Above 70% - below 100%", dot: "bg-[#f9d77e]", cell: "bg-[#fdf3d8] text-[#c2410c]", key: "below100Pct" },
  { slab: "at_100", label: "At 100%", dot: "bg-[#8fd69c]", cell: "bg-[#e6f6e9] text-[#16a34a]", key: "at100Pct" },
  { slab: "above_100", label: "Above 100%", dot: "bg-[#8fd69c]", cell: "bg-[#e6f6e9] text-[#16a34a]", key: "excessPct" },
];

/** "Incentive Structure" slab table. `current` highlights the viewer's applicable slab. */
export function IncentiveStructureCard({ structure, current, className = "", compact = false }: {
  structure?: IncentiveStructure | null;
  current?: IncentiveSlab | null;
  className?: string;
  /** Tighter spacing for dashboards that sit it beside the target band. */
  compact?: boolean;
}) {
  const s = structure ?? DEFAULT_INCENTIVE_STRUCTURE;
  if (compact) {
    return (
      <section className={`flex h-full flex-col rounded-2xl border border-[#f1e4dc] bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.06)] ${className}`} data-testid="incentive-structure-card" aria-label="Incentive structure">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-[15px] font-bold text-[#111827]"><Info className="h-4 w-4 text-[#f97316]" /> Incentive Structure</h3>
          <span className="text-[11px] text-[#8a8e96]">excl. {pct(s.gstPct)} GST</span>
        </div>
        <div className="grid flex-1 grid-cols-2 gap-2">
          {ROWS.map((row) => {
            const active = current === row.slab;
            return (
              <div key={row.slab} data-testid={`incentive-slab-${row.slab}`}
                className={`flex flex-col justify-center rounded-lg border px-3 py-2 ${active ? "border-[#f97316] bg-[#fff4ec]" : "border-[#f0ebe6] bg-[#fcfbfa]"}`}>
                <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#5f626a]">
                  {row.label}{active && <span className="rounded bg-[#f97316] px-1.5 py-px text-[9px] font-bold text-white">YOU</span>}
                </span>
                <span className={`mt-0.5 text-[18px] font-extrabold leading-tight ${active ? "text-[#c2410c]" : "text-[#1d1f24]"}`}>{pct(s[row.key])}</span>
              </div>
            );
          })}
        </div>
      </section>
    );
  }
  return (
    <section className={`rounded-2xl border border-[#f3e1d6] bg-[#fffaf6] ${compact ? "p-3" : "p-4"} ${className}`} data-testid="incentive-structure-card" aria-label="Incentive structure">
      <div className={`${compact ? "mb-2" : "mb-3"} flex items-center gap-3`}>
        <span className="grid h-7 w-7 place-items-center rounded-full border-2 border-[#b45309] text-[#b45309]"><Info className="h-4 w-4" /></span>
        <h3 className="text-[16px] font-bold text-[#111827]">Incentive Structure</h3>
      </div>
      <div className={`grid grid-cols-[28px_1fr_120px] items-center gap-x-2 ${compact ? "gap-y-1 text-[13px]" : "gap-y-1.5 text-[14px]"}`}>
        <span />
        <span className="rounded-l-md bg-[#f3f3f3] px-2 py-1 text-[12px] font-semibold text-[#111827]">Target Achievement</span>
        <span className="rounded-r-md bg-[#f3f3f3] px-2 py-1 text-center text-[12px] font-semibold text-[#111827]">Incentive</span>
        {ROWS.map((row) => {
          const active = current === row.slab;
          return (
            <div key={row.slab} className="contents" data-testid={`incentive-slab-${row.slab}`}>
              <span className={`h-5 w-5 rounded-full ${row.dot} ${active ? "ring-2 ring-[#f97316] ring-offset-1" : ""}`} />
              <span className={`border-b border-[#f0ebe6] px-2 ${compact ? "py-1" : "py-1.5"} text-[#1f2937] ${active ? "font-bold" : ""}`}>
                {row.label}{active && <span className="ml-2 rounded bg-[#f97316] px-1.5 py-0.5 text-[10px] font-semibold text-white">You</span>}
              </span>
              <span className={`rounded-md px-2 ${compact ? "py-1" : "py-1.5"} text-center font-bold ${row.cell}`}>{pct(s[row.key])}</span>
            </div>
          );
        })}
      </div>
      <p className={`${compact ? "mt-2" : "mt-3"} text-[11px] leading-snug text-[#6b7280]`}>
        Calculated on sales excluding {pct(s.gstPct)} GST. Above 100%: {pct(s.at100Pct)} on target + {pct(s.excessPct)} only on sales above the target.
      </p>
    </section>
  );
}
