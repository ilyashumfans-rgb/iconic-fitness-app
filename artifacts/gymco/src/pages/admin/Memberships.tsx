import { Fragment, useEffect, useMemo, useState } from "react";
import { AdminLayout, AdminCard } from "@/components/admin/AdminLayout";
import { adminApi } from "@/lib/adminApi";
import { useTheme } from "@/lib/theme";
import {
  MembershipVisibilityFields,
  type MembershipBranchOption,
} from "./MembershipVisibilityFields";
import {
  Check,
  ChevronDown,
  Edit3,
  Eye,
  Filter,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  X,
} from "lucide-react";

const inputCls =
  "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20";

const periodLabel: Record<string, string> = {
  monthly: "Monthly",
  quarterly: "Quarterly",
  half_yearly: "Half-yearly",
  yearly: "Yearly",
};

function PlanForm({
  initial,
  branches,
  onSave,
  onCancel,
}: {
  initial?: any;
  branches: MembershipBranchOption[];
  onSave: (body: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}) {
  const [f, setF] = useState({
    name: initial?.name ?? "",
    tagline: initial?.tagline ?? "",
    billingPeriod: initial?.billingPeriod ?? "monthly",
    packageType: initial?.packageType ?? "membership",
    catalogCategory: initial?.catalogCategory ?? "",
    serviceName: initial?.serviceName ?? "",
    durationLabel: initial?.durationLabel ?? "",
    sessionCount: initial?.sessionCount ?? "",
    priceInr: initial?.priceInr ?? 1499,
    originalPriceInr: initial?.originalPriceInr ?? 1999,
    gymsIncluded: initial?.gymsIncluded ?? 50,
    classesPerMonth: initial?.classesPerMonth ?? 12,
    perks: (initial?.perks ?? []).join(", "),
    badge: initial?.badge ?? "",
    popular: initial?.popular ?? false,
    showOnline: initial?.showOnline ?? true,
    crmGymIds: initial?.crmGymIds ?? [],
  });
  const [busy, setBusy] = useState(false);
  const { theme } = useTheme();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onSave({
        ...f,
        priceInr: Number(f.priceInr),
        originalPriceInr: Number(f.originalPriceInr),
        gymsIncluded: Number(f.gymsIncluded),
        classesPerMonth: Number(f.classesPerMonth),
        sessionCount: f.sessionCount === "" ? null : Number(f.sessionCount),
        perks: String(f.perks)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Name" v={f.name} on={(v) => setF({ ...f, name: v })} required />
        <Field label="Tagline" v={f.tagline} on={(v) => setF({ ...f, tagline: v })} />
        <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">Billing Period</label>
          <select
            value={f.billingPeriod}
            onChange={(e) => setF({ ...f, billingPeriod: e.target.value })}
            className={inputCls}
          >
            <option value="monthly">Monthly</option>
            <option value="quarterly">Quarterly (3 months)</option>
            <option value="half_yearly">Half-Yearly (6 months)</option>
            <option value="yearly">Yearly</option>
            <option value="annual">Annual Package</option>
          </select>
        </div>
        <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">Package Type</label>
          <select
            value={f.packageType}
            onChange={(e) => setF({ ...f, packageType: e.target.value })}
            className={inputCls}
          >
            <option value="membership">Membership</option>
            <option value="personal_training">Personal Training</option>
            <option value="one_time_fee">One-time Fee</option>
            <option value="group_class">Group Class</option>
          </select>
        </div>
        <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">CRM Category</label>
          <select
            value={f.catalogCategory}
            onChange={(e) => setF({ ...f, catalogCategory: e.target.value })}
            className={inputCls}
          >
            <option value="">Uncategorized</option>
            {["Single Club", "Multiclub", "Off Peak Hour", "Personal Training", "Miscellaneous", "Group Classes"].map((category) => (
              <option key={category} value={category}>{category}</option>
            ))}
          </select>
        </div>
        <Field label="Service Name" v={f.serviceName} on={(v) => setF({ ...f, serviceName: v })} />
        <Field label="Duration Label" v={f.durationLabel} on={(v) => setF({ ...f, durationLabel: v })} />
        <Field type="number" label="Session Count" v={f.sessionCount} on={(v) => setF({ ...f, sessionCount: v })} />
        <Field label="Badge" v={f.badge} on={(v) => setF({ ...f, badge: v })} />
        <Field type="number" label="Price (₹)" v={f.priceInr} on={(v) => setF({ ...f, priceInr: v as any })} />
        <Field type="number" label="Original Price (₹)" v={f.originalPriceInr} on={(v) => setF({ ...f, originalPriceInr: v as any })} />
        <Field type="number" label="Gyms Included" v={f.gymsIncluded} on={(v) => setF({ ...f, gymsIncluded: v as any })} />
        <Field type="number" label="Classes/Month" v={f.classesPerMonth} on={(v) => setF({ ...f, classesPerMonth: v as any })} />
        <div className="sm:col-span-2">
          <Field label="Perks (comma)" v={f.perks} on={(v) => setF({ ...f, perks: v })} />
        </div>
        <label className="flex items-center gap-2 text-sm text-foreground sm:col-span-2">
          <input
            type="checkbox"
            checked={f.popular}
            onChange={(e) => setF({ ...f, popular: e.target.checked })}
            className="h-4 w-4 accent-primary"
          />
          Mark as popular
        </label>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-border pt-4">
        <button
          disabled={busy}
          className="rounded-lg bg-primary px-5 py-2 font-semibold text-primary-foreground disabled:opacity-60"
        >
          {busy ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-border bg-background px-5 py-2 text-foreground hover:bg-muted"
        >
          Cancel
        </button>
      </div>
      <MembershipVisibilityFields
        branches={branches}
        showOnline={f.showOnline}
        crmGymIds={f.crmGymIds}
        onShowOnlineChange={(showOnline) => setF({ ...f, showOnline })}
        onCrmGymIdsChange={(crmGymIds) => setF({ ...f, crmGymIds })}
        theme={theme}
      />
    </form>
  );
}

function Field({
  label,
  v,
  on,
  type = "text",
  required,
}: {
  label: string;
  v: string | number;
  on: (s: string) => void;
  type?: string;
  required?: boolean;
}) {
  return (
    <div>
      <label className="mb-1.5 block text-xs uppercase tracking-wide text-muted-foreground">
        {label}
      </label>
      <input
        required={required}
        type={type}
        value={v}
        onChange={(e) => on(e.target.value)}
        className={inputCls}
      />
    </div>
  );
}

function InlinePrice({
  plan,
  onSaved,
}: {
  plan: any;
  onSaved: () => void;
}) {
  const [price, setPrice] = useState<number>(plan.priceInr);
  const [orig, setOrig] = useState<number>(plan.originalPriceInr);
  const [minPrice, setMinPrice] = useState<string>(plan.minPriceInr != null ? String(plan.minPriceInr) : "");
  const [maxPrice, setMaxPrice] = useState<string>(plan.maxPriceInr != null ? String(plan.maxPriceInr) : "");
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState(false);
  const [err, setErr] = useState("");
  const minValue = minPrice.trim() === "" ? null : Number(minPrice);
  const maxValue = maxPrice.trim() === "" ? null : Number(maxPrice);
  const dirty =
    price !== plan.priceInr ||
    orig !== plan.originalPriceInr ||
    minValue !== (plan.minPriceInr ?? null) ||
    maxValue !== (plan.maxPriceInr ?? null);
  const discount =
    orig > 0 && price < orig
      ? Math.round(((orig - price) / orig) * 100)
      : 0;

  const save = async () => {
    if (!dirty) return;
    setErr("");
    if (minValue !== null && maxValue !== null && minValue > maxValue) return setErr("Minimum price cannot be more than the maximum price.");
    if (minValue !== null && Number(price) < minValue) return setErr("Selling price cannot be below the minimum price.");
    if (maxValue !== null && Number(price) > maxValue) return setErr("Selling price cannot be above the maximum price.");
    setBusy(true);
    setOk(false);
    try {
      await adminApi.memberships.update(plan.id, {
        priceInr: Number(price),
        originalPriceInr: Number(orig),
        minPriceInr: minValue,
        maxPriceInr: maxValue,
      });
      setOk(true);
      onSaved();
      setTimeout(() => setOk(false), 1500);
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Could not save the price.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-border bg-muted/50 p-3">
      <div className="mb-2 flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
        <Tag className="h-3 w-3" /> Quick price
        {discount > 0 && (
          <span className="ml-auto rounded border border-primary/20 bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
            {discount}% off
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-[10px] text-muted-foreground">
          Sell ₹
          <input
            type="number"
            value={price}
            onChange={(e) => setPrice(Number(e.target.value))}
            className="mt-1 w-full rounded border border-input bg-background px-2 py-1 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/20"
          />
        </label>
        <label className="text-[10px] text-muted-foreground">
          MRP ₹
          <input
            type="number"
            value={orig}
            onChange={(e) => setOrig(Number(e.target.value))}
            className="mt-1 w-full rounded border border-input bg-background px-2 py-1 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/20"
          />
        </label>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="text-[10px] text-muted-foreground">
          Min price (CRM) ₹
          <input
            type="number"
            min={0}
            value={minPrice}
            placeholder="No minimum"
            onChange={(e) => setMinPrice(e.target.value.replace(/[^\d]/g, ""))}
            data-testid={`input-min-price-${plan.id}`}
            className="mt-1 w-full rounded border border-input bg-background px-2 py-1 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/20"
          />
        </label>
        <label className="text-[10px] text-muted-foreground">
          Max price (CRM) ₹
          <input
            type="number"
            min={0}
            value={maxPrice}
            placeholder="No maximum"
            onChange={(e) => setMaxPrice(e.target.value.replace(/[^\d]/g, ""))}
            data-testid={`input-max-price-${plan.id}`}
            className="mt-1 w-full rounded border border-input bg-background px-2 py-1 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/20"
          />
        </label>
      </div>
      <p className="mt-1 text-[10px] text-muted-foreground">
        Branch CRM bills cannot go below the minimum (after discount) or above the maximum.
      </p>
      {err && <p role="alert" className="mt-1 text-xs text-destructive">{err}</p>}
      <button
        onClick={save}
        disabled={!dirty || busy}
        className="mt-2 inline-flex w-full items-center justify-center gap-1 rounded bg-primary px-2 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-40"
      >
        {ok ? <Check className="h-3.5 w-3.5" /> : null}
        {busy ? "Saving…" : ok ? "Saved" : "Save price"}
      </button>
    </div>
  );
}

type ServiceToggleProps = {
  label: string;
  enabled: boolean;
  mixed: boolean;
  disabled: boolean;
  onClick: () => void;
};

function ServiceToggle({
  label,
  enabled,
  mixed,
  disabled,
  onClick,
}: ServiceToggleProps) {
  const stateLabel = mixed ? "Mixed" : enabled ? "On" : "Off";
  const nextLabel = enabled && !mixed ? "off" : "on";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={mixed ? "mixed" : enabled}
      aria-label={`${label}: ${stateLabel}. Activate to turn ${nextLabel}.`}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex min-w-[82px] items-center justify-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs font-bold transition hover:border-primary/50 disabled:cursor-wait disabled:opacity-60"
    >
      <span
        aria-hidden="true"
        className={`relative inline-flex h-4 w-7 shrink-0 rounded-full transition-colors ${
          mixed ? "bg-slate-500" : enabled ? "bg-emerald-600" : "bg-amber-400"
        }`}
      >
        <span
          className={`absolute left-0.5 top-0.5 h-3 w-3 rounded-full bg-white shadow-sm transition-transform ${
            enabled && !mixed ? "translate-x-3" : "translate-x-0"
          }`}
        />
      </span>
      <span className={mixed ? "text-muted-foreground" : enabled ? "text-emerald-700" : "text-amber-700"}>
        {stateLabel}
      </span>
    </button>
  );
}

type MembershipServiceGroup = {
  key: string;
  name: string;
  plans: any[];
};

export default function AdminMemberships() {
  return <MembershipsContent />;
}

export function MembershipsContent({ embedded = false }: { embedded?: boolean } = {}) {
  const [rows, setRows] = useState<any[]>([]);
  const [branches, setBranches] = useState<MembershipBranchOption[]>([]);
  const [editing, setEditing] = useState<any | null>(null);
  const [createDefaults, setCreateDefaults] = useState<Record<string, any> | null>(null);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All plans");
  const [visibility, setVisibility] = useState("All visibility");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [expandedServiceKey, setExpandedServiceKey] = useState<string | null>(null);
  const [updatingToggles, setUpdatingToggles] = useState(false);
  const [toggleError, setToggleError] = useState("");

  // Annual plans remain managed separately in Packages.
  const load = async (quiet = false) => {
    if (!quiet) setLoading(true);
    setLoadError(false);
    try {
      const all = await adminApi.memberships.list();
      setRows(all.filter((plan) => plan.billingPeriod !== "annual"));
    } catch {
      setLoadError(true);
    } finally {
      if (!quiet) setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    adminApi.gyms
      .list()
      .then((gyms) =>
        setBranches(
          gyms.map((gym: any) => ({
            id: Number(gym.id),
            name: String(gym.name ?? `Branch ${gym.id}`),
            area: typeof gym.area === "string" ? gym.area : null,
          })),
        ),
      )
      .catch(() => setBranches([]));
  }, []);

  const categories = useMemo(
    () => [
      "All plans",
      ...Array.from(
        new Set(rows.map((plan) => plan.catalogCategory).filter(Boolean)),
      ),
    ],
    [rows],
  );

  const serviceGroups = useMemo(() => {
    const groups = new Map<string, MembershipServiceGroup>();
    for (const plan of rows) {
      const name =
        String(plan.serviceName ?? "").trim() ||
        String(plan.name ?? "").trim() ||
        "Unnamed service";
      const key = name.toLocaleLowerCase();
      const existing = groups.get(key);
      if (existing) {
        existing.plans.push(plan);
      } else {
        groups.set(key, { key, name, plans: [plan] });
      }
    }
    return [...groups.values()];
  }, [rows]);

  const visibleGroups = useMemo(() => {
    const searchTerm = query.trim().toLowerCase();
    return serviceGroups
      .map((group) => ({
        ...group,
        visiblePlans: group.plans.filter((plan) => {
          const searchable = [
            plan.name,
            plan.tagline,
            plan.catalogCategory,
            plan.serviceName,
            plan.durationLabel,
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          return (
            (!searchTerm || searchable.includes(searchTerm)) &&
            (category === "All plans" || plan.catalogCategory === category) &&
            (visibility === "All visibility" ||
              (visibility === "Online" ? plan.showOnline : !plan.showOnline))
          );
        }),
      }))
      .filter((group) => group.visiblePlans.length > 0);
  }, [serviceGroups, query, category, visibility]);

  const remove = async (id: number) => {
    if (!window.confirm("Delete this membership plan? This cannot be undone.")) return;
    try {
      await adminApi.memberships.remove(id);
      await load(true);
    } catch {
      setLoadError(true);
    }
  };

  const closeForm = () => {
    setCreating(false);
    setEditing(null);
    setCreateDefaults(null);
  };
  const formOpen = creating || Boolean(editing);
  const onlineCount = rows.filter((plan) => plan.showOnline).length;

  const startVariation = (group: MembershipServiceGroup) => {
    const firstPlan = group.plans[0];
    setCreating(true);
    setEditing(null);
    setCreateDefaults({
      name: "",
      serviceName: group.name,
      packageType: firstPlan?.packageType ?? "membership",
      catalogCategory: firstPlan?.catalogCategory ?? "",
      billingPeriod: firstPlan?.billingPeriod ?? "monthly",
      crmGymIds: firstPlan?.crmGymIds ?? [],
      showOnline: group.plans.every((plan) => plan.showOnline),
      popular: group.plans.every((plan) => plan.popular),
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const toggleServiceSetting = async (
    group: MembershipServiceGroup,
    field: "popular" | "showOnline",
  ) => {
    const nextValue = !group.plans.every((plan) => Boolean(plan[field]));
    const planIds = new Set(group.plans.map((plan) => plan.id));
    setUpdatingToggles(true);
    setToggleError("");
    try {
      await Promise.all(
        group.plans.map((plan) =>
          adminApi.memberships.update(plan.id, { [field]: nextValue }),
        ),
      );
      setRows((current) =>
        current.map((plan) =>
          planIds.has(plan.id) ? { ...plan, [field]: nextValue } : plan,
        ),
      );
    } catch {
      setToggleError(`Could not update ${group.name}. Please try again.`);
      await load(true);
    } finally {
      setUpdatingToggles(false);
    }
  };

  const toggleVariationOnline = async (plan: any) => {
    const nextValue = !plan.showOnline;
    setUpdatingToggles(true);
    setToggleError("");
    try {
      await adminApi.memberships.update(plan.id, { showOnline: nextValue });
      setRows((current) => current.map((row) => (row.id === plan.id ? { ...row, showOnline: nextValue } : row)));
    } catch {
      setToggleError(`Could not update ${plan.name}. Please try again.`);
      await load(true);
    } finally {
      setUpdatingToggles(false);
    }
  };

  const addPlanAction = (
    <button
      type="button"
      onClick={() => {
        setCreating(true);
        setEditing(null);
        setCreateDefaults(null);
      }}
      className="inline-flex items-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-sm font-bold text-primary-foreground shadow-sm transition hover:opacity-90"
      data-testid="membership-add-plan"
    >
      <Plus className="h-4 w-4" />
      <span className="hidden sm:inline">Add plan</span>
      <span className="sm:hidden">Add</span>
    </button>
  );
  const content = (
    <>
      {embedded && <div className="mb-4 flex justify-end">{addPlanAction}</div>}
      <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.18em] text-primary">
            <span className="h-px w-5 bg-primary/50" />
            Catalog management
          </div>
          <h2 className="text-[27px] font-extrabold tracking-[-.045em] text-foreground sm:text-[32px]">
            Membership plans
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage services, variations, promotion, and online availability in one place.
          </p>
        </div>
        <div className="flex gap-2">
          <div className="min-w-[112px] rounded-xl border border-border bg-card px-4 py-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Plans listed
            </div>
            <div className="mt-0.5 text-lg font-extrabold leading-tight text-foreground">
              {rows.length}
              <span className="ml-1 text-xs font-medium text-muted-foreground">total</span>
            </div>
          </div>
          <div className="min-w-[132px] rounded-xl border border-border bg-card px-4 py-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Visible online
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-lg font-extrabold leading-tight text-primary">
              <span className="h-2 w-2 rounded-full bg-primary" />
              {onlineCount}
            </div>
          </div>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <label className="relative min-w-[220px] flex-1 sm:max-w-[360px]">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            aria-label="Search membership plans"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search plans, services…"
            className={`${inputCls} h-10 pl-9`}
            data-testid="membership-search"
          />
        </label>
        <label className="relative">
          <Filter className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <select
            aria-label="Filter by category"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            className={`${inputCls} h-10 min-w-[145px] appearance-none pl-9 pr-8`}
            data-testid="membership-category-filter"
          >
            {categories.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        </label>
        <label className="relative">
          <select
            aria-label="Filter by online visibility"
            value={visibility}
            onChange={(event) => setVisibility(event.target.value)}
            className={`${inputCls} h-10 min-w-[145px] appearance-none pl-3 pr-8`}
            data-testid="membership-visibility-filter"
          >
            {["All visibility", "Online", "Hidden"].map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        </label>
        <button
          type="button"
          onClick={() => {
            setQuery("");
            setCategory("All plans");
            setVisibility("All visibility");
          }}
          className="h-10 rounded-lg px-2 text-xs font-semibold text-muted-foreground transition hover:bg-muted"
        >
          Clear filters
        </button>
      </div>

      {formOpen && (
        <AdminCard className="mb-5 overflow-hidden">
          <div className="flex items-start justify-between border-b border-border bg-muted/40 px-5 py-4 sm:px-6">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[.16em] text-primary">
                {editing ? "Update catalog" : createDefaults ? "Add variation" : "New catalog item"}
              </div>
              <h3 className="mt-1 text-lg font-bold text-foreground">
                {editing
                  ? `Edit ${editing.name}`
                  : createDefaults
                    ? `Add variation to ${createDefaults.serviceName}`
                    : "Add membership plan"}
              </h3>
            </div>
            <button
              type="button"
              onClick={closeForm}
              aria-label="Close plan form"
              className="rounded-lg p-2 text-muted-foreground transition hover:bg-background hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="p-5 sm:p-6">
            <PlanForm
              key={editing?.id ?? (createDefaults ? `variation:${createDefaults.serviceName}` : "new")}
              initial={editing ?? createDefaults ?? undefined}
              branches={branches}
              onCancel={closeForm}
              onSave={async (body) => {
                if (editing) await adminApi.memberships.update(editing.id, body);
                else await adminApi.memberships.create(body);
                closeForm();
                await load(true);
              }}
            />
          </div>
        </AdminCard>
      )}

      <AdminCard className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-4 py-3.5 sm:px-5">
          <div>
            <h3 className="text-sm font-bold text-foreground">Service directory</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Promote or show every variation in a service together.
            </p>
          </div>
          <div className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
            {visibleGroups.length} {visibleGroups.length === 1 ? "service" : "services"}
          </div>
        </div>

        {loading ? (
          <div className="divide-y divide-border" role="status" aria-label="Loading services">
            {[1, 2, 3].map((item) => (
              <div key={item} className="grid animate-pulse grid-cols-6 gap-4 px-5 py-5">
                <div className="col-span-2 h-4 rounded bg-muted" />
                <div className="h-4 rounded bg-muted" />
                <div className="h-8 rounded bg-muted" />
                <div className="h-8 rounded bg-muted" />
                <div className="h-8 rounded bg-muted" />
              </div>
            ))}
          </div>
        ) : loadError ? (
          <div className="flex flex-col items-center px-6 py-14 text-center" role="alert">
            <div className="mb-3 rounded-xl bg-destructive/10 p-3 text-destructive">
              <RefreshCw className="h-5 w-5" />
            </div>
            <h4 className="font-bold text-foreground">Plans didn’t load</h4>
            <p className="mt-1 text-sm text-muted-foreground">Check your connection and try again.</p>
            <button
              type="button"
              onClick={() => void load()}
              className="mt-4 rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground"
            >
              Try again
            </button>
          </div>
        ) : visibleGroups.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <div className="mb-3 rounded-xl bg-primary/10 p-3 text-primary">
              <Search className="h-5 w-5" />
            </div>
            <h4 className="font-bold text-foreground">{rows.length ? "No matching services" : "Your service directory is empty"}</h4>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              {rows.length ? "Try a different search or clear your filters." : "Add your first membership plan to start building the catalog."}
            </p>
            {rows.length ? (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setCategory("All plans");
                  setVisibility("All visibility");
                }}
                className="mt-3 text-sm font-bold text-primary"
              >
                Clear filters
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="mt-4 rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground"
              >
                Add a plan
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left">
              <thead className="bg-muted/50 text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground">
                <tr>
                  <th scope="col" className="w-[76px] border-b border-border px-4 py-3">S.No</th>
                  <th scope="col" className="border-b border-border px-4 py-3">Service Name</th>
                  <th scope="col" className="w-[190px] border-b border-border px-4 py-3 text-center">Service Variations</th>
                  <th scope="col" className="w-[150px] border-b border-border px-4 py-3 text-center">Promote</th>
                  <th scope="col" className="w-[150px] border-b border-border px-4 py-3 text-center">Status</th>
                  <th scope="col" className="w-[190px] border-b border-border px-4 py-3 text-right">Options</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visibleGroups.map((group, index) => {
                  const popularEnabled = group.plans.every((plan) => plan.popular);
                  const popularMixed = group.plans.some((plan) => plan.popular) && !popularEnabled;
                  const statusEnabled = group.plans.every((plan) => plan.showOnline);
                  const statusMixed = group.plans.some((plan) => plan.showOnline) && !statusEnabled;
                  const expanded = expandedServiceKey === group.key;
                  const visibleCount = group.visiblePlans.length;
                  const variationLabel =
                    visibleCount === group.plans.length
                      ? String(group.plans.length)
                      : `${visibleCount} of ${group.plans.length}`;

                  return (
                    <Fragment key={group.key}>
                      <tr className={`transition-colors hover:bg-muted/30 ${index % 2 ? "bg-muted/15" : "bg-background"}`}>
                        <td className="px-4 py-3.5 text-sm font-semibold text-muted-foreground">{index + 1}</td>
                        <td className="px-4 py-3.5">
                          <div className="font-bold text-foreground">{group.name}</div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {group.plans.length} {group.plans.length === 1 ? "variation" : "variations"}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-center">
                          <button
                            type="button"
                            onClick={() => setExpandedServiceKey(expanded ? null : group.key)}
                            aria-expanded={expanded}
                            aria-label={`${expanded ? "Hide" : "View"} variations for ${group.name}`}
                            className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-bold text-primary transition hover:bg-primary/10"
                          >
                            {variationLabel}
                            <span className="text-xs font-medium underline underline-offset-2">
                              {expanded ? "Hide" : "View"}
                            </span>
                          </button>
                        </td>
                        <td className="px-4 py-3.5 text-center">
                          <ServiceToggle
                            label={`Promote ${group.name}`}
                            enabled={popularEnabled}
                            mixed={popularMixed}
                            disabled={updatingToggles}
                            onClick={() => void toggleServiceSetting(group, "popular")}
                          />
                        </td>
                        <td className="px-4 py-3.5 text-center">
                          <ServiceToggle
                            label={`Online status for ${group.name}`}
                            enabled={statusEnabled}
                            mixed={statusMixed}
                            disabled={updatingToggles}
                            onClick={() => void toggleServiceSetting(group, "showOnline")}
                          />
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          <button
                            type="button"
                            onClick={() => startVariation(group)}
                            className="inline-flex items-center gap-1 rounded-full bg-[#ff6933] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#e85a28]"
                            data-testid={`membership-add-variation-${index + 1}`}
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Add Variation
                          </button>
                        </td>
                      </tr>
                      {expanded && (
                        <tr>
                          <td colSpan={6} className="bg-muted/20 p-0">
                            <div className="divide-y divide-border/80">
                              {group.visiblePlans.map((plan) => (
                                <div key={plan.id} className="px-4 py-3 sm:px-7">
                                  <div className="grid gap-3 md:grid-cols-[minmax(220px,1.5fr)_minmax(150px,1fr)_minmax(150px,1fr)_auto] md:items-center">
                                    <div className="min-w-0">
                                      <div className="truncate text-sm font-semibold text-foreground">{plan.name}</div>
                                      <div className="mt-0.5 text-xs text-muted-foreground">
                                        {[plan.durationLabel || periodLabel[plan.billingPeriod] || plan.billingPeriod, plan.catalogCategory || "Uncategorized"]
                                          .filter(Boolean)
                                          .join(" · ")}
                                      </div>
                                    </div>
                                    <div className="flex flex-col items-start gap-1.5">
                                      <div className="flex items-center gap-2">
                                        <span className="text-xs text-muted-foreground">Price</span>
                                        <span className="font-bold text-foreground">
                                          ₹{Number(plan.priceInr || 0).toLocaleString("en-IN")}
                                        </span>
                                      </div>
                                      {(plan.minPriceInr != null || plan.maxPriceInr != null) && (
                                        <span className="text-[11px] text-muted-foreground" data-testid={`membership-price-limits-${plan.id}`}>
                                          CRM range: {plan.minPriceInr != null ? `₹${Number(plan.minPriceInr).toLocaleString("en-IN")}` : "no min"} – {plan.maxPriceInr != null ? `₹${Number(plan.maxPriceInr).toLocaleString("en-IN")}` : "no max"}
                                        </span>
                                      )}
                                      <div className="flex items-center gap-2" data-testid={`membership-online-toggle-${plan.id}`}>
                                        <ServiceToggle
                                          label={`Show ${plan.name} on website and app`}
                                          enabled={Boolean(plan.showOnline)}
                                          mixed={false}
                                          disabled={updatingToggles}
                                          onClick={() => void toggleVariationOnline(plan)}
                                        />
                                        <span className="text-[11px] text-muted-foreground">Website &amp; app</span>
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => setExpandedId(expandedId === plan.id ? null : plan.id)}
                                      aria-expanded={expandedId === plan.id}
                                      className="inline-flex w-fit items-center gap-1 text-xs font-bold text-primary/80 hover:text-primary"
                                      data-testid={`membership-quick-price-${plan.id}`}
                                    >
                                      <Tag className="h-3.5 w-3.5" />
                                      Quick price
                                      <ChevronDown className={`h-3 w-3 transition-transform ${expandedId === plan.id ? "rotate-180" : ""}`} />
                                    </button>
                                    <div className="flex items-center justify-start gap-1 md:justify-end">
                                      <button
                                        type="button"
                                        aria-label={`Edit ${plan.name}`}
                                        onClick={() => {
                                          setEditing(plan);
                                          setCreating(false);
                                          setCreateDefaults(null);
                                          window.scrollTo({ top: 0, behavior: "smooth" });
                                        }}
                                        className="rounded-md p-2 text-muted-foreground transition hover:bg-primary/10 hover:text-primary"
                                        data-testid={`membership-edit-${plan.id}`}
                                      >
                                        <Edit3 className="h-4 w-4" />
                                      </button>
                                      <button
                                        type="button"
                                        aria-label={`Delete ${plan.name}`}
                                        onClick={() => void remove(plan.id)}
                                        className="rounded-md p-2 text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
                                        data-testid={`membership-delete-${plan.id}`}
                                      >
                                        <Trash2 className="h-4 w-4" />
                                      </button>
                                    </div>
                                  </div>
                                  {expandedId === plan.id && (
                                    <InlinePrice plan={plan} onSaved={() => void load(true)} />
                                  )}
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </AdminCard>

      {toggleError && (
        <p role="alert" className="mt-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {toggleError}
        </p>
      )}

      <div className="mt-3 flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
        <Eye className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary/70" />
        <span>
          Promote and Status apply to every variation in a service. Each variation's own switch shows or hides just that plan on the website and mobile app; branch CRM access stays configured per variation. Annual plans are managed separately in Packages.
        </span>
      </div>
    </>
  );
  return embedded
    ? content
    : <AdminLayout title="Memberships" actions={addPlanAction}>{content}</AdminLayout>;
}
