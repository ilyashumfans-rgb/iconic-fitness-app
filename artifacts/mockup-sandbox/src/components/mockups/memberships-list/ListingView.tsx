import "./_group.css";
import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { AdminLayout, AdminCard, adminApi } from "./support";
import {
  MembershipVisibilityFields,
  type MembershipBranchOption,
} from "./MembershipVisibilityFields";
import {
  Check, ChevronDown, CirclePlus, Edit3, Eye, Filter,
  Search, Tag, Trash2, X, RefreshCw, Dumbbell, MapPin, Sparkles,
} from "lucide-react";

type Plan = {
  id: number; name: string; tagline?: string; billingPeriod: string; packageType: string;
  catalogCategory?: string; serviceName?: string; durationLabel?: string;
  sessionCount?: number | null; priceInr: number; originalPriceInr: number;
  gymsIncluded: number; classesPerMonth: number; perks: string[]; badge?: string;
  popular: boolean; showOnline: boolean; crmGymIds: number[];
};

const money = (n: number) => `₹${Number(n || 0).toLocaleString("en-IN")}`;
const inputClass = "w-full rounded-lg border border-[#dce5dc] bg-white px-3 py-2 text-sm text-[#24372b] outline-none transition focus:border-[#5f9c42] focus:ring-2 focus:ring-[#75a84b]/15";
const periodLabel: Record<string, string> = {
  monthly: "Monthly", quarterly: "Quarterly", half_yearly: "Half-yearly", yearly: "Yearly",
};

function PlanForm({ initial, branches, onSave, onCancel }: {
  initial?: Plan; branches: MembershipBranchOption[];
  onSave: (body: Record<string, unknown>) => Promise<void>; onCancel: () => void;
}) {
  const [f, setF] = useState({
    name: initial?.name ?? "", tagline: initial?.tagline ?? "",
    billingPeriod: initial?.billingPeriod ?? "monthly", packageType: initial?.packageType ?? "membership",
    catalogCategory: initial?.catalogCategory ?? "", serviceName: initial?.serviceName ?? "",
    durationLabel: initial?.durationLabel ?? "", sessionCount: initial?.sessionCount ?? "",
    priceInr: initial?.priceInr ?? 1499, originalPriceInr: initial?.originalPriceInr ?? 1999,
    gymsIncluded: initial?.gymsIncluded ?? 1, classesPerMonth: initial?.classesPerMonth ?? 12,
    perks: (initial?.perks ?? []).join(", "), badge: initial?.badge ?? "",
    popular: initial?.popular ?? false, showOnline: initial?.showOnline ?? true,
    crmGymIds: initial?.crmGymIds ?? [],
  });
  const [busy, setBusy] = useState(false);
  const set = (key: string, value: unknown) => setF((old) => ({ ...old, [key]: value }));
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      await onSave({
        ...f, priceInr: Number(f.priceInr), originalPriceInr: Number(f.originalPriceInr),
        gymsIncluded: Number(f.gymsIncluded), classesPerMonth: Number(f.classesPerMonth),
        sessionCount: f.sessionCount === "" ? null : Number(f.sessionCount),
        perks: String(f.perks).split(",").map((s) => s.trim()).filter(Boolean),
      });
    } finally { setBusy(false); }
  };
  const field = (label: string, key: keyof typeof f, type = "text") => (
    <label className="block"><span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[.1em] text-[#758178]">{label}</span>
      <input className={inputClass} type={type} value={f[key] as string | number} onChange={(e) => set(String(key), e.target.value)} /></label>
  );
  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {field("Plan name", "name")}
        {field("Customer tagline", "tagline")}
        <label className="block"><span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[.1em] text-[#758178]">Billing period</span>
          <select className={inputClass} value={f.billingPeriod} onChange={(e) => set("billingPeriod", e.target.value)}>
            <option value="monthly">Monthly</option><option value="quarterly">Quarterly (3 months)</option>
            <option value="half_yearly">Half-yearly (6 months)</option><option value="yearly">Yearly</option>
          </select></label>
        <label className="block"><span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[.1em] text-[#758178]">Package type</span>
          <select className={inputClass} value={f.packageType} onChange={(e) => set("packageType", e.target.value)}>
            <option value="membership">Membership</option><option value="personal_training">Personal training</option>
            <option value="one_time_fee">One-time fee</option><option value="group_class">Group class</option>
          </select></label>
        <label className="block"><span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[.1em] text-[#758178]">CRM category</span>
          <select className={inputClass} value={f.catalogCategory} onChange={(e) => set("catalogCategory", e.target.value)}>
            <option value="">Uncategorized</option>{["Single Club", "Multiclub", "Off Peak Hour", "Personal Training", "Miscellaneous", "Group Classes"].map((x) => <option key={x}>{x}</option>)}
          </select></label>
        {field("Service name", "serviceName")}{field("Duration label", "durationLabel")}
        {field("Sessions", "sessionCount", "number")}{field("Badge", "badge")}
        {field("Price (₹)", "priceInr", "number")}{field("Original price (₹)", "originalPriceInr", "number")}
        {field("Gyms included", "gymsIncluded", "number")}{field("Classes / month", "classesPerMonth", "number")}
        <div className="sm:col-span-2 lg:col-span-3">{field("Perks (comma separated)", "perks")}</div>
        <label className="flex items-center gap-2 text-sm font-medium text-[#405046]"><input type="checkbox" checked={f.popular} onChange={(e) => set("popular", e.target.checked)} className="h-4 w-4 accent-[#528b38]" />Mark as popular</label>
      </div>
      <MembershipVisibilityFields branches={branches} showOnline={f.showOnline} crmGymIds={f.crmGymIds}
        onShowOnlineChange={(v) => set("showOnline", v)} onCrmGymIdsChange={(v) => set("crmGymIds", v)} theme="light" />
      <div className="flex justify-end gap-2 border-t border-[#e8eee6] pt-4">
        <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm font-semibold text-[#637168] hover:bg-[#f2f6f0]">Cancel</button>
        <button disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-[#4d8535] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#3f732c] disabled:opacity-60">
          <Check className="h-4 w-4" />{busy ? "Saving…" : initial ? "Save changes" : "Create plan"}
        </button>
      </div>
    </form>
  );
}

function PriceEditor({ plan, onSaved }: { plan: Plan; onSaved: () => void }) {
  const [price, setPrice] = useState(plan.priceInr);
  const [mrp, setMrp] = useState(plan.originalPriceInr);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => { setPrice(plan.priceInr); setMrp(plan.originalPriceInr); }, [plan.priceInr, plan.originalPriceInr]);
  const dirty = price !== plan.priceInr || mrp !== plan.originalPriceInr;
  const save = async () => {
    if (!dirty) return;
    setBusy(true); setSaved(false);
    try { await adminApi.memberships.update(plan.id, { priceInr: Number(price), originalPriceInr: Number(mrp) }); onSaved(); setSaved(true); setTimeout(() => setSaved(false), 1600); }
    finally { setBusy(false); }
  };
  return <div className="mt-3 grid grid-cols-[1fr_1fr_auto] items-end gap-2 rounded-lg bg-[#f5f8f3] p-3">
    <label className="text-[10px] font-bold uppercase tracking-wider text-[#7a887d]">Sell price
      <span className="mt-1 flex items-center rounded-md border border-[#dce5dc] bg-white px-2 text-sm font-medium text-[#2c4032]"><span className="mr-1 text-[#89958b]">₹</span><input aria-label="Sell price" type="number" value={price} onChange={(e) => setPrice(Number(e.target.value))} className="w-full bg-transparent py-1.5 outline-none" /></span>
    </label>
    <label className="text-[10px] font-bold uppercase tracking-wider text-[#7a887d]">MRP
      <span className="mt-1 flex items-center rounded-md border border-[#dce5dc] bg-white px-2 text-sm font-medium text-[#2c4032]"><span className="mr-1 text-[#89958b]">₹</span><input aria-label="MRP" type="number" value={mrp} onChange={(e) => setMrp(Number(e.target.value))} className="w-full bg-transparent py-1.5 outline-none" /></span>
    </label>
    <button onClick={save} disabled={!dirty || busy} aria-label="Save quick price" className="flex h-[36px] min-w-[38px] items-center justify-center gap-1 rounded-md bg-[#e5eee0] px-2 text-xs font-bold text-[#477532] transition hover:bg-[#d8e7ce] disabled:cursor-default disabled:opacity-50">
      {saved ? <><Check className="h-4 w-4" /><span className="hidden sm:inline">Saved</span></> : busy ? "…" : <Check className="h-4 w-4" />}
    </button>
  </div>;
}

export function ListingView() {
  const [rows, setRows] = useState<Plan[]>([]);
  const [branches, setBranches] = useState<MembershipBranchOption[]>([]);
  const [editing, setEditing] = useState<Plan | null>(null);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All plans");
  const [visibility, setVisibility] = useState("All visibility");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const load = async () => {
    setLoading(true); setError(false);
    try { setRows((await adminApi.memberships.list()).filter((p: Plan) => p.billingPeriod !== "annual")); }
    catch { setError(true); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    adminApi.gyms.list()
      .then((gyms) => setBranches(gyms.map((g: any) => ({
        id: Number(g.id), name: String(g.name ?? `Branch ${g.id}`),
        area: typeof g.area === "string" ? g.area : null,
      }))))
      .catch(() => setBranches([]));
  }, []);
  const categories = useMemo(() => ["All plans", ...Array.from(new Set(rows.map((p) => p.catalogCategory).filter(Boolean) as string[]))], [rows]);
  const visibleRows = useMemo(() => rows.filter((p) => {
    const haystack = [p.name, p.tagline, p.catalogCategory, p.serviceName, p.durationLabel].join(" ").toLowerCase();
    return (!query || haystack.includes(query.toLowerCase())) && (category === "All plans" || p.catalogCategory === category) &&
      (visibility === "All visibility" || (visibility === "Online" ? p.showOnline : !p.showOnline));
  }), [rows, query, category, visibility]);
  const remove = async (id: number) => { if (!window.confirm("Delete this membership plan? This cannot be undone.")) return; await adminApi.memberships.remove(id); await load(); };
  const formOpen = creating || Boolean(editing);
  const closeForm = () => { setCreating(false); setEditing(null); };
  const totalLive = rows.filter((p) => p.showOnline).length;
  return (
    <AdminLayout title="Memberships" actions={
      <button onClick={() => { setCreating(true); setEditing(null); }} className="inline-flex items-center gap-2 rounded-lg bg-[#4d8535] px-3.5 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-[#3f732c]">
        <CirclePlus className="h-4 w-4" /><span className="hidden sm:inline">Add plan</span><span className="sm:hidden">Add</span>
      </button>
    }>
      <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.18em] text-[#69944d]"><span className="h-px w-5 bg-[#8aae70]" />Catalog management</div>
          <h2 className="text-[27px] font-extrabold tracking-[-.045em] text-[#23352a] sm:text-[32px]">Membership plans</h2>
          <p className="mt-1 text-sm text-[#718076]">Keep your pricing clear and your club offers current.</p>
        </div>
        <div className="flex gap-2">
          <div className="rounded-xl border border-[#e1e9de] bg-white px-4 py-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#859187]">Plans listed</div><div className="mt-0.5 text-lg font-extrabold leading-tight text-[#2e4434]">{rows.length}<span className="ml-1 text-xs font-medium text-[#8a968c]">total</span></div>
          </div>
          <div className="rounded-xl border border-[#e1e9de] bg-white px-4 py-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#859187]">Visible online</div><div className="mt-0.5 flex items-center gap-1.5 text-lg font-extrabold leading-tight text-[#4d8535]"><span className="h-2 w-2 rounded-full bg-[#68a34a]" />{totalLive}</div>
          </div>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <label className="relative min-w-[220px] flex-1 sm:max-w-[360px]"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#89978c]" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search plans, services…" className={`${inputClass} h-10 pl-9`} /></label>
        <label className="relative"><Filter className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#829084]" /><select aria-label="Filter by category" value={category} onChange={(e) => setCategory(e.target.value)} className={`${inputClass} h-10 min-w-[145px] appearance-none pl-9 pr-8`}>
          {categories.map((c) => <option key={c}>{c}</option>)}</select><ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#829084]" /></label>
        <label className="relative"><select aria-label="Filter by visibility" value={visibility} onChange={(e) => setVisibility(e.target.value)} className={`${inputClass} h-10 min-w-[145px] appearance-none pl-3 pr-8`}>
          {["All visibility", "Online", "Hidden"].map((v) => <option key={v}>{v}</option>)}</select><ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#829084]" /></label>
        <button onClick={() => { setQuery(""); setCategory("All plans"); setVisibility("All visibility"); }} className="h-10 rounded-lg px-2 text-xs font-semibold text-[#718076] hover:bg-[#edf3e9]">Clear</button>
      </div>

      {formOpen && <AdminCard className="mb-5 overflow-hidden">
        <div className="flex items-start justify-between border-b border-[#e8eee6] bg-[#f7faf5] px-5 py-4 sm:px-6">
          <div><div className="text-[10px] font-bold uppercase tracking-[.16em] text-[#6b9651]">{editing ? "Update catalog" : "New catalog item"}</div>
            <h3 className="mt-1 text-lg font-bold text-[#2b3d30]">{editing ? `Edit ${editing.name}` : "Add membership plan"}</h3></div>
          <button onClick={closeForm} aria-label="Close form" className="rounded-lg p-2 text-[#718076] hover:bg-white hover:text-[#304233]"><X className="h-4 w-4" /></button>
        </div>
        <div className="p-5 sm:p-6"><PlanForm key={editing?.id ?? "new"} initial={editing ?? undefined} branches={branches} onCancel={closeForm} onSave={async (body) => {
          if (editing) await adminApi.memberships.update(editing.id, body); else await adminApi.memberships.create(body);
          closeForm(); await load();
        }} /></div>
      </AdminCard>}

      <AdminCard className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#e6ece4] px-4 py-3.5 sm:px-5">
          <div><h3 className="text-sm font-bold text-[#304135]">Plan directory</h3><p className="mt-0.5 text-xs text-[#879389]">Pricing and availability at a glance</p></div>
          <div className="rounded-full bg-[#f0f5ed] px-2.5 py-1 text-xs font-semibold text-[#607a55]">{visibleRows.length} results</div>
        </div>
        <div className="hidden grid-cols-[minmax(240px,1.45fr)_minmax(118px,.68fr)_minmax(160px,1fr)_minmax(180px,1.05fr)_minmax(102px,.62fr)_100px] gap-4 border-b border-[#edf1eb] bg-[#f8faf7] px-5 py-2.5 text-[10px] font-bold uppercase tracking-[.12em] text-[#849087] lg:grid">
          <span>Plan</span><span>Category</span><span>Access</span><span>Price / quick edit</span><span>Visibility</span><span className="text-right">Actions</span>
        </div>
        {loading ? <div className="space-y-0 divide-y divide-[#edf1eb]">{[1,2,3].map((i) => <div key={i} className="grid animate-pulse grid-cols-1 gap-4 px-5 py-5 lg:grid-cols-6"><div className="h-4 w-2/3 rounded bg-[#e9efe6]" /><div className="h-4 w-1/2 rounded bg-[#eff3ed]" /><div className="h-4 w-2/3 rounded bg-[#eff3ed]" /><div className="h-8 rounded bg-[#eff3ed]" /><div className="h-5 w-1/2 rounded bg-[#eff3ed]" /></div>)}</div>
          : error ? <div className="flex flex-col items-center px-6 py-14 text-center"><div className="mb-3 rounded-xl bg-[#f9efec] p-3 text-[#ad695b]"><RefreshCw className="h-5 w-5" /></div><h4 className="font-bold text-[#36453a]">Plans didn’t load</h4><p className="mt-1 text-sm text-[#879389]">Check again to refresh the catalog.</p><button onClick={() => void load()} className="mt-4 rounded-lg bg-[#4d8535] px-4 py-2 text-sm font-bold text-white">Try again</button></div>
          : visibleRows.length === 0 ? <div className="flex flex-col items-center px-6 py-14 text-center"><div className="mb-3 rounded-xl bg-[#eff5eb] p-3 text-[#6b9651]"><Search className="h-5 w-5" /></div><h4 className="font-bold text-[#36453a]">{rows.length ? "No matching plans" : "Your plan directory is empty"}</h4><p className="mt-1 max-w-sm text-sm text-[#879389]">{rows.length ? "Try a different search or clear your filters." : "Add your first membership plan to start building the catalog."}</p>{rows.length ? <button onClick={() => { setQuery(""); setCategory("All plans"); setVisibility("All visibility"); }} className="mt-3 text-sm font-bold text-[#4d8535]">Clear filters</button> : <button onClick={() => setCreating(true)} className="mt-4 rounded-lg bg-[#4d8535] px-4 py-2 text-sm font-bold text-white">Add a plan</button>}</div>
          : <div className="divide-y divide-[#edf1eb]">{visibleRows.map((p) => {
            const discount = p.originalPriceInr > p.priceInr ? Math.round((1 - p.priceInr / p.originalPriceInr) * 100) : 0;
            return <div key={p.id} className="group px-4 py-4 transition-colors hover:bg-[#fbfcfa] sm:px-5">
              <div className="grid gap-3 lg:grid-cols-[minmax(240px,1.45fr)_minmax(118px,.68fr)_minmax(160px,1fr)_minmax(180px,1.05fr)_minmax(102px,.62fr)_100px] lg:items-center lg:gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2"><h4 className="truncate text-sm font-bold text-[#2d3e32]">{p.name}</h4>{p.popular && <span className="inline-flex items-center gap-1 rounded-full bg-[#edf4e8] px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-[#5b883e]"><Sparkles className="h-3 w-3" />Popular</span>}{p.badge && <span className="rounded-full border border-[#e6eadd] px-2 py-0.5 text-[9px] font-bold text-[#7d8972]">{p.badge}</span>}</div>
                  <p className="mt-1 truncate text-xs text-[#879389]">{[p.durationLabel || periodLabel[p.billingPeriod] || p.billingPeriod, p.serviceName, p.tagline].filter(Boolean).join(" · ")}</p>
                </div>
                <div className="flex items-center gap-2 lg:block"><span className="text-[10px] font-semibold uppercase text-[#9aa49c] lg:hidden">Category</span><span className="inline-flex rounded-md bg-[#f2f5ef] px-2 py-1 text-xs font-semibold text-[#596b5d]">{p.catalogCategory || "Uncategorized"}</span></div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#657369]">
                  {p.packageType === "membership" && p.gymsIncluded > 0 && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5 text-[#8da17f]" />{p.gymsIncluded >= 50 ? "All clubs" : `${p.gymsIncluded} ${p.gymsIncluded === 1 ? "club" : "clubs"}`}</span>}
                  {p.packageType === "membership" && p.classesPerMonth > 0 && <span className="inline-flex items-center gap-1"><Dumbbell className="h-3.5 w-3.5 text-[#8da17f]" />{p.classesPerMonth} classes / mo</span>}
                  {p.sessionCount != null && <span>{p.sessionCount} sessions</span>}
                  {!p.gymsIncluded && !p.classesPerMonth && p.sessionCount == null && <span className="text-[#99a39b]">—</span>}
                  {!!p.perks?.length && <span className="hidden w-full truncate text-[11px] text-[#98a198] xl:block">{p.perks.join(" · ")}</span>}
                </div>
                <div className="grid grid-cols-[1fr_auto] items-center gap-2 lg:block">
                  <div className="flex items-baseline gap-2"><span className="text-base font-extrabold tracking-tight text-[#2e4033]">{money(p.priceInr)}</span>{p.originalPriceInr > p.priceInr && <span className="text-xs text-[#a1aaa1] line-through">{money(p.originalPriceInr)}</span>}{discount > 0 && <span className="rounded bg-[#edf5e8] px-1.5 py-0.5 text-[9px] font-bold text-[#56853a]">{discount}% off</span>}</div>
                  <button onClick={() => setExpandedId(expandedId === p.id ? null : p.id)} className="inline-flex items-center gap-1 text-[10px] font-bold text-[#6b8e57] hover:text-[#3e712c] lg:mt-1"><Tag className="h-3 w-3" />Quick price <ChevronDown className={`h-3 w-3 transition-transform ${expandedId === p.id ? "rotate-180" : ""}`} /></button>
                </div>
                <div className="flex items-center gap-2"><span className="text-[10px] font-semibold uppercase text-[#9aa49c] lg:hidden">Online</span>
                  <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold ${p.showOnline ? "bg-[#edf5e9] text-[#54823d]" : "bg-[#f2f3f1] text-[#7e8880]"}`}><span className={`h-1.5 w-1.5 rounded-full ${p.showOnline ? "bg-[#6ba64c]" : "bg-[#a4aaa5]"}`} />{p.showOnline ? "Online" : "Hidden"}</span>
                  <span className="hidden text-[10px] text-[#9aa49c] xl:inline">{p.crmGymIds?.length ?? 0} branches</span>
                </div>
                <div className="flex items-center justify-end gap-1 border-t border-[#f0f3ee] pt-2 lg:border-0 lg:pt-0">
                  <button aria-label={`Edit ${p.name}`} onClick={() => { setEditing(p); setCreating(false); }} className="rounded-md p-2 text-[#78867b] transition hover:bg-[#eef4ea] hover:text-[#477532]"><Edit3 className="h-4 w-4" /></button>
                  <button aria-label={`Delete ${p.name}`} onClick={() => void remove(p.id)} className="rounded-md p-2 text-[#9a9e98] transition hover:bg-[#fbefec] hover:text-[#ad6253]"><Trash2 className="h-4 w-4" /></button>
                </div>
              </div>
              {expandedId === p.id && <PriceEditor plan={p} onSaved={() => void load()} />}
            </div>;
          })}</div>}
      </AdminCard>
      <div className="mt-3 flex items-start gap-2 text-[11px] leading-relaxed text-[#8a968d]"><Eye className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#82a36e]" /><span>Annual plans are managed separately in Packages. This list shows non-annual membership offers.</span></div>
    </AdminLayout>
  );
}
