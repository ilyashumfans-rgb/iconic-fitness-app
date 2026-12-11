import { useEffect, useState } from "react";
import { RefreshCw, UsersRound } from "lucide-react";
import { staffApi, type StaffTeamTargets } from "@/lib/staffApi";

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

/** Fixed role rows — always shown, even before any target or sale exists. */
const ROLES = [
  { key: "club_manager", label: "Club Manager" },
  { key: "sales_manager", label: "Sales Manager" },
  { key: "fitness_experts", label: "Fitness Experts" },
  { key: "personal_trainer", label: "Personal Trainer" },
  { key: "fitness_manager", label: "Fitness Manager" },
] as const;

const Dash = () => <span className="text-[#6b7280]">—</span>;

function Progress({ pct }: { pct: number | null }) {
  if (pct === null) return <Dash />;
  const tone = pct >= 100 ? "bg-[#16a34a]" : pct >= 70 ? "bg-[#f59e0b]" : "bg-[#ef4444]";
  return (
    <div className="flex flex-col items-center gap-1">
      <span className="font-bold text-[#111827]">{pct}%</span>
      <div className="h-1.5 w-12 overflow-hidden rounded-full bg-[#f1f1f2]">
        <div className={`h-full ${tone}`} style={{ width: `${Math.min(pct, 100)}%` }} />
      </div>
    </div>
  );
}

/** Live "Team Targets & Achievement — This Month" table for the staff member's branch. Refreshes every 60s. */
export function TeamTargetsCard() {
  const [data, setData] = useState<StaffTeamTargets | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = () => {
    setLoading(true);
    staffApi.teamTargets()
      .then((d) => { setData(d); setFailed(false); })
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    load();
    const t = window.setInterval(load, 60_000);
    return () => window.clearInterval(t);
  }, []);

  const byKey = new Map((data?.roles ?? []).map((r) => [r.key, r]));

  return (
    <section className="flex h-full flex-col overflow-hidden rounded-2xl border border-[#eceef1] bg-white shadow-[0_1px_3px_rgba(15,23,42,0.06)]" data-testid="team-targets-card" aria-label="Team targets and achievement">
      <div className="flex items-center justify-between gap-2 border-b-2 border-[#f97316] px-4 py-3">
        <h3 className="flex items-center gap-2 text-[13px] font-extrabold uppercase tracking-wide text-[#111827]">
          <UsersRound className="h-[18px] w-[18px] shrink-0 text-[#f97316]" /> Team Targets &amp; Achievement — This Month
        </h3>
        <button type="button" onClick={load} aria-label="Refresh team targets" title={failed ? "Could not refresh — tap to retry" : "Refresh"} data-testid="button-refresh-team-targets" className={`shrink-0 rounded p-1 hover:bg-[#fff3ea] ${failed ? "text-[#ef4444]" : "text-[#8a8e96]"}`}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>
      <div className="flex-1 overflow-x-auto p-3">
        <table className="w-full overflow-hidden rounded-lg text-[13px] ring-1 ring-[#e5e7eb]">
          <thead className="bg-[#f8f9fb] text-[12px] font-bold text-[#111827]">
            <tr>
              <th className="px-3 py-2.5 text-left">Role</th>
              <th className="px-2 py-2.5 text-center">Monthly Target</th>
              <th className="px-2 py-2.5 text-center">Achieved to Date</th>
              <th className="px-2 py-2.5 text-center">Progress</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#e5e7eb]">
            {ROLES.map((role) => {
              const row = byKey.get(role.key);
              const achieved = row && row.achievedInr > 0 ? row.achievedInr : null;
              return (
                <tr key={role.key} data-testid={`team-target-row-${role.key}`}>
                  <th scope="row" className="whitespace-nowrap px-3 py-2.5 text-left font-medium text-[#202633]">{role.label}</th>
                  <td className="px-2 py-2.5 text-center text-[#202633]">{row?.targetInr != null ? inr(row.targetInr) : <Dash />}</td>
                  <td className="px-2 py-2.5 text-center font-semibold text-[#202633]">{achieved !== null ? inr(achieved) : <Dash />}</td>
                  <td className="px-2 py-2.5 text-center"><Progress pct={row?.progressPct ?? null} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
