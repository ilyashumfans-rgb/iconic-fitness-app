import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { BranchPulse } from "@/lib/staffApi";

export type PulseList = "trials" | "expiring" | "irregular";

const dateLabel = (iso: string | null) => {
  if (!iso) return "—";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00+05:30`) : new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
};

/** Member list behind the Ongoing PT Trials / Expiring Soon / Irregular Clients dashboard tiles. */
export function BranchPulseDialog({ list, pulse, multiBranch, onClose }: { list: PulseList | null; pulse: BranchPulse | null; multiBranch: boolean; onClose: () => void }) {
  if (!pulse) return null;
  const cfg = list === "trials"
    ? { title: "Ongoing PT trials", desc: "Open PT trial enquiries that are not yet converted or cancelled.", total: pulse.ongoingPtTrials.count,
        rows: pulse.ongoingPtTrials.rows.map((r) => ({ key: `t${r.id}`, name: r.name, mobile: r.mobile, gym: r.gymName, right: r.preferredDate ? `Trial ${dateLabel(r.preferredDate)}` : `Enquired ${dateLabel(r.createdAt)}`, sub: r.status })) }
    : list === "expiring"
    ? { title: "Memberships expiring soon", desc: "Current memberships ending today or within the next 7 days.", total: pulse.expiringSoon.count,
        rows: pulse.expiringSoon.rows.map((r, i) => ({ key: `e${i}`, name: r.name, mobile: r.mobile, gym: r.gymName, right: r.daysRemaining === 0 ? "Expires today" : `${r.daysRemaining ?? "?"} days left`, sub: `${r.planName} · ends ${dateLabel(r.expiryDate)}` })) }
    : { title: "Irregular clients", desc: `Current members with no check-in in the last ${pulse.irregular.days} days.`, total: pulse.irregular.count,
        rows: pulse.irregular.rows.map((r, i) => ({ key: `i${i}`, name: r.name, mobile: r.mobile, gym: r.gymName, right: r.lastCheckinAt ? `Last in ${dateLabel(r.lastCheckinAt)}` : "No check-in yet", sub: "" })) };
  return (
    <Dialog open={list !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-xl" data-testid={`dialog-pulse-${list}`}>
        <DialogHeader>
          <DialogTitle>{cfg.title} ({cfg.total})</DialogTitle>
          <DialogDescription>{cfg.desc}</DialogDescription>
        </DialogHeader>
        {cfg.rows.length === 0 ? <p className="py-4 text-[13px] text-[#6b7280]">No members in this list right now.</p> : (
          <ul className="max-h-[60vh] divide-y divide-[#f1f1f2] overflow-y-auto">
            {cfg.rows.map((r) => (
              <li key={r.key} className="flex items-start justify-between gap-3 py-2.5" data-testid={`row-pulse-${r.key}`}>
                <div className="min-w-0">
                  <p className="truncate text-[13.5px] font-semibold text-[#1f2937]">{r.name || "Member"}</p>
                  <p className="truncate text-[12px] text-[#6b7280]">
                    <a href={`tel:${r.mobile}`} className="hover:underline">{r.mobile}</a>
                    {multiBranch && r.gym ? ` · ${r.gym}` : ""}{r.sub ? ` · ${r.sub}` : ""}
                  </p>
                </div>
                <span className="shrink-0 text-[12px] font-semibold text-[#ff6933]">{r.right}</span>
              </li>
            ))}
          </ul>
        )}
        {cfg.total > cfg.rows.length && <p className="text-[12px] text-[#6b7280]">Showing the first {cfg.rows.length} of {cfg.total}.</p>}
      </DialogContent>
    </Dialog>
  );
}
