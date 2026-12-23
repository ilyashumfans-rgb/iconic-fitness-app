import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Activity, ArrowLeft, ArrowRight, BadgeCheck, CalendarDays, Check, ChevronDown, CircleAlert,
  Dumbbell, Info, LoaderCircle, MessageCircle, ShieldCheck, Sparkles, X,
} from "lucide-react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import {
  getGetAi360PilotAvailabilityQueryKey, getGetAi360PilotCatalogQueryKey, getGetAi360PilotQueryKey,
  useAskAi360PilotAssistant, useGetAi360Pilot, useGetAi360PilotAvailability, useGetAi360PilotCatalog,
  useRecordAi360PilotEvent, useSimulateAi360InboundMessage, useSimulateAi360PilotBooking,
  type Ai360InboundSimulationResponse, type Ai360PilotEventInput,
} from "@workspace/api-client-react";
import "./Ai360Pilot.css";

type ChatLine = { role: "user" | "assistant"; content: string };
const FIXTURES = ["adult-fitness-lead-01", "goal-starter-02"] as const;
const HEALTH_DETAIL_PATTERN = /\b(bmi|health|medical|injur(?:y|ies)|pain|weight|height|diagnos(?:is|ed)?|medication|condition|symptom|pregnan(?:t|cy))\b/i;
const CONTACT_DETAIL_PATTERN = /(?:\+?\d[\d\s().-]{7,}\d|[\w.+-]+@[\w.-]+\.[a-z]{2,})/i;
const dateToday = () => {
  const d = new Date(Date.now() + 330 * 60_000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
};
const displayValue = (value: unknown) => {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

export default function Ai360Pilot({ embedded = false }: { embedded?: boolean }) {
  const queryClient = useQueryClient();
  const status = useGetAi360Pilot();
  const branches = status.data?.branches ?? [];
  const [gymId, setGymId] = useState<number>(15);
  const [optedOut, setOptedOut] = useState(false);
  const branch = branches.find((item) => item.gymId === gymId);
  const catalog = useGetAi360PilotCatalog(
    { gymId: gymId as 15 | 20 },
    { query: { enabled: Boolean(branch) && !optedOut, queryKey: getGetAi360PilotCatalogQueryKey({ gymId: gymId as 15 | 20 }) } },
  );
  const [date, setDate] = useState(dateToday);
  const availability = useGetAi360PilotAvailability(
    { gymId: gymId as 15 | 20, date },
    { query: { enabled: Boolean(branch) && !status.isLoading && !optedOut, queryKey: getGetAi360PilotAvailabilityQueryKey({ gymId: gymId as 15 | 20, date }) } },
  );
  const recordEvent = useRecordAi360PilotEvent();
  const askAssistant = useAskAi360PilotAssistant();
  const booking = useSimulateAi360PilotBooking();
  const inbound = useSimulateAi360InboundMessage();

  const [quizStep, setQuizStep] = useState(0);
  const [goal, setGoal] = useState("");
  const [experience, setExperience] = useState("");
  const [frequency, setFrequency] = useState("");
  const [height, setHeight] = useState("");
  const [weight, setWeight] = useState("");
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [service, setService] = useState<"consultation" | "trial">("consultation");
  const [fixtureId, setFixtureId] = useState<(typeof FIXTURES)[number]>(FIXTURES[0]);
  const [selectedSlot, setSelectedSlot] = useState("");
  const [consent, setConsent] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [inboundInput, setInboundInput] = useState("");
  const [inboundResult, setInboundResult] = useState<Ai360InboundSimulationResponse | null>(null);
  const [localMessage, setLocalMessage] = useState("");
  const catalogSeen = useRef<number | null>(null);
  const loggedEvents = useRef(new Set<string>());

  const bmi = useMemo(() => {
    const h = Number(height) / 100;
    const w = Number(weight);
    if (!adultConfirmed || !height || !weight || !Number.isFinite(h) || !Number.isFinite(w) || h < 0.5 || h > 2.7 || w < 20 || w > 400) return null;
    return (w / (h * h)).toFixed(1);
  }, [adultConfirmed, height, weight]);
  const packages = catalog.data?.packages ?? [];

  const logEvent = (event: Ai360PilotEventInput["event"], eventGymId = gymId) => {
    if (optedOut || loggedEvents.current.has(`${eventGymId}:${event}`)) return;
    loggedEvents.current.add(`${eventGymId}:${event}`);
    recordEvent.mutate({ data: { gymId: eventGymId as 15 | 20, event, dedupeKey: crypto.randomUUID() } }, {
      onSuccess: () => queryClient.invalidateQueries({ queryKey: getGetAi360PilotQueryKey() }),
      onError: () => loggedEvents.current.delete(`${eventGymId}:${event}`),
    });
  };
  useEffect(() => {
    if (catalog.data && catalogSeen.current !== gymId && !optedOut) {
      catalogSeen.current = gymId;
      logEvent("catalog_viewed", gymId);
    }
  }, [catalog.data, gymId, optedOut]);
  const selectBranch = (id: number) => {
    if (optedOut) return;
    setGymId(id);
    setSelectedSlot("");
    setChat([]);
    logEvent("branch_selected", id);
  };
  const submitAsk = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text || !branch || optedOut || askAssistant.isPending) return;
    if (HEALTH_DETAIL_PATTERN.test(text) || CONTACT_DETAIL_PATTERN.test(text)) {
      setLocalMessage("Please keep this assistant to branch and membership questions. Health details and contact information are not sent.");
      return;
    }
    const history = chat.slice(-8);
    const next = [...chat, { role: "user" as const, content: text }].slice(-8);
    setChat(next);
    setChatInput("");
    askAssistant.mutate({ data: { gymId: gymId as 15 | 20, message: text, history } }, {
      onSuccess: (result) => setChat((current) => [...current, { role: "assistant" as const, content: result.reply }].slice(-8)),
    });
  };
  const submitInbound = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const text = inboundInput.trim();
    if (!text || !branch || optedOut || inbound.isPending) return;
    if (HEALTH_DETAIL_PATTERN.test(text) || CONTACT_DETAIL_PATTERN.test(text)) {
      setLocalMessage("Use a non-personal, non-health test message. That input was not sent to the simulator.");
      return;
    }
    inbound.mutate({ data: { gymId: gymId as 15 | 20, message: text, dedupeKey: crypto.randomUUID() } }, {
      onSuccess: (result) => {
        setInboundResult(result);
        setInboundInput("");
      },
    });
  };
  const simulateBooking = () => {
    if (!selectedSlot || !consent || !branch || optedOut) return;
    booking.mutate({ data: { gymId: gymId as 15 | 20, service, slotStart: selectedSlot, consent: true, fixtureId } }, {
      onSuccess: () => {
        setLocalMessage("Dry-run completed. No payment, contact, lead, or appointment was created.");
        setConsent(false);
        setSelectedSlot("");
        void queryClient.invalidateQueries({ queryKey: getGetAi360PilotQueryKey() });
        void queryClient.invalidateQueries({ queryKey: getGetAi360PilotAvailabilityQueryKey({ gymId: gymId as 15 | 20, date }) });
      },
      onError: () => setLocalMessage("The dry-run could not be completed. No success was recorded; try another available slot."),
    });
  };
  const optOut = () => {
    if (!optedOut) logEvent("opt_out");
    setOptedOut(true);
    setConsent(false);
    setSelectedSlot("");
    setChatInput("");
    setInboundInput("");
    setChat([]);
    setInboundResult(null);
    clearLocalBMI();
    setAdultConfirmed(false);
    setLocalMessage("Opted out. Preview prompts and simulations are now stopped.");
  };
  const simulateHandoff = () => {
    if (optedOut) return;
    logEvent("referral_handoff");
    setLocalMessage("Handoff preview uses the existing CRM queue. No lead or contact was created.");
  };
  const clearLocalBMI = () => { setHeight(""); setWeight(""); };

  const content = (
      <div className={`ai360 ${embedded ? "" : "min-h-[100dvh]"} px-3 pb-12 pt-4 sm:px-6 sm:pt-7`} data-testid="page-ai360-pilot">
        <div className="mx-auto max-w-7xl">
          <div className="ai360-banner" role="status">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" />
              <div><strong>STAGING ONLY · MD APPROVAL NOT GRANTED</strong><p>This is an admin preview. No public customer access or production activation is available.</p></div>
            </div>
            <span className="ai360-pill">CRM 360 · test environment</span>
          </div>

          <header className="ai360-hero">
            <div>
              <p className="ai360-eyebrow"><span className="ai360-live-dot" /> ICONIC FITNESS / SALES PREVIEW</p>
              <h1>Good training<br /><em>starts with a choice.</em></h1>
              <p className="ai360-subtitle">A quick look at branch details, approved plans and real availability — designed to keep the next step clear.</p>
            </div>
            <div className="ai360-hero-mark" aria-hidden="true"><Dumbbell /><span>MOVE<br />WITH<br /><b>INTENT</b></span></div>
          </header>

          {status.isLoading ? <section className="ai360-skeleton" aria-label="Loading preview data"><div /><div /><div /></section> : null}
          {status.isError ? <div className="ai360-error" role="alert"><CircleAlert /> Could not load pilot status. <button onClick={() => void status.refetch()}>Try again</button></div> : null}

          <section className="ai360-section ai360-branch">
            <div className="ai360-section-head"><div><span className="ai360-kicker">01 / YOUR CLUB</span><h2>Choose a branch</h2></div><p>Details and availability update for your selected club.</p></div>
            {status.isError ? <p className="ai360-muted">Branch options are unavailable until the pilot service responds.</p> : (
              <div className="ai360-branch-grid">
                {branches.map((item) => <button key={item.gymId} type="button" onClick={() => selectBranch(item.gymId)} disabled={optedOut} aria-pressed={gymId === item.gymId} className={`ai360-branch-card ${gymId === item.gymId ? "selected" : ""}`} data-testid={`button-branch-${item.gymId}`}>
                  <span className="ai360-branch-top"><span>{item.area} · {item.city}</span>{item.verified && <BadgeCheck aria-label="Verified branch" />}</span>
                  <strong>{item.name}</strong><small>{item.address}</small><small>{item.hours}</small>
                  <span className="ai360-branch-cta">{gymId === item.gymId ? "Selected branch" : "View this branch"} <ArrowRight /></span>
                </button>)}
              </div>
            )}
          </section>

          {branch && <section className="ai360-section ai360-funnel">
            <div className="ai360-section-head"><div><span className="ai360-kicker">CRM 360 / BRANCH FUNNEL</span><h2>Signal, clearly separated</h2></div><span className="ai360-pill dark-pill">Server-reported</span></div>
            <div className="ai360-funnel-grid">
              <button type="button" className="ai360-funnel-live" onClick={() => window.location.assign("/admin/leads")} aria-label={`Open CRM leads; ${branch.funnel.leads} tagged AI 360 leads`}>
                <span>LIVE TAGGED LEADS</span><strong>{branch.funnel.leads}</strong><small>{branch.funnel.open} open <i /> {branch.funnel.converted} converted · Open CRM leads</small>
              </button>
              <button type="button" className="ai360-funnel-dry" onClick={() => document.getElementById("ai360-dry-run-breakdown")?.scrollIntoView({ behavior: "smooth", block: "center" })} aria-label={`Review ${branch.funnel.dryRunEvents} dry-run events`}>
                <span>DRY-RUN EVENTS</span><strong>{branch.funnel.dryRunEvents}</strong><small>Non-PII simulation activity · View breakdown</small>
              </button>
            </div>
            <div className="ai360-breakdown" id="ai360-dry-run-breakdown">
              {branch.funnel.dryRunBreakdown.length > 0
                ? branch.funnel.dryRunBreakdown.map((item, index) => <span key={index}>{Object.entries(item).map(([key, value]) => `${key}: ${displayValue(value)}`).join(" · ")}</span>)
                : <span>No dry-run events recorded for this branch in the last 30 days.</span>}
            </div>
          </section>}

          <div className="ai360-content-grid">
            <section className="ai360-section ai360-bmi">
              <div className="ai360-section-head"><div><span className="ai360-kicker">OPTIONAL / LOCAL ONLY</span><h2>Screening calculator</h2></div><Activity /></div>
              <p className="ai360-muted">BMI is calculated in this browser only (kg/m²). It is a screening measure, not a diagnosis or medical advice. Nothing is sent or stored.</p>
              <label className="ai360-adult-check"><input type="checkbox" checked={adultConfirmed} onChange={(e) => { setAdultConfirmed(e.target.checked); clearLocalBMI(); }} disabled={optedOut} /><span>I confirm I am 18 or older. This optional screen is for adults only.</span></label>
              {adultConfirmed ? <>
                <div className="ai360-form-row">
                  <label>Height <span>cm · optional</span><input inputMode="decimal" type="number" min="50" max="270" value={height} onChange={(e) => setHeight(e.target.value)} aria-label="Height in centimetres, optional" disabled={optedOut} /></label>
                  <label>Weight <span>kg · optional</span><input inputMode="decimal" type="number" min="20" max="400" value={weight} onChange={(e) => setWeight(e.target.value)} aria-label="Weight in kilograms, optional" disabled={optedOut} /></label>
                </div>
                <div className="ai360-result" aria-live="polite"><span>Screening result</span><strong>{bmi ?? "—"}</strong><small>{bmi ? "BMI · kg/m² · local calculation only" : "Add both values to calculate"}</small></div>
                <button className="ai360-text-button" type="button" onClick={clearLocalBMI} disabled={(!height && !weight) || optedOut}>Clear local values</button>
              </> : <div className="ai360-empty compact">Confirm you are an adult to use this optional local calculator.</div>}
            </section>

            <section className="ai360-section ai360-quiz">
              <div className="ai360-section-head"><div><span className="ai360-kicker">02 / FIND YOUR START</span><h2>A three-step goal check-in</h2></div><span className="ai360-step-count">{quizStep + 1} <i>/</i> 3</span></div>
              <div className="ai360-progress" aria-label={`Step ${quizStep + 1} of 3`}><span style={{ transform: `scaleX(${(quizStep + 1) / 3})` }} /></div>
              {quizStep === 0 && <fieldset className="ai360-options"><legend>What would you like to focus on?</legend>{["Build a steady routine", "Strength & conditioning", "Group training", "Explore membership options"].map((item) => <button type="button" key={item} aria-pressed={goal === item} onClick={() => setGoal(item)} disabled={optedOut} className={goal === item ? "chosen" : ""}>{item}{goal === item && <Check />}</button>)}</fieldset>}
              {quizStep === 1 && <fieldset className="ai360-options"><legend>Where are you in your training journey?</legend>{["Just getting started", "Returning to a routine", "Training regularly"].map((item) => <button type="button" key={item} aria-pressed={experience === item} onClick={() => setExperience(item)} disabled={optedOut} className={experience === item ? "chosen" : ""}>{item}{experience === item && <Check />}</button>)}</fieldset>}
              {quizStep === 2 && <fieldset className="ai360-options"><legend>How often would you like to visit?</legend>{["1–2 days a week", "3–4 days a week", "Flexible / not sure yet"].map((item) => <button type="button" key={item} aria-pressed={frequency === item} onClick={() => setFrequency(item)} disabled={optedOut} className={frequency === item ? "chosen" : ""}>{item}{frequency === item && <Check />}</button>)}</fieldset>}
              {quizStep === 2 && (goal || experience || frequency) && <div className="ai360-suggestion"><Sparkles /><p><b>A good next step</b><br />Explore the approved plans for {branch?.name}. A coach can help you compare options around your preferred routine.</p></div>}
              <div className="ai360-quiz-actions"><button type="button" onClick={() => setQuizStep(Math.max(0, quizStep - 1))} disabled={!quizStep}><ArrowLeft /> Back</button><button type="button" onClick={() => { if (quizStep < 2) setQuizStep(quizStep + 1); else logEvent("quiz_completed"); }} disabled={optedOut || (quizStep === 0 && !goal) || (quizStep === 1 && !experience) || (quizStep === 2 && !frequency)}>{quizStep === 2 ? "Finish check-in" : "Next step"} <ArrowRight /></button></div>
              <p className="ai360-privacy-note"><Info /> Answers stay in this page only; they are never sent or stored.</p>
            </section>
          </div>

          <section className="ai360-section ai360-catalog">
            <div className="ai360-section-head"><div><span className="ai360-kicker">03 / CURRENT & APPROVED</span><h2>Membership catalogue</h2></div><span className="ai360-pill"><BadgeCheck /> Branch catalogue</span></div>
            <p className="ai360-muted">Plans and exact prices below come directly from the CRM-approved catalogue for {branch?.name ?? "this branch"}.</p>
            {catalog.isLoading && <div className="ai360-loading-block"><div /><div /></div>}
            {catalog.isError && <div className="ai360-error" role="alert"><CircleAlert /> Approved catalogue unavailable. <button onClick={() => void catalog.refetch()}>Retry</button></div>}
            {!catalog.isLoading && !catalog.isError && packages.length === 0 && <div className="ai360-empty"><Dumbbell /><b>No approved packages are available for this branch right now.</b><span>Try another branch or check back later.</span></div>}
            {!catalog.isLoading && !catalog.isError && packages.length > 0 && <div className="ai360-package-grid">{packages.map((item, index) => <article className="ai360-package" key={index}>
              {Object.entries(item).map(([key, value]) => <div className={/price|amount|inr/i.test(key) ? "price-field" : ""} key={key}><span>{key.replace(/([A-Z])/g, " $1").replace(/[_-]/g, " ")}</span><strong>{displayValue(value)}</strong></div>)}
            </article>)}</div>}
          </section>

          <section className="ai360-section ai360-assistant">
            <div className="ai360-section-head"><div><span className="ai360-kicker">CATALOGUE-GROUNDED</span><h2>Ask about this branch</h2></div><MessageCircle /></div>
            <p className="ai360-muted">The assistant can answer from approved branch facts and plans. Keep questions to membership and club information; don't include health details or personal data.</p>
            <div className="ai360-chat" aria-live="polite">{chat.length === 0 && <div className="ai360-chat-empty"><Sparkles /><span>Try “What plans are available here?”</span></div>}{chat.map((line, i) => <div key={i} className={`ai360-chat-line ${line.role}`}>{line.content}</div>)}{askAssistant.isPending && <div className="ai360-chat-line assistant">Checking the approved catalogue…</div>}</div>
            {askAssistant.isError && <p className="ai360-inline-error" role="alert">Assistant unavailable. Your message was not recorded here. <button onClick={() => askAssistant.reset()}>Dismiss</button></p>}
            <form className="ai360-chat-form" onSubmit={submitAsk}><label className="sr-only" htmlFor="ai360-question">Ask about memberships or branch details</label><input id="ai360-question" value={chatInput} onChange={(e) => setChatInput(e.target.value)} maxLength={1200} placeholder="Ask about plans, hours or club details…" disabled={optedOut || askAssistant.isPending || catalog.isError} /><button type="submit" disabled={optedOut || !chatInput.trim() || askAssistant.isPending || catalog.isError}>Ask <ArrowRight /></button></form>
            <div className="ai360-handoff">
              <button type="button" onClick={simulateHandoff} disabled={optedOut}>Simulate branch-team handoff</button>
              <a href="/admin/central-panel?view=enquiries">Open existing CRM queue</a>
              <span>Existing ownership and escalation stay unchanged.</span>
            </div>
            <span className="ai360-memory">History stays in this browser session only.</span>
          </section>

          <section className="ai360-section ai360-booking">
            <div className="ai360-section-head"><div><span className="ai360-kicker">04 / TRY A DRY RUN</span><h2>Find a real available time</h2></div><CalendarDays /></div>
            <p className="ai360-muted">Availability reflects current staff schedules and existing appointments. The action below only calls the server dry-run endpoint.</p>
            <div className="ai360-booking-controls">
              <label>Service<select value={service} onChange={(e) => { setService(e.target.value as "consultation" | "trial"); setSelectedSlot(""); }} disabled={optedOut}><option value="consultation">Free consultation</option><option value="trial">Trial · ₹1 simulated only</option></select><ChevronDown /></label>
              <label>Date<input type="date" min={dateToday()} value={date} onChange={(e) => { setDate(e.target.value); setSelectedSlot(""); }} disabled={optedOut} /></label>
              <label>Fixture<select value={fixtureId} onChange={(e) => setFixtureId(e.target.value as (typeof FIXTURES)[number])} disabled={optedOut}>{FIXTURES.map((fixture) => <option key={fixture} value={fixture}>{fixture}</option>)}</select><ChevronDown /></label>
            </div>
            {availability.isLoading && <div className="ai360-loading-block"><div /><div /><div /></div>}
            {availability.isError && <div className="ai360-error" role="alert"><CircleAlert /> Availability could not be loaded. <button onClick={() => void availability.refetch()}>Retry</button></div>}
            {!availability.isLoading && !availability.isError && availability.data && <div className="ai360-slots-wrap"><p>Available slots <span>{availability.data.timezone} · {availability.data.slotMinutes} min</span></p>{availability.data.slots.length === 0 ? <div className="ai360-empty compact">No slots are available for this date. Choose another day.</div> : <div className="ai360-slot-grid">{availability.data.slots.map((slot) => <button key={slot.startAt} type="button" aria-pressed={selectedSlot === slot.startAt} onClick={() => { setSelectedSlot(slot.startAt); logEvent("slot_selected"); }} disabled={optedOut} className={selectedSlot === slot.startAt ? "selected" : ""}>{new Date(slot.startAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })}<small>{slot.availableCoaches} coach{slot.availableCoaches === 1 ? "" : "es"}</small></button>)}</div>}</div>}
            <label className="ai360-consent"><input type="checkbox" checked={consent} onChange={(e) => { setConsent(e.target.checked); if (e.target.checked) logEvent("consented"); }} disabled={optedOut} /><span>I understand this is a dry-run using a test fixture. No payment is charged and no contact data, lead or appointment will be created.</span></label>
            <div className="ai360-submit-row"><button type="button" className="ai360-primary-button" onClick={simulateBooking} disabled={!selectedSlot || !consent || optedOut || booking.isPending}>{booking.isPending ? <><LoaderCircle className="animate-spin" /> Running dry-run…</> : <>Simulate {service === "trial" ? "₹1 trial" : "free consultation"} <ArrowRight /></>}</button><span>No real booking or payment.</span></div>
            {booking.isError && <p className="ai360-inline-error" role="alert">Dry-run failed. No successful booking has been recorded. Please retry with a currently available slot.</p>}
            {booking.data && <div className="ai360-confirmation" role="status"><Check /><div><b>{booking.data.confirmed ? "Dry-run response received" : "Dry-run did not confirm"}</b><span>Fixture: {booking.data.fixtureId} · {booking.data.service} · {booking.data.payment}</span><small>Contact stored: no · Lead created: no · Appointment created: no</small></div></div>}
          </section>

          <section className="ai360-section ai360-inbound">
            <div className="ai360-section-head"><div><span className="ai360-kicker">SIMULATION ONLY</span><h2>WhatsApp inbound preview</h2></div><span className="ai360-pill warning-pill">Webhook contract pending</span></div>
            <p className="ai360-muted">The provider is configured, but this app does not yet have the inbound callback contract. Preview a local fixture only; it never calls W4U, sends a message, or retains your input.</p>
            <form className="ai360-chat-form" onSubmit={submitInbound}><label className="sr-only" htmlFor="ai360-inbound">Test inbound message simulation</label><input id="ai360-inbound" value={inboundInput} onChange={(e) => setInboundInput(e.target.value)} maxLength={1200} placeholder="Enter a non-personal test message…" disabled={optedOut || inbound.isPending} /><button type="submit" disabled={optedOut || !inboundInput.trim() || inbound.isPending}>{inbound.isPending ? "Simulating…" : "Run simulation"} <ArrowRight /></button></form>
            {inbound.isError && <p className="ai360-inline-error" role="alert">Inbound simulation unavailable. No message was sent.</p>}
            {inboundResult && <div className="ai360-inbound-reply" role="status">
              <b>{inboundResult.duplicate ? "Duplicate suppressed" : inboundResult.replyDeferred ? "Quiet-hours reply deferred" : "Simulated reply"}</b>
              {inboundResult.reply && <p>{inboundResult.reply}</p>}
              <small>
                {inboundResult.duplicate ? "No second response was generated." : inboundResult.quietHours ? "This follows the existing AI Brain quiet hours (IST)." : "Mocked response · not delivered"}
              </small>
            </div>}
          </section>

          <footer className="ai360-footer"><span><ShieldCheck /> Admin preview · fixture-only contact and booking tests</span><button type="button" onClick={optOut} disabled={optedOut}>{optedOut ? <><Check /> Opted out</> : <><X /> Opt out and stop prompts</>}</button></footer>
          {localMessage && <div className="ai360-toast" role="status">{localMessage}<button onClick={() => setLocalMessage("")} aria-label="Dismiss message"><X /></button></div>}
        </div>
      </div>
  );
  return embedded ? content : <AdminLayout title="AI 360 staging preview">{content}</AdminLayout>;
}
