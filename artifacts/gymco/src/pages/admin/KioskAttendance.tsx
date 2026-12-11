import { useCallback, useEffect, useState } from "react";
import { Copy, Loader2, MonitorSmartphone, Plus, Power, RefreshCcw, Save } from "lucide-react";
import { AdminCard, AdminLayout } from "@/components/admin/AdminLayout";
import { KioskAttendanceDashboard } from "@/components/kiosk/KioskAttendanceDashboard";
import { FaceEnrolment } from "@/components/kiosk/FaceEnrolment";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const API = `${import.meta.env.BASE_URL}api`;
const TZ = "Asia/Kolkata";

type Device = {
  id: number; gymId: number; gymName: string; name: string; pairedAt: string | null; revokedAt: string | null;
  lastSeenAt: string | null; cameraStatus: string | null; queueBacklog: number; appVersion: string | null; pairingExpiresAt: string | null;
};
type Gym = { id: number; name: string };
type Issued = { deviceId: number; code: string; expiresAt: string };

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, { ...init, credentials: "include", headers: { "content-type": "application/json" } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? "Request failed");
  return body as T;
}
const fmt = (iso: string | null) => iso ? new Date(iso).toLocaleString("en-IN", { timeZone: TZ, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

export default function AdminKioskAttendance() {
  const [tab, setTab] = useState<"dashboard" | "devices" | "face">("dashboard");
  return (
    <AdminLayout title="Kiosk attendance">
      <div className="mb-4 flex gap-2" role="tablist">
        {(["dashboard", "devices", "face"] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} data-testid={`tab-kiosk-${t}`}
            className={`rounded-md px-4 py-2 text-sm font-semibold ${tab === t ? "bg-[#7fc240] text-[#10210a]" : "border border-slate-200 bg-white text-slate-600"}`}>
            {t === "dashboard" ? "Attendance dashboard" : t === "devices" ? "Devices & shifts" : "Face enrolment"}
          </button>
        ))}
      </div>
      {tab === "dashboard" ? <KioskAttendanceDashboard scope="admin" /> : tab === "devices" ? <Devices /> : <AdminCard className="p-5"><FaceEnrolment scope="admin" /></AdminCard>}
    </AdminLayout>
  );
}

function Devices() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [gyms, setGyms] = useState<Gym[]>([]);
  const [gymId, setGymId] = useState("");
  const [name, setName] = useState("");
  const [issued, setIssued] = useState<Issued | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [shift, setShift] = useState({ gymId: "", shiftStart: "09:30", graceMinutes: 15 });

  const load = useCallback(async () => {
    try {
      const [d, dash] = await Promise.all([
        api<Device[]>("/admin/kiosk/devices"),
        api<{ branches: Gym[] }>("/admin/kiosk/dashboard"),
      ]);
      setDevices(d);
      setGyms(dash.branches);
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "Could not load kiosks." });
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try { await fn(); await load(); } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "Request failed." });
    } finally { setBusy(false); }
  };

  const kioskUrl = `${window.location.origin}${import.meta.env.BASE_URL}kiosk`;

  return (
    <div className="space-y-5">
      {message && <div className={`rounded-md px-4 py-3 text-sm ${message.tone === "ok" ? "bg-[#f3faec] text-[#4f8f1d]" : "bg-red-50 text-red-700"}`} role="status">{message.text}</div>}

      <AdminCard className="p-5">
        <h3 className="mb-1 font-semibold">Register a kiosk tablet</h3>
        <p className="mb-4 text-sm text-slate-500">
          Open <span className="font-mono text-slate-700">{kioskUrl}</span> on the tablet, add it to the home screen, then enter the one-time code. Codes expire after 15 minutes.
        </p>
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const r = await api<Issued>("/admin/kiosk/devices", { method: "POST", body: JSON.stringify({ gymId: Number(gymId), name }) });
            setIssued(r);
            setName("");
          });
        }}>
          <div>
            <Label htmlFor="kiosk-gym">Branch</Label>
            <select id="kiosk-gym" className="mt-1 h-10 rounded-md border border-slate-300 bg-white px-3 text-sm" value={gymId} onChange={(e) => setGymId(e.target.value)} required data-testid="select-new-kiosk-branch">
              <option value="">Choose branch</option>
              {gyms.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </div>
          <div>
            <Label htmlFor="kiosk-name">Kiosk name</Label>
            <Input id="kiosk-name" className="mt-1 w-64" value={name} onChange={(e) => setName(e.target.value)} placeholder="Front desk tablet" required minLength={2} data-testid="input-kiosk-name" />
          </div>
          <Button type="submit" disabled={busy || !gymId || name.trim().length < 2} data-testid="button-create-kiosk">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Create pairing code
          </Button>
        </form>
        {issued && (
          <div className="mt-4 flex flex-wrap items-center gap-4 rounded-lg border-2 border-dashed border-[#7fc240] bg-[#f3faec] p-4" data-testid="text-pairing-code">
            <span className="font-mono text-3xl font-bold tracking-[0.3em]">{issued.code}</span>
            <span className="text-sm text-slate-600">Kiosk #{issued.deviceId} · valid until {fmt(issued.expiresAt)}. Shown once.</span>
            <Button type="button" variant="outline" onClick={() => void navigator.clipboard?.writeText(issued.code)}><Copy className="h-4 w-4" /> Copy</Button>
          </div>
        )}
      </AdminCard>

      <AdminCard className="p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-semibold">Kiosk devices</h3>
          <Button type="button" variant="outline" onClick={() => void load()}><RefreshCcw className="h-4 w-4" /> Refresh</Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-slate-500">
              <tr><th className="px-2 py-2">Kiosk</th><th className="px-2 py-2">Branch</th><th className="px-2 py-2">Status</th><th className="px-2 py-2">Last heartbeat</th><th className="px-2 py-2">Camera / queue</th><th className="px-2 py-2" /></tr>
            </thead>
            <tbody>
              {devices.map((d) => (
                <tr key={d.id} className="border-t border-slate-100" data-testid={`row-admin-kiosk-${d.id}`}>
                  <td className="px-2 py-2"><MonitorSmartphone className="mr-2 inline h-4 w-4 text-slate-400" />{d.name} <span className="text-slate-400">#{d.id}</span></td>
                  <td className="px-2 py-2">{d.gymName}</td>
                  <td className="px-2 py-2">
                    {d.revokedAt ? <span className="text-slate-400">Revoked {fmt(d.revokedAt)}</span>
                      : d.pairedAt ? <span className="text-[#4f8f1d]">Paired {fmt(d.pairedAt)}</span>
                      : d.pairingExpiresAt ? <span className="text-amber-700">Waiting for code (until {fmt(d.pairingExpiresAt)})</span>
                      : <span className="text-amber-700">Not paired</span>}
                  </td>
                  <td className="px-2 py-2">{fmt(d.lastSeenAt)}</td>
                  <td className="px-2 py-2 text-slate-500">{d.cameraStatus ?? "—"} · {d.queueBacklog} queued{d.appVersion ? ` · ${d.appVersion}` : ""}</td>
                  <td className="whitespace-nowrap px-2 py-2 text-right">
                    {!d.revokedAt && (
                      <>
                        <Button type="button" variant="outline" size="sm" disabled={busy} data-testid={`button-repair-kiosk-${d.id}`}
                          onClick={() => {
                            if (d.pairedAt && !window.confirm("A new code replaces this tablet's credential. The current tablet will stop scanning until it is paired again. Continue?")) return;
                            void run(async () => setIssued(await api<Issued>(`/admin/kiosk/devices/${d.id}/pairing-code`, { method: "POST", body: "{}" })));
                          }}>New code</Button>{" "}
                        <Button type="button" variant="outline" size="sm" disabled={busy} className="!bg-none text-red-700" data-testid={`button-revoke-kiosk-${d.id}`}
                          onClick={() => {
                            const reason = window.prompt("Revoke this kiosk? It stops scanning immediately. Reason (optional):");
                            if (reason === null) return;
                            void run(async () => {
                              await api(`/admin/kiosk/devices/${d.id}/revoke`, { method: "POST", body: JSON.stringify({ reason: reason || undefined }) });
                              setMessage({ tone: "ok", text: `${d.name} was revoked.` });
                            });
                          }}><Power className="h-4 w-4" /> Revoke</Button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {!devices.length && <tr><td colSpan={6} className="px-2 py-6 text-center text-slate-400">No kiosks registered yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </AdminCard>

      <AdminCard className="p-5">
        <h3 className="mb-1 font-semibold">Staff shift start (late arrivals)</h3>
        <p className="mb-4 text-sm text-slate-500">Staff whose first kiosk check-in of the day is after shift start plus grace show as late. Default is 09:30 with 15 minutes grace.</p>
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api(`/admin/kiosk/settings/${shift.gymId}`, { method: "PUT", body: JSON.stringify({ shiftStart: shift.shiftStart, graceMinutes: shift.graceMinutes }) });
            setMessage({ tone: "ok", text: "Shift rule saved." });
          });
        }}>
          <div>
            <Label htmlFor="shift-gym">Branch</Label>
            <select id="shift-gym" className="mt-1 h-10 rounded-md border border-slate-300 bg-white px-3 text-sm" value={shift.gymId} onChange={(e) => setShift({ ...shift, gymId: e.target.value })} required>
              <option value="">Choose branch</option>
              {gyms.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </div>
          <div><Label htmlFor="shift-start">Shift start</Label><Input id="shift-start" type="time" className="mt-1" value={shift.shiftStart} onChange={(e) => setShift({ ...shift, shiftStart: e.target.value })} required /></div>
          <div><Label htmlFor="shift-grace">Grace (minutes)</Label><Input id="shift-grace" type="number" min={0} max={240} className="mt-1 w-28" value={shift.graceMinutes} onChange={(e) => setShift({ ...shift, graceMinutes: Number(e.target.value) })} /></div>
          <Button type="submit" disabled={busy || !shift.gymId}><Save className="h-4 w-4" /> Save</Button>
        </form>
      </AdminCard>
    </div>
  );
}
