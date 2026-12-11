import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fieldCls } from "./AppointmentParts";
import { DAY_NAMES, errorText, memberServicesApi, type MemberServicesOverview } from "./memberServicesShared";

const CATEGORY_LABEL: Record<string, string> = {
  general_trainer: "GT", pt_trainer: "PT", self_experts: "GT/PT", dietician: "Dietician", physiotherapist: "Physiotherapist",
};
type DayRow = { on: boolean; startTime: string; endTime: string; slotMinutes: number };
const blank = (): DayRow[] => DAY_NAMES.map((_, i) => ({ on: i < 6, startTime: "09:00", endTime: "18:00", slotMinutes: 30 }));

/** Branch desk: set each service staff member's weekly working hours and appointment slot length. */
export function StaffAvailabilityDialog({ open, portal, overview, onClose, onSaved }: {
  open: boolean;
  portal: "partner" | "staff";
  overview: MemberServicesOverview | undefined;
  onClose: () => void;
  onSaved: (data: MemberServicesOverview) => void;
}) {
  const api = useMemo(() => memberServicesApi(portal), [portal]);
  const staff = overview?.staff ?? [];
  const [staffId, setStaffId] = useState<number | null>(null);
  const [rows, setRows] = useState<DayRow[]>(blank);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => { if (open && staffId === null && staff.length) setStaffId(staff[0].id); }, [open, staff, staffId]);
  useEffect(() => {
    if (!staffId || !overview) return;
    const saved = overview.availability.filter((a) => a.staffId === staffId);
    setRows(saved.length === 0 ? blank() : DAY_NAMES.map((_, i) => {
      const s = saved.find((a) => a.dayOfWeek === i + 1);
      return s ? { on: true, startTime: s.startTime, endTime: s.endTime, slotMinutes: s.slotMinutes } : { on: false, startTime: "09:00", endTime: "18:00", slotMinutes: 30 };
    }));
    setMsg(null);
  }, [staffId, overview]);

  const hasSaved = !!staffId && !!overview?.availability.some((a) => a.staffId === staffId);
  const update = (i: number, patch: Partial<DayRow>) => setRows((r) => r.map((row, j) => (j === i ? { ...row, ...patch } : row)));
  const save = async (clear = false) => {
    if (!staffId) return;
    setBusy(true); setMsg(null);
    try {
      const days = clear ? [] : rows.flatMap((r, i) => (r.on ? [{ dayOfWeek: i + 1, startTime: r.startTime, endTime: r.endTime, slotMinutes: r.slotMinutes }] : []));
      onSaved(await api.saveAvailability(staffId, days));
      setMsg({ ok: true, text: clear ? "Working hours cleared — any time can now be booked." : "Working hours saved." });
    } catch (e) {
      setMsg({ ok: false, text: errorText(e, "Could not save working hours.") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Staff availability</DialogTitle>
          <DialogDescription>Weekly working hours and slot length for GT, PT, dietician and physiotherapist appointments (IST). Booked and past slots are blocked automatically.</DialogDescription>
        </DialogHeader>
        {!overview ? <p className="text-sm text-zinc-500">Loading…</p> : staff.length === 0 ? (
          <p className="rounded bg-amber-50 p-3 text-sm text-amber-800">No GT, PT, dietician or physiotherapist staff in your branch yet.</p>
        ) : (
          <div className="space-y-3">
            <label className="block text-xs font-semibold text-zinc-600">Staff member
              <select value={staffId ?? ""} onChange={(e) => setStaffId(Number(e.target.value))} className={fieldCls} data-testid="select-availability-staff">
                {staff.map((s) => <option key={s.id} value={s.id}>{s.name} · {CATEGORY_LABEL[s.category] ?? s.category}{overview.availability.some((a) => a.staffId === s.id) ? "" : " · hours not set"}</option>)}
              </select>
            </label>
            {!hasSaved && <p className="text-[11px] text-zinc-500">No hours saved yet, so any time can be booked for this person. Save hours below to offer fixed slots.</p>}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-[11px] uppercase text-zinc-500"><th className="py-1">Day</th><th>Start</th><th>End</th><th>Slot</th></tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} className="border-t border-zinc-100">
                      <td className="py-1.5 pr-2">
                        <label className="flex items-center gap-2 font-medium">
                          <input type="checkbox" checked={r.on} onChange={(e) => update(i, { on: e.target.checked })} data-testid={`check-day-${i + 1}`} />{DAY_NAMES[i]}
                        </label>
                      </td>
                      <td className="pr-2"><input type="time" disabled={!r.on} value={r.startTime} onChange={(e) => update(i, { startTime: e.target.value })} className={`${fieldCls} mt-0`} aria-label={`${DAY_NAMES[i]} start`} /></td>
                      <td className="pr-2"><input type="time" disabled={!r.on} value={r.endTime} onChange={(e) => update(i, { endTime: e.target.value })} className={`${fieldCls} mt-0`} aria-label={`${DAY_NAMES[i]} end`} /></td>
                      <td>
                        <select disabled={!r.on} value={r.slotMinutes} onChange={(e) => update(i, { slotMinutes: Number(e.target.value) })} className={`${fieldCls} mt-0`} aria-label={`${DAY_NAMES[i]} slot length`}>
                          {[15, 30, 45, 60, 90].map((m) => <option key={m} value={m}>{m} min</option>)}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy || !staffId} onClick={() => void save()} className="rounded bg-[#ff6933] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" data-testid="button-save-availability">{busy ? "Saving…" : "Save working hours"}</button>
              {hasSaved && <button type="button" disabled={busy} onClick={() => void save(true)} className="rounded border border-zinc-300 px-3 py-2 text-sm font-semibold text-zinc-700 disabled:opacity-50">Clear hours</button>}
            </div>
            {msg && <p role={msg.ok ? "status" : "alert"} className={`text-xs ${msg.ok ? "text-emerald-700" : "text-red-700"}`}>{msg.text}</p>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
