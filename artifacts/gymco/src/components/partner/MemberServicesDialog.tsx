import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CalendarClock, CheckCircle2, History } from "lucide-react";
import type { NewJoinerGtMember } from "@workspace/api-client-react";
import { AppointmentItem, SlotPicker, fieldCls } from "./AppointmentParts";
import { PtConversionPanel } from "./PtConversionPanel";
import {
  SERVICE_META, SERVICE_ORDER, STAFF_OPTIONAL, addDays, errorText, fmtDay, fmtWhen, fmtTime, isOpen, isoDow, istIso, istNowTime, istToday, memberServicesApi,
  type AppointmentAction, type MemberServiceKey, type MemberServicesOverview,
} from "./memberServicesShared";

export { memberServicesApi, SERVICE_META, type MemberServicesOverview } from "./memberServicesShared";

export function MemberServicesDialog({ member, portal, overview, onClose, onSaved }: {
  member: NewJoinerGtMember | null;
  portal: "partner" | "staff";
  overview: MemberServicesOverview | undefined;
  onClose: () => void;
  /** Called with the refreshed overview; `trainerChanged` means the onboarding trainer moved too. */
  onSaved: (data: MemberServicesOverview, trainerChanged: boolean) => void;
}) {
  const api = useMemo(() => memberServicesApi(portal), [portal]);
  const [service, setService] = useState<MemberServiceKey>("bca");
  const [staffId, setStaffId] = useState<number | null>(null);
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  const [gxSlot, setGxSlot] = useState("");
  const [notes, setNotes] = useState("");
  // BCA / Physical Assessment already taken: record it as completed with its date and time.
  const [taken, setTaken] = useState(false);
  const [doneDay, setDoneDay] = useState("");
  const [doneTime, setDoneTime] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [historyFilter, setHistoryFilter] = useState<"upcoming" | "all">("upcoming");
  const [showPtConversion, setShowPtConversion] = useState(false);

  const reset = () => {
    setStaffId(null); setDay(istToday()); setTime(""); setGxSlot(""); setNotes(""); setError("");
    setTaken(false); setDoneDay(istToday()); setDoneTime(istNowTime());
  };
  useEffect(() => { if (member) { setService("bca"); reset(); setOk(""); setHistoryFilter("upcoming"); setShowPtConversion(false); } }, [member?.source, member?.sourceId]); // eslint-disable-line react-hooks/exhaustive-deps

  const memberAssignments = useMemo(() => (overview?.assignments ?? [])
    .filter((a) => member && a.source === member.source && a.sourceId === member.sourceId)
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)), [overview, member]);
  const completedForService = memberAssignments.filter((a) => a.service === service && a.status === "completed");
  const shownAssignments = historyFilter === "all" ? memberAssignments : memberAssignments.filter((a) => isOpen(a.status));
  const people = useMemo(() => (overview?.staff ?? [])
    .filter((s) => member && s.gymId === member.gymId && SERVICE_META[service].categories.includes(s.category)), [overview, member, service]);
  const gxOptions = useMemo(() => {
    if (!member) return [];
    const classes = overview?.gx.find((g) => g.gymId === member.gymId)?.classes ?? [];
    const today = istToday();
    const nowTime = istNowTime();
    const out: { key: string; day: string; startTime: string; endTime: string; className: string }[] = [];
    for (let i = 0; i < 7; i++) {
      const d = addDays(today, i);
      for (const c of classes) {
        if (c.dayOfWeek !== isoDow(d)) continue;
        if (i === 0 && c.startTime <= nowTime) continue;
        out.push({ key: `${d}|${c.startTime}|${c.className}`, day: d, ...c });
      }
    }
    return out.sort((a, b) => (a.day + a.startTime).localeCompare(b.day + b.startTime));
  }, [overview, member]);

  const save = async () => {
    if (!member || busy) return;
    setError(""); setOk("");
    let body: Record<string, unknown>;
    if (service === "gx") {
      const slot = gxOptions.find((o) => o.key === gxSlot);
      if (!slot) { setError("Select a class."); return; }
      body = { service, scheduledAt: istIso(slot.day, slot.startTime), className: slot.className };
    } else {
      const optional = STAFF_OPTIONAL.includes(service);
      if (!staffId && !optional) { setError(`Select a ${SERVICE_META[service].noun}.`); return; }
      if (optional && taken) {
        if (!doneDay || !doneTime) { setError("Enter the completed date and time."); return; }
        const doneAt = istIso(doneDay, doneTime);
        body = { service, ...(staffId ? { staffId } : {}), scheduledAt: doneAt, completedAt: doneAt };
      } else {
        if (!day || !time) { setError("Select the date and time."); return; }
        body = { service, ...(staffId ? { staffId } : {}), scheduledAt: istIso(day, time) };
      }
    }
    setBusy(true);
    try {
      const data = await api.save({
        ...body, source: member.source, sourceId: member.sourceId, version: member.version,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      const trainerChanged = (service === "gt" || service === "pt") && !member.startedAt && member.trainerId !== staffId;
      onSaved(data, trainerChanged);
      setOk(service === "gx" ? "Class booked (pending). The member has been notified."
        : STAFF_OPTIONAL.includes(service) && taken ? `${SERVICE_META[service].label} recorded as completed.`
          : "Appointment saved as Pending. The employee and member have been notified.");
      reset();
    } catch (e) {
      setError(errorText(e, "Could not save."));
    } finally {
      setBusy(false);
    }
  };

  const act = async (id: number, action: AppointmentAction) => {
    setBusy(true); setError(""); setOk("");
    try { onSaved(await api.act(id, action), false); return true; }
    catch (e) { setError(errorText(e, "Could not update the appointment.")); return false; }
    finally { setBusy(false); }
  };

  const Icon = SERVICE_META[service].icon;
  return (
    <Dialog open={!!member} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Assign services · {member?.memberName}</DialogTitle>
          <DialogDescription>{member?.gymName} · {member?.packageName}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 md:grid-cols-[180px_1fr]">
          <nav className="flex gap-1 overflow-x-auto md:flex-col" aria-label="Services">
            {SERVICE_ORDER.map((key) => {
              const M = SERVICE_META[key];
              const count = memberAssignments.filter((a) => a.service === key && isOpen(a.status)).length;
              return (
                <button key={key} type="button" data-testid={`tab-service-${key}`}
                  onClick={() => { setService(key); reset(); setOk(""); }}
                  className={`flex shrink-0 items-center gap-2 rounded px-3 py-2 text-left text-sm font-medium ${service === key ? "bg-orange-50 text-orange-700 ring-1 ring-orange-300" : "text-zinc-700 hover:bg-zinc-100"}`}>
                  <M.icon className="h-4 w-4" />
                  <span className="flex-1">{M.label}</span>
                  {count > 0 && <span className="rounded-full bg-emerald-100 px-1.5 text-[10px] font-bold text-emerald-700">{count}</span>}
                </button>
              );
            })}
          </nav>

          <section className="space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-800"><Icon className="h-4 w-4 text-orange-600" />{SERVICE_META[service].label}</h3>
            {STAFF_OPTIONAL.includes(service) && completedForService.length > 0 && (
              <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800" data-testid={`completed-${service}`}>
                {completedForService.map((a) => (
                  <p key={a.id} className="flex items-center gap-1.5"><CheckCircle2 className="h-3.5 w-3.5" />
                    Completed on <strong>{fmtWhen(a.completedAt ?? a.scheduledAt)}</strong>{a.staffName ? ` · ${a.staffName}` : ""}</p>
                ))}
              </div>
            )}
            {!overview ? <p className="text-sm text-zinc-500">Loading…</p> : service === "gx" ? (
              <div>
                <p className="mb-1 text-xs font-semibold text-zinc-600">1. Select a class (next 7 days, IST)</p>
                {gxOptions.length === 0 ? <p className="rounded bg-amber-50 p-2 text-xs text-amber-800">No upcoming group classes in this branch's timetable.</p> : (
                  <div className="grid max-h-64 gap-1.5 overflow-y-auto sm:grid-cols-2">
                    {gxOptions.map((o) => (
                      <button key={o.key} type="button" onClick={() => setGxSlot(o.key)} data-testid={`gx-option-${o.key}`}
                        className={`rounded border px-3 py-2 text-left text-xs ${gxSlot === o.key ? "border-orange-500 bg-orange-50" : "border-zinc-200 hover:border-orange-300"}`}>
                        <div className="font-semibold text-zinc-800">{o.className}</div>
                        <div className="text-zinc-500">{fmtDay(o.day)} · {fmtTime(o.startTime)}–{fmtTime(o.endTime)}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <>
                <div>
                  <p className="mb-1 text-xs font-semibold text-zinc-600">1. Select {SERVICE_META[service].noun}{STAFF_OPTIONAL.includes(service) ? " (optional)" : ""}</p>
                  {people.length === 0 && STAFF_OPTIONAL.includes(service) ? (
                    <p className="rounded bg-zinc-50 p-2 text-xs text-zinc-600">No active trainer in this branch. You can still book the date and time.</p>
                  ) : people.length === 0 ? (
                    <p className="rounded bg-amber-50 p-2 text-xs text-amber-800">
                      No active {SERVICE_META[service].label} in this branch. Add one in Staff with the {service === "gt" ? "GT or GT/PT" : service === "pt" ? "PT or GT/PT" : SERVICE_META[service].label} category.
                    </p>
                  ) : (
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {people.map((p) => {
                        const hasHours = overview.availability.some((a) => a.staffId === p.id);
                        return (
                          <button key={p.id} type="button" onClick={() => { setStaffId(STAFF_OPTIONAL.includes(service) && staffId === p.id ? null : p.id); setTime(""); }} data-testid={`service-staff-${p.id}`}
                            className={`flex items-center gap-2 rounded border px-3 py-2 text-left text-sm ${staffId === p.id ? "border-orange-500 bg-orange-50" : "border-zinc-200 hover:border-orange-300"}`}>
                            <span className="grid h-7 w-7 place-items-center rounded-full bg-zinc-100 text-xs font-bold text-zinc-600">{p.name.slice(0, 1).toUpperCase()}</span>
                            <span className="flex-1 truncate">{p.name}
                              <span className="block text-[10px] text-zinc-500">{hasHours ? "Working hours set" : "No working hours set"}</span>
                            </span>
                            {p.category === "self_experts" && <span className="text-[10px] text-zinc-500">GT/PT</span>}
                            {(service === "gt" || service === "pt") && member?.trainerId === p.id && <span className="text-[10px] font-semibold text-emerald-700">Current</span>}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
                {STAFF_OPTIONAL.includes(service) && (
                  <label className="flex items-center gap-2 rounded border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs font-semibold text-zinc-700">
                    <input type="checkbox" checked={taken} onChange={(e) => { setTaken(e.target.checked); setError(""); }} className="h-4 w-4 accent-emerald-600" data-testid={`checkbox-taken-${service}`} />
                    Already taken — mark as completed
                  </label>
                )}
                {STAFF_OPTIONAL.includes(service) && taken ? (
                  <div>
                    <p className="mb-1 text-xs font-semibold text-zinc-600">2. Completed date and time (IST)</p>
                    <div className="flex flex-wrap gap-2">
                      <input type="date" value={doneDay} max={istToday()} onChange={(e) => setDoneDay(e.target.value)} className={`${fieldCls} w-auto`} data-testid={`input-done-day-${service}`} />
                      <input type="time" value={doneTime} onChange={(e) => setDoneTime(e.target.value)} className={`${fieldCls} w-auto`} data-testid={`input-done-time-${service}`} />
                    </div>
                  </div>
                ) : (
                  <div>
                    <p className="mb-1 text-xs font-semibold text-zinc-600">2. Select date and time slot (IST)</p>
                    <SlotPicker overview={overview} staffId={staffId} day={day} time={time} onDay={setDay} onTime={setTime} />
                  </div>
                )}
                {(service === "gt" || service === "pt") && member?.startedAt && (
                  <p className="text-[11px] text-zinc-500">Onboarding already started with {member.trainerName}; this saves an extra appointment and does not change the onboarding trainer.</p>
                )}
              </>
            )}
            <label className="block text-xs font-semibold text-zinc-600">{service === "gx" ? "2." : "3."} Notes (optional)
              <textarea rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} className={`${fieldCls} h-auto py-1.5 font-normal`} />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void save()} disabled={busy || !overview} data-testid="button-save-service"
                className="rounded bg-[#ff6933] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {busy ? "Saving…" : STAFF_OPTIONAL.includes(service) && taken ? "Save as completed" : service === "gx" ? "Book class" : service === "gt" || service === "pt" ? "Save assignment" : "Save appointment"}
              </button>
              {portal === "staff" && (
                <button type="button" onClick={() => setShowPtConversion((v) => !v)} disabled={busy} data-testid="button-converted-to-pt" aria-expanded={showPtConversion}
                  className="rounded border border-emerald-600 bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                  Converted to PT
                </button>
              )}
            </div>
            {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
            {ok && <p role="status" className="text-xs text-emerald-700">{ok}</p>}
            {portal === "staff" && showPtConversion && member && (
              <PtConversionPanel member={member}
                trainers={(overview?.staff ?? []).filter((s) => s.gymId === member.gymId && SERVICE_META.pt.categories.includes(s.category))} />
            )}
          </section>
        </div>

        <div className="mt-2 border-t border-zinc-200 pt-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h4 className="flex flex-1 items-center gap-1.5 text-sm font-semibold text-zinc-800">
              {historyFilter === "all" ? <History className="h-4 w-4" /> : <CalendarClock className="h-4 w-4" />}
              {historyFilter === "all" ? "Appointment history" : "Open appointments"}
            </h4>
            <div className="flex rounded border border-zinc-200 text-xs">
              {(["upcoming", "all"] as const).map((f) => (
                <button key={f} type="button" onClick={() => setHistoryFilter(f)} data-testid={`filter-appointments-${f}`}
                  className={`px-2.5 py-1 font-semibold ${historyFilter === f ? "bg-zinc-800 text-white" : "text-zinc-600"}`}>
                  {f === "upcoming" ? "Open" : `Full history (${memberAssignments.length})`}
                </button>
              ))}
            </div>
          </div>
          {shownAssignments.length === 0 ? <p className="text-xs text-zinc-500">{historyFilter === "all" ? "No appointments yet." : "No pending or confirmed appointments."}</p> : (
            <ul className="space-y-2">
              {shownAssignments.map((a) => (
                <AppointmentItem key={a.id} item={a} overview={overview} busy={busy} onAct={(action) => act(a.id, action)} />
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
