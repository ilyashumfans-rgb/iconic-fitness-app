import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Circle, ImageIcon, Loader2, Power, RefreshCw, ScanFace, Search, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { analyseFrame, loadFaceModels, qualityFeedback, type FaceQuality } from "@/lib/faceEngine";

const API = `${import.meta.env.BASE_URL}api`;
const TZ = "Asia/Kolkata";
type Scope = "admin" | "staff";
type PersonType = "crm" | "member" | "staff";
const TYPE_LABEL: Record<PersonType, string> = { crm: "CRM members", member: "App members", staff: "Employees" };
type FaceStatus = { enrolled: boolean; gymId: number | null; sampleCount: number | null; enrolledAt: string | null; updatedAt: string | null; consent: { decision: string; at: string } | null };
type Person = { id: number; name: string; detail: string; gymId: number | null; type: PersonType; face: FaceStatus };
type Gym = { id: number; name: string };
type Sample = { descriptor: number[]; quality: FaceQuality };

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, { ...init, credentials: "include", headers: { "content-type": "application/json" } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? "Request failed");
  return body as T;
}
const fmt = (iso: string | null) => iso ? new Date(iso).toLocaleString("en-IN", { timeZone: TZ, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";

/** Consent-first face enrolment for admins and authorised branch staff. */
export function FaceEnrolment({ scope }: { scope: Scope }) {
  const base = scope === "admin" ? "/admin/kiosk/face" : "/staff/kiosk/face";
  const [consent, setConsent] = useState<{ text: string; version: string; gymIds: number[] | null; memberLookup: "mobile" | "search" } | null>(null);
  const [gyms, setGyms] = useState<Gym[]>([]);
  const [gymId, setGymId] = useState<number | null>(null);
  const [type, setType] = useState<PersonType>("crm");
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<Person[] | null>(null);
  const [selected, setSelected] = useState<Person | null>(null);
  const [step, setStep] = useState<"idle" | "consent" | "capture">("idle");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<typeof consent>(`${base}/consent-text`).then((c) => {
      setConsent(c);
      if (c?.gymIds?.length) setGymId(c.gymIds[0]!);
    }).catch((e) => setMessage({ tone: "error", text: e.message }));
    if (scope === "admin") {
      api<{ branches: Gym[] }>("/admin/kiosk/dashboard").then((d) => { setGyms(d.branches); setGymId((g) => g ?? d.branches[0]?.id ?? null); }).catch(() => undefined);
    }
  }, [base, scope]);

  const search = useCallback(async (e?: React.FormEvent) => {
    e?.preventDefault();
    setMessage(null);
    try {
      const r = await api<{ people: Person[] }>(`${base}/people?type=${type}&q=${encodeURIComponent(q)}`);
      setPeople(r.people);
      setSelected((s) => (s ? r.people.find((p) => p.id === s.id && p.type === s.type) ?? null : null));
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
    }
  }, [base, q, type]);

  const targetGym = selected?.type === "staff" ? selected.gymId : gymId;

  const decide = async (decision: "granted" | "declined") => {
    if (!selected || !targetGym) return;
    setBusy(true);
    try {
      await api(`${base}/consent`, { method: "POST", body: JSON.stringify({ subjectType: selected.type, subjectId: selected.id, gymId: targetGym, decision }) });
      if (decision === "granted") setStep("capture");
      else {
        setStep("idle");
        setMessage({ tone: "ok", text: `${selected.name} declined face recognition. They keep using their QR code${selected.face.enrolled ? " and their face template was deleted" : ""}.` });
        await search();
      }
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    const crm = selected?.type === "crm";
    if (!selected || !window.confirm(crm
      ? `Turn off face check-in for ${selected.name}? Their face template is deleted and their CRM photo will not be used again.`
      : `Delete ${selected.name}'s face template? They will use their QR code until enrolled again.`)) return;
    setBusy(true);
    try {
      await api(`${base}/${selected.type}/${selected.id}/revoke`, { method: "POST", body: "{}" });
      setMessage({ tone: "ok", text: crm ? `Face check-in is off for ${selected.name}.` : `${selected.name}'s face template was deleted.` });
      await search();
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const save = async (samples: Sample[]) => {
    if (!selected || !targetGym) return;
    try {
      const r = await api<{ reEnrolled: boolean; sampleCount: number }>(`${base}/enrol`, {
        method: "POST", body: JSON.stringify({ subjectType: selected.type, subjectId: selected.id, gymId: targetGym, samples }),
      });
      setMessage({ tone: "ok", text: `${selected.name} ${r.reEnrolled ? "re-enrolled" : "enrolled"} with ${r.sampleCount} face angles.` });
      setStep("idle");
      await search();
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
      setStep("idle");
    }
  };

  const memberByMobile = consent?.memberLookup === "mobile";
  return (
    <div className="space-y-4" data-testid="face-enrolment">
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">
        Active CRM members get face check-in automatically from their CRM profile photo. Staff can turn it off for anyone, and that member is never added back. App members and employees can also be enrolled with a live capture after recording their answer to the consent notice. Only encrypted face templates are stored, never photos.
      </div>
      {scope === "admin" && <CrmPhotoImport gymId={gymId} gyms={gyms} />}
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex gap-1 rounded-md border border-slate-200 bg-white p-1" role="radiogroup" aria-label="Person type">
          {(["crm", "member", "staff"] as const).map((t) => (
            <button key={t} type="button" role="radio" aria-checked={type === t} onClick={() => { setType(t); setPeople(null); setSelected(null); setStep("idle"); }}
              className={`rounded px-3 py-1.5 text-sm font-semibold ${type === t ? "bg-[#7fc240] text-[#10210a]" : "text-slate-600"}`} data-testid={`button-face-type-${t}`}>
              {TYPE_LABEL[t]}
            </button>
          ))}
        </div>
        {scope === "admin" && (type === "member" || type === "crm") && (
          <label className="text-sm">
            <span className="mb-1 block font-medium text-slate-700">{type === "crm" ? "Branch (photo import)" : "Enrol at branch"}</span>
            <select className="h-9 rounded-md border border-slate-200 bg-white px-2 text-sm" value={gymId ?? ""} onChange={(e) => setGymId(Number(e.target.value) || null)} data-testid="select-face-branch">
              {gyms.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </label>
        )}
        <form className="flex flex-1 gap-2" onSubmit={search}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} className="min-w-[220px]"
            placeholder={type === "staff" ? "Employee name (leave blank to list)" : memberByMobile ? "Member's 10-digit mobile number" : "Member name or mobile"}
            data-testid="input-face-search" />
          <Button type="submit" variant="outline" className="!bg-none" data-testid="button-face-search"><Search className="mr-1 h-4 w-4" />Find</Button>
        </form>
      </div>

      {message && (
        <div className={`rounded-md px-3 py-2 text-sm ${message.tone === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`} role="status" data-testid="text-face-message">{message.text}</div>
      )}

      {people && (
        <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
          {people.length === 0 && <div className="p-4 text-sm text-slate-500">No matching {type === "staff" ? "employees" : "members"}.</div>}
          {people.map((p) => (
            <button key={`${p.type}-${p.id}`} type="button" onClick={() => { setSelected(p); setStep("idle"); setMessage(null); }}
              className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm hover:bg-slate-50 ${selected?.id === p.id && selected.type === p.type ? "bg-lime-50" : ""}`}
              data-testid={`row-face-person-${p.type}-${p.id}`}>
              <span><span className="font-semibold text-slate-800">{p.name}</span><span className="ml-2 text-slate-500">{p.detail}</span></span>
              <FaceBadge face={p.face} crm={p.type === "crm"} />
            </button>
          ))}
        </div>
      )}

      {selected && (
        <div className="rounded-lg border border-slate-200 bg-white p-4" data-testid="panel-face-person">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-base font-semibold text-slate-800">{selected.name}</div>
              <div className="text-sm text-slate-500">
                {selected.type === "crm"
                  ? (selected.face.enrolled ? `Face check-in on from CRM photo since ${fmt(selected.face.updatedAt)}` : isOff(selected.face) ? "Face check-in turned off" : "No usable CRM photo yet")
                  : selected.face.enrolled ? `Enrolled ${fmt(selected.face.updatedAt)} · ${selected.face.sampleCount} angles` : "Not enrolled"}
                {selected.face.consent && ` · Last consent answer: ${selected.face.consent.decision} (${fmt(selected.face.consent.at)})`}
              </div>
            </div>
            {step === "idle" && selected.type === "crm" && !isOff(selected.face) && (
              <Button variant="outline" className="!bg-none text-red-600" onClick={revoke} disabled={busy} data-testid="button-face-turn-off">
                <Power className="mr-1 h-4 w-4" />Turn off face check-in
              </Button>
            )}
            {step === "idle" && selected.type !== "crm" && (
              <div className="flex gap-2">
                <Button onClick={() => setStep("consent")} disabled={busy || !targetGym} data-testid="button-face-enrol">
                  <ScanFace className="mr-1 h-4 w-4" />{selected.face.enrolled ? "Re-enrol face" : "Enrol face"}
                </Button>
                {selected.face.enrolled && (
                  <Button variant="outline" className="!bg-none text-red-600" onClick={revoke} disabled={busy} data-testid="button-face-revoke">
                    <Trash2 className="mr-1 h-4 w-4" />Delete face
                  </Button>
                )}
              </div>
            )}
          </div>
          {!targetGym && <p className="mt-2 text-sm text-red-600">This employee has no branch assigned, so they cannot be enrolled.</p>}

          {step === "consent" && consent && (
            <div className="mt-4 space-y-3 rounded-md border border-lime-200 bg-lime-50 p-4" data-testid="panel-face-consent">
              <div className="flex items-center gap-2 font-semibold text-slate-800"><ShieldCheck className="h-5 w-5 text-[#4f8a1c]" />Read this to {selected.name} and record their answer</div>
              <p className="text-sm leading-relaxed text-slate-700" data-testid="text-face-consent">{consent.text}</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => decide("granted")} disabled={busy} data-testid="button-consent-agree">They agree — capture face</Button>
                <Button variant="outline" className="!bg-none" onClick={() => decide("declined")} disabled={busy} data-testid="button-consent-decline">They decline — keep QR</Button>
                <Button variant="ghost" className="!bg-none" onClick={() => setStep("idle")} disabled={busy}>Cancel</Button>
              </div>
            </div>
          )}
          {step === "capture" && <Capture onDone={save} onCancel={() => setStep("idle")} />}
        </div>
      )}
    </div>
  );
}

const isOff = (face: FaceStatus) => !face.enrolled && (face.consent?.decision === "withdrawn" || face.consent?.decision === "declined");

function FaceBadge({ face, crm }: { face: FaceStatus; crm?: boolean }) {
  if (crm) {
    if (face.enrolled) return <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">Face on · CRM photo</span>;
    if (isOff(face)) return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">Turned off — QR only</span>;
    return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-500">No usable photo</span>;
  }
  if (face.enrolled) return <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">Face enrolled</span>;
  if (face.consent?.decision === "declined") return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">Declined — QR only</span>;
  return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-500">QR only</span>;
}

type Target = { key: string; label: string; ok: (yaw: number) => boolean; turned: boolean };
const TARGETS: Target[] = [
  { key: "front", label: "Look straight at the camera", ok: (y) => Math.abs(y) <= 0.08, turned: false },
  { key: "a", label: "Turn your head slightly to one side", ok: (y) => y <= -0.16, turned: true },
  { key: "b", label: "Turn your head slightly to the other side", ok: (y) => y >= 0.16, turned: true },
  { key: "front2", label: "Look straight at the camera again", ok: (y) => Math.abs(y) <= 0.08, turned: false },
];

/** Guided multi-angle capture with live lighting, blur, size and position checks. */
function Capture({ onDone, onCancel }: { onDone: (samples: Sample[]) => Promise<void>; onCancel: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState("Starting camera…");
  const [captured, setCaptured] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer = 0;
    const samples: Record<string, Sample> = {};
    let finished = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
        if (stopped) return;
        const video = videoRef.current!;
        video.srcObject = stream;
        await video.play();
        setStatus("Loading face model…");
        const faceapi = await loadFaceModels();
        let stable = 0;
        const tick = async () => {
          if (stopped) return;
          try {
            const target = TARGETS.find((t) => !samples[t.key]);
            if (!target) {
              finished = true;
              setSaving(true);
              setStatus("Saving encrypted template…");
              await onDone(TARGETS.map((t) => samples[t.key]!));
              return;
            }
            const frame = await analyseFrame(faceapi, video, true);
            if (stopped) return;
            if (frame.faces > 1) { stable = 0; setStatus("Only the person being enrolled should be in view"); return; }
            if (!frame.face?.descriptor) { stable = 0; setStatus("No face found — look at the camera"); return; }
            const q = frame.face.quality;
            // qualityFeedback applies the server's rules, including the wider allowance for turned heads.
            const problem = qualityFeedback(q);
            if (problem) { stable = 0; setStatus(problem); return; }
            if (!target.ok(q.yaw)) { stable = 0; setStatus(target.label); return; }
            stable += 1;
            if (stable < 2) { setStatus("Hold still…"); return; }
            stable = 0;
            samples[target.key] = { descriptor: frame.face.descriptor, quality: q };
            setCaptured((c) => ({ ...c, [target.key]: true }));
          } catch {
            setStatus("Face check failed — trying again");
          } finally {
            if (!stopped && !finished) timer = window.setTimeout(() => void tick(), 250);
          }
        };
        void tick();
      } catch (error) {
        setStatus((error as { name?: string })?.name === "NotAllowedError" ? "Camera blocked — allow camera access and try again" : "Camera or face model could not start");
      }
    })();
    return () => { stopped = true; window.clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,360px)_1fr]" data-testid="panel-face-capture">
      <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-slate-900">
        <video ref={videoRef} muted playsInline className="h-full w-full -scale-x-100 object-cover" />
        <div className="pointer-events-none absolute left-1/2 top-[45%] h-[70%] w-[40%] -translate-x-1/2 -translate-y-1/2 rounded-[50%] border-4 border-dashed border-white/80" />
      </div>
      <div className="space-y-3">
        <div className="rounded-md bg-slate-900 px-3 py-2 text-sm font-semibold text-white" data-testid="text-capture-status">
          {saving && <Loader2 className="mr-2 inline h-4 w-4 animate-spin" />}{status}
        </div>
        <ul className="space-y-1.5 text-sm">
          {TARGETS.map((t) => (
            <li key={t.key} className="flex items-center gap-2 text-slate-700">
              {captured[t.key] ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <Circle className="h-4 w-4 text-slate-300" />}{t.label}
            </li>
          ))}
        </ul>
        <p className="text-xs text-slate-500">Each angle is captured automatically once lighting, sharpness, distance and position pass. Pictures stay on this device; only the numeric template is sent.</p>
        <Button variant="outline" className="!bg-none" onClick={onCancel} disabled={saving} data-testid="button-capture-cancel"><XCircle className="mr-1 h-4 w-4" />Cancel</Button>
      </div>
    </div>
  );
}

type ImportStatus = {
  run: { running: boolean; gymId: number | null; startedAt: string | null; finishedAt: string | null; total: number; processed: number; added: number; error: string | null };
  outcomes: { gymId: number; outcome: string; n: number }[];
  remaining: number | null;
};
const OUTCOME_LABEL: Record<string, string> = {
  added: "Face check-in on", no_face: "No face in photo", multiple_faces: "Several faces in photo", low_quality: "Photo too small or unclear",
  duplicate: "Looks like someone else at the branch", download_failed: "Photo could not be downloaded", unreadable: "Photo file unreadable",
  turned_off: "Turned off by staff", error: "Failed (retried later)",
};

/** Admin view of the automatic CRM-photo import, with a manual run for one branch or all. */
function CrmPhotoImport({ gymId, gyms }: { gymId: number | null; gyms: Gym[] }) {
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setStatus(await api<ImportStatus>(`/admin/kiosk/face/crm-import${gymId ? `?gymId=${gymId}` : ""}`));
      setError(null);
    } catch (e) { setError((e as Error).message); }
  }, [gymId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!status?.run.running) return;
    const t = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(t);
  }, [status?.run.running, load]);
  const start = async () => {
    try {
      await api(`/admin/kiosk/face/crm-import`, { method: "POST", body: JSON.stringify({ gymId }) });
      await load();
    } catch (e) { setError((e as Error).message); }
  };
  const branchName = gyms.find((g) => g.id === gymId)?.name ?? "all branches";
  const counts = new Map<string, number>();
  for (const o of status?.outcomes ?? []) counts.set(o.outcome, (counts.get(o.outcome) ?? 0) + o.n);
  const run = status?.run;
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4" data-testid="panel-crm-photo-import">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-semibold text-slate-800"><ImageIcon className="h-5 w-5 text-[#4f8a1c]" />CRM photo face check-in · {branchName}</div>
        <div className="flex gap-2">
          <Button variant="outline" className="!bg-none" onClick={() => void load()} data-testid="button-crm-import-refresh"><RefreshCw className="h-4 w-4" /></Button>
          <Button onClick={start} disabled={run?.running} data-testid="button-crm-import-start">
            {run?.running ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <ScanFace className="mr-1 h-4 w-4" />}
            {run?.running ? `Processing ${run.processed} of ${run.total}` : "Process new photos now"}
          </Button>
        </div>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Runs automatically every 6 hours for new active members and changed photos.
        {status?.remaining != null && ` ${status.remaining} photo${status.remaining === 1 ? "" : "s"} waiting.`}
        {run?.finishedAt && !run.running && ` Last run finished ${fmt(run.finishedAt)} (${run.added} added).`}
      </p>
      {(error || run?.error) && <p className="mt-2 text-sm text-red-600">{error ?? run?.error}</p>}
      {counts.size > 0 && (
        <div className="mt-3 flex flex-wrap gap-2 text-xs" data-testid="list-crm-import-outcomes">
          {[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => (
            <span key={k} className={`rounded-full px-2 py-1 font-semibold ${k === "added" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>
              {OUTCOME_LABEL[k] ?? k}: {n}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
