import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Room, RoomEvent, Track, type RemoteTrack } from "livekit-client";
import { Ban, CheckCircle2, Loader2, Mic, PhoneCall, PhoneOff, PlugZap, Save, Search, Trash2 } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import {
  aiBrainApi,
  type AiCallRecord,
  type AiCallSettings,
  type AiCallVoice,
  type LiveCall,
  type ModuleData,
} from "@/lib/aiBrainApi";

const field = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";
const card = "rounded-2xl border border-border bg-card p-4";
const istDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "am" : "pm"}`;

export const OUTCOME_LABEL: Record<string, string> = {
  visit_booked: "Visit booked",
  trial_booked: "Trial booked",
  callback_requested: "Call back requested",
  interested: "Interested",
  not_interested: "Not interested",
  wrong_number: "Wrong number",
  opted_out: "Asked not to be called",
  no_conversation: "No conversation",
};
const STATUS_LABEL: Record<string, string> = {
  queued: "Scheduled", dialing: "Dialling", in_progress: "On call", completed: "Completed", no_answer: "No answer", busy: "Busy",
  failed: "Failed", cancelled: "Cancelled",
};
const STATE_LABEL: Record<LiveCall["state"], string> = {
  connecting: "Connecting…", ringing: "Ringing…", listening: "Listening", thinking: "Thinking…", speaking: "Speaking", ending: "Wrapping up…", ended: "Call ended",
};
const VOICES: { value: AiCallVoice; label: string }[] = [
  { value: "shimmer", label: "Shimmer (female, warm)" },
  { value: "nova", label: "Nova (female, bright)" },
  { value: "alloy", label: "Alloy (neutral)" },
  { value: "echo", label: "Echo (male, calm)" },
  { value: "onyx", label: "Onyx (male, deep)" },
  { value: "fable", label: "Fable (expressive)" },
];

function outcomeTone(outcome: string | null, status: string) {
  if (outcome === "visit_booked" || outcome === "trial_booked") return "bg-[#22c55e]/15 text-green-700 dark:text-[#4ade80]";
  if (outcome === "callback_requested" || outcome === "interested") return "bg-sky-500/15 text-sky-700 dark:text-sky-300";
  if (outcome === "opted_out" || status === "failed") return "bg-red-500/15 text-red-700 dark:text-red-300";
  return "bg-muted text-foreground/80";
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-3.5">
      <p className="text-[12px] text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-extrabold text-foreground">{value}</p>
    </div>
  );
}

function ResultCard({ r, test }: { r: NonNullable<LiveCall["result"]>; test: boolean }) {
  const q: [string, string | null][] = [["Goal", r.goal], ["Branch", r.preferredBranch], ["Preferred time", r.preferredTime], ["Budget", r.budget]];
  return (
    <div className="space-y-2 rounded-xl border border-[#22c55e]/30 bg-[#22c55e]/5 p-3" data-testid="card-call-result">
      <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${outcomeTone(r.outcome, "completed")}`}>{OUTCOME_LABEL[r.outcome] ?? r.outcome}</span>
      <p className="text-sm text-foreground">{r.summary}</p>
      {r.nextStep && <p className="text-sm text-foreground/80"><span className="font-semibold">Next step:</span> {r.nextStep}</p>}
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12.5px]">
        {q.map(([k, v]) => <p key={k}><span className="text-muted-foreground">{k}:</span> <span className="text-foreground">{v ?? "Not mentioned"}</span></p>)}
      </div>
      <p className="text-[12.5px] text-muted-foreground">
        {r.followUp
          ? `${test ? "On a real call this would create" : "Created"} a "${r.followUp.callType}" task for the branch Sales team on ${istDateTime(r.followUp.scheduledAt)}, and add this summary to the enquiry.`
          : `${test ? "On a real call this would" : "This call did"} not create a follow-up task${r.outcome === "opted_out" ? " and the number is added to the do-not-call list" : ""}.`}
      </p>
    </div>
  );
}

/** Browser test call: joins the AI caller's audio room with the admin's microphone. */
function TestCall({ gymId }: { gymId: number | null }) {
  const qc = useQueryClient();
  const [leadId, setLeadId] = useState<string>("");
  const [callId, setCallId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const roomRef = useRef<Room | null>(null);
  const audioEls = useRef<HTMLMediaElement[]>([]);
  const leads = useQuery({ queryKey: ["ai-call-leads", "", gymId], queryFn: () => aiBrainApi.callLeads({ gymId }) });
  const live = useQuery({
    queryKey: ["ai-call-live", callId],
    queryFn: () => aiBrainApi.liveCall(callId!),
    enabled: callId !== null,
    refetchInterval: (q) => (q.state.data?.live?.state === "ended" || (q.state.data && !q.state.data.live && q.state.data.call.status !== "dialing" && q.state.data.call.status !== "in_progress") ? false : 1000),
  });
  const state = live.data?.live?.state ?? (callId ? "connecting" : null);
  const ended = state === "ended" || (!!live.data && !live.data.live && !["dialing", "in_progress", "queued"].includes(live.data.call.status));

  const cleanup = () => {
    void roomRef.current?.disconnect();
    roomRef.current = null;
    audioEls.current.forEach((el) => el.remove());
    audioEls.current = [];
  };
  useEffect(() => cleanup, []);
  useEffect(() => {
    if (ended) {
      cleanup();
      void qc.invalidateQueries({ queryKey: ["ai-calls"] });
      void qc.invalidateQueries({ queryKey: ["ai-brain-module", "ai_calling"] });
    }
  }, [ended, qc]);

  const start = async () => {
    setError(null);
    setStarting(true);
    try {
      // Ask for the microphone first so a blocked mic never leaves a call waiting.
      const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
      probe.getTracks().forEach((t) => t.stop());
      const res = await aiBrainApi.startTestCall(leadId ? Number(leadId) : null);
      const room = new Room({ audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
        if (track.kind !== Track.Kind.Audio) return;
        const el = track.attach();
        document.body.appendChild(el);
        audioEls.current.push(el);
      });
      roomRef.current = room;
      await room.connect(res.url, res.token);
      await room.localParticipant.setMicrophoneEnabled(true);
      await room.startAudio();
      setCallId(res.callId);
    } catch (e) {
      cleanup();
      const msg = (e as Error).message ?? String(e);
      setError(/Permission|NotAllowed/i.test(msg) ? "Microphone access was blocked. Allow the microphone for this site and try again." : msg);
    } finally {
      setStarting(false);
    }
  };

  const hangUp = async () => {
    if (callId) await aiBrainApi.hangUp(callId).catch(() => undefined);
    cleanup();
  };

  const lines = live.data?.live?.lines ?? [];
  const result = live.data?.live?.result ?? null;
  const active = callId !== null && !ended;

  return (
    <section className={card} data-testid="section-test-call">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="flex items-center gap-2 text-base font-bold text-foreground"><Mic className="h-4 w-4 text-[#22c55e]" /> Test call</h4>
          <p className="mt-0.5 max-w-xl text-[12.5px] text-muted-foreground">
            Talk to the AI caller from this browser, playing the person who enquired. It uses the same voice agent as real phone calls. Test calls never change the enquiry or create tasks.
          </p>
        </div>
      </div>
      {!active && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="min-w-[220px] flex-1 text-xs font-semibold text-muted-foreground">
            Role-play this enquiry (optional)
            <select value={leadId} onChange={(e) => setLeadId(e.target.value)} className={`${field} mt-1`} data-testid="select-test-lead">
              <option value="">No enquiry: a new website visitor</option>
              {(leads.data?.leads ?? []).map((l) => <option key={l.id} value={l.id}>{l.name} · {l.branch || "No branch"}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => { setCallId(null); void start(); }} disabled={starting}
            className="inline-flex items-center gap-2 rounded-lg bg-[#22c55e] px-4 py-2 text-sm font-semibold text-black disabled:opacity-50" data-testid="button-start-test-call">
            {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <PhoneCall className="h-4 w-4" />} Start test call
          </button>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-600 dark:text-red-300" data-testid="text-test-call-error">{error}</p>}
      {callId !== null && (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted px-3 py-2">
            <p className="flex items-center gap-2 text-sm font-semibold text-foreground" data-testid="text-call-state">
              {active && <span className={`h-2.5 w-2.5 rounded-full ${state === "speaking" ? "animate-pulse bg-[#22c55e]" : state === "listening" ? "bg-sky-500" : "bg-amber-500"}`} />}
              {state ? STATE_LABEL[state as LiveCall["state"]] ?? state : ""}
              {active && state === "listening" && <span className="font-normal text-muted-foreground">· speak now</span>}
            </p>
            {active && (
              <button type="button" onClick={() => void hangUp()} className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-sm font-semibold text-white" data-testid="button-hang-up">
                <PhoneOff className="h-4 w-4" /> Hang up
              </button>
            )}
          </div>
          {lines.length > 0 && (
            <div className="max-h-72 space-y-2 overflow-y-auto pr-1" data-testid="list-call-transcript">
              {lines.map((l, i) => (
                <div key={i} className={l.who === "caller" ? "flex justify-end" : "flex justify-start"}>
                  <p className={`max-w-[85%] rounded-2xl px-3 py-2 text-[13px] ${l.who === "caller" ? "bg-[#22c55e] text-black" : "border border-border bg-background text-foreground"}`}>
                    <span className="mb-0.5 block text-[10.5px] font-semibold uppercase tracking-wide opacity-70">{l.who === "caller" ? "You" : "Iconic AI"}</span>
                    {l.text}
                  </p>
                </div>
              ))}
            </div>
          )}
          {ended && !result && (live.data?.live?.error || live.data?.call.error) && (
            <p className="text-sm text-amber-700 dark:text-amber-300">{live.data?.live?.error ?? live.data?.call.error}</p>
          )}
          {ended && !result && state === "ended" && !live.data?.live?.error && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Saving the summary…</p>}
          {result && <ResultCard r={result} test />}
          {ended && (
            <button type="button" onClick={() => { setCallId(null); }} className="text-sm font-semibold text-green-700 underline dark:text-[#4ade80]" data-testid="button-new-test-call">Start another test call</button>
          )}
        </div>
      )}
    </section>
  );
}

function PhoneLineCard({ connected, windowOpen, nextWindowAt, hours }: { connected: boolean; windowOpen: boolean; nextWindowAt: string; hours: AiCallSettings["callingHours"] }) {
  return (
    <section className={`${card} ${connected ? "" : "border-amber-500/40"}`} data-testid="section-phone-line">
      <div className="flex flex-wrap items-start gap-3">
        <span className={`grid h-9 w-9 place-items-center rounded-xl ${connected ? "bg-[#22c55e]/15 text-green-700 dark:text-[#4ade80]" : "bg-amber-500/15 text-amber-700 dark:text-amber-300"}`}>
          {connected ? <CheckCircle2 className="h-5 w-5" /> : <PlugZap className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-bold text-foreground" data-testid="text-phone-line">{connected ? "Phone line connected" : "Phone line not connected yet"}</p>
          {connected ? (
            <p className="text-[12.5px] text-muted-foreground">
              Calls go out between {hourLabel(hours.start)} and {hourLabel(hours.end)} IST. {windowOpen ? "The calling window is open now." : `Next calling window opens ${istDateTime(nextWindowAt)}.`}
            </p>
          ) : (
            <p className="text-[12.5px] text-muted-foreground">
              Real phone calls need a business calling number from a cloud telephony provider such as Exotel, with SIP calling enabled. Once you have it, share the SIP address, username, password and the number, and the line is added as secure settings. Until then, use Test call below; everything else already works.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

function CallEnquiries({ gymId, connected }: { gymId: number | null; connected: boolean }) {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<{ id: number; text: string; bad?: boolean } | null>(null);
  const leads = useQuery({ queryKey: ["ai-call-leads", search, gymId], queryFn: () => aiBrainApi.callLeads({ q: search, gymId }) });
  const call = useMutation({
    mutationFn: (leadId: number) => aiBrainApi.callLead(leadId),
    onSuccess: (r, leadId) => {
      setNotice({ id: leadId, text: r.scheduledFor ? `Outside calling hours: scheduled for ${istDateTime(r.scheduledFor)}.` : "Calling now. The outcome appears in the call log." });
      void qc.invalidateQueries({ queryKey: ["ai-call-leads"] });
      void qc.invalidateQueries({ queryKey: ["ai-calls"] });
    },
    onError: (e, leadId) => setNotice({ id: leadId, text: (e as Error).message, bad: true }),
  });
  return (
    <section className={card} data-testid="section-call-enquiries">
      <h4 className="text-base font-bold text-foreground">Call an enquiry</h4>
      <p className="mt-0.5 text-[12.5px] text-muted-foreground">The AI introduces Iconic Fitness, asks about goal, branch, time and budget, and books a visit, trial or call back. Numbers on the do-not-call list are never called.</p>
      <form onSubmit={(e) => { e.preventDefault(); setSearch(q.trim()); }} className="mt-3 flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or mobile" className={`${field} pl-9`} data-testid="input-search-call-leads" />
        </div>
        <button type="submit" className="rounded-lg border border-border px-3 text-sm font-semibold text-foreground">Search</button>
      </form>
      <div className="mt-3 divide-y divide-border">
        {leads.isLoading && <p className="py-3 text-sm text-muted-foreground">Loading enquiries…</p>}
        {leads.data?.leads.length === 0 && <p className="py-3 text-sm text-muted-foreground">No enquiries found.</p>}
        {(leads.data?.leads ?? []).map((l) => (
          <div key={l.id} className="py-2.5" data-testid={`row-call-lead-${l.id}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">{l.name} <span className="font-normal text-muted-foreground">· {l.phone}</span></p>
                <p className="text-[12px] text-muted-foreground">
                  {l.branch || "No branch"} · {l.status} · enquired {istDateTime(l.createdAt)}
                  {l.lastCall && <> · last AI call: {l.lastCall.outcome ? OUTCOME_LABEL[l.lastCall.outcome] : STATUS_LABEL[l.lastCall.status] ?? l.lastCall.status}</>}
                </p>
              </div>
              {l.optedOut ? (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-300"><Ban className="h-3.5 w-3.5" /> Do not call</span>
              ) : (
                <button type="button" disabled={!connected || call.isPending} onClick={() => call.mutate(l.id)}
                  title={connected ? "Call now" : "Connect the phone line first"}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#22c55e] px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-40" data-testid={`button-call-lead-${l.id}`}>
                  <PhoneCall className="h-3.5 w-3.5" /> Call now
                </button>
              )}
            </div>
            {notice?.id === l.id && <p className={`mt-1 text-[12.5px] ${notice.bad ? "text-red-600 dark:text-red-300" : "text-green-700 dark:text-[#4ade80]"}`}>{notice.text}</p>}
          </div>
        ))}
      </div>
    </section>
  );
}

function CallLog({ gymId }: { gymId: number | null }) {
  const [open, setOpen] = useState<number | null>(null);
  const calls = useQuery({
    queryKey: ["ai-calls", gymId],
    queryFn: () => aiBrainApi.calls({ gymId, limit: 50 }),
    refetchInterval: (q) => (q.state.data?.calls.some((c) => ["dialing", "in_progress"].includes(c.status)) ? 4000 : 30_000),
  });
  const rows = calls.data?.calls ?? [];
  return (
    <section className={card} data-testid="section-call-log">
      <h4 className="text-base font-bold text-foreground">Call log</h4>
      {calls.isLoading ? <p className="mt-2 text-sm text-muted-foreground">Loading…</p> : rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">No AI calls yet.</p>
      ) : (
        <div className="mt-2 divide-y divide-border">
          {rows.map((c: AiCallRecord) => (
            <div key={c.id} className="py-2.5" data-testid={`row-ai-call-${c.id}`}>
              <button type="button" onClick={() => setOpen(open === c.id ? null : c.id)} className="flex w-full flex-wrap items-center justify-between gap-2 text-left">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-foreground">
                    {c.leadName}{c.mode === "browser_test" && <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-semibold text-muted-foreground">TEST</span>}
                  </p>
                  <p className="text-[12px] text-muted-foreground">
                    {c.branch || "No branch"} · {c.createdAt ? istDateTime(c.createdAt) : ""}{c.attempt && c.attempt > 1 ? ` · attempt ${c.attempt}` : ""}
                    {c.status === "queued" && c.scheduledFor ? ` · scheduled ${istDateTime(c.scheduledFor)}` : ""}
                    {c.durationSec ? ` · ${Math.floor(c.durationSec / 60)}m ${c.durationSec % 60}s` : ""}
                  </p>
                </div>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${outcomeTone(c.outcome, c.status)}`}>
                  {c.outcome ? OUTCOME_LABEL[c.outcome] ?? c.outcome : STATUS_LABEL[c.status] ?? c.status}
                </span>
              </button>
              {open === c.id && (
                <div className="mt-2 space-y-1.5 rounded-xl bg-muted p-3 text-[13px]">
                  {c.summary && <p className="text-foreground">{c.summary}</p>}
                  {c.nextStep && <p className="text-foreground/80"><span className="font-semibold">Next step:</span> {c.nextStep}</p>}
                  {c.qualification && (
                    <p className="text-[12.5px] text-muted-foreground">
                      Goal: {c.qualification.goal ?? "-"} · Branch: {c.qualification.preferredBranch ?? "-"} · Time: {c.qualification.preferredTime ?? "-"} · Budget: {c.qualification.budget ?? "-"}
                    </p>
                  )}
                  {c.followUpTaskId && <p className="text-[12.5px] text-green-700 dark:text-[#4ade80]">Follow-up task created for the branch Sales team.</p>}
                  {c.error && <p className="text-[12.5px] text-amber-700 dark:text-amber-300">{c.error}</p>}
                  {c.transcript && <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap font-sans text-[12px] text-foreground/80">{c.transcript}</pre>}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function NumberField({ label, value, onChange, min, max, testId }: { label: string; value: number; onChange: (n: number) => void; min: number; max: number; testId: string }) {
  return (
    <label className="block text-xs font-semibold text-muted-foreground">
      {label}
      <input type="number" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className={`${field} mt-1`} data-testid={testId} />
    </label>
  );
}

function CallSettings({ settings }: { settings: AiCallSettings }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState(settings);
  useEffect(() => setDraft(settings), [settings]);
  const save = useMutation({
    mutationFn: (patch: Partial<AiCallSettings>) => aiBrainApi.saveCallSettings(patch),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["ai-calling"] }),
  });
  const set = <K extends keyof AiCallSettings>(k: K, v: AiCallSettings[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const hours = Array.from({ length: 13 }, (_, i) => i + 9);
  return (
    <section className={card} data-testid="section-call-settings">
      <h4 className="text-base font-bold text-foreground">Calling rules</h4>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="block text-xs font-semibold text-muted-foreground">
          Calling hours from (IST)
          <select value={draft.callingHours.start} onChange={(e) => set("callingHours", { ...draft.callingHours, start: Number(e.target.value) })} className={`${field} mt-1`} data-testid="select-hours-start">
            {hours.slice(0, -1).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
          </select>
        </label>
        <label className="block text-xs font-semibold text-muted-foreground">
          Calling hours until (IST)
          <select value={draft.callingHours.end} onChange={(e) => set("callingHours", { ...draft.callingHours, end: Number(e.target.value) })} className={`${field} mt-1`} data-testid="select-hours-end">
            {hours.slice(1).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
          </select>
        </label>
        <label className="block text-xs font-semibold text-muted-foreground">
          Voice
          <select value={draft.voice} onChange={(e) => set("voice", e.target.value as AiCallVoice)} className={`${field} mt-1`} data-testid="select-voice">
            {VOICES.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
          </select>
        </label>
        <NumberField label="Wait after a new enquiry (minutes)" value={draft.newEnquiryDelayMinutes} min={0} max={1440} onChange={(n) => set("newEnquiryDelayMinutes", n)} testId="input-delay" />
        <NumberField label="Only call enquiries newer than (hours)" value={draft.maxLeadAgeHours} min={1} max={336} onChange={(n) => set("maxLeadAgeHours", n)} testId="input-max-age" />
        <NumberField label="Attempts per enquiry" value={draft.maxAttempts} min={1} max={5} onChange={(n) => set("maxAttempts", n)} testId="input-attempts" />
        <NumberField label="Gap between attempts (minutes)" value={draft.retryGapMinutes} min={15} max={1440} onChange={(n) => set("retryGapMinutes", n)} testId="input-retry-gap" />
        <NumberField label="Calls at the same time" value={draft.maxConcurrentCalls} min={1} max={5} onChange={(n) => set("maxConcurrentCalls", n)} testId="input-concurrency" />
      </div>
      <div className="mt-3 space-y-2">
        <label className="flex items-center justify-between gap-3 text-sm text-foreground">
          <span>Skip Sundays</span>
          <Switch checked={draft.skipSundays} onCheckedChange={(v) => set("skipSundays", v)} data-testid="switch-skip-sundays" />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm text-foreground">
          <span>Save full transcripts <span className="text-muted-foreground">(off: only the summary is kept)</span></span>
          <Switch checked={draft.saveTranscripts} onCheckedChange={(v) => set("saveTranscripts", v)} data-testid="switch-save-transcripts" />
        </label>
      </div>
      <p className="mt-2 text-[12px] text-muted-foreground">Calls are limited to 9 am to 9 pm by law; unanswered or busy calls are retried within these limits.</p>
      <button type="button" onClick={() => save.mutate(draft)} disabled={save.isPending}
        className="mt-3 inline-flex items-center gap-2 rounded-lg bg-[#22c55e] px-4 py-2 text-sm font-semibold text-black disabled:opacity-50" data-testid="button-save-call-settings">
        {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save rules
      </button>
      {save.isSuccess && <span className="ml-3 text-sm text-green-700 dark:text-[#4ade80]">Saved</span>}
      {save.isError && <p className="mt-2 text-sm text-red-600 dark:text-red-300">{(save.error as Error).message}</p>}
    </section>
  );
}

function DoNotCall() {
  const qc = useQueryClient();
  const [phone, setPhone] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const list = useQuery({ queryKey: ["ai-call-optouts"], queryFn: aiBrainApi.optOuts });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["ai-call-optouts"] }); void qc.invalidateQueries({ queryKey: ["ai-call-leads"] }); };
  const add = useMutation({ mutationFn: () => aiBrainApi.addOptOut(phone, "Added by admin"), onSuccess: () => { setPhone(""); setErr(null); refresh(); }, onError: (e) => setErr((e as Error).message) });
  const remove = useMutation({ mutationFn: (key: string) => aiBrainApi.removeOptOut(key), onSuccess: refresh });
  return (
    <section className={card} data-testid="section-do-not-call">
      <h4 className="text-base font-bold text-foreground">Do-not-call list</h4>
      <p className="mt-0.5 text-[12.5px] text-muted-foreground">People who ask the AI not to call again are added automatically.</p>
      <form onSubmit={(e) => { e.preventDefault(); add.mutate(); }} className="mt-3 flex gap-2">
        <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile" inputMode="numeric" className={field} data-testid="input-optout-phone" />
        <button type="submit" disabled={add.isPending || !phone.trim()} className="rounded-lg border border-border px-3 text-sm font-semibold text-foreground disabled:opacity-50" data-testid="button-add-optout">Add</button>
      </form>
      {err && <p className="mt-1 text-sm text-red-600 dark:text-red-300">{err}</p>}
      <div className="mt-2 divide-y divide-border">
        {(list.data?.optOuts ?? []).length === 0 && <p className="py-2 text-sm text-muted-foreground">No numbers on the list.</p>}
        {(list.data?.optOuts ?? []).map((o) => (
          <div key={o.phoneKey} className="flex items-center justify-between py-2 text-sm">
            <span className="text-foreground">{o.phone} <span className="text-[12px] text-muted-foreground">· {o.source === "call" ? "asked on a call" : "added by admin"} · {istDateTime(o.createdAt)}</span></span>
            <button type="button" onClick={() => remove.mutate(o.phoneKey)} aria-label="Remove" className="text-muted-foreground hover:text-red-600" data-testid={`button-remove-optout-${o.phoneKey}`}><Trash2 className="h-4 w-4" /></button>
          </div>
        ))}
      </div>
    </section>
  );
}

export function AiCallingPanel({ d, gymId }: { d: ModuleData; gymId: number | null }) {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ["ai-calling"], queryFn: aiBrainApi.calling });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => aiBrainApi.saveCallSettings({ enabled }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["ai-calling"] }),
  });
  const s = status.data;
  return (
    <div className="space-y-4" data-testid="panel-ai-calling">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Calls placed" value={d.placed ?? 0} />
        <Stat label="Conversations" value={d.connected ?? 0} />
        <Stat label="Visits and trials booked" value={d.booked ?? 0} />
        <Stat label="Call backs requested" value={d.callbacks ?? 0} />
      </div>
      {status.isError && <p className="text-sm text-red-600 dark:text-red-300">Could not load calling settings: {(status.error as Error).message}</p>}
      {s && (
        <>
          <PhoneLineCard connected={s.phoneLine.connected} windowOpen={s.callingWindowOpen} nextWindowAt={s.nextWindowAt} hours={s.settings.callingHours} />
          <section className={card}>
            <label className="flex items-start justify-between gap-4">
              <span>
                <span className="block font-bold text-foreground">Automatically call new enquiries</span>
                <span className="block text-[12.5px] text-muted-foreground">
                  When on, each new enquiry is called {s.settings.newEnquiryDelayMinutes} minutes after it arrives (inside calling hours), up to {s.settings.maxAttempts} attempts. Call now works while this is off.
                  {!s.phoneLine.connected && " Takes effect once the phone line is connected."}
                </span>
              </span>
              <Switch checked={s.settings.enabled} disabled={toggle.isPending} onCheckedChange={(v) => toggle.mutate(v)} data-testid="switch-auto-calling" />
            </label>
          </section>
          <TestCall gymId={gymId} />
          <CallEnquiries gymId={gymId} connected={s.phoneLine.connected} />
          <CallLog gymId={gymId} />
          <CallSettings settings={s.settings} />
          <DoNotCall />
        </>
      )}
    </div>
  );
}
