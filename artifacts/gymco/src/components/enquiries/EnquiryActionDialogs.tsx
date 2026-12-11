import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  createEnquiryCallTask,
  getGetEnquiryCallTasksQueryKey,
  updateEnquiryCallTask,
} from "@workspace/api-client-react";
import type { EnquiryCallTask, EnquiryCallTaskUpdateOutcome } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fmtIstDateTime, istLocalToIso } from "@/components/partner/enquiries/ist";
import type { EnquiryMessage } from "@/lib/partnerApi";
import { Mail, MessageCircle, MessageSquare, Phone } from "lucide-react";

export type EnquiryPortal = "partner" | "staff";
export type DialogLead = { id: number; name: string; phone: string; email: string; gymName: string; status: string };
type AssigneeOption = { value: string; name: string };

export const OUTCOME_LABELS: Record<EnquiryCallTaskUpdateOutcome, string> = {
  connected: "Connected",
  no_answer: "No answer",
  callback_requested: "Call back requested",
  not_interested: "Not interested",
  converted: "Converted",
};
const OUTCOMES = Object.keys(OUTCOME_LABELS) as EnquiryCallTaskUpdateOutcome[];
const ACTIVE = new Set(["new", "contacted", "qualified"]);

const field = "mt-1 h-9 w-full rounded border border-slate-300 bg-white px-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-400 disabled:opacity-60";
const primary = "h-9 rounded bg-orange-700 px-4 text-sm font-semibold text-white hover:bg-orange-800 disabled:opacity-50";
const ghost = "h-8 rounded border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:border-orange-400 disabled:opacity-50";

function errorText(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function nowIstLocal(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour") === "24" ? "00" : get("hour")}:${get("minute")}`;
}

function StatusPill({ task }: { task: EnquiryCallTask }) {
  const tone = task.status === "attempted"
    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
    : task.status === "cancelled"
      ? "bg-slate-100 text-slate-500 border-slate-200"
      : task.displayStatus === "missed"
        ? "bg-red-50 text-red-700 border-red-200"
        : "bg-sky-50 text-sky-700 border-sky-200";
  const label = task.status === "attempted"
    ? OUTCOME_LABELS[task.outcome as EnquiryCallTaskUpdateOutcome] ?? "Done"
    : task.displayStatus.replaceAll("_", " ");
  return <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold capitalize ${tone}`}>{label}</span>;
}

/** One scheduled item with inline "mark done" (outcome + notes) and cancel. */
function TaskRow({ task, portal, onChanged, doneLabel }: { task: EnquiryCallTask; portal: EnquiryPortal; onChanged: () => void; doneLabel: string }) {
  const [mode, setMode] = useState<"view" | "done">("view");
  const [outcome, setOutcome] = useState<EnquiryCallTaskUpdateOutcome>("connected");
  const [notes, setNotes] = useState(task.notes);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = async (data: Parameters<typeof updateEnquiryCallTask>[2]) => {
    setBusy(true);
    setErr("");
    try {
      await updateEnquiryCallTask(portal, task.id, data);
      setMode("view");
      onChanged();
    } catch (e) {
      setErr(errorText(e, "Could not update this entry."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="rounded border border-slate-200 bg-white p-2.5" data-testid={`dialog-task-${task.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold text-slate-800">{task.callType} · {fmtIstDateTime(task.attemptedAt ?? task.scheduledAt)}</div>
        <StatusPill task={task} />
      </div>
      <div className="mt-0.5 text-[11px] text-slate-500">By {task.assignedTo || "Unassigned"}</div>
      {task.notes && <p className="mt-1 whitespace-pre-wrap text-xs text-slate-700">{task.notes}</p>}
      {task.status === "scheduled" && mode === "view" && (
        <div className="mt-2 flex gap-2">
          <button type="button" className={ghost} disabled={busy} onClick={() => setMode("done")} data-testid={`button-task-done-${task.id}`}>{doneLabel}</button>
          <button type="button" className={`${ghost} text-red-600`} disabled={busy}
            onClick={() => { if (window.confirm("Cancel this entry?")) void run({ action: "cancel" }); }} data-testid={`button-task-cancel-${task.id}`}>Cancel</button>
        </div>
      )}
      {task.status === "scheduled" && mode === "done" && (
        <div className="mt-2 space-y-2 rounded bg-slate-50 p-2">
          <label className="block text-[11px] font-medium text-slate-700">Outcome
            <select value={outcome} onChange={(e) => setOutcome(e.target.value as EnquiryCallTaskUpdateOutcome)} className={field}>
              {OUTCOMES.map((o) => <option key={o} value={o}>{OUTCOME_LABELS[o]}</option>)}
            </select>
          </label>
          <label className="block text-[11px] font-medium text-slate-700">Notes
            <textarea rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} className={`${field} h-auto py-1.5`} />
          </label>
          <div className="flex gap-2">
            <button type="button" className={primary} disabled={busy} onClick={() => void run({ action: "attempt", outcome, notes: notes.trim() })}>{busy ? "Saving…" : "Save"}</button>
            <button type="button" className={ghost} disabled={busy} onClick={() => setMode("view")}>Back</button>
          </div>
        </div>
      )}
      {err && <p role="alert" className="mt-1 text-[11px] text-red-700">{err}</p>}
    </li>
  );
}

function useRefreshTasks(portal: EnquiryPortal) {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: getGetEnquiryCallTasksQueryKey(portal) });
}

// ─── Call log ───────────────────────────────────────────────────────────────

export function CallLogDialog({
  lead, portal, tasks, assigneeOptions, defaultAssignee, onClose, onLeadStatus,
}: {
  lead: DialogLead | null;
  portal: EnquiryPortal;
  tasks: EnquiryCallTask[];
  assigneeOptions: AssigneeOption[];
  defaultAssignee: string;
  onClose: () => void;
  /** Called when the logged outcome implies a stage change (e.g. converted). */
  onLeadStatus: (leadId: number, status: string) => void;
}) {
  const refresh = useRefreshTasks(portal);
  const [tab, setTab] = useState<"log" | "schedule">("log");
  const [outcome, setOutcome] = useState<EnquiryCallTaskUpdateOutcome>("connected");
  const [notes, setNotes] = useState("");
  const [nextAt, setNextAt] = useState("");
  const [when, setWhen] = useState("");
  const [assignee, setAssignee] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");

  useEffect(() => {
    if (!lead) return;
    setTab("log"); setOutcome("connected"); setNotes(""); setNextAt(""); setWhen(""); setErr(""); setOk("");
    setAssignee(defaultAssignee);
  }, [lead?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const calls = useMemo(
    () => tasks.filter((t) => !/trial|appointment/i.test(t.callType)).slice().reverse(),
    [tasks],
  );
  const active = !!lead && ACTIVE.has(lead.status);
  const assigneeName = assigneeOptions.find((o) => o.value === assignee)?.name;

  const logCall = async () => {
    if (!lead || busy) return;
    const next = nextAt ? istLocalToIso(nextAt) : null;
    if (nextAt && !next) { setErr("Choose a valid next follow-up date and time."); return; }
    setBusy(true); setErr(""); setOk("");
    try {
      const created = await createEnquiryCallTask(portal, {
        leadId: lead.id, scheduledAt: new Date().toISOString(), callType: "Call",
        ...(assigneeName ? { assignedTo: assigneeName } : {}),
      });
      await updateEnquiryCallTask(portal, created.id, { action: "attempt", outcome, notes: notes.trim() });
      if (next) {
        await createEnquiryCallTask(portal, {
          leadId: lead.id, scheduledAt: next, callType: "Follow-up Call",
          ...(assigneeName ? { assignedTo: assigneeName } : {}), notes: notes.trim(),
        });
      }
      if (outcome === "not_interested") onLeadStatus(lead.id, "lost");
      else if (outcome === "converted") onLeadStatus(lead.id, "converted");
      else if (lead.status === "new") onLeadStatus(lead.id, "contacted");
      setNotes(""); setNextAt("");
      setOk(next ? "Call logged and next follow-up scheduled." : "Call logged.");
      refresh();
    } catch (e) {
      setErr(errorText(e, "Could not log the call."));
    } finally {
      setBusy(false);
    }
  };

  const schedule = async () => {
    if (!lead || busy) return;
    const at = istLocalToIso(when);
    if (!at) { setErr("Choose a valid date and time."); return; }
    if (!assigneeName) { setErr("Choose a staff member for this follow-up."); return; }
    setBusy(true); setErr(""); setOk("");
    try {
      await createEnquiryCallTask(portal, { leadId: lead.id, scheduledAt: at, callType: "Follow-up Call", assignedTo: assigneeName, notes: notes.trim() });
      setWhen(""); setNotes("");
      setOk("Follow-up call scheduled.");
      refresh();
    } catch (e) {
      setErr(errorText(e, "Could not schedule the follow-up."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!lead} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Call log · {lead?.name || `Enquiry #${lead?.id}`}</DialogTitle>
          <DialogDescription>
            {lead?.phone ? <a href={`tel:${lead.phone}`} className="inline-flex items-center gap-1 font-semibold text-orange-600 hover:underline"><Phone className="h-3.5 w-3.5" />Call {lead.phone}</a> : "No phone number on this enquiry."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-[1fr_1fr]">
          <div>
            <div className="mb-2 flex gap-1 rounded bg-slate-100 p-1 text-xs font-semibold">
              {(["log", "schedule"] as const).map((t) => (
                <button key={t} type="button" onClick={() => { setTab(t); setErr(""); setOk(""); }}
                  className={`flex-1 rounded px-2 py-1.5 ${tab === t ? "bg-white text-orange-700 shadow-sm" : "text-slate-600"}`} data-testid={`tab-call-${t}`}>
                  {t === "log" ? "Log a call" : "Schedule follow-up"}
                </button>
              ))}
            </div>
            {!active && <p className="mb-2 rounded bg-amber-50 p-2 text-xs text-amber-800">This enquiry is {lead?.status}. Reopen it to log calls.</p>}
            {tab === "log" ? (
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700">Call outcome
                  <select value={outcome} disabled={!active} onChange={(e) => setOutcome(e.target.value as EnquiryCallTaskUpdateOutcome)} className={field} data-testid="select-call-outcome">
                    {OUTCOMES.map((o) => <option key={o} value={o}>{OUTCOME_LABELS[o]}</option>)}
                  </select>
                </label>
                <label className="block text-xs font-medium text-slate-700">Notes
                  <textarea rows={3} maxLength={1000} disabled={!active} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What was discussed?" className={`${field} h-auto py-1.5`} data-testid="input-call-notes" />
                </label>
                <label className="block text-xs font-medium text-slate-700">Next follow-up (optional, IST)
                  <input type="datetime-local" min={nowIstLocal()} disabled={!active} value={nextAt} onChange={(e) => setNextAt(e.target.value)} className={field} data-testid="input-call-next" />
                </label>
                {assigneeOptions.length > 1 && (
                  <label className="block text-xs font-medium text-slate-700">Called by
                    <select value={assignee} disabled={!active} onChange={(e) => setAssignee(e.target.value)} className={field}>
                      <option value="">Assigned owner</option>
                      {assigneeOptions.map((o) => <option key={o.value} value={o.value}>{o.name}</option>)}
                    </select>
                  </label>
                )}
                <button type="button" className={primary} disabled={!active || busy} onClick={() => void logCall()} data-testid="button-save-call-log">{busy ? "Saving…" : "Save call"}</button>
              </div>
            ) : (
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700">Date &amp; time (IST)
                  <input type="datetime-local" min={nowIstLocal()} disabled={!active} value={when} onChange={(e) => setWhen(e.target.value)} className={field} data-testid="input-followup-when" />
                </label>
                <label className="block text-xs font-medium text-slate-700">Assign to
                  <select value={assignee} disabled={!active} onChange={(e) => setAssignee(e.target.value)} className={field}>
                    <option value="">Choose staff</option>
                    {assigneeOptions.map((o) => <option key={o.value} value={o.value}>{o.name}</option>)}
                  </select>
                </label>
                <label className="block text-xs font-medium text-slate-700">Notes
                  <textarea rows={3} maxLength={1000} disabled={!active} value={notes} onChange={(e) => setNotes(e.target.value)} className={`${field} h-auto py-1.5`} />
                </label>
                <button type="button" className={primary} disabled={!active || busy} onClick={() => void schedule()} data-testid="button-save-followup">{busy ? "Saving…" : "Schedule"}</button>
              </div>
            )}
            {err && <p role="alert" className="mt-2 text-xs text-red-700">{err}</p>}
            {ok && <p role="status" className="mt-2 text-xs text-emerald-700">{ok}</p>}
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-800">History ({calls.length})</h3>
            {calls.length === 0 ? (
              <p className="text-xs text-slate-500">No calls logged yet.</p>
            ) : (
              <ol className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
                {calls.map((t) => <TaskRow key={t.id} task={t} portal={portal} onChanged={refresh} doneLabel="Mark called" />)}
              </ol>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── Trial / other appointments ─────────────────────────────────────────────

const TRIAL_KINDS = ["Trial class", "Trial session", "Gym tour"];
const OTHER_KINDS = ["Consultation", "Fitness assessment", "Branch visit", "Other"];

export function AppointmentDialog({
  lead, kind, portal, tasks, assigneeOptions, defaultAssignee, onClose, onLeadStatus,
}: {
  lead: DialogLead | null;
  kind: "trial" | "other";
  portal: EnquiryPortal;
  tasks: EnquiryCallTask[];
  assigneeOptions: AssigneeOption[];
  defaultAssignee: string;
  onClose: () => void;
  onLeadStatus: (leadId: number, status: string) => void;
}) {
  const refresh = useRefreshTasks(portal);
  const kinds = kind === "trial" ? TRIAL_KINDS : OTHER_KINDS;
  const [type, setType] = useState(kinds[0]!);
  const [when, setWhen] = useState("");
  const [assignee, setAssignee] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");

  useEffect(() => {
    if (!lead) return;
    setType(kinds[0]!); setWhen(""); setNotes(""); setErr(""); setOk("");
    setAssignee(defaultAssignee);
  }, [lead?.id, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(
    () => tasks.filter((t) => (kind === "trial" ? /trial/i.test(t.callType) : !/trial/i.test(t.callType) && /appointment/i.test(t.callType))).slice().reverse(),
    [tasks, kind],
  );
  const active = !!lead && ACTIVE.has(lead.status);
  const title = kind === "trial" ? "Trial appointment" : "Other appointment";

  const save = async () => {
    if (!lead || busy) return;
    const at = istLocalToIso(when);
    const assigneeName = assigneeOptions.find((o) => o.value === assignee)?.name;
    if (!at) { setErr("Choose a valid date and time."); return; }
    if (!assigneeName) { setErr("Choose a staff member."); return; }
    setBusy(true); setErr(""); setOk("");
    try {
      await createEnquiryCallTask(portal, {
        leadId: lead.id,
        scheduledAt: at,
        callType: kind === "trial" ? `Trial Appointment · ${type}` : `Appointment · ${type}`,
        assignedTo: assigneeName,
        notes: notes.trim() || type,
      });
      if (lead.status === "new") onLeadStatus(lead.id, "contacted");
      setWhen(""); setNotes("");
      setOk(`${title} booked.`);
      refresh();
    } catch (e) {
      setErr(errorText(e, `Could not book the ${title.toLowerCase()}.`));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!lead} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title} · {lead?.name || `Enquiry #${lead?.id}`}</DialogTitle>
          <DialogDescription>{lead?.gymName || "Branch not set"}{lead?.phone ? ` · ${lead.phone}` : ""}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-[1fr_1fr]">
          <div className="space-y-2">
            {!active && <p className="rounded bg-amber-50 p-2 text-xs text-amber-800">This enquiry is {lead?.status}. Reopen it to book appointments.</p>}
            <label className="block text-xs font-medium text-slate-700">Type
              <select value={type} disabled={!active} onChange={(e) => setType(e.target.value)} className={field} data-testid="select-appointment-type">
                {kinds.map((k) => <option key={k}>{k}</option>)}
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700">Date &amp; time (IST)
              <input type="datetime-local" min={nowIstLocal()} disabled={!active} value={when} onChange={(e) => setWhen(e.target.value)} className={field} data-testid="input-appointment-when" />
            </label>
            <label className="block text-xs font-medium text-slate-700">{kind === "trial" ? "Trainer / staff" : "Staff"}
              <select value={assignee} disabled={!active} onChange={(e) => setAssignee(e.target.value)} className={field}>
                <option value="">Choose staff</option>
                {assigneeOptions.map((o) => <option key={o.value} value={o.value}>{o.name}</option>)}
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700">Notes / instructions
              <textarea rows={3} maxLength={1000} disabled={!active} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. bring shoes, come empty stomach" className={`${field} h-auto py-1.5`} />
            </label>
            <button type="button" className={primary} disabled={!active || busy} onClick={() => void save()} data-testid="button-save-appointment">{busy ? "Saving…" : `Book ${kind === "trial" ? "trial" : "appointment"}`}</button>
            {err && <p role="alert" className="text-xs text-red-700">{err}</p>}
            {ok && <p role="status" className="text-xs text-emerald-700">{ok}</p>}
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-800">{kind === "trial" ? "Trials" : "Appointments"} ({list.length})</h3>
            {list.length === 0 ? (
              <p className="text-xs text-slate-500">Nothing booked yet.</p>
            ) : (
              <ol className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
                {list.map((t) => <TaskRow key={t.id} task={t} portal={portal} onChanged={refresh} doneLabel={kind === "trial" ? "Mark trial done" : "Mark done"} />)}
              </ol>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── Message ────────────────────────────────────────────────────────────────

type Channel = "whatsapp" | "sms" | "email";

function templates(lead: DialogLead, paymentLink: string): { key: string; label: string; text: string }[] {
  const name = lead.name?.trim() || "there";
  const branch = lead.gymName ? ` ${lead.gymName}` : "";
  return [
    { key: "custom", label: "Custom message", text: "" },
    { key: "welcome", label: "Thanks for enquiring", text: `Hi ${name}, thank you for your enquiry at Iconic Fitness${branch}. When would be a good time for a quick call or a visit to the branch?` },
    { key: "trial", label: "Invite for free trial", text: `Hi ${name}, we'd love to have you try a free trial session at Iconic Fitness${branch}. Reply with a day and time that suits you and we'll book it.` },
    { key: "followup", label: "Follow-up", text: `Hi ${name}, just following up on your Iconic Fitness enquiry. Do you have any questions about our plans? Happy to help.` },
    { key: "missed", label: "Missed your call", text: `Hi ${name}, we tried calling you from Iconic Fitness${branch} but couldn't reach you. Please let us know a convenient time to talk.` },
    { key: "payment", label: "Payment link", text: `Hi ${name}, here is the link to buy your Iconic Fitness membership${branch ? ` for${branch}` : ""}: ${paymentLink}` },
  ];
}

function waNumber(phone: string) {
  const d = phone.replace(/\D/g, "");
  return d.length === 10 ? `91${d}` : d;
}

export function MessageDialog({
  lead, paymentLink, loadMessages, sendMessage, onClose, initialTemplate = "welcome",
}: {
  lead: DialogLead | null;
  paymentLink: string;
  loadMessages: (id: number) => Promise<EnquiryMessage[]>;
  sendMessage: (id: number, channel: Channel, body: string) => Promise<EnquiryMessage[]>;
  onClose: () => void;
  initialTemplate?: string;
}) {
  const [channel, setChannel] = useState<Channel>("whatsapp");
  const [tpl, setTpl] = useState(initialTemplate);
  const [text, setText] = useState("");
  const [history, setHistory] = useState<EnquiryMessage[] | null>(null);
  const [historyErr, setHistoryErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");

  const list = useMemo(() => (lead ? templates(lead, paymentLink) : []), [lead, paymentLink]);

  useEffect(() => {
    if (!lead) return;
    setChannel(lead.phone ? "whatsapp" : "email");
    setTpl(initialTemplate);
    setText(templates(lead, paymentLink).find((t) => t.key === initialTemplate)?.text ?? "");
    setErr(""); setOk(""); setHistory(null); setHistoryErr("");
    let live = true;
    loadMessages(lead.id)
      .then((rows) => { if (live) setHistory(rows); })
      .catch((e) => { if (live) setHistoryErr(errorText(e, "Could not load message history.")); });
    return () => { live = false; };
  }, [lead?.id, initialTemplate]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickTemplate = (key: string) => {
    setTpl(key);
    setText(list.find((t) => t.key === key)?.text ?? "");
  };

  const send = async () => {
    if (!lead || busy) return;
    const body = text.trim();
    if (!body) { setErr("Type a message first."); return; }
    if (channel !== "email" && !lead.phone) { setErr("This enquiry has no phone number."); return; }
    if (channel === "email" && !lead.email) { setErr("This enquiry has no email address."); return; }
    // Open the sending app synchronously (inside the click) so pop-up blockers allow it.
    if (channel === "whatsapp") window.open(`https://wa.me/${waNumber(lead.phone)}?text=${encodeURIComponent(body)}`, "_blank", "noopener");
    else if (channel === "sms") window.location.href = `sms:${lead.phone.replace(/[^\d+]/g, "")}?body=${encodeURIComponent(body)}`;
    else window.location.href = `mailto:${encodeURIComponent(lead.email)}?subject=${encodeURIComponent("Iconic Fitness")}&body=${encodeURIComponent(body)}`;
    setBusy(true); setErr(""); setOk("");
    try {
      setHistory(await sendMessage(lead.id, channel, body));
      setOk("Message opened in the app and saved to history.");
    } catch (e) {
      setErr(errorText(e, "The message opened but could not be saved to history."));
    } finally {
      setBusy(false);
    }
  };

  const channelBtn = (c: Channel, label: string, Icon: typeof Mail, disabled: boolean) => (
    <button type="button" disabled={disabled} onClick={() => setChannel(c)} data-testid={`button-channel-${c}`}
      className={`inline-flex h-8 items-center gap-1 rounded border px-3 text-xs font-semibold disabled:opacity-40 ${channel === c ? "border-orange-500 bg-orange-50 text-orange-700" : "border-slate-300 bg-white text-slate-700"}`}>
      <Icon className="h-3.5 w-3.5" />{label}
    </button>
  );

  return (
    <Dialog open={!!lead} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Message · {lead?.name || `Enquiry #${lead?.id}`}</DialogTitle>
          <DialogDescription>Write or pick a message, then send it from your own WhatsApp, SMS or email. It's saved to this enquiry's history.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-[1.2fr_1fr]">
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              {channelBtn("whatsapp", "WhatsApp", MessageCircle, !lead?.phone)}
              {channelBtn("sms", "SMS", MessageSquare, !lead?.phone)}
              {channelBtn("email", "Email", Mail, !lead?.email)}
            </div>
            <p className="text-[11px] text-slate-500">To: {channel === "email" ? lead?.email || "no email" : lead?.phone || "no phone"}</p>
            <label className="block text-xs font-medium text-slate-700">Template
              <select value={tpl} onChange={(e) => pickTemplate(e.target.value)} className={field} data-testid="select-message-template">
                {list.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700">Message
              <textarea rows={6} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} className={`${field} h-auto py-1.5`} data-testid="input-message-body" />
            </label>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-slate-400">{text.length}/2000</span>
              <button type="button" className={primary} disabled={busy || !text.trim()} onClick={() => void send()} data-testid="button-send-message">{busy ? "Saving…" : "Send"}</button>
            </div>
            {err && <p role="alert" className="text-xs text-red-700">{err}</p>}
            {ok && <p role="status" className="text-xs text-emerald-700">{ok}</p>}
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-800">Message history</h3>
            {historyErr ? <p className="text-xs text-red-700">{historyErr}</p>
              : history === null ? <p className="text-xs text-slate-500">Loading…</p>
              : history.length === 0 ? <p className="text-xs text-slate-500">No messages yet.</p>
              : (
                <ol className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
                  {history.slice().reverse().map((m) => (
                    <li key={m.id} className="rounded border border-slate-200 bg-white p-2.5">
                      <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase text-slate-500">
                        <span>{m.channel} · {m.messageType === "manual" ? "manual" : "automatic"}</span>
                        <span className={m.status === "failed" ? "text-red-600" : "text-emerald-700"}>{m.status}</span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-xs text-slate-700">{m.body}</p>
                      <p className="mt-1 text-[10px] text-slate-400">{fmtIstDateTime(m.createdAt)}{m.note && m.messageType === "manual" ? ` · ${m.note}` : ""}</p>
                    </li>
                  ))}
                </ol>
              )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
