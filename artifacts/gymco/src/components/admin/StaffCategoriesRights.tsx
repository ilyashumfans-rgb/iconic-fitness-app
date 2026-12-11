import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Check, Loader2, Pencil, Plus, ShieldCheck, Trash2, Shield, Users, LayoutDashboard, AlertCircle, Save, RotateCcw } from "lucide-react";
import { request } from "@/lib/adminApi";
import { STAFF_CATEGORIES, type StaffCategory } from "@/components/admin/staffCategoryOptions";

export type StaffCategoryDef = {
  key: string;
  label: string;
  baseCategory: StaffCategory | null;
  permissions: string[];
  description: string;
  isCustom: boolean;
  staffCount: number;
  emptyPermissionCount?: number;
};

export type StaffPermissionFeature = {
  key: string;
  label: string;
  help: string;
  group: string;
};

const dashboardLabel = (base: StaffCategory | null) =>
  base ? STAFF_CATEGORIES.find((item) => item.value === base)?.label ?? base : "Restricted access";

type CategoriesState = {
  categories: StaffCategoryDef[];
  assignments: Record<number, string>;
  rights: StaffPermissionFeature[];
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
};

const Ctx = createContext<CategoriesState | null>(null);

export function useStaffCategoriesState(): CategoriesState {
  const [categories, setCategories] = useState<StaffCategoryDef[]>([]);
  const [assignments, setAssignments] = useState<Record<number, string>>({});
  const [rights, setRights] = useState<StaffPermissionFeature[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      const data = await request<{ categories: StaffCategoryDef[]; assignments: Record<number, string>; rights: StaffPermissionFeature[] }>("/admin/staff-categories");
      setCategories(data.categories);
      setAssignments(data.assignments);
      setRights(data.rights);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Couldn't load categories");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => void reload(), [reload]);
  return { categories, assignments, rights, loading, error, reload };
}

export const StaffCategoriesProvider = Ctx.Provider;
export function useStaffCategories(): CategoriesState {
  const value = useContext(Ctx);
  if (!value) throw new Error("useStaffCategories must be inside StaffCategoriesProvider");
  return value;
}

/** Server catalog label for a staff switch key (falls back to the raw key). */
export function useStaffRightLabel(): (key: string) => string {
  const rights = useContext(Ctx)?.rights ?? [];
  return (key: string) =>
    key === "lead.manage"
      ? "Full CRM access (legacy)"
      : rights.find((right) => right.key === key)?.label ?? key;
}

/** Category key a staff member is in (custom choice wins over the dashboard category). */
export function staffCategoryKey(state: CategoriesState, staffId: number, base: string | null): string {
  return state.assignments[staffId] ?? base ?? "";
}

/** Put a staff member in a category (sets their dashboard + remembers custom categories). */
export async function assignStaffCategory(
  staffId: number,
  categoryKey: string,
  permissions?: string[],
): Promise<void> {
  await request(`/admin/staff/${staffId}/category-key`, {
    method: "PUT",
    body: JSON.stringify({ categoryKey, ...(permissions ? { permissions } : {}) }),
  });
}

/** Replace all category-controlled rights, including journey flags, with the category defaults. */
export function applyCategoryRights(
  current: string[],
  category: StaffCategoryDef | undefined,
  hasYoActivRosterLink = false,
  managedRightKeys: readonly string[] = [],
): string[] {
  const categoryRightKeys = new Set(managedRightKeys);
  const kept = current.filter(
    (permission) => !categoryRightKeys.has(permission) && permission !== "lead.manage",
  );
  return [
    ...kept,
    ...(category?.permissions ?? []).filter(
      (permission) => permission !== "pt.manage" || hasYoActivRosterLink,
    ),
  ];
}

export function CategorySelect({
  id,
  value,
  onChange,
  required,
  className,
  ariaLabel,
}: {
  id?: string;
  value: string;
  onChange: (category: StaffCategoryDef | undefined) => void;
  required?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  const { categories } = useStaffCategories();
  return (
    <select
      id={id}
      aria-label={ariaLabel}
      required={required}
      value={value}
      onChange={(event) => onChange(categories.find((category) => category.key === event.target.value))}
      className={className}
    >
      <option value="">Choose a category</option>
      {categories.map((category) => (
        <option key={category.key} value={category.key}>
          {category.label}
          {category.permissions.length ? ` — ${category.permissions.length} right${category.permissions.length > 1 ? "s" : ""}` : " — no extra rights"}
        </option>
      ))}
    </select>
  );
}

/** Grouped, plain-language checklist of rights. */
export function RightsChecklist({
  value,
  onChange,
  idPrefix,
  includeJourney = false,
  disabledKeys = [],
  disabled = false,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  idPrefix: string;
  includeJourney?: boolean;
  disabledKeys?: string[];
  disabled?: boolean;
}) {
  const { rights } = useStaffCategories();
  const toggle = (key: string) => onChange(value.includes(key) ? value.filter((item) => item !== key) : [...value, key]);
  const visibleRights = rights.filter((right) => includeJourney || !right.key.startsWith("journey."));
  const groups = [...new Set(visibleRights.map((right) => right.group))];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {groups.map((group) => (
        <fieldset key={group} className="rounded-xl border border-slate-200 bg-white p-3">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{group}</legend>
          <div className="space-y-1.5">
            {visibleRights.filter((right) => right.group === group).map((right) => {
              const on = value.includes(right.key);
              const rosterLinkMissing = disabledKeys.includes(right.key) && !on;
              const isDisabled = disabled || rosterLinkMissing;
              return (
                <label
                  key={right.key}
                  htmlFor={`${idPrefix}-${right.key}`}
                  className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-3 transition-colors ${isDisabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"} ${on ? "border-[#6e9d46]/40 bg-[#f3f7ef]" : "border-transparent hover:bg-slate-50"}`}
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-900">{right.label}</span>
                    <span className="block text-[12px] leading-snug text-slate-500">
                      {right.help}
                      {rosterLinkMissing && <span className="block font-medium text-amber-700">Requires a YoActiv roster link.</span>}
                    </span>
                  </span>
                  <span className="relative inline-flex shrink-0 items-center">
                    <input
                      id={`${idPrefix}-${right.key}`}
                      type="checkbox"
                      role="switch"
                      checked={on}
                      onChange={() => { if (!isDisabled) toggle(right.key); }}
                      disabled={isDisabled}
                      aria-label={right.label}
                      className="peer sr-only"
                      data-testid={`switch-right-${idPrefix}-${right.key}`}
                    />
                    <span aria-hidden="true" className={`flex h-6 w-11 items-center rounded-full p-0.5 transition-colors peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#548341] ${on ? "bg-[#548341]" : "bg-slate-300"}`}>
                      <span className={`h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${on ? "translate-x-5" : "translate-x-0"}`} />
                    </span>
                    <span className="sr-only">{on ? "On" : "Off"}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

const fieldCls = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#ff6933]/40";

function CategoryEditor({
  initial,
  onDone,
}: {
  initial: StaffCategoryDef | null;
  onDone: () => void;
}) {
  const { reload, rights: featureRights } = useStaffCategories();
  const categoryRightKeys = new Set(featureRights.map((right) => right.key));
  const [label, setLabel] = useState(initial?.label ?? "");
  const [base, setBase] = useState<StaffCategory | "__restricted__" | "">(
    initial ? initial.baseCategory ?? "__restricted__" : "",
  );
  const [description, setDescription] = useState(initial?.description ?? "");
  const [rights, setRights] = useState<string[]>(initial?.permissions.filter((permission) => categoryRightKeys.has(permission)) ?? []);
  const [applyDashboardToStaff, setApplyDashboardToStaff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [repairMessage, setRepairMessage] = useState<string | null>(null);
  const isNew = !initial;
  const selectedBaseCategory = base === "__restricted__" ? null : base || null;
  const dashboardChanged = Boolean(initial && selectedBaseCategory !== initial.baseCategory);
  const rightsLocked = initial?.key === "legacy_finance" || initial?.key === "legacy_marketing";
  const savedPermissions = initial?.permissions.filter((permission) => categoryRightKeys.has(permission)) ?? [];
  const isDirty = isNew
    ? true
    : label !== initial.label ||
      dashboardChanged ||
      description !== initial.description ||
      applyDashboardToStaff ||
      rights.length !== savedPermissions.length ||
      rights.some((permission) => !savedPermissions.includes(permission));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (isNew) {
        await request("/admin/staff-categories", {
          method: "POST",
          body: JSON.stringify({
            label,
            baseCategory: base === "__restricted__" ? null : base,
            permissions: rights,
            description,
          }),
        });
      } else {
        await request(`/admin/staff-categories/${encodeURIComponent(initial.key)}`, {
          method: "PUT",
          body: JSON.stringify({
            label,
            baseCategory: selectedBaseCategory,
            permissions: rights,
            description,
            applyDashboardToStaff,
          }),
        });
      }
      await reload();
      onDone();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Couldn't save the category");
    } finally {
      setBusy(false);
    }
  };

  const repairEmptyStaffPermissions = async () => {
    if (!initial || !savedPermissions.length) return;
    const confirmed = window.confirm(
      `Apply the saved ${initial.label} category permissions only to active staff in this category who currently have no individual permissions? Staff with any saved individual permissions will not be changed.`,
    );
    if (!confirmed) return;
    setBusy(true);
    setError(null);
    setRepairMessage(null);
    try {
      const result = await request<{ repaired: number }>(
        `/admin/staff-categories/${encodeURIComponent(initial.key)}`,
        {
          method: "PUT",
          body: JSON.stringify({
            label: initial.label,
            baseCategory: initial.baseCategory,
            permissions: savedPermissions,
            description: initial.description,
            repairEmptyStaff: true,
          }),
        },
      );
      setRepairMessage(
        result.repaired
          ? `Applied category permissions to ${result.repaired} staff account${result.repaired === 1 ? "" : "s"}.`
          : "No active staff accounts with empty individual permissions needed repair.",
      );
      await reload();
    } catch (repairError) {
      setError(repairError instanceof Error ? repairError.message : "Couldn't repair staff permissions");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" data-testid="panel-category-editor">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-[#f5f7f3] px-5 py-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-[#548341]"><Shield className="h-4 w-4" /> Category defaults</div>
          <p className="mt-1 text-sm text-slate-500">Choose the dashboard and operational access for this team.</p>
        </div>
        <span role="status" aria-live="polite" className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${isDirty ? "border-amber-200 bg-amber-50 text-amber-800" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>{isDirty ? <AlertCircle className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}{isDirty ? "Unsaved changes" : "Saved defaults"}</span>
      </div>
      <div className="p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-slate-600">Category name</span>
          <input
            className={fieldCls}
            value={label}
            maxLength={80}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="e.g. Front desk"
            data-testid="input-category-name"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-slate-600">Dashboard</span>
          <select
            className={fieldCls}
            value={base}
            onChange={(event) => setBase(event.target.value as StaffCategory | "__restricted__" | "")}
            data-testid="select-category-dashboard"
          >
            <option value="">Choose a dashboard</option>
            <option value="__restricted__">Restricted access · no staff workspace</option>
            {STAFF_CATEGORIES.map((item) => (
              <option key={item.value} value={item.value}>{item.label} dashboard</option>
            ))}
          </select>
        </label>
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-xs font-semibold text-slate-600">Description <span className="font-normal text-slate-400">(optional)</span></span>
          <input className={fieldCls} value={description} maxLength={240} onChange={(event) => setDescription(event.target.value)} placeholder="What does this team do?" data-testid="input-category-description" />
        </label>
      </div>
      {!isNew && dashboardChanged && initial.staffCount > 0 && (
        <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={applyDashboardToStaff}
            onChange={(event) => setApplyDashboardToStaff(event.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[#548341] focus:ring-[#548341]"
            data-testid="checkbox-apply-existing-dashboard"
          />
          <span>
            <span className="block font-semibold">Also change the dashboard for {initial.staffCount} existing staff</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-slate-600">
              Off by default. When selected, current staff in this category move to the chosen dashboard.
            </span>
          </span>
        </label>
      )}
      <div className="mb-3 mt-6 flex items-end justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Permission defaults</h3>
          <p className="mt-1 text-xs text-slate-500">
            {isNew
              ? "New staff assigned this category receive these permissions."
              : initial.staffCount > 0
                ? `Saving changed defaults automatically updates all ${initial.staffCount} current staff in this category.`
                : "New staff assigned this category receive these permissions."}
          </p>
        </div>
        <span className="text-xs font-medium text-slate-500">{rights.length} of {featureRights.length} enabled</span>
      </div>
      {rightsLocked && (
        <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Finance and Marketing remain restricted until an approved branch-scoped tool is available.
        </p>
      )}
      <RightsChecklist value={rights} onChange={setRights} idPrefix={initial?.key ?? "new"} includeJourney disabled={rightsLocked} />
      {!isNew && initial.staffCount > 0 && savedPermissions.length > 0 && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="max-w-2xl">
              <p className="text-sm font-semibold text-slate-800">Repair staff missing individual permissions</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Applies these saved defaults only to active staff in this category whose individual permission list is empty. Existing individual choices stay unchanged.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void repairEmptyStaffPermissions()}
              disabled={busy}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
              data-testid="button-repair-empty-staff-permissions"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
              Repair empty permissions
            </button>
          </div>
          {repairMessage && <p role="status" className="mt-2 text-xs font-medium text-emerald-800">{repairMessage}</p>}
        </div>
      )}
      {!isNew && initial.staffCount > 0 && rightsLocked && (
        <p className="mt-3 text-xs text-slate-600">
          Saving applies the restriction to all {initial.staffCount} staff in this category.
        </p>
      )}
      {error && <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy || label.trim().length < 2 || !base}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#548341] px-4 py-2 text-sm font-semibold text-white hover:bg-[#456d35] disabled:opacity-50"
          data-testid="button-save-category"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {isNew ? "Create category" : "Save category"}
        </button>
        <button type="button" onClick={onDone} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50" data-testid="button-cancel-category">
          <RotateCcw className="h-4 w-4" />
          Cancel
        </button>
      </div>
      </div>
    </div>
  );
}

/** Step 1 of staff management: categories and what each is allowed to do. */
export function StaffCategoriesPanel() {
  const { categories, rights, loading, error, reload } = useStaffCategories();
  const categoryRightKeys = new Set(rights.map((right) => right.key));
  const [editing, setEditing] = useState<string | null>(null); // key, or "new"
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const remove = async (category: StaffCategoryDef) => {
    const effect = category.isCustom
      ? "This removes the custom category."
      : "This retires the built-in category from future assignments.";
    if (!window.confirm(`Delete "${category.label}"? ${effect} Staff assigned to it must be moved first.`)) return;
    setDeleteError(null);
    try {
      await request(`/admin/staff-categories/${category.key}`, { method: "DELETE" });
      await reload();
    } catch (removeError) {
      setDeleteError(removeError instanceof Error ? removeError.message : "Couldn't delete");
    }
  };

  const activeCategory = editing && editing !== "new" ? categories.find((category) => category.key === editing) : null;
  return (
    <section
      className={editing
        ? "fixed inset-0 z-[100] overflow-y-auto bg-[#f8faf7] px-4 py-5 sm:px-8 sm:py-8"
        : "mx-auto w-full max-w-6xl"}
      data-testid="panel-staff-categories"
    >
      <div className={editing ? "mx-auto w-full max-w-6xl" : undefined}>
      <header className="mb-5 overflow-hidden rounded-2xl border border-[#dce4d5] bg-[#f2f6ef]">
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-5 sm:px-7">
          <div className="max-w-2xl">
            <div className="mb-2 inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-[#548341]"><ShieldCheck className="h-4 w-4" /> Access administration</div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">{editing ? editing === "new" ? "Create staff category" : `Edit ${activeCategory?.label ?? "staff category"}` : "Staff category permissions"}</h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-600">{editing ? "Review the full permission matrix on one page. Category defaults do not change global admin roles or branch and journey scope." : "Set the default operational access for each team. Staff inherit these defaults when assigned to a category."}</p>
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-white/80 bg-white/75 px-4 py-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#edf4e8] text-[#548341]"><Users className="h-5 w-5" /></div>
            <div><div className="text-xl font-bold leading-none text-slate-900">{categories.length}</div><div className="mt-1 text-[11px] font-medium uppercase tracking-wide text-slate-500">Staff categories</div></div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#dce4d5] bg-white/55 px-5 py-3 text-xs text-slate-600 sm:px-7">
          <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-[#548341]" /> Category defaults only</span>
          <span className="inline-flex items-center gap-1.5"><LayoutDashboard className="h-3.5 w-3.5 text-slate-500" /> Dashboard access stays separate</span>
          <span className="inline-flex items-center gap-1.5">Admin roles are not affected</span>
        </div>
      </header>
      {(error || deleteError) && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error || deleteError}</p>}
      {loading ? (
        <div role="status" aria-label="Loading staff categories" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
          <div className="h-5 w-48 animate-pulse rounded bg-slate-100" /><div className="h-16 animate-pulse rounded-xl bg-slate-100" /><div className="h-32 animate-pulse rounded-xl bg-slate-100" />
        </div>
      ) : editing === "new" ? (
        <CategoryEditor initial={null} onDone={() => setEditing(null)} />
      ) : activeCategory ? (
        <CategoryEditor key={activeCategory.key} initial={activeCategory} onDone={() => setEditing(null)} />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="text-base font-bold text-slate-900">Category defaults</h2><p className="mt-1 text-xs text-slate-500">Select a team to review and update its permissions.</p></div>
            <button type="button" onClick={() => setEditing("new")} className="inline-flex items-center gap-1.5 rounded-lg bg-[#548341] px-3.5 py-2.5 text-sm font-semibold text-white hover:bg-[#456d35] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#548341]" data-testid="button-add-category"><Plus className="h-4 w-4" /> Add category</button>
          </div>
          {categories.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#edf4e8] text-[#548341]"><Shield className="h-6 w-6" /></div>
              <h3 className="mt-4 text-base font-bold text-slate-900">No staff categories yet</h3>
              <p className="mx-auto mt-1 max-w-sm text-sm text-slate-500">Create a category to define the dashboard and operational permissions for a team.</p>
              <button type="button" onClick={() => setEditing("new")} className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#548341] px-4 py-2 text-sm font-semibold text-white hover:bg-[#456d35]" data-testid="button-create-first-category"><Plus className="h-4 w-4" /> Create first category</button>
            </div>
          ) : (
            <div className="space-y-3" data-testid="list-staff-categories">
              {categories.map((category) => (
                <article key={category.key} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition-colors hover:border-slate-300" data-testid={`card-category-${category.key}`}>
                  <div className="grid gap-4 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:p-5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-slate-900" data-testid={`text-category-name-${category.key}`}>{category.label}</h3>
                        {category.isCustom && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">Custom</span>}
                      </div>
                      <p className="mt-1 max-w-2xl text-sm text-slate-500">{category.description || "No description provided."}</p>
                      <div className="mt-3 flex flex-wrap gap-2 text-xs">
                        <span className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium ${category.baseCategory ? "bg-slate-100 text-slate-700" : "border border-amber-200 bg-amber-50 text-amber-800"}`}><LayoutDashboard className="h-3.5 w-3.5" />{dashboardLabel(category.baseCategory)}</span>
                        <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#f3f7ef] px-2.5 py-1.5 font-medium text-[#456d35]"><ShieldCheck className="h-3.5 w-3.5" />{category.permissions.filter((permission) => categoryRightKeys.has(permission)).length} permission{category.permissions.filter((permission) => categoryRightKeys.has(permission)).length === 1 ? "" : "s"}</span>
                        <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5 font-medium text-slate-600"><Users className="h-3.5 w-3.5" />{category.staffCount} staff</span>
                        {(category.emptyPermissionCount ?? 0) > 0 && category.permissions.filter((permission) => categoryRightKeys.has(permission)).length > 0 && (
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 font-semibold text-amber-800" data-testid={`badge-empty-perms-${category.key}`}>
                            <AlertCircle className="h-3.5 w-3.5" />
                            {category.emptyPermissionCount} missing permissions
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 border-t border-slate-100 pt-3 sm:border-0 sm:pt-0">
                      <button type="button" onClick={() => setEditing(category.key)} aria-label={`Edit ${category.label}`} className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 sm:flex-none" data-testid={`button-edit-category-${category.key}`}><Pencil className="h-4 w-4" /> Edit category</button>
                      <button
                        type="button"
                        onClick={() => void remove(category)}
                        aria-label={`Delete ${category.label}`}
                        title={`Delete ${category.label}`}
                        className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-rose-200 px-3 text-sm font-semibold text-rose-700 hover:bg-rose-50"
                        data-testid={`button-delete-category-${category.key}`}
                      >
                        <Trash2 className="h-4 w-4" /> Delete
                      </button>
                    </div>
                  </div>
                  {category.permissions.filter((permission) => categoryRightKeys.has(permission)).length > 0 && <div className="flex flex-wrap gap-1.5 border-t border-slate-100 bg-slate-50/60 px-4 py-3 sm:px-5">{category.permissions.filter((permission) => categoryRightKeys.has(permission)).map((permission) => <span key={permission} className="inline-flex items-center gap-1 rounded-full border border-[#548341]/20 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700"><ShieldCheck className="h-3 w-3 text-[#548341]" />{rights.find((right) => right.key === permission)?.label ?? permission}</span>)}</div>}
                </article>
              ))}
            </div>
          )}
        </>
      )}
      <aside className="mt-5 rounded-xl border border-slate-200 bg-white/80 px-4 py-3" data-testid="text-unpermissioned-actions">
        <h2 className="text-xs font-bold uppercase tracking-wide text-slate-600">Not controlled by this matrix</h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          Automation, branch-portal Staff, Inventory, Expense, Estimate, Reports, Digital Profile, and Corporates are not backed by working staff permissions yet. Finance and Marketing remain restricted with no staff tools enabled.
        </p>
      </aside>
      <p className="mt-5 rounded-xl border border-slate-200 bg-white/70 px-4 py-3 text-xs leading-relaxed text-slate-500">Super Admin, Master Admin, and Admin access remain separate from staff categories. Staff records and permissions stay scoped to their assigned branch.</p>
      </div>
    </section>
  );
}
