import { useState } from "react";
import { BellRing, ChevronDown, ChevronUp } from "lucide-react";
import {
  SERVICE_META, STAFF_OPTIONAL, STATUS_STYLE, addDays, fmtTime, fmtWhen, isOpen, istNowTime, istToday, staffSlots,
  type AppointmentAction, type MemberServiceAssignment, type MemberServicesOverview,
} from "./memberServicesShared";

export const fieldCls = "mt-1 h-9 w-full rounded border border-zinc-300 bg-white px-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-300";
const smallBtn = "rounded border px-2 py-1 text-[11px] font-semibold disabled:opacity-50";

/** Date + time picker that shows the staff member's free slots when working hours are set. */
export function SlotPicker({ overview, staffId, day, time, onDay, onTime, excludeId = null, testPrefix = "service" }: {
  overview: MemberServicesOverview | undefined;
  staffId: number | null;
  day: string;
  time: string;
  onDay: (day: string) => void;
  onTime: (time: string) => void;
  excludeId?: number | null;
  testPrefix?: string;
}) {
  const slots = staffId && day ? staffSlots(overview, staffId, day, excludeId) : null;
  return (
    <div className="space-y-2">
      <input type="date" aria-label="Date" min={istToday()} max={addDays(istToday(), 180)} value={day}
        onChange={(e) => { onDay(e.target.value); onTime(""); }} className={fieldCls} data-testid={`input-${testPrefix}-date`} />
      {slots === null ? (
        <>
          <input type="time" aria-label="Time" value={time} onChange={(e) => onTime(e.target.value)} className={fieldCls} data-testid={`input-${testPrefix}-time`} />
          {staffId && <p className="text-[11px] text-zinc-500">No working hours set for this person — any time can be entered. Set hours under Staff availability.</p>}
        </>
      ) : slots.length === 0 ? (
        <p className="rounded bg-amber-50 p-2 text-xs text-amber-800">Not working on this day. Choose another date.</p>
      ) : (
        <div className="flex flex-wrap gap-1.5" role="listbox" aria-label="Time slots">
          {slots.map((slot) => {
            const disabled = slot.booked || slot.past;
            return (
              <button key={slot.time} type="button" role="option" aria-selected={time === slot.time} disabled={disabled}
                onClick={() => onTime(slot.time)} data-testid={`slot-${testPrefix}-${slot.time}`}
                title={slot.booked ? "Already booked" : slot.past ? "Time has passed" : "Available"}
                className={`rounded border px-2.5 py-1 text-xs font-medium ${time === slot.time ? "border-orange-500 bg-orange-500 text-white"
                  : disabled ? "cursor-not-allowed border-zinc-200 bg-zinc-50 text-zinc-400 line-through" : "border-zinc-300 bg-white text-zinc-700 hover:border-orange-400"}`}>
                {fmtTime(slot.time)}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function StatusBadge({ status }: { status: MemberServiceAssignment["status"] }) {
  return <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ring-1 ${STATUS_STYLE[status]}`}>{status}</span>;
}

const ACTION_LABEL: Record<string, string> = {
  created: "Booked", confirm: "Confirmed", complete: "Completed", cancel: "Cancelled", reschedule: "Rescheduled",
};
function actorLabel(actor: string) {
  if (actor.startsWith("partner:")) return "branch owner";
  if (actor.startsWith("staff:")) return "staff";
  return actor;
}

/** One appointment with status, actions (confirm/complete/reschedule/cancel) and its change history. */
export function AppointmentItem({ item, overview, onAct, busy, allowManage = true, showMember = false }: {
  item: MemberServiceAssignment;
  overview: MemberServicesOverview | undefined;
  onAct: (action: AppointmentAction) => Promise<boolean>;
  busy: boolean;
  /** Reschedule + cancel (desk). The assigned employee only confirms/completes. */
  allowManage?: boolean;
  showMember?: boolean;
}) {
  const [mode, setMode] = useState<"view" | "reschedule" | "cancel" | "complete">("view");
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  const [gxKey, setGxKey] = useState("");
  const [reason, setReason] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [err, setErr] = useState("");
  const open = isOpen(item.status);
  const recordsTime = STAFF_OPTIONAL.includes(item.service);
  const due = recordsTime || new Date(item.scheduledAt).getTime() <= Date.now() + 15 * 60000;
  const [doneDay, setDoneDay] = useState(istToday());
  const [doneTime, setDoneTime] = useState(istNowTime());

  const gxOptions = (() => {
    if (item.service !== "gx" || !overview) return [];
    const classes = (overview.gx.find((g) => g.gymId === item.gymId)?.classes ?? []).filter((c) => c.className === item.className);
    const today = istToday();
    const now = istNowTime();
    const out: { key: string; day: string; time: string }[] = [];
    for (let i = 0; i < 14; i++) {
      const d = addDays(today, i);
      const dow = ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
      for (const c of classes) if (c.dayOfWeek === dow && !(i === 0 && c.startTime <= now)) out.push({ key: `${d}|${c.startTime}`, day: d, time: c.startTime });
    }
    return out;
  })();

  const run = async (action: AppointmentAction) => {
    setErr("");
    const ok = await onAct(action);
    if (ok) { setMode("view"); setReason(""); setDay(""); setTime(""); setGxKey(""); }
    return ok;
  };
  const submitReschedule = () => {
    let iso = "";
    if (item.service === "gx") {
      const o = gxOptions.find((x) => x.key === gxKey);
      if (!o) { setErr("Choose a new class time."); return; }
      iso = `${o.day}T${o.time}:00+05:30`;
    } else {
      if (!day || !time) { setErr("Choose the new date and time."); return; }
      iso = `${day}T${time}:00+05:30`;
    }
    void run({ action: "reschedule", scheduledAt: iso, ...(reason.trim() ? { reason: reason.trim() } : {}) });
  };

  return (
    <li className={`rounded border border-zinc-200 bg-white p-2.5 ${item.status === "cancelled" ? "opacity-70" : ""}`} data-testid={`appointment-${item.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-12 rounded bg-zinc-100 px-1 py-0.5 text-center text-[11px] font-bold text-zinc-700">{SERVICE_META[item.service]?.short ?? item.service}</span>
        <div className="min-w-[160px] flex-1 text-sm">
          {showMember && <span className="font-semibold">{item.memberName} · </span>}
          <span className="font-medium">{item.service === "gx" ? item.className : item.staffName ?? "—"}</span>
          <span className="text-zinc-500"> · {fmtWhen(item.scheduledAt)}</span>
          {item.status === "completed" && item.completedAt && <span className="block text-[11px] font-medium text-emerald-700">Completed on {fmtWhen(item.completedAt)}</span>}
          {item.notes && <span className="block text-[11px] text-zinc-500">{item.notes}</span>}
          {item.status === "cancelled" && item.cancelReason && <span className="block text-[11px] text-red-600">Reason: {item.cancelReason}</span>}
          {item.reminderSentAt && open && <span className="mt-0.5 inline-flex items-center gap-1 text-[10px] text-zinc-500"><BellRing className="h-3 w-3" />Member reminded</span>}
        </div>
        <StatusBadge status={item.status} />
      </div>

      {open && mode === "view" && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {item.status === "pending" && <button type="button" disabled={busy} onClick={() => void run({ action: "confirm" })} className={`${smallBtn} border-sky-300 text-sky-700`} data-testid={`button-confirm-${item.id}`}>Confirm</button>}
          <button type="button" disabled={busy || !due} title={due ? "" : "Available once the appointment time arrives"} onClick={() => setMode("complete")} className={`${smallBtn} border-emerald-300 text-emerald-700`} data-testid={`button-complete-${item.id}`}>Mark completed</button>
          {allowManage && <button type="button" disabled={busy} onClick={() => setMode("reschedule")} className={`${smallBtn} border-zinc-300 text-zinc-700`} data-testid={`button-reschedule-${item.id}`}>Reschedule</button>}
          {allowManage && <button type="button" disabled={busy} onClick={() => setMode("cancel")} className={`${smallBtn} border-red-200 text-red-600`} data-testid={`button-cancel-${item.id}`}>Cancel</button>}
        </div>
      )}
      {mode === "reschedule" && (
        <div className="mt-2 space-y-2 rounded bg-zinc-50 p-2">
          <p className="text-xs font-semibold text-zinc-700">New date and time</p>
          {item.service === "gx" ? (
            gxOptions.length === 0 ? <p className="text-xs text-amber-700">No other upcoming {item.className} classes in the next 2 weeks.</p> :
              <select value={gxKey} onChange={(e) => setGxKey(e.target.value)} className={fieldCls}>
                <option value="">Choose class time</option>
                {gxOptions.map((o) => <option key={o.key} value={o.key}>{fmtWhen(`${o.day}T${o.time}:00+05:30`)}</option>)}
              </select>
          ) : (
            <SlotPicker overview={overview} staffId={item.staffId} day={day} time={time} onDay={setDay} onTime={setTime} excludeId={item.id} testPrefix={`reschedule-${item.id}`} />
          )}
          <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" className={fieldCls} />
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={submitReschedule} className="rounded bg-[#ff6933] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50" data-testid={`button-save-reschedule-${item.id}`}>Save new time</button>
            <button type="button" disabled={busy} onClick={() => { setMode("view"); setErr(""); }} className={`${smallBtn} border-zinc-300`}>Back</button>
          </div>
        </div>
      )}
      {mode === "cancel" && (
        <div className="mt-2 space-y-2 rounded bg-red-50 p-2">
          <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Cancellation reason (required)" className={fieldCls} data-testid={`input-cancel-reason-${item.id}`} />
          <div className="flex gap-2">
            <button type="button" disabled={busy || !reason.trim()} onClick={() => void run({ action: "cancel", reason: reason.trim() })} className="rounded bg-red-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50" data-testid={`button-confirm-cancel-${item.id}`}>Cancel appointment</button>
            <button type="button" disabled={busy} onClick={() => { setMode("view"); setErr(""); }} className={`${smallBtn} border-zinc-300`}>Back</button>
          </div>
        </div>
      )}
      {mode === "complete" && (
        <div className="mt-2 space-y-2 rounded bg-emerald-50 p-2">
          {recordsTime && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-zinc-700">Completed date and time (IST)</span>
              <input type="date" value={doneDay} max={istToday()} onChange={(e) => setDoneDay(e.target.value)} className={`${fieldCls} w-auto`} data-testid={`input-complete-day-${item.id}`} />
              <input type="time" value={doneTime} onChange={(e) => setDoneTime(e.target.value)} className={`${fieldCls} w-auto`} data-testid={`input-complete-time-${item.id}`} />
            </div>
          )}
          <input value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} placeholder="Session note (optional)" className={fieldCls} />
          <div className="flex gap-2">
            <button type="button" disabled={busy || (recordsTime && (!doneDay || !doneTime))} onClick={() => void run({ action: "complete", ...(recordsTime ? { completedAt: `${doneDay}T${doneTime}:00+05:30` } : {}), ...(reason.trim() ? { note: reason.trim() } : {}) })} className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50" data-testid={`button-confirm-complete-${item.id}`}>Mark completed</button>
            <button type="button" disabled={busy} onClick={() => setMode("view")} className={`${smallBtn} border-zinc-300`}>Back</button>
          </div>
        </div>
      )}
      {err && <p role="alert" className="mt-1 text-[11px] text-red-700">{err}</p>}

      {item.history.length > 0 && (
        <button type="button" onClick={() => setHistoryOpen((v) => !v)} className="mt-1.5 inline-flex items-center gap-0.5 text-[11px] font-medium text-zinc-500 hover:text-zinc-700">
          {historyOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}History ({item.history.length})
        </button>
      )}
      {historyOpen && (
        <ol className="mt-1 space-y-0.5 border-l-2 border-zinc-200 pl-2 text-[11px] text-zinc-600">
          {item.history.map((h, i) => (
            <li key={i}>
              <span className="font-semibold">{ACTION_LABEL[h.action] ?? h.action}</span> by {actorLabel(h.actor)} · {fmtWhen(h.at)}
              {h.action === "reschedule" && h.from && h.to && <> · {fmtWhen(h.from)} → {fmtWhen(h.to)}</>}
              {h.reason && <> · {h.reason}</>}
              {h.note && <> · {h.note}</>}
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}
