import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Building2, KeyRound, Power, Save, Store, Trash2, UserPlus, X } from "lucide-react";

import { AdminCard, AdminLayout } from "@/components/admin/AdminLayout";
import { adminApi, request } from "@/lib/adminApi";
import { FranchiseConsultantsPanel } from "@/components/admin/FranchiseConsultants";

type Gym = { id: number; name: string; area?: string };
type Franchisee = {
  id: number;
  name: string;
  username: string;
  email: string;
  phone: string;
  gymIds: number[];
  utilizationTarget: number;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
};

const api = {
  list: () => request<Franchisee[]>("/admin/franchisees"),
  create: (body: Record<string, unknown>) => request<Franchisee>("/admin/franchisees", { method: "POST", body: JSON.stringify(body) }),
  update: (id: number, body: Record<string, unknown>) => request<Franchisee>(`/admin/franchisees/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  resetPassword: (id: number, password: string) =>
    request<{ ok: true }>(`/admin/franchisees/${id}/reset-password`, { method: "POST", body: JSON.stringify({ password }) }),
  remove: (id: number) => request<{ ok: true }>(`/admin/franchisees/${id}`, { method: "DELETE" }),
};

const input = "w-full px-3 py-2 rounded-lg bg-background border border-input text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-orange-500/50";
const label = "text-xs uppercase tracking-wide block mb-1.5 text-muted-foreground";

function BranchPicker({ gyms, selected, onToggle }: { gyms: Gym[]; selected: number[]; onToggle: (id: number) => void }) {
  return (
    <div className="max-h-48 overflow-y-auto rounded-lg border border-border bg-background divide-y divide-border">
      {gyms.length === 0 ? (
        <div className="px-3 py-3 text-sm text-muted-foreground">No branches yet.</div>
      ) : (
        gyms.map((g) => (
          <label key={g.id} className="flex items-center gap-2.5 px-3 py-2 cursor-pointer hover:bg-muted/60">
            <input type="checkbox" checked={selected.includes(g.id)} onChange={() => onToggle(g.id)} className="h-4 w-4 accent-orange-500" data-testid={`check-franchise-branch-${g.id}`} />
            <span className="text-sm text-foreground">{g.name}</span>
          </label>
        ))
      )}
    </div>
  );
}

const toggleIn = (list: number[], id: number) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

function CreateForm({ gyms, onCreated }: { gyms: Gym[]; onCreated: () => void }) {
  const [f, setF] = useState({ name: "", username: "", email: "", phone: "", password: "" });
  const [gymIds, setGymIds] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (gymIds.length === 0) {
      setErr("Select at least one branch for this franchisee.");
      return;
    }
    setBusy(true);
    try {
      await api.create({ ...f, gymIds });
      setF({ name: "", username: "", email: "", phone: "", password: "" });
      setGymIds([]);
      setOk(true);
      onCreated();
      setTimeout(() => setOk(false), 2500);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const field = (key: keyof typeof f, title: string, extra: Record<string, unknown> = {}) => (
    <div>
      <label className={label}>{title}</label>
      <input required className={input} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} autoComplete="off" data-testid={`input-franchise-${key}`} {...extra} />
    </div>
  );

  return (
    <AdminCard className="p-6">
      <div className="flex items-center gap-2 mb-4">
        <UserPlus className="h-5 w-5 text-orange-500" />
        <h2 className="text-lg font-bold text-card-foreground">Create Franchisee Login</h2>
      </div>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {field("name", "Franchisee name", { placeholder: "Owner / company name" })}
          {field("username", "Username", { placeholder: "e.g. marathahalli.owner", minLength: 3 })}
          {field("email", "Email ID", { type: "email", placeholder: "owner@example.com" })}
          {field("password", "Password", { type: "text", minLength: 6, placeholder: "At least 6 characters" })}
          <div>
            <label className={label}>Phone (optional)</label>
            <input className={input} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="Mobile number" data-testid="input-franchise-phone" />
          </div>
        </div>
        <div>
          <label className={label}>Franchise branches ({gymIds.length} selected)</label>
          <BranchPicker gyms={gyms} selected={gymIds} onToggle={(id) => setGymIds((p) => toggleIn(p, id))} />
        </div>
        {err && <div className="text-sm rounded-lg p-3 text-red-700 bg-red-50 border border-red-200">{err}</div>}
        {ok && (
          <div className="text-sm rounded-lg p-3 text-emerald-800 bg-emerald-50 border border-emerald-200">
            Franchisee created. They can sign in on the Iconic Fitness app with <strong>Franchisee Login</strong>.
          </div>
        )}
        <button disabled={busy} className="px-5 py-2.5 rounded-lg bg-orange-500 hover:bg-orange-600 text-white font-semibold disabled:opacity-60" data-testid="button-create-franchisee">
          {busy ? "Creating…" : "Create Franchisee"}
        </button>
      </form>
    </AdminCard>
  );
}

function Row({ row, gyms, onChanged }: { row: Franchisee; gyms: Gym[]; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [gymIds, setGymIds] = useState(row.gymIds);
  const [email, setEmail] = useState(row.email);
  const [pwd, setPwd] = useState("");
  const [resetting, setResetting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const name = useMemo(() => new Map(gyms.map((g) => [g.id, g.name])), [gyms]);

  const run = async (fn: () => Promise<unknown>, done?: () => void) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      done?.();
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr className="align-top border-b border-border" data-testid={`row-franchisee-${row.id}`}>
      <td className="px-5 py-4">
        <div className="font-medium text-foreground">{row.name}</div>
        <div className="text-xs mt-1 text-muted-foreground">@{row.username}</div>
        {editing ? (
          <input className={`${input} mt-2 text-xs`} value={email} onChange={(e) => setEmail(e.target.value)} data-testid={`input-edit-franchise-email-${row.id}`} />
        ) : (
          <div className="text-xs text-muted-foreground">{row.email}</div>
        )}
        {row.phone && <div className="text-xs text-muted-foreground">{row.phone}</div>}
        <span className={`inline-block mt-2 text-[11px] px-2 py-0.5 rounded-full ${row.isActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
          {row.isActive ? "Active" : "Disabled"}
        </span>
      </td>
      <td className="px-5 py-4">
        {editing ? (
          <div className="space-y-2 w-72 max-w-full">
            <BranchPicker gyms={gyms} selected={gymIds} onToggle={(id) => setGymIds((p) => toggleIn(p, id))} />
            <div className="flex gap-1.5">
              <button
                onClick={() => void run(() => api.update(row.id, { gymIds, email }), () => setEditing(false))}
                disabled={busy}
                className="text-xs px-3 py-1.5 rounded border bg-orange-50 text-orange-700 border-orange-200 inline-flex items-center gap-1 disabled:opacity-50"
                data-testid={`button-save-franchisee-${row.id}`}
              >
                <Save className="h-3 w-3" /> Save
              </button>
              <button onClick={() => { setEditing(false); setGymIds(row.gymIds); setEmail(row.email); }} className="text-xs px-3 py-1.5 rounded border bg-background border-border inline-flex items-center gap-1">
                <X className="h-3 w-3" /> Cancel
              </button>
            </div>
          </div>
        ) : row.gymIds.length === 0 ? (
          <span className="text-xs text-amber-700">No branches assigned</span>
        ) : (
          <div className="flex flex-wrap gap-1.5 max-w-md">
            {row.gymIds.map((id) => (
              <span key={id} className="text-[11px] px-2 py-1 rounded-md border bg-muted text-foreground border-border">{name.get(id) ?? `#${id}`}</span>
            ))}
          </div>
        )}
      </td>
      <td className="px-5 py-4 text-xs text-muted-foreground">
        {row.lastLoginAt ? new Date(row.lastLoginAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "Never"}
      </td>
      <td className="px-5 py-4">
        <div className="flex flex-col gap-2">
          {!editing && (
            <button onClick={() => setEditing(true)} className="text-xs px-3 py-1.5 rounded border bg-background border-border inline-flex items-center gap-1 w-fit" data-testid={`button-edit-franchisee-${row.id}`}>
              <Building2 className="h-3 w-3" /> Edit branches / email
            </button>
          )}
          {resetting ? (
            <div className="flex gap-1">
              <input value={pwd} onChange={(e) => setPwd(e.target.value)} placeholder="New password" className="text-xs px-2 py-1 rounded border w-32 bg-background border-input" data-testid={`input-franchise-reset-${row.id}`} />
              <button
                disabled={busy || pwd.length < 6}
                onClick={() => void run(() => api.resetPassword(row.id, pwd), () => { setPwd(""); setResetting(false); setNote("Password updated"); })}
                className="text-xs px-2 py-1 rounded border bg-orange-50 text-orange-700 border-orange-200 disabled:opacity-40"
              >
                Set
              </button>
              <button onClick={() => { setResetting(false); setPwd(""); }} className="text-xs px-2 py-1 rounded border bg-background border-border">Cancel</button>
            </div>
          ) : (
            <button onClick={() => { setResetting(true); setNote(null); }} className="text-xs px-3 py-1.5 rounded border bg-background border-border inline-flex items-center gap-1 w-fit" data-testid={`button-reset-franchisee-${row.id}`}>
              <KeyRound className="h-3 w-3" /> Reset password
            </button>
          )}
          <button
            onClick={() => void run(() => api.update(row.id, { isActive: !row.isActive }))}
            disabled={busy}
            className="text-xs px-3 py-1.5 rounded border bg-background border-border inline-flex items-center gap-1 w-fit"
            data-testid={`button-toggle-franchisee-${row.id}`}
          >
            <Power className="h-3 w-3" /> {row.isActive ? "Disable login" : "Enable login"}
          </button>
          <button
            onClick={() => { if (window.confirm(`Delete franchisee "${row.name}"?`)) void run(() => api.remove(row.id)); }}
            disabled={busy}
            className="text-xs px-3 py-1.5 rounded border inline-flex items-center gap-1 w-fit bg-red-50 text-red-700 border-red-200 hover:bg-red-100"
            data-testid={`button-delete-franchisee-${row.id}`}
          >
            <Trash2 className="h-3 w-3" /> Delete
          </button>
          {note && <div className="text-xs text-emerald-700">{note}</div>}
          {err && <div className="text-xs text-red-700" role="alert">{err}</div>}
        </div>
      </td>
    </tr>
  );
}

export default function AdminFranchisees() {
  const [rows, setRows] = useState<Franchisee[]>([]);
  const [gyms, setGyms] = useState<Gym[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"franchisees" | "consultants">("franchisees");

  const load = useCallback(async () => {
    try {
      const [list, gymList] = await Promise.all([api.list(), adminApi.gyms.list()]);
      setRows(list);
      setGyms((gymList as Gym[]).map((g) => ({ id: g.id, name: g.name.trim(), area: g.area })).sort((a, b) => a.name.localeCompare(b.name)));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load franchisees");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <AdminLayout title="Franchisees">
      <div className="space-y-6">
        <div className="inline-flex rounded-lg border border-border bg-muted p-1" role="tablist">
          {([["franchisees", "Franchisees"], ["consultants", "Franchise Consultants"]] as const).map(([value, text]) => (
            <button
              key={value}
              role="tab"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
              className={`px-4 py-1.5 rounded-md text-sm font-semibold ${tab === value ? "bg-orange-500 text-white" : "text-muted-foreground hover:text-foreground"}`}
              data-testid={`tab-${value}`}
            >
              {text}
            </button>
          ))}
        </div>
        {tab === "consultants" ? <FranchiseConsultantsPanel /> : <>
        <div className="rounded-lg px-4 py-3 text-sm bg-orange-50 border border-orange-200 text-orange-900 flex gap-2">
          <Store className="h-4 w-4 mt-0.5 shrink-0" />
          <span>
            Franchisees sign in on the Iconic Fitness mobile app using <strong>Franchisee Login</strong> (username or email + password). They see the
            live dashboard — members, revenue, appointments, team, PT, diet, physio, maintenance and reports — only for the branches you assign here.
          </span>
        </div>
        <CreateForm gyms={gyms} onCreated={load} />
        <AdminCard className="p-0 overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wider text-card-foreground">All Franchisees</h2>
            <span className="text-xs text-muted-foreground">{rows.length} total</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide border-b text-muted-foreground border-border">
                  <th className="px-5 py-3">Franchisee / Login</th>
                  <th className="px-5 py-3">Branches</th>
                  <th className="px-5 py-3">Last login</th>
                  <th className="px-5 py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={4} className="px-5 py-8 text-center text-muted-foreground">Loading…</td></tr>
                ) : error ? (
                  <tr><td colSpan={4} className="px-5 py-8 text-center text-red-700">{error}</td></tr>
                ) : rows.length === 0 ? (
                  <tr><td colSpan={4} className="px-5 py-8 text-center text-muted-foreground">No franchisees yet.</td></tr>
                ) : (
                  rows.map((r) => <Row key={r.id} row={r} gyms={gyms} onChanged={load} />)
                )}
              </tbody>
            </table>
          </div>
        </AdminCard>
        </>}
      </div>
    </AdminLayout>
  );
}
