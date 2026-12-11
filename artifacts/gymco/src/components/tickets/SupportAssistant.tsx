import { useState } from "react";
import { Bot, Loader2, Send } from "lucide-react";

type Msg = { role: "user" | "assistant"; content: string };
type Reply = { reply: string; sessionId: string; ticketId: number | null };

async function ask(messages: Msg[], sessionId: string | null): Promise<Reply> {
  const res = await fetch("/api/support/ai/chat", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages, sessionId }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error ?? `Request failed (${res.status})`);
  return j as Reply;
}

const SAMPLES = ["When does my membership expire?", "What are my branch timings?", "How do I renew?"];

/** Iconic AI support chat for signed-in members. Raises a ticket when it cannot help. */
export function SupportAssistant({ onTicket }: { onTicket: (id: number) => void }) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ticketId, setTicketId] = useState<number | null>(null);

  const send = async (text: string) => {
    const t = text.trim();
    if (!t || busy) return;
    const next: Msg[] = [...messages, { role: "user", content: t }];
    setMessages(next);
    setInput("");
    setErr(null);
    setBusy(true);
    try {
      const r = await ask(next.slice(-16), sessionId);
      setSessionId(r.sessionId);
      setMessages([...next, { role: "assistant", content: r.reply }]);
      if (r.ticketId) { setTicketId(r.ticketId); onTicket(r.ticketId); }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-6 rounded-2xl border border-lime-100 bg-white p-5 shadow-sm" data-testid="section-support-assistant">
      <div className="flex items-center gap-2.5">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-lime-100 text-lime-600"><Bot className="h-4 w-4" /></span>
        <div>
          <h2 className="text-base font-semibold text-slate-900">Ask Iconic AI</h2>
          <p className="text-xs text-slate-500">Instant answers about branches, timings, plans and your renewal. It can raise a ticket for you.</p>
        </div>
      </div>
      <div className="mt-4 max-h-80 space-y-2 overflow-y-auto" data-testid="list-support-assistant">
        {messages.length === 0 && (
          <div className="flex flex-wrap gap-2">
            {SAMPLES.map((s) => (
              <button key={s} type="button" onClick={() => void send(s)} className="rounded-full border border-slate-200 px-3 py-1 text-xs text-slate-600 hover:border-lime-300">{s}</button>
            ))}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <p className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm ${m.role === "user" ? "bg-lime-500 text-white" : "bg-slate-100 text-slate-800"}`}>{m.content}</p>
          </div>
        ))}
        {busy && <p className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Typing…</p>}
        {err && <p className="text-sm text-red-600">{err}</p>}
        {ticketId && <p className="text-xs font-medium text-lime-700">Ticket #{ticketId} raised. You can follow it below.</p>}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void send(input); }} className="mt-3 flex gap-2">
        <input value={input} onChange={(e) => setInput(e.target.value)} maxLength={2000} placeholder="Type your question"
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-lime-400 focus:outline-none" data-testid="input-support-assistant" />
        <button type="submit" disabled={busy || !input.trim()} aria-label="Send"
          className="inline-flex items-center rounded-xl bg-lime-500 px-3 text-white disabled:opacity-50" data-testid="button-support-assistant-send">
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
