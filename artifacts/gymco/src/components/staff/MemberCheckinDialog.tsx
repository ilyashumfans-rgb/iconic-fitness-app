import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { staffApi, type MemberCheckin, type MemberCheckinMatch } from "@/lib/staffApi";

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
const maskMobile = (m: string) => `${m.slice(0, 2)}•••••${m.slice(-3)}`;

/** Front-desk member check-in: search the branch member list, tap Check in. One per member per day. */
export function MemberCheckinDialog({ open, onOpenChange, onChanged }: { open: boolean; onOpenChange: (open: boolean) => void; onChanged?: (count: number) => void }) {
  const [q, setQ] = useState("");
  const [matches, setMatches] = useState<MemberCheckinMatch[]>([]);
  const [searching, setSearching] = useState(false);
  const [today, setToday] = useState<MemberCheckin[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const loadToday = () => staffApi.memberCheckins.today().then((rows) => { setToday(rows); onChanged?.(rows.length); }).catch(() => setToday([]));
  useEffect(() => { if (open) { setMsg(null); void loadToday(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (q.trim().length < 2) { setMatches([]); return; }
    let live = true;
    setSearching(true);
    const t = setTimeout(() => {
      staffApi.memberCheckins.search(q.trim())
        .then((rows) => { if (live) setMatches(rows); })
        .catch(() => { if (live) setMatches([]); })
        .finally(() => { if (live) setSearching(false); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q]);

  const checkIn = async (m: MemberCheckinMatch) => {
    setBusy(m.mobile); setMsg(null);
    try {
      const row = await staffApi.memberCheckins.create(m.mobile);
      setMatches((rows) => rows.map((r) => r.mobile === m.mobile ? { ...r, checkedInAt: row.checkedInAt } : r));
      setMsg({ ok: true, text: `${m.name} checked in at ${time(row.checkedInAt)}.` });
      void loadToday();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not check in." });
    } finally { setBusy(null); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" data-testid="dialog-member-checkin">
        <DialogHeader>
          <DialogTitle>Check in member</DialogTitle>
          <DialogDescription>Search your branch members by name or mobile number.</DialogDescription>
        </DialogHeader>
        <label className="relative block">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9ca3af]" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or mobile" aria-label="Search member"
            data-testid="input-checkin-search"
            className="h-10 w-full rounded-lg border border-[#e5e7eb] pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-orange-300" />
        </label>
        {msg && <p role="status" className={`rounded-md px-3 py-2 text-[13px] ${msg.ok ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`} data-testid="text-checkin-status">{msg.text}</p>}
        <div className="max-h-64 overflow-y-auto">
          {searching ? <p className="flex items-center gap-2 px-1 py-3 text-[13px] text-[#6b7280]"><Loader2 className="h-4 w-4 animate-spin" />Searching…</p>
            : q.trim().length >= 2 && matches.length === 0 ? <p className="px-1 py-3 text-[13px] text-[#6b7280]">No branch member matches “{q.trim()}”.</p>
            : matches.map((m) => (
              <div key={m.mobile} className="flex items-center gap-3 border-b border-[#f1f1f2] px-1 py-2.5 last:border-0" data-testid={`row-checkin-${m.mobile}`}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-semibold text-[#1f2937]">{m.name}</p>
                  <p className="text-[12px] text-[#6b7280]">{maskMobile(m.mobile)}</p>
                </div>
                {m.checkedInAt ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-1 text-[12px] font-semibold text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" />In at {time(m.checkedInAt)}</span>
                ) : (
                  <button type="button" disabled={busy !== null} onClick={() => void checkIn(m)} data-testid={`button-checkin-${m.mobile}`}
                    className="inline-flex items-center gap-1 rounded-md bg-[#ff6933] px-3 py-1.5 text-[12px] font-bold text-white hover:bg-[#e85a28] disabled:opacity-50">
                    {busy === m.mobile && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Check in
                  </button>
                )}
              </div>
            ))}
        </div>
        <div className="border-t border-[#f1f1f2] pt-3">
          <p className="mb-1 text-[12px] font-bold uppercase tracking-wide text-[#9ca3af]">Today's check-ins {today ? `(${today.length})` : ""}</p>
          {!today ? <Loader2 className="h-4 w-4 animate-spin text-[#ff6933]" /> : today.length === 0
            ? <p className="text-[13px] text-[#6b7280]">No members checked in yet today.</p>
            : <ul className="max-h-40 space-y-1 overflow-y-auto text-[13px]" data-testid="list-today-checkins">
                {today.map((c) => <li key={c.id} className="flex justify-between gap-2"><span className="truncate text-[#1f2937]">{c.memberName}</span><span className="shrink-0 text-[#6b7280]">{time(c.checkedInAt)}{c.checkedInBy ? ` · ${c.checkedInBy}` : ""}</span></li>)}
              </ul>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
