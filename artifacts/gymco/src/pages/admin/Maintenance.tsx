import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Plus, RefreshCw, Save, X } from "lucide-react";

import { AdminCard, AdminLayout } from "@/components/admin/AdminLayout";
import { request } from "@/lib/adminApi";

type Category = { id: number; name: string; sortOrder: number; isActive: boolean };
type Tech = { id: number; name: string; gymId: number | null; gymName: string | null };
type Gym = { id: number; name: string };
type Req = {
  id: number;
  gymId: number;
  gymName: string | null;
  categoryId: number;
  categoryName: string;
  assetId: number | null;
  assetName: string | null;
  kind: string;
  title: string;
  description: string;
  zone: string;
  priority: "low" | "medium" | "high" | "critical";
  status: string;
  assignedStaffId: number | null;
  assignedStaffName: string | null;
  raisedByName: string;
  dueDate: string | null;
  declineNote: string | null;
  resolutionNote: string | null;
  createdAt: string;
  completedAt: string | null;
  partsUsed: { name: string; quantity: number; unit: string }[];
};
type Asset = {
  id: number;
  gymId: number;
  categoryId: number;
  categoryName: string;
  name: string;
  assetCode: string;
  zone: string;
  brand: string;
  model: string;
  status: string;
  pmIntervalDays: number;
  lastServiceDate: string | null;
  nextServiceDate: string | null;
  notes: string;
  openJobs: number;
};
type Part = { id: number; gymId: number; categoryId: number; categoryName: string; name: string; partCode: string; unit: string; quantity: number; minQuantity: number; lowStock: boolean };
type Overview = { requests: Req[]; assets: Asset[]; parts: Part[]; categories: Category[]; technicians: Tech[]; gyms: Gym[] };

const STATUS_LABEL: Record<string, string> = {
  open: "Unassigned",
  assigned: "Awaiting accept",
  accepted: "Accepted",
  in_progress: "In progress",
  on_hold: "On hold",
  completed: "Completed",
  cancelled: "Cancelled",
};
const STATUS_CLS: Record<string, string> = {
  open: "bg-muted text-muted-foreground",
  assigned: "bg-amber-100 text-amber-800",
  accepted: "bg-blue-100 text-blue-800",
  in_progress: "bg-orange-100 text-orange-800",
  on_hold: "bg-red-100 text-red-700",
  completed: "bg-green-100 text-green-800",
  cancelled: "bg-muted text-muted-foreground line-through",
};
const PRIORITY_CLS: Record<string, string> = {
  critical: "bg-red-600 text-white",
  high: "bg-red-100 text-red-700",
  medium: "bg-amber-100 text-amber-800",
  low: "bg-muted text-muted-foreground",
};
const ASSET_STATUS = ["working", "under_repair", "out_of_service", "retired"];
const OPEN = ["open", "assigned", "accepted", "in_progress", "on_hold"];
const input = "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/50";
const nice = (s: string) => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

type Tab = "requests" | "assets" | "parts" | "categories";

export default function AdminMaintenance() {
  const [tab, setTab] = useState<Tab>("requests");
  const [gymId, setGymId] = useState<string>("");
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState("active");
  const [catFilter, setCatFilter] = useState("");
  const [modal, setModal] = useState<ReactNode>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await request<Overview>(`/admin/maintenance/overview${gymId ? `?gymId=${gymId}` : ""}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [gymId]);
  useEffect(() => {
    void load();
  }, [load]);

  const gymName = (id: number) => data?.gyms.find((g) => g.id === id)?.name ?? `Branch ${id}`;

  const requests = useMemo(
    () =>
      (data?.requests ?? []).filter(
        (r) =>
          (statusFilter === "all" || (statusFilter === "active" ? OPEN.includes(r.status) : r.status === statusFilter)) &&
          (!catFilter || String(r.categoryId) === catFilter),
      ),
    [data, statusFilter, catFilter],
  );

  const counts = useMemo(() => {
    const rs = data?.requests ?? [];
    return {
      open: rs.filter((r) => r.status === "open").length,
      awaiting: rs.filter((r) => r.status === "assigned").length,
      working: rs.filter((r) => ["accepted", "in_progress", "on_hold"].includes(r.status)).length,
      done: rs.filter((r) => r.status === "completed").length,
      lowStock: (data?.parts ?? []).filter((p) => p.lowStock).length,
      down: (data?.assets ?? []).filter((a) => a.status === "under_repair" || a.status === "out_of_service").length,
    };
  }, [data]);

  const mutate = async (path: string, method: string, body: unknown) => {
    await request(path, { method, body: JSON.stringify(body) });
    await load();
  };

  const patchRequest = async (r: Req, body: Record<string, unknown>) => {
    try {
      await mutate(`/admin/maintenance/requests/${r.id}`, "PATCH", body);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <AdminLayout
      title="Maintenance"
      actions={
        <button onClick={() => void load()} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted" data-testid="maint-refresh">
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <select className={`${input} max-w-xs`} value={gymId} onChange={(e) => setGymId(e.target.value)} data-testid="maint-branch">
            <option value="">All branches</option>
            {(data?.gyms ?? []).map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <div className="flex gap-1 rounded-xl bg-muted p-1">
            {(["requests", "assets", "parts", "categories"] as Tab[]).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === t ? "bg-background shadow-sm" : "text-muted-foreground"}`}
                data-testid={`maint-tab-${t}`}
              >
                {t === "requests" ? "Service requests" : t === "assets" ? "Equipment" : t === "parts" ? "Spare parts" : "Categories"}
              </button>
            ))}
          </div>
        </div>

        {error ? <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div> : null}

        <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
          {[
            ["Unassigned", counts.open],
            ["Awaiting accept", counts.awaiting],
            ["Being worked", counts.working],
            ["Completed", counts.done],
            ["Equipment down", counts.down],
            ["Low-stock parts", counts.lowStock],
          ].map(([label, n]) => (
            <AdminCard key={label as string} className="p-3">
              <div className="text-xs text-muted-foreground">{label}</div>
              <div className="text-2xl font-bold">{data ? n : "—"}</div>
            </AdminCard>
          ))}
        </div>

        {tab === "requests" ? (
          <AdminCard className="p-4">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <select className={`${input} w-44`} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="active">Open & in progress</option>
                <option value="all">All</option>
                {Object.entries(STATUS_LABEL).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              <select className={`${input} w-52`} value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
                <option value="">All categories</option>
                {(data?.categories ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <div className="flex-1" />
              <button
                className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-3 py-2 text-sm font-semibold text-white hover:bg-orange-600"
                onClick={() => data && setModal(<RequestForm data={data} defaultGym={gymId} onClose={() => setModal(null)} onSaved={load} />)}
                data-testid="maint-new-request"
              >
                <Plus className="h-4 w-4" /> New request
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="py-2 pr-3">#</th>
                    <th className="py-2 pr-3">Request</th>
                    <th className="py-2 pr-3">Branch</th>
                    <th className="py-2 pr-3">Priority</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Technician</th>
                    <th className="py-2 pr-3">Due</th>
                    <th className="py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {requests.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-muted-foreground">
                        {loading ? "Loading…" : "No service requests."}
                      </td>
                    </tr>
                  ) : (
                    requests.map((r) => {
                      const techs = (data?.technicians ?? []).filter((t) => t.gymId === r.gymId);
                      const closed = r.status === "completed" || r.status === "cancelled";
                      const locked = r.status === "in_progress" || r.status === "on_hold";
                      return (
                        <tr key={r.id} className="border-b border-border/60 align-top" data-testid={`maint-row-${r.id}`}>
                          <td className="py-2 pr-3 text-muted-foreground">{r.id}</td>
                          <td className="py-2 pr-3">
                            <div className="font-semibold">{r.title}</div>
                            <div className="text-xs text-muted-foreground">
                              {[r.categoryName, nice(r.kind), r.zone, r.assetName].filter(Boolean).join(" · ")}
                            </div>
                            {r.declineNote && r.status === "open" ? <div className="text-xs text-red-600">Declined: {r.declineNote}</div> : null}
                            {r.resolutionNote ? <div className="text-xs text-green-700">Done: {r.resolutionNote}</div> : null}
                            {r.partsUsed.length ? <div className="text-xs text-muted-foreground">Parts: {r.partsUsed.map((p) => `${p.name} × ${p.quantity}`).join(", ")}</div> : null}
                          </td>
                          <td className="py-2 pr-3">{r.gymName ?? gymName(r.gymId)}</td>
                          <td className="py-2 pr-3">
                            {closed ? (
                              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${PRIORITY_CLS[r.priority]}`}>{nice(r.priority)}</span>
                            ) : (
                              <select className="rounded-md border border-input bg-background px-2 py-1 text-xs" value={r.priority} onChange={(e) => void patchRequest(r, { priority: e.target.value })}>
                                {["low", "medium", "high", "critical"].map((p) => (
                                  <option key={p} value={p}>
                                    {nice(p)}
                                  </option>
                                ))}
                              </select>
                            )}
                          </td>
                          <td className="py-2 pr-3">
                            <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLS[r.status] ?? ""}`}>{STATUS_LABEL[r.status] ?? r.status}</span>
                          </td>
                          <td className="py-2 pr-3">
                            {closed || locked ? (
                              r.assignedStaffName ?? "—"
                            ) : (
                              <select
                                className="rounded-md border border-input bg-background px-2 py-1 text-xs"
                                value={r.assignedStaffId ?? ""}
                                onChange={(e) => void patchRequest(r, { assignedStaffId: e.target.value ? Number(e.target.value) : null })}
                                data-testid={`maint-assign-${r.id}`}
                              >
                                <option value="">Unassigned</option>
                                {techs.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.name}
                                  </option>
                                ))}
                              </select>
                            )}
                            {!closed && !locked && techs.length === 0 ? <div className="text-xs text-muted-foreground">No technicians in this branch</div> : null}
                          </td>
                          <td className="py-2 pr-3 whitespace-nowrap">{r.dueDate ?? "—"}</td>
                          <td className="py-2 text-right">
                            {!closed ? (
                              <button
                                className="text-xs text-red-600 hover:underline"
                                onClick={() => {
                                  if (window.confirm(`Cancel request #${r.id}?`)) void patchRequest(r, { cancel: true });
                                }}
                              >
                                Cancel
                              </button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </AdminCard>
        ) : null}

        {tab === "assets" ? (
          <AdminCard className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm text-muted-foreground">Gym equipment per branch. A service interval creates preventive jobs automatically 3 days before they are due.</div>
              <button
                className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-3 py-2 text-sm font-semibold text-white hover:bg-orange-600"
                onClick={() => data && setModal(<AssetForm data={data} defaultGym={gymId} onClose={() => setModal(null)} onSaved={load} />)}
                data-testid="maint-new-asset"
              >
                <Plus className="h-4 w-4" /> Add equipment
              </button>
            </div>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="py-2 pr-3">Equipment</th>
                  <th className="py-2 pr-3">Branch</th>
                  <th className="py-2 pr-3">Category</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Service schedule</th>
                  <th className="py-2"></th>
                </tr>
              </thead>
              <tbody>
                {(data?.assets ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-muted-foreground">
                      No equipment registered yet.
                    </td>
                  </tr>
                ) : (
                  (data?.assets ?? []).map((a) => (
                    <tr key={a.id} className="border-b border-border/60">
                      <td className="py-2 pr-3">
                        <div className="font-semibold">{a.name}</div>
                        <div className="text-xs text-muted-foreground">{[a.assetCode && `#${a.assetCode}`, a.zone, [a.brand, a.model].filter(Boolean).join(" ")].filter(Boolean).join(" · ")}</div>
                      </td>
                      <td className="py-2 pr-3">{gymName(a.gymId)}</td>
                      <td className="py-2 pr-3">{a.categoryName}</td>
                      <td className="py-2 pr-3">
                        {nice(a.status)}
                        {a.openJobs ? <span className="ml-1 text-xs text-orange-600">({a.openJobs} open)</span> : null}
                      </td>
                      <td className="py-2 pr-3 text-xs">
                        {a.pmIntervalDays ? `Every ${a.pmIntervalDays} days · next ${a.nextServiceDate ?? "—"}` : "—"}
                      </td>
                      <td className="py-2 text-right">
                        <button className="text-xs text-orange-600 hover:underline" onClick={() => data && setModal(<AssetForm data={data} asset={a} defaultGym={gymId} onClose={() => setModal(null)} onSaved={load} />)}>
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </AdminCard>
        ) : null}

        {tab === "parts" ? (
          <AdminCard className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm text-muted-foreground">Spare parts stock per branch. Technicians deduct parts when they complete a job.</div>
              <button
                className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-3 py-2 text-sm font-semibold text-white hover:bg-orange-600"
                onClick={() => data && setModal(<PartForm data={data} defaultGym={gymId} onClose={() => setModal(null)} onSaved={load} />)}
                data-testid="maint-new-part"
              >
                <Plus className="h-4 w-4" /> Add spare part
              </button>
            </div>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="py-2 pr-3">Part</th>
                  <th className="py-2 pr-3">Branch</th>
                  <th className="py-2 pr-3">Category</th>
                  <th className="py-2 pr-3">In stock</th>
                  <th className="py-2 pr-3">Minimum</th>
                  <th className="py-2"></th>
                </tr>
              </thead>
              <tbody>
                {(data?.parts ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-muted-foreground">
                      No spare parts yet.
                    </td>
                  </tr>
                ) : (
                  (data?.parts ?? []).map((p) => (
                    <tr key={p.id} className="border-b border-border/60">
                      <td className="py-2 pr-3">
                        <div className="font-semibold">{p.name}</div>
                        {p.partCode ? <div className="text-xs text-muted-foreground">#{p.partCode}</div> : null}
                      </td>
                      <td className="py-2 pr-3">{gymName(p.gymId)}</td>
                      <td className="py-2 pr-3">{p.categoryName}</td>
                      <td className={`py-2 pr-3 font-semibold ${p.lowStock ? "text-red-600" : ""}`}>
                        {p.quantity} {p.unit}
                      </td>
                      <td className="py-2 pr-3">{p.minQuantity}</td>
                      <td className="py-2 text-right">
                        <button className="text-xs text-orange-600 hover:underline" onClick={() => data && setModal(<PartForm data={data} part={p} defaultGym={gymId} onClose={() => setModal(null)} onSaved={load} />)}>
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </AdminCard>
        ) : null}

        {tab === "categories" ? <CategoriesPanel categories={data?.categories ?? []} onChanged={load} onError={setError} /> : null}
      </div>
      {modal}
    </AdminLayout>
  );
}

function Modal({ title, onClose, children, onSave, saving, error }: { title: string; onClose: () => void; children: ReactNode; onSave: () => void; saving: boolean; error: string }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-card p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold">{title}</h2>
          <button onClick={onClose} aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-3">{children}</div>
        {error ? <div className="mt-3 text-sm text-red-600">{error}</div> : null}
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm">
            Cancel
          </button>
          <button onClick={onSave} disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60" data-testid="maint-modal-save">
            <Save className="h-4 w-4" /> {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}

function L({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function useSaver(onSaved: () => Promise<void>, onClose: () => void) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const save = async (fn: () => Promise<unknown>) => {
    setSaving(true);
    setError("");
    try {
      await fn();
      await onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return { saving, error, setError, save };
}

function RequestForm({ data, defaultGym, onClose, onSaved }: { data: Overview; defaultGym: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const [f, setF] = useState({ gymId: defaultGym, categoryId: "", assetId: "", kind: "breakdown", title: "", description: "", zone: "", priority: "medium", dueDate: "", assignedStaffId: "" });
  const s = useSaver(onSaved, onClose);
  const assets = data.assets.filter((a) => String(a.gymId) === f.gymId && a.status !== "retired" && (!f.categoryId || String(a.categoryId) === f.categoryId));
  const techs = data.technicians.filter((t) => String(t.gymId) === f.gymId);
  return (
    <Modal
      title="New service request"
      onClose={onClose}
      saving={s.saving}
      error={s.error}
      onSave={() => {
        if (!f.gymId || !f.categoryId || f.title.trim().length < 3) return s.setError("Choose a branch and category, and enter a title.");
        void s.save(() =>
          request("/admin/maintenance/requests", {
            method: "POST",
            body: JSON.stringify({
              gymId: Number(f.gymId),
              categoryId: Number(f.categoryId),
              assetId: f.assetId ? Number(f.assetId) : null,
              kind: f.kind,
              title: f.title.trim(),
              description: f.description.trim(),
              zone: f.zone.trim(),
              priority: f.priority,
              dueDate: f.dueDate || null,
              assignedStaffId: f.assignedStaffId ? Number(f.assignedStaffId) : null,
            }),
          }),
        );
      }}
    >
      <L label="Branch">
        <select className={input} value={f.gymId} onChange={(e) => setF({ ...f, gymId: e.target.value, assetId: "", assignedStaffId: "" })}>
          <option value="">Choose branch</option>
          {data.gyms.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </L>
      <L label="Category">
        <select className={input} value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value, assetId: "" })}>
          <option value="">Choose category</option>
          {data.categories.filter((c) => c.isActive).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </L>
      <L label="Equipment (optional)">
        <select
          className={input}
          value={f.assetId}
          onChange={(e) => {
            const a = data.assets.find((x) => String(x.id) === e.target.value);
            setF({ ...f, assetId: e.target.value, zone: a?.zone || f.zone });
          }}
        >
          <option value="">No specific equipment</option>
          {assets.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
              {a.zone ? ` · ${a.zone}` : ""}
            </option>
          ))}
        </select>
      </L>
      <L label="Title">
        <input className={input} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Treadmill – not starting" maxLength={160} />
      </L>
      <div className="grid grid-cols-2 gap-3">
        <L label="Zone / area">
          <input className={input} value={f.zone} onChange={(e) => setF({ ...f, zone: e.target.value })} placeholder="e.g. Cardio Zone" maxLength={80} />
        </L>
        <L label="Type">
          <select className={input} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            <option value="breakdown">Breakdown / repair</option>
            <option value="service">Service request</option>
            <option value="preventive">Preventive</option>
          </select>
        </L>
        <L label="Priority">
          <select className={input} value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
            {["low", "medium", "high", "critical"].map((p) => (
              <option key={p} value={p}>
                {nice(p)}
              </option>
            ))}
          </select>
        </L>
        <L label="Due date">
          <input type="date" className={input} value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />
        </L>
      </div>
      <L label="Assign technician">
        <select className={input} value={f.assignedStaffId} onChange={(e) => setF({ ...f, assignedStaffId: e.target.value })}>
          <option value="">Leave open for any branch technician</option>
          {techs.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        {f.gymId && techs.length === 0 ? <span className="text-xs text-muted-foreground">No technician accounts in this branch yet (Staff Management → category Technicians).</span> : null}
      </L>
      <L label="Details">
        <textarea className={input} rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={2000} />
      </L>
    </Modal>
  );
}

function AssetForm({ data, asset, defaultGym, onClose, onSaved }: { data: Overview; asset?: Asset; defaultGym: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const [f, setF] = useState({
    gymId: asset ? String(asset.gymId) : defaultGym,
    categoryId: asset ? String(asset.categoryId) : "",
    name: asset?.name ?? "",
    assetCode: asset?.assetCode ?? "",
    zone: asset?.zone ?? "",
    brand: asset?.brand ?? "",
    model: asset?.model ?? "",
    status: asset?.status ?? "working",
    pmIntervalDays: asset ? String(asset.pmIntervalDays) : "0",
    lastServiceDate: asset?.lastServiceDate ?? "",
    notes: asset?.notes ?? "",
  });
  const s = useSaver(onSaved, onClose);
  return (
    <Modal
      title={asset ? `Edit · ${asset.name}` : "Add equipment"}
      onClose={onClose}
      saving={s.saving}
      error={s.error}
      onSave={() => {
        const pm = Number(f.pmIntervalDays || 0);
        if (!f.gymId || !f.categoryId || f.name.trim().length < 2) return s.setError("Choose a branch and category, and enter the equipment name.");
        if (!Number.isInteger(pm) || pm < 0 || pm > 730) return s.setError("Service interval must be 0–730 days.");
        const body = { ...f, gymId: Number(f.gymId), categoryId: Number(f.categoryId), name: f.name.trim(), pmIntervalDays: pm, lastServiceDate: f.lastServiceDate || null };
        void s.save(() => request(asset ? `/admin/maintenance/assets/${asset.id}` : "/admin/maintenance/assets", { method: asset ? "PATCH" : "POST", body: JSON.stringify(body) }));
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <L label="Branch">
          <select className={input} value={f.gymId} onChange={(e) => setF({ ...f, gymId: e.target.value })}>
            <option value="">Choose branch</option>
            {data.gyms.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </L>
        <L label="Category">
          <select className={input} value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>
            <option value="">Choose category</option>
            {data.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </L>
      </div>
      <L label="Equipment name">
        <input className={input} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Treadmill 3" maxLength={120} />
      </L>
      <div className="grid grid-cols-2 gap-3">
        <L label="Asset code">
          <input className={input} value={f.assetCode} onChange={(e) => setF({ ...f, assetCode: e.target.value })} maxLength={60} />
        </L>
        <L label="Zone / area">
          <input className={input} value={f.zone} onChange={(e) => setF({ ...f, zone: e.target.value })} placeholder="e.g. Cardio Zone" maxLength={80} />
        </L>
        <L label="Brand">
          <input className={input} value={f.brand} onChange={(e) => setF({ ...f, brand: e.target.value })} maxLength={80} />
        </L>
        <L label="Model">
          <input className={input} value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} maxLength={80} />
        </L>
        <L label="Status">
          <select className={input} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            {ASSET_STATUS.map((st) => (
              <option key={st} value={st}>
                {nice(st)}
              </option>
            ))}
          </select>
        </L>
        <L label="Service every (days, 0 = none)">
          <input type="number" min={0} max={730} className={input} value={f.pmIntervalDays} onChange={(e) => setF({ ...f, pmIntervalDays: e.target.value })} />
        </L>
        <L label="Last service date">
          <input type="date" className={input} value={f.lastServiceDate} onChange={(e) => setF({ ...f, lastServiceDate: e.target.value })} />
        </L>
      </div>
      <L label="Notes">
        <textarea className={input} rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} maxLength={1000} />
      </L>
    </Modal>
  );
}

function PartForm({ data, part, defaultGym, onClose, onSaved }: { data: Overview; part?: Part; defaultGym: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const [f, setF] = useState({
    gymId: part ? String(part.gymId) : defaultGym,
    categoryId: part ? String(part.categoryId) : "0",
    name: part?.name ?? "",
    partCode: part?.partCode ?? "",
    unit: part?.unit ?? "pcs",
    quantity: part ? String(part.quantity) : "0",
    minQuantity: part ? String(part.minQuantity) : "0",
  });
  const s = useSaver(onSaved, onClose);
  return (
    <Modal
      title={part ? `Edit · ${part.name}` : "Add spare part"}
      onClose={onClose}
      saving={s.saving}
      error={s.error}
      onSave={() => {
        const qty = Number(f.quantity);
        const min = Number(f.minQuantity);
        if (!f.gymId || f.name.trim().length < 2) return s.setError("Choose a branch and enter the part name.");
        if (!Number.isInteger(qty) || qty < 0 || !Number.isInteger(min) || min < 0) return s.setError("Stock and minimum must be whole numbers.");
        const body = { gymId: Number(f.gymId), categoryId: Number(f.categoryId), name: f.name.trim(), partCode: f.partCode.trim(), unit: f.unit.trim() || "pcs", quantity: qty, minQuantity: min };
        void s.save(() => request(part ? `/admin/maintenance/parts/${part.id}` : "/admin/maintenance/parts", { method: part ? "PATCH" : "POST", body: JSON.stringify(body) }));
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <L label="Branch">
          <select className={input} value={f.gymId} onChange={(e) => setF({ ...f, gymId: e.target.value })}>
            <option value="">Choose branch</option>
            {data.gyms.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </L>
        <L label="Category">
          <select className={input} value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>
            <option value="0">General</option>
            {data.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </L>
      </div>
      <L label="Part name">
        <input className={input} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Treadmill belt" maxLength={120} />
      </L>
      <div className="grid grid-cols-2 gap-3">
        <L label="Part code">
          <input className={input} value={f.partCode} onChange={(e) => setF({ ...f, partCode: e.target.value })} maxLength={60} />
        </L>
        <L label="Unit">
          <input className={input} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} maxLength={20} />
        </L>
        <L label="In stock">
          <input type="number" min={0} className={input} value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} />
        </L>
        <L label="Low-stock alert at">
          <input type="number" min={0} className={input} value={f.minQuantity} onChange={(e) => setF({ ...f, minQuantity: e.target.value })} />
        </L>
      </div>
    </Modal>
  );
}

function CategoriesPanel({ categories, onChanged, onError }: { categories: Category[]; onChanged: () => Promise<void>; onError: (m: string) => void }) {
  const [name, setName] = useState("");
  const [edits, setEdits] = useState<Record<number, string>>({});
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await onChanged();
    } catch (e) {
      onError((e as Error).message);
    }
  };
  return (
    <AdminCard className="p-4">
      <div className="mb-3 text-sm text-muted-foreground">Maintenance categories group requests, equipment and spare parts. Hidden categories stay on old records but can't be chosen for new ones.</div>
      <div className="mb-4 flex gap-2">
        <input className={`${input} max-w-sm`} value={name} onChange={(e) => setName(e.target.value)} placeholder="New category, e.g. Steam & Sauna" maxLength={80} data-testid="maint-cat-name" />
        <button
          className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-3 py-2 text-sm font-semibold text-white hover:bg-orange-600"
          onClick={() => {
            if (name.trim().length < 2) return onError("Enter a category name.");
            void run(() => request("/admin/maintenance/categories", { method: "POST", body: JSON.stringify({ name: name.trim() }) })).then(() => setName(""));
          }}
          data-testid="maint-cat-add"
        >
          <Plus className="h-4 w-4" /> Add
        </button>
      </div>
      <div className="divide-y divide-border">
        {categories.map((c) => (
          <div key={c.id} className="flex items-center gap-3 py-2">
            <input className={`${input} max-w-sm`} value={edits[c.id] ?? c.name} onChange={(e) => setEdits({ ...edits, [c.id]: e.target.value })} maxLength={80} />
            {edits[c.id] !== undefined && edits[c.id] !== c.name ? (
              <button
                className="text-sm text-orange-600 hover:underline"
                onClick={() =>
                  void run(() => request(`/admin/maintenance/categories/${c.id}`, { method: "PATCH", body: JSON.stringify({ name: edits[c.id].trim() }) })).then(() =>
                    setEdits((prev) => {
                      const n = { ...prev };
                      delete n[c.id];
                      return n;
                    }),
                  )
                }
              >
                Save
              </button>
            ) : null}
            <label className="ml-auto flex items-center gap-2 text-sm">
              <input type="checkbox" checked={c.isActive} onChange={(e) => void run(() => request(`/admin/maintenance/categories/${c.id}`, { method: "PATCH", body: JSON.stringify({ isActive: e.target.checked }) }))} />
              Active
            </label>
          </div>
        ))}
      </div>
    </AdminCard>
  );
}
