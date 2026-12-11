import { useEffect, useRef, useState, type FormEvent } from "react";
import { ClipboardList, Loader2 } from "lucide-react";
import { StaffCard } from "@/components/staff/StaffLayout";
import { request } from "@/lib/staffApi";

type Details = Record<string, string>;
type AssessmentRow = {
  id: number;
  memberName: string;
  mobile: string;
  packageName: string;
  assessedOn: string;
  staffName: string;
  details: Record<string, string | number | null>;
  createdAt: string;
};

const NUMERIC = new Set([
  "age", "heightCm", "weightKg", "bodyFatPct", "muscleMassKg", "visceralFat", "bmrKcal", "bodyWaterPct", "restingHr",
  "chestCm", "waistCm", "hipCm", "armCm", "thighCm", "pushUps", "squats", "plankSec", "flexibilityCm",
]);

const SECTIONS: { title: string; fields: [key: string, label: string][] }[] = [
  { title: "Body composition (BCA)", fields: [
    ["age", "Age"], ["heightCm", "Height (cm)"], ["weightKg", "Weight (kg)"], ["bodyFatPct", "Body fat (%)"],
    ["muscleMassKg", "Muscle mass (kg)"], ["visceralFat", "Visceral fat"], ["bmrKcal", "BMR (kcal)"], ["bodyWaterPct", "Body water (%)"],
  ] },
  { title: "Vitals", fields: [["restingHr", "Resting heart rate (bpm)"], ["bloodPressure", "Blood pressure (e.g. 120/80)"]] },
  { title: "Measurements (cm)", fields: [["chestCm", "Chest"], ["waistCm", "Waist"], ["hipCm", "Hip"], ["armCm", "Arm"], ["thighCm", "Thigh"]] },
  { title: "Fitness tests", fields: [["pushUps", "Push-ups (reps)"], ["squats", "Squats (reps)"], ["plankSec", "Plank (seconds)"], ["flexibilityCm", "Sit & reach (cm)"]] },
];

const inputCls = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-black focus:outline-none focus:ring-2 focus:ring-lime-500/60";
const labelCls = "mb-1 block text-[10px] font-bold uppercase text-slate-500";

function istToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function fmtWhen(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Physical Assessment on the Trainer PT dashboard. Opened prefilled from "Converted to PT". */
export function PhysicalAssessmentPanel() {
  const params = useRef(new URLSearchParams(window.location.search)).current;
  const fromConversion = params.get("assess") === "1";
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(fromConversion);
  const [member, setMember] = useState({
    memberName: params.get("name") ?? "",
    mobile: (params.get("mobile") ?? "").replace(/\D/g, "").slice(-10),
    packageName: params.get("package") ?? "",
    assessedOn: istToday(),
  });
  const [details, setDetails] = useState<Details>({ assignedGt: params.get("gt") ?? "" });
  const [rows, setRows] = useState<AssessmentRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");

  const load = () => {
    request<{ rows: AssessmentRow[] }>("/staff/pt/physical-assessments").then((r) => setRows(r.rows)).catch(() => {});
  };
  useEffect(load, []);
  useEffect(() => {
    if (fromConversion) ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [fromConversion]);

  const height = Number(details.heightCm);
  const weight = Number(details.weightKg);
  const bmi = height > 0 && weight > 0 ? Math.round((weight / (height / 100) ** 2) * 10) / 10 : null;
  const set = (key: string, value: string) => setDetails((d) => ({ ...d, [key]: value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(""); setOk("");
    const payload: Record<string, string | number | null> = {};
    for (const [key, value] of Object.entries(details)) {
      const v = value.trim();
      if (!v) continue;
      if (NUMERIC.has(key)) {
        const n = Number(v);
        if (!Number.isFinite(n)) { setError(`Enter a number for ${key}.`); return; }
        payload[key] = n;
      } else payload[key] = v;
    }
    setBusy(true);
    try {
      const sourceId = Number(params.get("sourceId"));
      await request("/staff/pt/physical-assessments", {
        method: "POST",
        body: JSON.stringify({
          ...member,
          ...(params.get("source") ? { source: params.get("source") } : {}),
          ...(sourceId > 0 ? { sourceId } : {}),
          details: payload,
        }),
      });
      setOk("Physical assessment saved.");
      setDetails({ assignedGt: details.assignedGt ?? "" });
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the assessment.");
    } finally {
      setBusy(false);
    }
  };

  const joined = fmtWhen(params.get("joined"));
  const bcaAt = fmtWhen(params.get("bca"));
  const assessmentAt = fmtWhen(params.get("assessmentAt"));

  return (
    <div ref={ref}>
      <StaffCard className="p-4">
        <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-2 text-left" data-testid="button-toggle-physical-assessment">
          <ClipboardList className="h-4 w-4 text-lime-600" />
          <span className="font-bold text-slate-900">Physical Assessment</span>
          {fromConversion && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Converted to PT</span>}
          <span className="ml-auto text-xs text-slate-400">{open ? "(hide)" : "(show)"}</span>
        </button>
        {open && (
          <form onSubmit={submit} className="mt-4 space-y-4">
            {(params.get("gym") || joined || bcaAt || assessmentAt) && (
              <div className="grid gap-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-700 sm:grid-cols-4">
                {params.get("gym") && <div><span className={labelCls}>Branch</span>{params.get("gym")}</div>}
                {joined && <div><span className={labelCls}>Joined</span>{joined}</div>}
                {bcaAt && <div><span className={labelCls}>BCA report booked</span>{bcaAt}</div>}
                {assessmentAt && <div><span className={labelCls}>Assessment booked</span>{assessmentAt}</div>}
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div><label className={labelCls}>Member name</label>
                <input required className={inputCls} value={member.memberName} onChange={(e) => setMember({ ...member, memberName: e.target.value })} data-testid="input-assessment-name" /></div>
              <div><label className={labelCls}>Mobile</label>
                <input required inputMode="numeric" maxLength={10} className={inputCls} value={member.mobile} onChange={(e) => setMember({ ...member, mobile: e.target.value.replace(/\D/g, "").slice(0, 10) })} /></div>
              <div><label className={labelCls}>Assessment date</label>
                <input type="date" required className={inputCls} value={member.assessedOn} onChange={(e) => setMember({ ...member, assessedOn: e.target.value })} /></div>
              <div><label className={labelCls}>Membership package</label>
                <input className={inputCls} value={member.packageName} onChange={(e) => setMember({ ...member, packageName: e.target.value })} /></div>
              <div><label className={labelCls}>Assigned GT</label>
                <input className={inputCls} value={details.assignedGt ?? ""} onChange={(e) => set("assignedGt", e.target.value)} /></div>
              <div><label className={labelCls}>Gender</label>
                <select className={inputCls} value={details.gender ?? ""} onChange={(e) => set("gender", e.target.value)}>
                  <option value="">Select</option><option>Male</option><option>Female</option><option>Other</option>
                </select></div>
            </div>
            {SECTIONS.map((section) => (
              <div key={section.title}>
                <p className="mb-2 text-xs font-bold text-slate-700">{section.title}{section.title.startsWith("Body") && bmi ? <span className="ml-2 font-semibold text-lime-700">BMI {bmi}</span> : null}</p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {section.fields.map(([key, label]) => (
                    <div key={key}><label className={labelCls}>{label}</label>
                      <input className={inputCls} inputMode={NUMERIC.has(key) ? "decimal" : undefined} value={details[key] ?? ""} onChange={(e) => set(key, e.target.value)} data-testid={`input-assessment-${key}`} /></div>
                  ))}
                </div>
              </div>
            ))}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div><label className={labelCls}>Medical history</label><textarea rows={2} className={inputCls} value={details.medicalHistory ?? ""} onChange={(e) => set("medicalHistory", e.target.value)} /></div>
              <div><label className={labelCls}>Injuries</label><textarea rows={2} className={inputCls} value={details.injuries ?? ""} onChange={(e) => set("injuries", e.target.value)} /></div>
              <div><label className={labelCls}>Fitness goal</label><input className={inputCls} value={details.goal ?? ""} onChange={(e) => set("goal", e.target.value)} /></div>
              <div><label className={labelCls}>Recommended PT package</label><input className={inputCls} value={details.recommendedPackage ?? ""} onChange={(e) => set("recommendedPackage", e.target.value)} /></div>
            </div>
            <div><label className={labelCls}>Trainer notes</label><textarea rows={2} className={inputCls} value={details.notes ?? ""} onChange={(e) => set("notes", e.target.value)} /></div>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            {ok && <p role="status" className="text-sm text-emerald-700">{ok}</p>}
            <button disabled={busy} data-testid="button-save-physical-assessment" className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-lime-500 to-green-500 px-5 py-2.5 font-semibold text-white disabled:opacity-60">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}{busy ? "Saving…" : "Save assessment"}
            </button>
          </form>
        )}
        {rows.length > 0 && (
          <div className="mt-4 overflow-x-auto border-t border-slate-100 pt-3">
            <p className="mb-2 text-xs font-bold text-slate-700">Recent assessments</p>
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="text-[10px] uppercase text-slate-500"><tr><th className="py-1">Date</th><th>Member</th><th>Package</th><th>Weight</th><th>Body fat</th><th>Goal</th><th>By</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id}><td className="py-1.5">{r.assessedOn}</td><td>{r.memberName}<span className="block text-slate-400">{r.mobile}</span></td><td>{r.packageName || "—"}</td>
                    <td>{r.details.weightKg != null ? `${r.details.weightKg} kg` : "—"}</td><td>{r.details.bodyFatPct != null ? `${r.details.bodyFatPct}%` : "—"}</td>
                    <td>{r.details.goal || "—"}</td><td>{r.staffName}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </StaffCard>
    </div>
  );
}
