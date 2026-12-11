import { useEffect, useState } from "react";
import { request as staffRequest } from "@/lib/staffApi";
import { errorText } from "./memberServicesShared";

export type PtConversion = {
  id: number;
  gymId: number;
  gymName: string | null;
  source: string;
  sourceId: number;
  memberName: string;
  mobile: string;
  packageName: string;
  ptStaffId: number;
  ptStaffName: string | null;
  status: "assigned" | "accepted" | "completed" | "declined" | "cancelled";
  notes: string;
  declineReason: string;
  paymentMode: string;
  ptMembershipId: number | null;
  createdAt: string;
  acceptedAt: string | null;
  completedAt: string | null;
  declinedAt: string | null;
  ptPackageName: string | null;
  ptAmountInr: number | null;
  ptStartDate: string | null;
  ptEndDate: string | null;
  ptSessions: number | null;
  checkIns: number;
  checkedInToday: boolean;
};

export const PT_CONVERSION_STATUS: Record<PtConversion["status"], { label: string; cls: string }> = {
  assigned: { label: "Waiting for PT to accept", cls: "bg-amber-100 text-amber-800" },
  accepted: { label: "Accepted · awaiting invoice & payment", cls: "bg-sky-100 text-sky-800" },
  completed: { label: "Completed · PT client", cls: "bg-emerald-100 text-emerald-800" },
  declined: { label: "Declined by PT", cls: "bg-red-100 text-red-700" },
  cancelled: { label: "Cancelled", cls: "bg-zinc-100 text-zinc-600" },
};

export const ptConversionApi = {
  branch: () => staffRequest<{ rows: PtConversion[] }>("/staff/new-joiners/pt-conversions"),
  create: (body: { source: string; sourceId: number; ptStaffId: number; notes?: string }) =>
    staffRequest<{ rows: PtConversion[] }>("/staff/new-joiners/pt-conversions", { method: "POST", body: JSON.stringify(body) }),
  cancel: (id: number) => staffRequest<{ rows: PtConversion[] }>(`/staff/new-joiners/pt-conversions/${id}/cancel`, { method: "POST" }),
  mine: () => staffRequest<{ rows: PtConversion[] }>("/staff/pt/conversions"),
  accept: (id: number) => staffRequest<{ rows: PtConversion[] }>(`/staff/pt/conversions/${id}/accept`, { method: "POST" }),
  decline: (id: number, reason: string) =>
    staffRequest<{ rows: PtConversion[] }>(`/staff/pt/conversions/${id}/decline`, { method: "POST", body: JSON.stringify({ reason }) }),
  complete: (id: number, body: Record<string, unknown>) =>
    staffRequest<{ rows: PtConversion[] }>(`/staff/pt/conversions/${id}/complete`, { method: "POST", body: JSON.stringify(body) }),
};

/** Desk side of "Converted to PT": pick a PT trainer and send the member; shows the handoff status. */
export function PtConversionPanel({ member, trainers }: {
  member: { source: string; sourceId: number; memberName: string };
  trainers: { id: number; name: string; category: string }[];
}) {
  const [rows, setRows] = useState<PtConversion[] | null>(null);
  const [ptStaffId, setPtStaffId] = useState<number | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");

  useEffect(() => {
    let live = true;
    ptConversionApi.branch().then((r) => { if (live) setRows(r.rows); }).catch((e) => { if (live) setError(errorText(e, "Could not load PT conversions.")); });
    return () => { live = false; };
  }, [member.source, member.sourceId]);

  const mine = (rows ?? []).filter((r) => r.source === member.source && r.sourceId === member.sourceId);
  const open = mine.find((r) => r.status === "assigned" || r.status === "accepted");

  const send = async () => {
    if (!ptStaffId) { setError("Select a PT trainer."); return; }
    setBusy(true); setError(""); setOk("");
    try {
      const r = await ptConversionApi.create({ source: member.source, sourceId: member.sourceId, ptStaffId, ...(notes.trim() ? { notes: notes.trim() } : {}) });
      setRows(r.rows); setPtStaffId(null); setNotes("");
      setOk("Sent to the PT trainer. They will accept it, then bill the PT package.");
    } catch (e) { setError(errorText(e, "Could not convert to PT.")); }
    finally { setBusy(false); }
  };
  const cancel = async (id: number) => {
    setBusy(true); setError(""); setOk("");
    try { setRows((await ptConversionApi.cancel(id)).rows); setOk("PT conversion cancelled. You can assign another trainer."); }
    catch (e) { setError(errorText(e, "Could not cancel.")); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3" data-testid="panel-pt-conversion">
      <p className="text-sm font-semibold text-emerald-900">Convert {member.memberName} to PT</p>
      {mine.length > 0 && (
        <ul className="space-y-1.5">
          {mine.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2 rounded border border-zinc-200 bg-white px-3 py-2 text-xs" data-testid={`pt-conversion-${r.id}`}>
              <span className="font-semibold text-zinc-800">{r.ptStaffName ?? "PT trainer"}</span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${PT_CONVERSION_STATUS[r.status].cls}`}>{PT_CONVERSION_STATUS[r.status].label}</span>
              {r.status === "completed" && r.ptPackageName && <span className="text-zinc-600">{r.ptPackageName} · ₹{(r.ptAmountInr ?? 0).toLocaleString("en-IN")} · {r.checkIns} check-in{r.checkIns === 1 ? "" : "s"}</span>}
              {r.status === "declined" && r.declineReason && <span className="text-red-700">“{r.declineReason}”</span>}
              {(r.status === "assigned" || r.status === "accepted") && (
                <button type="button" disabled={busy} onClick={() => void cancel(r.id)} className="ml-auto text-[11px] font-semibold text-red-700 underline disabled:opacity-50" data-testid={`button-cancel-pt-conversion-${r.id}`}>Cancel</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!open && (
        <>
          <p className="text-xs font-semibold text-zinc-600">1. Select PT trainer</p>
          {trainers.length === 0 ? (
            <p className="rounded bg-amber-50 p-2 text-xs text-amber-800">No active PT trainer in this branch. Add one in Staff with the PT or GT/PT category.</p>
          ) : (
            <div className="grid gap-1.5 sm:grid-cols-2">
              {trainers.map((t) => (
                <button key={t.id} type="button" onClick={() => setPtStaffId(t.id)} data-testid={`pt-conversion-trainer-${t.id}`}
                  className={`flex items-center gap-2 rounded border px-3 py-2 text-left text-sm ${ptStaffId === t.id ? "border-emerald-600 bg-emerald-50" : "border-zinc-200 bg-white hover:border-emerald-300"}`}>
                  <span className="grid h-7 w-7 place-items-center rounded-full bg-zinc-100 text-xs font-bold text-zinc-600">{t.name.slice(0, 1).toUpperCase()}</span>
                  <span className="flex-1 truncate">{t.name}</span>
                  {t.category === "self_experts" && <span className="text-[10px] text-zinc-500">GT/PT</span>}
                </button>
              ))}
            </div>
          )}
          <label className="block text-xs font-semibold text-zinc-600">2. Note for the trainer (optional)
            <textarea rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)}
              className="mt-1 w-full rounded border border-zinc-300 bg-white px-2 py-1.5 text-sm font-normal" data-testid="input-pt-conversion-notes" />
          </label>
          <button type="button" onClick={() => void send()} disabled={busy || trainers.length === 0} data-testid="button-send-pt-conversion"
            className="rounded bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
            {busy ? "Sending…" : "Send to PT trainer"}
          </button>
        </>
      )}
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      {ok && <p role="status" className="text-xs text-emerald-700">{ok}</p>}
    </div>
  );
}
