import { useEffect, useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUp,
  ChartNoAxesColumnIncreasing,
  GitBranch,
  HeartHandshake,
  Headphones,
  IdCard,
  LayoutGrid,
  Loader2,
  MessageCircle,
  Mic,
  MicOff,
  PhoneCall,
  RotateCcw,
  Users,
  UsersRound,
} from "lucide-react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { aiBrainApi, type AiBrainModuleKey, type AiBrainRange, type ChatMessage, type ModuleStatus } from "@/lib/aiBrainApi";
import { ModuleView } from "./AiBrainModuleView";
import { ActionLog } from "./AiBrainAutomations";

export type BrainModule = {
  key: AiBrainModuleKey;
  no: string;
  title: string;
  subtitle: string;
  icon: ComponentType<{ className?: string }>;
  status: ModuleStatus;
  nextPhase?: string;
};

export const BRAIN_MODULES: BrainModule[] = [
  { key: "lead_generation", no: "01", title: "Lead Generation", subtitle: "Find and capture prospects", icon: Users, status: "live" },
  { key: "lead_distribution", no: "02", title: "Lead Distribution", subtitle: "Assign leads to branches", icon: GitBranch, status: "live" },
  { key: "ai_calling", no: "03", title: "AI Calling", subtitle: "Call and qualify enquiries", icon: PhoneCall, status: "live" },
  { key: "whatsapp_automation", no: "04", title: "WhatsApp Automation", subtitle: "Follow-ups and reminders", icon: MessageCircle, status: "live" },
  { key: "sales_intelligence", no: "05", title: "Sales Intelligence", subtitle: "Track conversion and targets", icon: ChartNoAxesColumnIncreasing, status: "live" },
  { key: "membership_management", no: "06", title: "Membership Management", subtitle: "Renewals and upgrades", icon: IdCard, status: "live" },
  { key: "customer_support", no: "07", title: "Customer Support", subtitle: "Resolve common queries", icon: Headphones, status: "live" },
  { key: "retention_agent", no: "08", title: "Retention Agent", subtitle: "Identify inactive members", icon: HeartHandshake, status: "live" },
  { key: "employee_performance", no: "09", title: "Employee Performance", subtitle: "Sales, targets and conversions", icon: UsersRound, status: "live" },
  { key: "md_dashboard", no: "10", title: "MD Dashboard", subtitle: "Consolidated business report", icon: LayoutGrid, status: "live" },
];

const SUGGESTIONS = [
  "Which branch is furthest behind target this month?",
  "Top 5 sales staff this month",
  "How many leads are unassigned and where?",
  "Which members expire in the next 7 days?",
  "Preview assigning all unassigned Electronic City leads",
];

// Minimal typing for the browser Web Speech API (not in TS DOM lib).
type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
};
function getSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as (new () => SpeechRecognitionLike) | null;
}

function AskPanel() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const speechSupported = typeof window !== "undefined" && getSpeechRecognition() !== null;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, pending]);
  useEffect(() => () => recognition.current?.stop(), []);

  const send = async (history: ChatMessage[]) => {
    setPending(true);
    setError(null);
    try {
      const res = await aiBrainApi.ask(history);
      setMessages([...history, { role: "assistant", content: res.reply }]);
    } catch (e) {
      setError((e as Error).message || "Iconic AI is unavailable right now.");
    } finally {
      setPending(false);
    }
  };

  const submit = (text = input) => {
    const q = text.trim();
    if (!q || pending) return;
    recognition.current?.stop();
    const history = [...messages, { role: "user" as const, content: q }].slice(-12);
    setMessages(history);
    setInput("");
    void send(history);
  };

  const toggleMic = () => {
    if (listening) {
      recognition.current?.stop();
      return;
    }
    const Ctor = getSpeechRecognition();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "en-IN";
    rec.interimResults = true;
    rec.continuous = false;
    const base = input ? `${input.trim()} ` : "";
    rec.onresult = (e) => {
      let text = "";
      for (let i = 0; i < e.results.length; i++) text += e.results[i]![0]!.transcript;
      setInput(base + text);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recognition.current = rec;
    setListening(true);
    rec.start();
  };

  return (
    <section className="rounded-3xl border border-border bg-card p-3 sm:p-4" data-testid="panel-ask-ai">
      <div className="mb-2 flex items-center justify-between px-1">
        <h3 className="text-sm font-bold text-foreground">Ask Iconic AI</h3>
        {messages.length > 0 && (
          <button type="button" onClick={() => { setMessages([]); setError(null); }} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" data-testid="button-clear-chat">
            <RotateCcw className="h-3.5 w-3.5" /> New chat
          </button>
        )}
      </div>

      {messages.length === 0 && !pending ? (
        <div className="mb-3 flex flex-wrap gap-2 px-1">
          {SUGGESTIONS.map((s) => (
            <button key={s} type="button" onClick={() => submit(s)} className="rounded-full border border-border bg-muted px-3 py-1.5 text-xs text-foreground hover:border-[#22c55e]/50 hover:text-foreground" data-testid="button-suggestion">
              {s}
            </button>
          ))}
        </div>
      ) : (
        <div className="mb-3 max-h-[420px] space-y-3 overflow-y-auto px-1" data-testid="list-chat">
          {messages.map((m, i) => (
            <div key={i} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
              <p className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed ${m.role === "user" ? "bg-[#22c55e] text-black" : "border border-border bg-muted text-foreground"}`}>
                {m.content}
              </p>
            </div>
          ))}
          {pending && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Checking live CRM data…</p>
          )}
          {error && (
            <p className="text-sm text-red-600 dark:text-red-300" data-testid="text-ask-error">
              {error}{" "}
              <button type="button" className="font-semibold underline" onClick={() => void send(messages)} data-testid="button-retry-ask">Retry</button>
            </p>
          )}
          <div ref={endRef} />
        </div>
      )}

      <form
        onSubmit={(e) => { e.preventDefault(); submit(); }}
        className="flex items-center gap-2 rounded-full border border-border bg-muted py-1.5 pl-4 pr-1.5"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={listening ? "Listening…" : "Ask about leads, sales, renewals, staff…"}
          maxLength={1000}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-foreground placeholder:text-muted-foreground focus:outline-none"
          aria-label="Ask Iconic AI"
          data-testid="input-ask-ai"
        />
        {speechSupported && (
          <button type="button" onClick={toggleMic} aria-label={listening ? "Stop dictation" : "Dictate question"}
            className={`grid h-9 w-9 place-items-center rounded-full ${listening ? "bg-red-500/20 text-red-600 dark:text-red-300" : "text-foreground/80 hover:bg-muted"}`} data-testid="button-mic">
            {listening ? <MicOff className="h-[18px] w-[18px]" /> : <Mic className="h-[18px] w-[18px]" />}
          </button>
        )}
        <button type="submit" disabled={!input.trim() || pending} aria-label="Send"
          className="grid h-9 w-9 place-items-center rounded-full bg-[#22c55e] text-black disabled:opacity-40" data-testid="button-send-ask">
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-[18px] w-[18px]" />}
        </button>
      </form>
    </section>
  );
}

export default function AiBrain() {
  const [active, setActive] = useState<AiBrainModuleKey | null>(null);
  const [range, setRange] = useState<AiBrainRange>("month");
  const [gymId, setGymId] = useState<number | null>(null);
  const branches = useQuery({ queryKey: ["ai-brain-branches"], queryFn: aiBrainApi.branches, staleTime: 5 * 60_000 });
  const module = BRAIN_MODULES.find((m) => m.key === active) ?? null;

  return (
    <AdminLayout title="Iconic AI Brain">
      <div className="-m-4 min-h-[calc(100vh-4rem)] bg-background p-4 text-foreground sm:-m-6 sm:p-6" data-testid="page-ai-brain">
        <div className="mx-auto max-w-5xl space-y-5">
          <header className="text-center">
            <span className="inline-block rounded-full bg-[#22c55e]/15 px-3 py-1 text-xs font-semibold text-green-600 dark:text-[#4ade80]">Central management</span>
            <h1 className="mt-2 text-4xl font-black tracking-tight text-[#22c55e] sm:text-5xl" data-testid="text-ai-brain-title">ICONIC AI BRAIN</h1>
            <p className="mt-1 text-sm text-foreground/80 sm:text-base">Central intelligence connected to CRM, website and app</p>
            {branches.data && !branches.data.aiAvailable && (
              <p className="mx-auto mt-3 max-w-md rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-200">
                The AI service is not configured. Live data still loads; AI insights and Ask are unavailable.
              </p>
            )}
          </header>

          {module ? (
            <ModuleView
              module={module}
              range={range}
              gymId={gymId}
              branches={branches.data?.branches ?? []}
              onRange={setRange}
              onBranch={setGymId}
              onBack={() => setActive(null)}
            />
          ) : (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3" data-testid="grid-ai-modules">
              {BRAIN_MODULES.map((m) => {
                const Icon = m.icon;
                return (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => setActive(m.key)}
                    className="group flex min-h-[132px] flex-col rounded-2xl border border-border bg-card p-3.5 text-left transition hover:border-[#22c55e]/50 hover:bg-muted sm:p-4"
                    data-testid={`card-module-${m.key}`}
                  >
                    <div className="flex items-start justify-between">
                      <Icon className="h-5 w-5 text-[#22c55e]" />
                      <span className="text-sm text-muted-foreground">{m.no}</span>
                    </div>
                    <h2 className="mt-2 text-[17px] font-bold leading-snug text-foreground sm:text-lg">{m.title}</h2>
                    <p className="mt-1 text-[13px] leading-snug text-muted-foreground">{m.subtitle}</p>
                    {m.status === "next_phase" && (
                      <span className="mt-auto pt-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-amber-600 dark:text-amber-400">Coming in next phase</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <AskPanel />
          {!module && <ActionLog title="Iconic AI action log" />}
        </div>
      </div>
    </AdminLayout>
  );
}
