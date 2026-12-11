import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Loader2, Send } from "lucide-react";
import { aiBrainApi, type ChatMessage, type ModuleData } from "@/lib/aiBrainApi";

const istDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-3.5">
      <p className="text-[12px] text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-extrabold text-foreground">{value}</p>
    </div>
  );
}

const SAMPLES = ["What are the timings of the HSR Layout branch?", "How much is a 3 month membership?", "When does my membership expire?", "I want a refund for my last payment"];

export function AiSupportPanel({ d }: { d: ModuleData }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const ask = useMutation({
    mutationFn: (next: ChatMessage[]) => aiBrainApi.supportTestChat(next, sessionId),
    onSuccess: (r, next) => { setSessionId(r.sessionId); setMessages([...next, { role: "assistant", content: r.reply }]); },
  });
  const send = (text: string) => {
    const t = text.trim();
    if (!t || ask.isPending) return;
    const next: ChatMessage[] = [...messages, { role: "user", content: t }];
    setMessages(next);
    setInput("");
    ask.mutate(next);
  };
  const escalations = (d.recentEscalations ?? []) as { ticketId: number; subject: string; status: string; at: string; questions: number }[];
  return (
    <div className="space-y-4" data-testid="panel-ai-support">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Member chats" value={d.chats ?? 0} />
        <Stat label="Questions answered" value={d.questions ?? 0} />
        <Stat label="Raised as tickets" value={d.escalated ?? 0} />
        <Stat label="Resolved without a ticket" value={d.resolvedRate == null ? "-" : `${d.resolvedRate}%`} />
      </div>
      <section className="rounded-2xl border border-border bg-card p-4">
        <h4 className="text-base font-bold text-foreground">Where members use it</h4>
        <p className="mt-0.5 text-[12.5px] text-muted-foreground">
          Signed-in members get the Iconic AI assistant on the website Support page. It answers branch, timing, plan and renewal questions from live data, looks up the member's own membership, and raises a support ticket when it cannot help. Only usage counts are kept, not the chat text.
        </p>
      </section>
      <section className="rounded-2xl border border-border bg-card p-4" data-testid="section-support-test-chat">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-base font-bold text-foreground">Try it as a member</h4>
          {messages.length > 0 && <button type="button" onClick={() => { setMessages([]); setSessionId(null); }} className="text-xs font-semibold text-muted-foreground underline">Clear</button>}
        </div>
        <p className="mt-0.5 text-[12.5px] text-muted-foreground">Test mode uses a sample membership and never creates real tickets.</p>
        <div className="mt-3 max-h-80 space-y-2 overflow-y-auto" data-testid="list-support-chat">
          {messages.length === 0 && (
            <div className="flex flex-wrap gap-2">
              {SAMPLES.map((s) => <button key={s} type="button" onClick={() => send(s)} className="rounded-full border border-border px-3 py-1 text-[12.5px] text-foreground/80 hover:bg-muted">{s}</button>)}
            </div>
          )}
          {messages.map((m, i) => (
            <div key={i} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
              <p className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-[13px] ${m.role === "user" ? "bg-[#22c55e] text-black" : "border border-border bg-background text-foreground"}`}>{m.content}</p>
            </div>
          ))}
          {ask.isPending && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Typing…</p>}
          {ask.isError && <p className="text-sm text-red-600 dark:text-red-300">{(ask.error as Error).message}</p>}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="mt-3 flex gap-2">
          <input value={input} onChange={(e) => setInput(e.target.value)} maxLength={2000} placeholder="Ask a question a member might ask"
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground" data-testid="input-support-test" />
          <button type="submit" disabled={ask.isPending || !input.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-[#22c55e] px-3 text-sm font-semibold text-black disabled:opacity-50" data-testid="button-support-test-send">
            <Send className="h-4 w-4" />
          </button>
        </form>
      </section>
      <section className="rounded-2xl border border-border bg-card p-4">
        <h4 className="text-base font-bold text-foreground">Recent tickets raised by the assistant</h4>
        {escalations.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">None yet.</p> : (
          <div className="mt-2 divide-y divide-border">
            {escalations.map((e) => (
              <div key={e.ticketId} className="flex items-center justify-between py-2 text-sm">
                <span className="text-foreground">#{e.ticketId} {e.subject}</span>
                <span className="text-[12px] text-muted-foreground">{e.status} · {istDateTime(e.at)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
