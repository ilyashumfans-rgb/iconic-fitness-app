import { useEffect, useMemo, useState } from "react";
import { Calculator, Loader2, Save } from "lucide-react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { request } from "@/lib/adminApi";
import { IncentiveStructureCard } from "@/components/incentives/IncentiveStructureCard";
import { IncentiveBreakdownTable } from "@/components/incentives/IncentiveBreakdownTable";
import { DEFAULT_INCENTIVE_STRUCTURE, SLAB_LABEL, calculateSlabIncentive, inr, pct, type IncentiveStructure } from "@/lib/incentiveSlabs";

type Saved = IncentiveStructure & { updatedAt: string | null; updatedBy: string };
const FIELDS: { key: keyof IncentiveStructure; label: string }[] = [
  { key: "upTo70Pct", label: "Up to 70% achievement" },
  { key: "below100Pct", label: "Above 70% to 99.99%" },
  { key: "at100Pct", label: "100% achievement (on target)" },
  { key: "excessPct", label: "Above 100% (on excess only)" },
  { key: "gstPct", label: "GST rate" },
];
const card = "rounded-2xl border border-[#eceef2] bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.05)]";
const h2 = "mb-3 text-[16px] font-bold text-[#111827]";
const input = "h-10 w-full rounded-lg border border-[#d9dde3] bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-orange-300";

function Table({ rows }: { rows: [string, string, boolean?][] }) {
  return (
    <table className="w-full text-left text-sm">
      <tbody>{rows.map(([a, b, strong]) => (
        <tr key={a} className={`border-b border-[#f1f2f4] last:border-0 ${strong ? "bg-[#fff3ea] font-bold" : ""}`}>
          <td className="px-3 py-2 text-[#374151]">{a}</td><td className="px-3 py-2 text-right tabular-nums text-[#111827]">{b}</td>
        </tr>))}
      </tbody>
    </table>
  );
}

export default function IncentivesLab() {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [draft, setDraft] = useState<Record<keyof IncentiveStructure, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [calc, setCalc] = useState({ target: "1000000", sales: "1200000", gst: "5" });

  useEffect(() => {
    request<Saved>("/admin/incentive-structure").then((s) => {
      setSaved(s);
      setDraft(Object.fromEntries(FIELDS.map((f) => [f.key, String(s[f.key])])) as Record<keyof IncentiveStructure, string>);
      setCalc((c) => ({ ...c, gst: String(s.gstPct) }));
    }).catch((e: Error) => setMsg({ ok: false, text: e.message }));
  }, []);

  const structure: IncentiveStructure = saved ?? DEFAULT_INCENTIVE_STRUCTURE;
  const example = calculateSlabIncentive(1000000, 1200000, structure)!;
  const calcResult = useMemo(() => {
    const gst = Number(calc.gst);
    if (!Number.isFinite(gst) || gst < 0) return null;
    return calculateSlabIncentive(Number(calc.target) || null, Number(calc.sales) || 0, { ...structure, gstPct: gst });
  }, [calc, structure]);

  const save = async () => {
    if (!draft) return;
    const body = Object.fromEntries(FIELDS.map((f) => [f.key, Number(draft[f.key])]));
    if (Object.values(body).some((v) => !Number.isFinite(v) || v < 0)) { setMsg({ ok: false, text: "Enter valid percentages." }); return; }
    setBusy(true); setMsg(null);
    try {
      const s = await request<Saved>("/admin/incentive-structure", { method: "PUT", body: JSON.stringify(body) });
      setSaved(s);
      setMsg({ ok: true, text: "Saved. Staff dashboards now use these rates." });
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not save." }); }
    finally { setBusy(false); }
  };

  return (
    <AdminLayout title="Incentives Lab">
      <div className="space-y-5">
        <div className={card}>
          <h1 className="text-[20px] font-bold tracking-tight text-[#111827]">ICONIC FITNESS – SALES INCENTIVE CALCULATION</h1>
          <p className="mt-1 text-sm text-[#6b7280]">These rates drive the Sales Target &amp; Incentive card on every Sales staff dashboard. Branch partners see the same structure for reference.</p>
        </div>

        <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
          <section className={card}>
            <h2 className={h2}>1. Incentive slabs</h2>
            {draft ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {FIELDS.map((f) => (
                  <label key={f.key} className="text-xs font-semibold text-[#4b5563]">{f.label} (%)
                    <input className={`${input} mt-1`} type="number" step="0.01" min="0" value={draft[f.key]} data-testid={`input-incentive-${f.key}`}
                      onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} />
                  </label>
                ))}
              </div>
            ) : <Loader2 className="h-5 w-5 animate-spin text-orange-500" />}
            <p className="mt-3 rounded-lg bg-[#fff7ed] px-3 py-2 text-xs text-[#9a3412]"><strong>Important:</strong> once 100% is achieved, the additional {pct(structure.excessPct)} applies only to the sales above the target, not the entire sales amount.</p>
            <div className="mt-3 flex items-center gap-3">
              <button type="button" disabled={busy || !draft} onClick={() => void save()} data-testid="button-save-incentive-structure"
                className="inline-flex items-center gap-2 rounded-lg bg-[#f97316] px-4 py-2 text-sm font-semibold text-white hover:bg-[#ea580c] disabled:opacity-50">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Save rates
              </button>
              {msg && <span role="status" className={`text-xs ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{msg.text}</span>}
              {saved?.updatedAt && !msg && <span className="text-xs text-[#9ca3af]">Last saved {new Date(saved.updatedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</span>}
            </div>
          </section>
          <IncentiveStructureCard structure={structure} />
        </div>

        <section className={card}>
          <h2 className={h2}>2. Example: ₹10 lakh target, ₹12 lakh achieved</h2>
          <p className="mb-3 text-xs text-[#6b7280]">Assuming both figures include {pct(structure.gstPct)} GST.</p>
          <div className="grid gap-4 md:grid-cols-3">
            <div><p className="mb-1 text-xs font-bold uppercase tracking-wide text-[#9ca3af]">Step 1 – Sales collection</p>
              <Table rows={[["Target", inr(example.targetInr)], ["Actual achievement", inr(example.salesInr)], ["Excess achievement", inr(example.salesInr - example.targetInr)]]} /></div>
            <div><p className="mb-1 text-xs font-bold uppercase tracking-wide text-[#9ca3af]">Step 2 – Deduct GST</p>
              <Table rows={[["Target excluding GST", inr(example.basicTargetInr)], ["Achievement excluding GST", inr(example.basicSalesInr)], ["Excess excluding GST", inr(example.basicExcessInr)]]} /></div>
            <div><p className="mb-1 text-xs font-bold uppercase tracking-wide text-[#9ca3af]">Step 3 – Calculate incentives</p>
              <Table rows={[[`${pct(example.slabRatePct)} on target ${inr(example.basicTargetInr)}`, inr(example.targetIncentiveInr)], [`${pct(structure.excessPct)} on excess ${inr(example.basicExcessInr)}`, inr(example.excessIncentiveInr)], ["Total incentive", inr(example.totalIncentiveInr), true]]} /></div>
          </div>
          <div className="mt-4 rounded-xl bg-[#111827] px-5 py-4 text-white">
            <p className="text-xs font-semibold tracking-[.14em] text-[#fdba74]">FINAL INCENTIVE PAYABLE</p>
            <p className="text-[28px] font-bold !text-[#4ade80]">{inr(example.totalIncentiveInr)}</p>
            <p className="text-xs text-[#d1d5db]">Before applicable employee payroll deductions, if any.</p>
          </div>
        </section>

        <section className={card}>
          <h2 className={`${h2} flex items-center gap-2`}><Calculator className="h-5 w-5 text-[#f97316]" />3. CRM automatic incentive calculator</h2>
          <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
            <div className="space-y-3">
              <p className="text-xs font-semibold text-[#6b7280]">Enter monthly performance</p>
              <label className="block text-xs font-semibold text-[#4b5563]">Monthly target (₹)<input className={`${input} mt-1`} type="number" min="0" value={calc.target} onChange={(e) => setCalc({ ...calc, target: e.target.value })} data-testid="calc-target" /></label>
              <label className="block text-xs font-semibold text-[#4b5563]">Actual sales achieved (₹)<input className={`${input} mt-1`} type="number" min="0" value={calc.sales} onChange={(e) => setCalc({ ...calc, sales: e.target.value })} data-testid="calc-sales" /></label>
              <label className="block text-xs font-semibold text-[#4b5563]">GST rate (%)<input className={`${input} mt-1`} type="number" min="0" step="0.01" value={calc.gst} onChange={(e) => setCalc({ ...calc, gst: e.target.value })} data-testid="calc-gst" /></label>
            </div>
            {calcResult ? (
              <div>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                  {[["Target achievement", pct(calcResult.achievementPct)], ["Sales excluding GST", inr(calcResult.basicSalesInr)], ["Applicable slab", `${SLAB_LABEL[calcResult.slab]}`],
                    ["Incentive rate on target", pct(calcResult.slabRatePct)], ["Target incentive", inr(calcResult.targetIncentiveInr)], ["Excess sales incentive", inr(calcResult.excessIncentiveInr)]].map(([l, v]) => (
                    <div key={l} className="rounded-xl border border-[#eceef2] bg-[#f8f9fb] px-3 py-2"><p className="text-xs text-[#6b7280]">{l}</p><p className="text-[17px] font-bold text-[#111827]">{v}</p></div>
                  ))}
                </div>
                <div className="mt-3 rounded-xl bg-[#f97316] px-5 py-3 text-white" data-testid="calc-total">
                  <p className="text-xs font-semibold tracking-[.14em]">TOTAL INCENTIVE</p><p className="text-[26px] font-bold">{inr(calcResult.totalIncentiveInr)}</p>
                </div>
              </div>
            ) : <p className="text-sm text-[#6b7280]">Enter a monthly target above zero.</p>}
          </div>
        </section>

        <div className="grid gap-5 lg:grid-cols-2">
          <section className={card}>
            <h2 className={h2}>4. Important accounting clarification</h2>
            <p className="text-sm text-[#374151]">The calculation uses the GST-exclusive amount:</p>
            <p className="my-2 rounded-lg bg-[#f8f9fb] px-3 py-2 font-mono text-sm">Basic sales amount = GST-inclusive amount ÷ {(1 + structure.gstPct / 100).toFixed(2)}</p>
            <p className="text-sm text-[#374151]">This is different from simply deducting {pct(structure.gstPct)} of the gross amount. Finance should confirm the actual GST rate and invoice treatment.</p>
          </section>
          <section className={card}>
            <h2 className={h2}>5. Employee dashboard shows</h2>
            <ol className="list-decimal space-y-0.5 pl-5 text-sm text-[#374151]">
              {["Monthly target", "Actual collected sales", "GST deduction", "Basic sales excluding GST", "Target achievement percentage", "Applicable incentive slab", "Incentive on target", "Incentive on excess sales", "Total incentive earned", "Refunds, cancellations and payment reversals adjusted before final payout"].map((t) => <li key={t}>{t}</li>)}
            </ol>
          </section>
        </div>
      </div>
    </AdminLayout>
  );
}
