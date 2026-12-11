import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Clock3, LogIn, LogOut, MonitorSmartphone, QrCode, RefreshCcw, ShieldX, UserCheck, Users } from "lucide-react";

const API = `${import.meta.env.BASE_URL}api`;
const TZ = "Asia/Kolkata";

export type KioskScope = "admin" | "partner" | "staff";
const ENDPOINT: Record<KioskScope, string> = {
  admin: "/admin/kiosk/dashboard",
  partner: "/partner/kiosk/dashboard",
  staff: "/staff/kiosk/dashboard",
};

type Person = { id: number; gymId: number; name: string; checkedInAt: string; staffCategory?: string | null; type?: string };
type Dashboard = {
  today: string;
  branches: { id: number; name: string }[];
  selectedGymId: number | null;
  summary: { membersInside: number; staffPresent: number; checkInsToday: number; checkOutsToday: number; lateStaff: number; missingCheckouts: number; rejectionsToday: number };
  membersInside: Person[];
  staffPresent: Person[];
  lateStaff: { staffId: number; gymId: number; name: string; staffCategory: string | null; firstIn: string; shiftStart: string }[];
  missingCheckouts: Person[];
  recent: { id: number; gymId: number; deviceId: number; mode: string; subjectType: string | null; result: string; action: string | null; reasonCode: string | null; reason: string | null; scannedAt: string; offline: boolean; method?: string | null; name: string | null }[];
  devices: { id: number; gymId: number; name: string; lastSeenAt: string | null; cameraStatus: string | null; queueBacklog: number; appVersion: string | null; health: string }[];
  qrRecords: { membersScanned30d: number; staffIssued: number; staffActive: number; replacedQrScans30d: number };
  branchReport: { gymId: number; name: string; memberVisits: number; staffVisits: number; rejections: number; avgVisitMinutes7d: number | null }[];
  shiftRules: { gymId: number; shiftStart: string; graceMinutes: number }[];
  face?: {
    totals: { faceAccepted: number; qrAccepted: number; noMatch: number; lowConfidence: number; liveness: number; multiple: number };
    byDevice: { gymId: number; deviceId: number; deviceName: string | null; faceAccepted: number; qrAccepted: number; noMatch: number; lowConfidence: number; liveness: number; multiple: number }[];
    enrolled: { gymId: number; members: number; staff: number }[];
  };
};

const time = (iso: string | null) => iso ? new Date(iso).toLocaleTimeString("en-IN", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }) : "—";
const dateTime = (iso: string | null) => iso ? new Date(iso).toLocaleString("en-IN", { timeZone: TZ, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "Never";

function Stat({ icon, label, value, tone = "slate", testId }: { icon: React.ReactNode; label: string; value: number; tone?: "green" | "amber" | "red" | "slate"; testId: string }) {
  const tones = { green: "text-[#4f8f1d] bg-[#f3faec]", amber: "text-amber-700 bg-amber-50", red: "text-red-700 bg-red-50", slate: "text-slate-700 bg-slate-50" };
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4" data-testid={testId}>
      <div className={`mb-2 inline-flex rounded-md p-2 ${tones[tone]}`}>{icon}</div>
      <div className="text-2xl font-bold text-slate-900">{value}</div>
      <div className="text-sm text-slate-500">{label}</div>
    </div>
  );
}

function Section({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <header className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <h3 className="font-semibold text-slate-900">{title}</h3>
        {count !== undefined && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">{count}</span>}
      </header>
      <div className="p-2">{children}</div>
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="px-2 py-6 text-center text-sm text-slate-400">{text}</p>;
}

const HEALTH: Record<string, string> = {
  online: "bg-[#f3faec] text-[#4f8f1d]", offline: "bg-red-50 text-red-700", never_seen: "bg-slate-100 text-slate-600", revoked: "bg-slate-100 text-slate-400",
};

export function KioskAttendanceDashboard({ scope }: { scope: KioskScope }) {
  const [gymId, setGymId] = useState<number | null>(null);
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = gymId ? `?gymId=${gymId}` : "";
      const res = await fetch(`${API}${ENDPOINT[scope]}${qs}`, { credentials: "include", cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not load kiosk attendance.");
      setData(body as Dashboard);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load kiosk attendance.");
    } finally {
      setLoading(false);
    }
  }, [gymId, scope]);

  useEffect(() => {
    void load();
    const t = window.setInterval(load, 30_000);
    return () => window.clearInterval(t);
  }, [load]);

  const branchName = (id: number) => data?.branches.find((b) => b.id === id)?.name ?? `Branch ${id}`;
  const multiBranch = (data?.branches.length ?? 0) > 1;

  return (
    <div className="space-y-5" data-testid="kiosk-dashboard">
      <div className="flex flex-wrap items-center gap-3">
        {multiBranch && (
          <select
            className="h-10 rounded-md border border-slate-300 bg-white px-3 text-sm"
            value={gymId ?? ""}
            onChange={(e) => setGymId(e.target.value ? Number(e.target.value) : null)}
            aria-label="Branch"
            data-testid="select-kiosk-branch"
          >
            <option value="">All branches</option>
            {data?.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
        {!multiBranch && data?.branches[0] && <span className="text-sm font-semibold text-slate-700">{data.branches[0].name}</span>}
        <span className="text-sm text-slate-500">Today (IST) · refreshes every 30 seconds</span>
        <button type="button" onClick={() => void load()} className="ml-auto inline-flex h-9 items-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium" data-testid="button-refresh-kiosk">
          <RefreshCcw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{error}</div>}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
            <Stat icon={<Users className="h-4 w-4" />} label="Members inside" value={data.summary.membersInside} tone="green" testId="stat-members-inside" />
            <Stat icon={<UserCheck className="h-4 w-4" />} label="Staff present" value={data.summary.staffPresent} tone="green" testId="stat-staff-present" />
            <Stat icon={<LogIn className="h-4 w-4" />} label="Check-ins today" value={data.summary.checkInsToday} testId="stat-checkins" />
            <Stat icon={<LogOut className="h-4 w-4" />} label="Check-outs today" value={data.summary.checkOutsToday} testId="stat-checkouts" />
            <Stat icon={<Clock3 className="h-4 w-4" />} label="Late staff" value={data.summary.lateStaff} tone={data.summary.lateStaff ? "amber" : "slate"} testId="stat-late-staff" />
            <Stat icon={<AlertTriangle className="h-4 w-4" />} label="Missing check-outs" value={data.summary.missingCheckouts} tone={data.summary.missingCheckouts ? "amber" : "slate"} testId="stat-missing-checkouts" />
            <Stat icon={<ShieldX className="h-4 w-4" />} label="Rejected scans today" value={data.summary.rejectionsToday} tone={data.summary.rejectionsToday ? "red" : "slate"} testId="stat-rejections" />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Section title="Members inside" count={data.membersInside.length}>
              {data.membersInside.length ? data.membersInside.map((p) => (
                <div key={p.id} className="flex justify-between px-2 py-1.5 text-sm"><span>{p.name}{multiBranch && !gymId ? <span className="text-slate-400"> · {branchName(p.gymId)}</span> : null}</span><span className="text-slate-500">in {time(p.checkedInAt)}</span></div>
              )) : <Empty text="No members inside right now." />}
            </Section>
            <Section title="Staff present" count={data.staffPresent.length}>
              {data.staffPresent.length ? data.staffPresent.map((p) => (
                <div key={p.id} className="flex justify-between px-2 py-1.5 text-sm"><span>{p.name} <span className="text-slate-400">· {p.staffCategory ?? "staff"}</span></span><span className="text-slate-500">in {time(p.checkedInAt)}</span></div>
              )) : <Empty text="No staff checked in." />}
            </Section>
            <Section title="Late staff" count={data.lateStaff.length}>
              {data.lateStaff.length ? data.lateStaff.map((p) => (
                <div key={`${p.staffId}-${p.gymId}`} className="flex justify-between px-2 py-1.5 text-sm"><span>{p.name}</span><span className="text-amber-700">{time(p.firstIn)} (shift {p.shiftStart})</span></div>
              )) : <Empty text="Nobody late today." />}
            </Section>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Section title="Missing check-outs (earlier days)" count={data.missingCheckouts.length}>
              {data.missingCheckouts.length ? data.missingCheckouts.map((p) => (
                <div key={`${p.type}-${p.id}`} className="flex justify-between px-2 py-1.5 text-sm"><span>{p.name} <span className="text-slate-400">· {p.type}</span></span><span className="text-slate-500">{dateTime(p.checkedInAt)}</span></div>
              )) : <Empty text="No open sessions from earlier days." />}
            </Section>
            <Section title="Kiosk devices" count={data.devices.length}>
              {data.devices.length ? data.devices.map((d) => (
                <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5 text-sm" data-testid={`row-kiosk-device-${d.id}`}>
                  <span className="flex items-center gap-2"><MonitorSmartphone className="h-4 w-4 text-slate-400" />{d.name}{multiBranch && !gymId ? <span className="text-slate-400">· {branchName(d.gymId)}</span> : null}</span>
                  <span className="flex items-center gap-2 text-xs">
                    <span className={`rounded-full px-2 py-0.5 font-semibold ${HEALTH[d.health] ?? ""}`}>{d.health.replace("_", " ")}</span>
                    <span className="text-slate-500">camera {d.cameraStatus ?? "—"} · queue {d.queueBacklog} · seen {dateTime(d.lastSeenAt)}</span>
                  </span>
                </div>
              )) : <Empty text="No kiosks registered for this scope." />}
            </Section>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Section title="QR records">
              <dl className="grid grid-cols-2 gap-3 p-2 text-sm">
                <div><dt className="text-slate-500">Members scanned (30 days)</dt><dd className="text-lg font-semibold">{data.qrRecords.membersScanned30d}</dd></div>
                <div><dt className="text-slate-500">Staff QR issued</dt><dd className="text-lg font-semibold">{data.qrRecords.staffIssued} / {data.qrRecords.staffActive}</dd></div>
                <div className="col-span-2"><dt className="text-slate-500">Replaced QR codes scanned (30 days)</dt><dd className="text-lg font-semibold">{data.qrRecords.replacedQrScans30d}</dd></div>
              </dl>
            </Section>
            <div className="lg:col-span-2">
              <Section title="Branch report (today)">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-left text-slate-500"><tr><th className="px-2 py-1">Branch</th><th className="px-2 py-1">Member visits</th><th className="px-2 py-1">Staff visits</th><th className="px-2 py-1">Rejected</th><th className="px-2 py-1">Avg visit (7 days)</th><th className="px-2 py-1">Shift</th></tr></thead>
                    <tbody>
                      {data.branchReport.map((r) => {
                        const rule = data.shiftRules.find((s) => s.gymId === r.gymId);
                        return (
                          <tr key={r.gymId} className="border-t border-slate-100">
                            <td className="px-2 py-1.5">{r.name}</td><td className="px-2 py-1.5">{r.memberVisits}</td><td className="px-2 py-1.5">{r.staffVisits}</td>
                            <td className="px-2 py-1.5">{r.rejections}</td><td className="px-2 py-1.5">{r.avgVisitMinutes7d !== null ? `${r.avgVisitMinutes7d} min` : "—"}</td>
                            <td className="px-2 py-1.5 text-slate-500">{rule ? `${rule.shiftStart} +${rule.graceMinutes}m` : "—"}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Section>
            </div>
          </div>

          {data.face && (
            <Section title="Face vs QR (today)">
              <div className="grid grid-cols-2 gap-3 p-2 text-sm sm:grid-cols-3 lg:grid-cols-6" data-testid="kiosk-face-totals">
                {([
                  ["Face check-ins", data.face.totals.faceAccepted, "text-[#4f8f1d]"],
                  ["QR check-ins", data.face.totals.qrAccepted, "text-slate-900"],
                  ["Not recognised", data.face.totals.noMatch, "text-red-700"],
                  ["Low confidence", data.face.totals.lowConfidence, "text-amber-700"],
                  ["Liveness failed", data.face.totals.liveness, "text-red-700"],
                  ["Several faces", data.face.totals.multiple, "text-amber-700"],
                ] as const).map(([label, value, tone]) => (
                  <div key={label}><div className="text-slate-500">{label}</div><div className={`text-lg font-semibold ${tone}`}>{value}</div></div>
                ))}
              </div>
              {data.face.byDevice.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-left text-slate-500"><tr><th className="px-2 py-1">Branch</th><th className="px-2 py-1">Kiosk</th><th className="px-2 py-1">Face</th><th className="px-2 py-1">QR</th><th className="px-2 py-1">Not recognised</th><th className="px-2 py-1">Low confidence</th><th className="px-2 py-1">Liveness failed</th><th className="px-2 py-1">Several faces</th></tr></thead>
                    <tbody>
                      {data.face.byDevice.map((d) => (
                        <tr key={d.deviceId} className="border-t border-slate-100" data-testid={`row-kiosk-face-${d.deviceId}`}>
                          <td className="px-2 py-1.5">{branchName(d.gymId)}</td><td className="px-2 py-1.5">{d.deviceName ?? `Kiosk ${d.deviceId}`}</td>
                          <td className="px-2 py-1.5">{d.faceAccepted}</td><td className="px-2 py-1.5">{d.qrAccepted}</td><td className="px-2 py-1.5">{d.noMatch}</td>
                          <td className="px-2 py-1.5">{d.lowConfidence}</td><td className="px-2 py-1.5">{d.liveness}</td><td className="px-2 py-1.5">{d.multiple}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="px-2 pb-2 text-xs text-slate-500">
                Faces enrolled: {data.face.enrolled.length ? data.face.enrolled.map((e) => `${branchName(e.gymId)} — ${e.members} members, ${e.staff} staff`).join("; ") : "none yet"}
              </p>
            </Section>
          )}

          <Section title="Recent scans (audit trail)" count={data.recent.length}>
            {data.recent.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-slate-500"><tr><th className="px-2 py-1">Time</th><th className="px-2 py-1">Person</th><th className="px-2 py-1">Mode</th><th className="px-2 py-1">Result</th><th className="px-2 py-1">Detail</th></tr></thead>
                  <tbody>
                    {data.recent.map((r) => (
                      <tr key={r.id} className="border-t border-slate-100" data-testid={`row-kiosk-audit-${r.id}`}>
                        <td className="whitespace-nowrap px-2 py-1.5">{dateTime(r.scannedAt)}{r.offline ? <span className="ml-1 rounded bg-amber-50 px-1 text-xs text-amber-700">offline</span> : null}</td>
                        <td className="px-2 py-1.5">{r.name ?? <span className="text-slate-400">{r.method === "face" ? "Unrecognised face" : "Unknown QR"}</span>}</td>
                        <td className="px-2 py-1.5 capitalize">{r.mode}{r.method === "face" ? <span className="ml-1 rounded bg-lime-50 px-1 text-xs normal-case text-[#4f8f1d]">face</span> : null}</td>
                        <td className="px-2 py-1.5">
                          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${r.result === "accepted" ? "bg-[#f3faec] text-[#4f8f1d]" : r.result === "duplicate" ? "bg-amber-50 text-amber-700" : "bg-red-50 text-red-700"}`}>
                            {r.result === "accepted" ? (r.action === "check_out" ? "Check-out" : "Check-in") : r.result}
                          </span>
                        </td>
                        <td className="px-2 py-1.5 text-slate-500">{r.result === "accepted" ? "" : r.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty text="No kiosk scans yet." />}
          </Section>
        </>
      )}
      {!data && !error && loading && <p className="text-sm text-slate-500"><QrCode className="mr-2 inline h-4 w-4" />Loading kiosk attendance…</p>}
    </div>
  );
}
