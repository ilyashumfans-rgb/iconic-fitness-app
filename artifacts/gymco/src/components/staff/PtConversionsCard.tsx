import { useEffect, useState } from "react";
import { CheckCircle2, Dumbbell, FileText, Loader2, LogIn, X } from "lucide-react";
import { StaffCard } from "@/components/staff/StaffLayout";
import { staffApi } from "@/lib/staffApi";
import { buildInvoiceHtml } from "@/lib/invoiceHtml";
import { PT_CONVERSION_STATUS, ptConversionApi, type PtConversion } from "@/components/partner/PtConversionPanel";
import { errorText, istToday } from "@/components/partner/memberServicesShared";

const PAYMENT_MODES = [
  { value: "upi", label: "UPI" },
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank transfer" },
] as const;
const field = "w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm";

function openInvoice(r: PtConversion) {
  const html = buildInvoiceHtml({
    billId: `PT-${r.id}`,
    planName: r.ptPackageName ?? "Personal training",
    serviceName: `Personal training · ${r.ptStaffName ?? ""} · ${r.ptSessions ?? 0} sessions · paid by ${r.paymentMode.replace("_", " ")}`,
    branchName: r.gymName ?? "",
    status: "Paid",
    invoiceDate: r.completedAt ? new Date(r.completedAt).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : null,
    startDate: r.ptStartDate,
    expiryDate: r.ptEndDate,
    amountInr: r.ptAmountInr,
    discountInr: null,
    memberName: r.memberName,
    memberMobile: r.mobile,
  });
  const win = window.open("", "_blank");
  if (!win) return;
  win.document.write(html);
  win.document.close();
}

/** Trainer side of "Converted to PT": accept → bill (invoice + payment) → daily check-in. */
export function PtConversionsCard({ onChanged }: { onChanged: () => void }) {
  const [rows, setRows] = useState<PtConversion[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [billing, setBilling] = useState<PtConversion | null>(null);
  const [declining, setDeclining] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [form, setForm] = useState({ packageName: "", durationDays: "30", sessions: "12", amountInr: "", paymentMode: "upi", startDate: istToday(), notes: "" });

  const load = () => ptConversionApi.mine().then((r) => setRows(r.rows)).catch((e) => setError(errorText(e, "Could not load PT conversions.")));
  useEffect(() => { void load(); }, []);

  const run = async (id: number, fn: () => Promise<{ rows: PtConversion[] }>, success: string) => {
    setBusy(id); setError(""); setOk("");
    try { setRows((await fn()).rows); setOk(success); onChanged(); return true; }
    catch (e) { setError(errorText(e, "Could not update the PT conversion.")); return false; }
    finally { setBusy(null); }
  };

  const startBilling = (r: PtConversion) => {
    setBilling(r);
    setForm({ packageName: "", durationDays: "30", sessions: "12", amountInr: "", paymentMode: "upi", startDate: istToday(), notes: "" });
  };
  const submitBill = async () => {
    if (!billing) return;
    const body = {
      packageName: form.packageName.trim(), durationDays: Number(form.durationDays), sessions: Number(form.sessions),
      amountInr: Math.round(Number(form.amountInr)), paymentMode: form.paymentMode, startDate: form.startDate,
      ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
    };
    if (await run(billing.id, () => ptConversionApi.complete(billing.id, body), `${billing.memberName} is now your PT client. Invoice is ready.`)) setBilling(null);
  };
  const checkIn = (r: PtConversion) => run(r.id, async () => {
    await staffApi.pt.markAttendance(r.ptMembershipId!);
    return ptConversionApi.mine();
  }, `${r.memberName} checked in for today.`);

  const visible = (rows ?? []).filter((r) => r.status !== "cancelled");
  if (rows && visible.length === 0 && !error) return null;

  return (
    <StaffCard className="space-y-3 p-4" data-testid="card-pt-conversions">
      <div className="flex items-center gap-2">
        <Dumbbell className="h-4 w-4 text-emerald-600" />
        <h2 className="text-sm font-bold text-slate-900">PT conversions from the branch desk</h2>
        <span className="ml-auto text-xs text-slate-500">{visible.filter((r) => r.status === "assigned").length} waiting</span>
      </div>
      {!rows && !error && <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>}
      <ul className="space-y-2">
        {visible.map((r) => (
          <li key={r.id} className="rounded-lg border border-slate-200 p-3" data-testid={`pt-conversion-row-${r.id}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-900">{r.memberName}</span>
              <span className="text-xs text-slate-500">{r.mobile}{r.packageName ? ` · ${r.packageName}` : ""}</span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${PT_CONVERSION_STATUS[r.status].cls}`}>{PT_CONVERSION_STATUS[r.status].label}</span>
            </div>
            {r.notes && <p className="mt-1 text-xs text-slate-600">Desk note: {r.notes}</p>}
            {r.status === "completed" && (
              <p className="mt-1 text-xs text-slate-600">{r.ptPackageName} · ₹{(r.ptAmountInr ?? 0).toLocaleString("en-IN")} · {r.ptStartDate} → {r.ptEndDate} · {r.checkIns}/{r.ptSessions} check-ins</p>
            )}
            <div className="mt-2 flex flex-wrap gap-2">
              {r.status === "assigned" && declining !== r.id && (
                <>
                  <button type="button" disabled={busy !== null} onClick={() => void run(r.id, () => ptConversionApi.accept(r.id), `Accepted ${r.memberName}. Now create the invoice and record payment.`)}
                    className="inline-flex items-center gap-1 rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50" data-testid={`button-accept-pt-conversion-${r.id}`}>
                    <CheckCircle2 className="h-3.5 w-3.5" />Accept
                  </button>
                  <button type="button" disabled={busy !== null} onClick={() => { setDeclining(r.id); setReason(""); }}
                    className="inline-flex items-center gap-1 rounded border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700 disabled:opacity-50" data-testid={`button-decline-pt-conversion-${r.id}`}>
                    <X className="h-3.5 w-3.5" />Decline
                  </button>
                </>
              )}
              {declining === r.id && (
                <div className="flex w-full flex-wrap gap-2">
                  <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" maxLength={500} className={`${field} flex-1`} data-testid="input-decline-reason" />
                  <button type="button" disabled={busy !== null} onClick={() => void run(r.id, () => ptConversionApi.decline(r.id, reason), "Declined. The desk has been notified.").then((done) => { if (done) setDeclining(null); })}
                    className="rounded bg-red-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Confirm decline</button>
                  <button type="button" onClick={() => setDeclining(null)} className="text-xs text-slate-500 underline">Back</button>
                </div>
              )}
              {r.status === "accepted" && billing?.id !== r.id && (
                <button type="button" disabled={busy !== null} onClick={() => startBilling(r)}
                  className="inline-flex items-center gap-1 rounded bg-[#ff6933] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50" data-testid={`button-bill-pt-conversion-${r.id}`}>
                  <FileText className="h-3.5 w-3.5" />Create invoice &amp; payment
                </button>
              )}
              {r.status === "completed" && r.ptMembershipId && (
                <>
                  <button type="button" disabled={busy !== null || r.checkedInToday || (r.ptEndDate !== null && istToday() > r.ptEndDate)} onClick={() => void checkIn(r)}
                    className="inline-flex items-center gap-1 rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50" data-testid={`button-checkin-pt-conversion-${r.id}`}>
                    <LogIn className="h-3.5 w-3.5" />{r.checkedInToday ? "Checked in today" : r.ptEndDate !== null && istToday() > r.ptEndDate ? "Package expired" : "Check in"}
                  </button>
                  <button type="button" onClick={() => openInvoice(r)}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700" data-testid={`button-invoice-pt-conversion-${r.id}`}>
                    <FileText className="h-3.5 w-3.5" />View invoice
                  </button>
                </>
              )}
            </div>
            {billing?.id === r.id && (
              <div className="mt-3 grid gap-2 rounded border border-orange-200 bg-orange-50/50 p-3 sm:grid-cols-2" data-testid={`form-bill-pt-conversion-${r.id}`}>
                <label className="text-xs font-semibold text-slate-600 sm:col-span-2">PT package
                  <input value={form.packageName} onChange={(e) => setForm({ ...form, packageName: e.target.value })} maxLength={200} placeholder="e.g. PT 12 sessions" className={field} data-testid="input-pt-package" />
                </label>
                <label className="text-xs font-semibold text-slate-600">Sessions
                  <input type="number" min={1} value={form.sessions} onChange={(e) => setForm({ ...form, sessions: e.target.value })} className={field} data-testid="input-pt-sessions" />
                </label>
                <label className="text-xs font-semibold text-slate-600">Duration (days)
                  <input type="number" min={1} value={form.durationDays} onChange={(e) => setForm({ ...form, durationDays: e.target.value })} className={field} data-testid="input-pt-duration" />
                </label>
                <label className="text-xs font-semibold text-slate-600">Amount paid (₹)
                  <input type="number" min={1} value={form.amountInr} onChange={(e) => setForm({ ...form, amountInr: e.target.value })} className={field} data-testid="input-pt-amount" />
                </label>
                <label className="text-xs font-semibold text-slate-600">Payment mode
                  <select value={form.paymentMode} onChange={(e) => setForm({ ...form, paymentMode: e.target.value })} className={field} data-testid="select-pt-payment-mode">
                    {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-600">Start date
                  <input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} className={field} data-testid="input-pt-start" />
                </label>
                <label className="text-xs font-semibold text-slate-600">Notes (optional)
                  <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} maxLength={1000} className={field} />
                </label>
                <div className="flex gap-2 sm:col-span-2">
                  <button type="button" disabled={busy !== null} onClick={() => void submitBill()}
                    className="rounded bg-[#ff6933] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" data-testid="button-complete-pt-conversion">
                    {busy === r.id ? "Saving…" : "Record payment & complete"}
                  </button>
                  <button type="button" onClick={() => setBilling(null)} className="text-xs text-slate-500 underline">Cancel</button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      {ok && <p role="status" className="text-xs text-emerald-700">{ok}</p>}
    </StaffCard>
  );
}
