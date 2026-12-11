import { useCallback, useEffect, useState, type FormEvent } from "react";
import { KeyRound, Pencil, Power, Save, Trash2, UserPlus, X } from "lucide-react";

import { AdminCard } from "@/components/admin/AdminLayout";
import { request } from "@/lib/adminApi";

type Consultant = {
  id: number;
  name: string;
  username: string;
  email: string;
  mobile: string;
  designation: string;
  city: string;
  monthlyTarget: number;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  stats?: { leads: number; openLeads: number; wonThisMonth: number };
};

const api = {
  list: () => request<Consultant[]>("/admin/franchise-consultants"),
  create: (body: Record<string, unknown>) => request<Consultant>("/admin/franchise-consultants", { method: "POST", body: JSON.stringify(body) }),
  update: (id: number, body: Record<string, unknown>) =>
    request<Consultant>(`/admin/franchise-consultants/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  resetPassword: (id: number, password: string) =>
    request<{ ok: true }>(`/admin/franchise-consultants/${id}/reset-password`, { method: "POST", body: JSON.stringify({ password }) }),
  remove: (id: number) => request<{ ok: true }>(`/admin/franchise-consultants/${id}`, { method: "DELETE" }),
};

const input = "w-full px-3 py-2 rounded-lg bg-background border border-input text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-orange-500/50";
const label = "text-xs uppercase tracking-wide block mb-1.5 text-muted-foreground";
const blank = { name: "", username: "", email: "", mobile: "", password: "", designation: "Franchise Consultant", city: "", monthlyTarget: "15" };

function CreateForm({ onCreated }: { onCreated: () => void }) {
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    const target = Number(f.monthlyTarget);
    if (!Number.isInteger(target) || target < 1) {
      setErr("Monthly deal target must be a whole number of at least 1.");
      return;
    }
    setBusy(true);
    try {
      await api.create({ ...f, monthlyTarget: target });
      setF(blank);
      setOk(true);
      onCreated();
      setTimeout(() => setOk(false), 3000);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const field = (key: keyof typeof blank, text: string, extra: Record<string, unknown> = {}) => (
    <div>
      <label className={label}>{text}</label>
      <input
        className={input}
        value={f[key]}
        onChange={(e) => setF({ ...f, [key]: e.target.value })}
        required
        data-testid={`input-fc-${key}`}
        {...extra}
      />
    </div>
  );

  return (
    <AdminCard className="p-6">
      <div className="flex items-center gap-2 mb-4">
        <UserPlus className="h-5 w-5 text-orange-500" />
        <h2 className="text-lg font-bold text-card-foreground">Create Franchise Consultant Login</h2>
      </div>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {field("name", "Full name", { placeholder: "e.g. Rohit Kumar", minLength: 2 })}
          {field("username", "Username", { placeholder: "e.g. rohit.fc", minLength: 3 })}
          {field("password", "Password", { type: "text", minLength: 6, placeholder: "At least 6 characters" })}
          {field("mobile", "Mobile number", { type: "tel", placeholder: "10-digit mobile", inputMode: "numeric" })}
          {field("email", "Email ID", { type: "email", placeholder: "consultant@example.com" })}
          {field("designation", "Designation", { required: false })}
          {field("city", "City / territory", { required: false, placeholder: "e.g. Bengaluru" })}
          {field("monthlyTarget", "Monthly deal target", { type: "number", min: 1, max: 1000 })}
        </div>
        {err && <div className="text-sm rounded-lg p-3 text-red-700 bg-red-50 border border-red-200">{err}</div>}
        {ok && (
          <div className="text-sm rounded-lg p-3 text-emerald-800 bg-emerald-50 border border-emerald-200">
            Consultant created. They sign in on the Iconic Fitness app with <strong>Franchisee Login → Franchise Consultant</strong> using their
            username, email or mobile number and this password.
          </div>
        )}
        <button disabled={busy} className="px-5 py-2.5 rounded-lg bg-orange-500 hover:bg-orange-600 text-white font-semibold disabled:opacity-60" data-testid="button-create-fc">
          {busy ? "Creating…" : "Create Consultant"}
        </button>
      </form>
    </AdminCard>
  );
}

function Row({ row, onChanged }: { row: Consultant; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ ...row, monthlyTarget: String(row.monthlyTarget) });
  const [pwd, setPwd] = useState("");
  const [resetting, setResetting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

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

  const edit = (key: "name" | "username" | "email" | "mobile" | "designation" | "city" | "monthlyTarget", text: string) => (
    <label className="block">
      <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{text}</span>
      <input
        className={`${input} text-xs py-1.5`}
        value={draft[key]}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
        data-testid={`input-edit-fc-${key}-${row.id}`}
      />
    </label>
  );

  return (
    <tr className="align-top border-b border-border" data-testid={`row-fc-${row.id}`}>
      <td className="px-5 py-4">
        {editing ? (
          <div className="grid grid-cols-2 gap-2 w-[420px] max-w-full">
            {edit("name", "Name")}
            {edit("username", "Username")}
            {edit("mobile", "Mobile")}
            {edit("email", "Email")}
            {edit("designation", "Designation")}
            {edit("city", "City")}
            {edit("monthlyTarget", "Monthly target")}
            <div className="col-span-2 flex gap-1.5">
              <button
                disabled={busy}
                onClick={() =>
                  void run(
                    () =>
                      api.update(row.id, {
                        name: draft.name,
                        username: draft.username,
                        mobile: draft.mobile,
                        email: draft.email,
                        designation: draft.designation,
                        city: draft.city,
                        monthlyTarget: Number(draft.monthlyTarget),
                      }),
                    () => setEditing(false),
                  )
                }
                className="text-xs px-3 py-1.5 rounded border bg-orange-50 text-orange-700 border-orange-200 inline-flex items-center gap-1 disabled:opacity-50"
                data-testid={`button-save-fc-${row.id}`}
              >
                <Save className="h-3 w-3" /> Save
              </button>
              <button
                onClick={() => { setEditing(false); setDraft({ ...row, monthlyTarget: String(row.monthlyTarget) }); setErr(null); }}
                className="text-xs px-3 py-1.5 rounded border bg-background border-border inline-flex items-center gap-1"
              >
                <X className="h-3 w-3" /> Cancel
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="font-medium text-foreground">{row.name}</div>
            <div className="text-xs mt-0.5 text-muted-foreground">@{row.username} · {row.designation}</div>
            <div className="text-xs text-muted-foreground">{row.mobile}{row.email ? ` · ${row.email}` : ""}</div>
            {row.city && <div className="text-xs text-muted-foreground">{row.city}</div>}
            <span className={`inline-block mt-2 text-[11px] px-2 py-0.5 rounded-full ${row.isActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
              {row.isActive ? "Active" : "Disabled"}
            </span>
          </>
        )}
      </td>
      <td className="px-5 py-4 text-xs text-foreground whitespace-nowrap">
        <div>Leads: <strong>{row.stats?.leads ?? 0}</strong> ({row.stats?.openLeads ?? 0} open)</div>
        <div className="mt-1">Deals this month: <strong>{row.stats?.wonThisMonth ?? 0}</strong> / {row.monthlyTarget}</div>
      </td>
      <td className="px-5 py-4 text-xs text-muted-foreground">
        {row.lastLoginAt ? new Date(row.lastLoginAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "Never"}
      </td>
      <td className="px-5 py-4">
        <div className="flex flex-col gap-2">
          {!editing && (
            <button onClick={() => setEditing(true)} className="text-xs px-3 py-1.5 rounded border bg-background border-border inline-flex items-center gap-1 w-fit" data-testid={`button-edit-fc-${row.id}`}>
              <Pencil className="h-3 w-3" /> Edit details
            </button>
          )}
          {resetting ? (
            <div className="flex gap-1">
              <input value={pwd} onChange={(e) => setPwd(e.target.value)} placeholder="New password" className="text-xs px-2 py-1 rounded border w-32 bg-background border-input" data-testid={`input-fc-reset-${row.id}`} />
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
            <button onClick={() => { setResetting(true); setNote(null); }} className="text-xs px-3 py-1.5 rounded border bg-background border-border inline-flex items-center gap-1 w-fit" data-testid={`button-reset-fc-${row.id}`}>
              <KeyRound className="h-3 w-3" /> Reset password
            </button>
          )}
          <button
            onClick={() => void run(() => api.update(row.id, { isActive: !row.isActive }))}
            disabled={busy}
            className="text-xs px-3 py-1.5 rounded border bg-background border-border inline-flex items-center gap-1 w-fit"
            data-testid={`button-toggle-fc-${row.id}`}
          >
            <Power className="h-3 w-3" /> {row.isActive ? "Disable login" : "Enable login"}
          </button>
          <button
            onClick={() => {
              if (window.confirm(`Delete consultant "${row.name}"? Their leads and activity history will also be deleted.`)) void run(() => api.remove(row.id));
            }}
            disabled={busy}
            className="text-xs px-3 py-1.5 rounded border inline-flex items-center gap-1 w-fit bg-red-50 text-red-700 border-red-200 hover:bg-red-100"
            data-testid={`button-delete-fc-${row.id}`}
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

export function FranchiseConsultantsPanel() {
  const [rows, setRows] = useState<Consultant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await api.list());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load consultants");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <CreateForm onCreated={load} />
      <AdminCard className="p-0 overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex items-center justify-between">
          <h2 className="text-sm font-bold uppercase tracking-wider text-card-foreground">All Franchise Consultants</h2>
          <span className="text-xs text-muted-foreground">{rows.length} total</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide border-b text-muted-foreground border-border">
                <th className="px-5 py-3">Consultant / Login</th>
                <th className="px-5 py-3">Pipeline</th>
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
                <tr><td colSpan={4} className="px-5 py-8 text-center text-muted-foreground">No franchise consultants yet.</td></tr>
              ) : (
                rows.map((r) => <Row key={r.id} row={r} onChanged={load} />)
              )}
            </tbody>
          </table>
        </div>
      </AdminCard>
    </div>
  );
}
