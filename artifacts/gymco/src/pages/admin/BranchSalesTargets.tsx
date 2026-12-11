import { useCallback, useEffect, useMemo, useState } from "react";
import { AdminCard, AdminLayout } from "@/components/admin/AdminLayout";
import { adminApi } from "@/lib/adminApi";
import { Loader2, Save } from "lucide-react";
import type { AdminStaffSalesSettingsRow } from "@workspace/api-client-react";
import {
  STAFF_CATEGORIES,
  staffCategoryLabel,
  type StaffCategory,
} from "@/components/admin/staffCategoryOptions";

type BranchTarget = {
  gymId: number;
  gymName: string;
  ownerPartnerId: number | null;
  targetInr: number | null;
  incentiveRatePct: number | null;
};
type Draft = { targetInr: string; incentiveRatePct: string };
type StaffDraft = {
  employeeCode: string;
  discountType: "percent" | "amount";
  discountValue: string;
  targetInr: string;
};

function currentMonth(): string {
  return new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 7);
}

function rupees(value: number): string {
  return `₹${Math.round(value).toLocaleString("en-IN")}`;
}

const inputClass =
  "w-32 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-500/60";

export default function BranchSalesTargets() {
  return <BranchSalesTargetsContent />;
}

export function BranchSalesTargetsContent({ embedded = false }: { embedded?: boolean } = {}) {
  const [month, setMonth] = useState(currentMonth);
  const [branches, setBranches] = useState<BranchTarget[]>([]);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [savedId, setSavedId] = useState<number | null>(null);
  const [staffRows, setStaffRows] = useState<AdminStaffSalesSettingsRow[]>([]);
  const [staffDrafts, setStaffDrafts] = useState<Record<number, StaffDraft>>({});
  const [staffLoading, setStaffLoading] = useState(true);
  const [staffError, setStaffError] = useState("");
  const [savingStaffId, setSavingStaffId] = useState<number | null>(null);
  const [savedStaffId, setSavedStaffId] = useState<number | null>(null);
  const [branchFilter, setBranchFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [staffSearch, setStaffSearch] = useState("");
  const [activeSection, setActiveSection] = useState<"staff" | "branches">("staff");

  const load = () => {
    setLoading(true);
    setError("");
    adminApi.branchSalesTargets
      .list(month)
      .then(({ branches: rows }) => {
        setBranches(rows);
        setDrafts(Object.fromEntries(rows.map((branch) => [
          branch.gymId,
          {
            targetInr: branch.targetInr === null ? "" : String(branch.targetInr),
            incentiveRatePct: branch.incentiveRatePct === null ? "" : String(branch.incentiveRatePct),
          },
        ])));
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load branch targets."))
      .finally(() => setLoading(false));
  };

  useEffect(load, [month]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadStaff = useCallback(async (silent = false) => {
    if (!silent) setStaffLoading(true);
    setStaffError("");
    try {
      const { staff: rows } = await adminApi.staffSalesSettings.list(month);
      setStaffRows(rows);
      setStaffDrafts((current) => {
        const next = { ...current };
        for (const row of rows) {
          if (next[row.id] === undefined) {
            next[row.id] = {
              employeeCode: row.employeeCode ?? "",
              discountType: row.discountType === "amount" ? "amount" : "percent",
              discountValue: row.discountValue == null ? "" : String(row.discountValue),
              targetInr: row.targetInr === null ? "" : String(row.targetInr),
            };
          }
        }
        return next;
      });
    } catch (e) {
      setStaffError(e instanceof Error ? e.message : "Could not load staff incentives.");
    } finally {
      if (!silent) setStaffLoading(false);
    }
  }, [month]);

  useEffect(() => {
    setStaffDrafts({});
    void loadStaff();
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void loadStaff(true);
    };
    const interval = window.setInterval(refreshIfVisible, 30_000);
    window.addEventListener("focus", refreshIfVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshIfVisible);
    };
  }, [loadStaff]);

  const filteredStaff = useMemo(() => {
    const query = staffSearch.trim().toLowerCase();
    return staffRows.filter((row) => {
      const matchesBranch =
        branchFilter === "all" || String(row.gymId ?? "none") === branchFilter;
      const matchesCategory =
        categoryFilter === "all" ||
        (categoryFilter === "unassigned"
          ? !row.staffCategory
          : row.staffCategory === categoryFilter);
      const matchesSearch =
        !query ||
        [row.name, row.email, row.username, row.employeeCode]
          .some((value) => value?.toLowerCase().includes(query));
      return matchesBranch && matchesCategory && matchesSearch;
    });
  }, [branchFilter, categoryFilter, staffRows, staffSearch]);

  const changeDraft = (gymId: number, field: keyof Draft, value: string) => {
    setDrafts((current) => ({
      ...current,
      [gymId]: { ...current[gymId], [field]: value },
    }));
  };

  const changeStaffDraft = (staffId: number, field: keyof StaffDraft, value: string) => {
    setSavedStaffId(null);
    setStaffDrafts((current) => ({
      ...current,
      [staffId]: { ...current[staffId], [field]: value },
    }));
  };

  const saveStaff = async (staff: AdminStaffSalesSettingsRow) => {
    const draft = staffDrafts[staff.id] ?? {
      employeeCode: staff.employeeCode ?? "",
      discountType: staff.discountType === "amount" ? "amount" : "percent",
      discountValue: staff.discountValue == null ? "" : String(staff.discountValue),
      targetInr: staff.targetInr === null ? "" : String(staff.targetInr),
    };
    const employeeCode = draft.employeeCode.trim() || staff.employeeCode || staff.suggestedEmployeeCode;
    const discountValue = draft.discountValue.trim() === "" ? null : Number(draft.discountValue);
    const discountType = discountValue === null ? null : draft.discountType;
    const targetInr = draft.targetInr.trim() === "" ? null : Number(draft.targetInr);
    if (!/^[A-Za-z0-9][A-Za-z0-9-]{2,23}$/.test(employeeCode)) {
      setStaffError(`Enter a valid employee code for ${staff.name}.`);
      return;
    }
    if (
      discountValue !== null &&
      (!Number.isFinite(discountValue) ||
        discountValue < 0 ||
        (draft.discountType === "percent" && discountValue > 100))
    ) {
      setStaffError(
        draft.discountType === "percent"
          ? `Enter a discount percentage from 0% to 100% for ${staff.name}.`
          : `Enter a valid discount amount in ₹ for ${staff.name}.`,
      );
      return;
    }
    if (targetInr !== null && (!Number.isSafeInteger(targetInr) || targetInr <= 0)) {
      setStaffError(`Enter a positive whole-rupee monthly target for ${staff.name}.`);
      return;
    }
    setSavingStaffId(staff.id);
    setSavedStaffId(null);
    setStaffError("");
    try {
      await adminApi.staffSalesSettings.save(staff.id, {
        employeeCode,
        discountType,
        discountValue,
        month,
        targetInr,
      });
      setStaffDrafts((current) => ({
        ...current,
        [staff.id]: {
          employeeCode,
          discountType: draft.discountType,
          discountValue: discountValue === null ? "" : String(discountValue),
          targetInr: targetInr === null ? "" : String(targetInr),
        },
      }));
      setStaffRows((current) =>
        current.map((row) =>
          row.id === staff.id
            ? {
                ...row,
                employeeCode,
                discountType,
                discountValue,
                targetInr,
              }
            : row,
        ),
      );
      setSavedStaffId(staff.id);
    } catch (e) {
      setStaffError(e instanceof Error ? e.message : "Could not save staff settings.");
    } finally {
      setSavingStaffId(null);
    }
  };

  const save = async (branch: BranchTarget) => {
    const draft = drafts[branch.gymId];
    const targetInr = Number(draft?.targetInr);
    if (!draft?.targetInr || !Number.isSafeInteger(targetInr) || targetInr <= 0) {
      setError(`Enter a positive whole-rupee target for ${branch.gymName}.`);
      return;
    }
    setSavingId(branch.gymId);
    setError("");
    setSavedId(null);
    try {
      await adminApi.branchSalesTargets.save({
        gymId: branch.gymId,
        month,
        targetInr,
        incentiveRatePct: branch.incentiveRatePct ?? 0,
      });
      setSavedId(branch.gymId);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save this branch target.");
    } finally {
      setSavingId(null);
    }
  };

  const content = (
    <div className="space-y-5">
        <AdminCard className="flex flex-wrap items-center gap-3 p-4">
          <label htmlFor="sales-target-month" className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Target month
          </label>
          <input
            id="sales-target-month"
            type="month"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
            className={inputClass}
          />
          <p className="text-sm text-slate-600">
            Set branch and staff monthly targets, plus each employee’s incentive rate. Staff earnings use paid purchases credited to that employee.
          </p>
        </AdminCard>

        {error && (
          <div role="alert" className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <span>{error}</span>
            <button onClick={load} className="font-semibold underline">Retry</button>
          </div>
        )}

        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Sales incentive settings">
          <button
            type="button"
            role="tab"
            aria-selected={activeSection === "staff"}
            onClick={() => setActiveSection("staff")}
            className={`rounded-lg px-4 py-2 text-sm font-bold ${activeSection === "staff" ? "bg-lime-600 text-white" : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}
          >
            Individual staff targets & incentives
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeSection === "branches"}
            onClick={() => setActiveSection("branches")}
            className={`rounded-lg px-4 py-2 text-sm font-bold ${activeSection === "branches" ? "bg-lime-600 text-white" : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}
          >
            Branch monthly targets
          </button>
        </div>

        {activeSection === "branches" && (
        <AdminCard className="overflow-hidden">
          <div className="border-b border-lime-100 px-5 py-4">
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-600">Branch monthly configuration</h2>
            <p className="mt-1 text-xs text-slate-500">Enter the monthly target amount and click Save. Incentives use the slabs configured in Incentives Lab.</p>
          </div>
          {loading ? (
            <div className="p-12 text-center text-slate-500">
              <Loader2 className="mr-2 inline h-5 w-5 animate-spin" /> Loading branches…
            </div>
          ) : branches.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">No branches found.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-lime-50/60 text-left text-[11px] uppercase tracking-wider text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Branch</th>
                    <th className="px-4 py-3">Monthly target</th>
                    <th className="px-4 py-3">Configuration</th>
                    <th className="px-4 py-3">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {branches.map((branch) => {
                    const draft = drafts[branch.gymId] ?? { targetInr: "", incentiveRatePct: "" };
                    const configured = branch.targetInr !== null;
                    return (
                      <tr key={branch.gymId} className="border-t border-slate-100">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{branch.gymName}</div>
                          <div className="text-xs text-slate-500">
                            {branch.ownerPartnerId === null ? "No branch owner assigned" : `Owner account #${branch.ownerPartnerId}`}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="text-slate-500">₹</span>
                            <input
                              aria-label={`${branch.gymName} monthly target`}
                              type="number"
                              min={1}
                              step={1}
                              className={inputClass}
                              value={draft.targetInr}
                              onChange={(event) => changeDraft(branch.gymId, "targetInr", event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.preventDefault();
                                  void save(branch);
                                }
                              }}
                              placeholder="Not set"
                            />
                          </div>
                          {configured && <div className="mt-1 text-xs text-slate-500">Saved: {rupees(branch.targetInr!)}</div>}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${configured ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                            {configured ? "Configured" : "Unavailable"}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <button
                            onClick={() => void save(branch)}
                            disabled={savingId !== null}
                            className="inline-flex items-center gap-2 rounded-lg bg-lime-600 px-3 py-2 text-xs font-bold text-white hover:bg-lime-700 disabled:opacity-50"
                          >
                            {savingId === branch.gymId ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                            {savedId === branch.gymId ? "Saved" : "Save"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </AdminCard>
        )}

        {activeSection === "staff" && (
        <AdminCard className="overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-lime-100 px-5 py-4">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-600">Individual staff targets & incentives</h2>
              <p className="mt-1 text-xs text-slate-500">
                Set each staff member’s monthly target and incentive rate. Save beside the rate to store the code and both settings for {month}.
              </p>
            </div>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">
              {filteredStaff.length} staff
            </span>
          </div>

          <div className="flex flex-wrap gap-3 border-b border-slate-100 p-4">
            <label className="space-y-1">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">Branch</span>
              <select
                aria-label="Filter staff by branch"
                value={branchFilter}
                onChange={(event) => setBranchFilter(event.target.value)}
                className={`${inputClass} min-w-44`}
              >
                <option value="all">All branches</option>
                <option value="none">No branch assigned</option>
                {branches.map((branch) => (
                  <option key={branch.gymId} value={String(branch.gymId)}>{branch.gymName}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">Staff category</span>
              <select
                aria-label="Filter staff by category"
                value={categoryFilter}
                onChange={(event) => setCategoryFilter(event.target.value)}
                className={`${inputClass} min-w-52`}
              >
                <option value="all">All categories</option>
                <option value="unassigned">Unassigned</option>
                {STAFF_CATEGORIES.map((category) => (
                  <option key={category.value} value={category.value}>{category.label}</option>
                ))}
              </select>
            </label>
            <label className="min-w-56 flex-1 space-y-1">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">Search staff</span>
              <input
                aria-label="Search staff by name or employee code"
                value={staffSearch}
                onChange={(event) => setStaffSearch(event.target.value)}
                placeholder="Name, email or employee code"
                className={`${inputClass} w-full`}
              />
            </label>
          </div>

          {staffError && (
            <div role="alert" className="m-4 flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              <span>{staffError}</span>
              <button onClick={() => void loadStaff()} className="font-semibold underline">Retry</button>
            </div>
          )}

          {staffLoading ? (
            <div className="p-12 text-center text-slate-500">
              <Loader2 className="mr-2 inline h-5 w-5 animate-spin" /> Loading staff…
            </div>
          ) : filteredStaff.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">No staff match these filters.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1220px] text-sm">
                <thead className="bg-lime-50/60 text-left text-[11px] uppercase tracking-wider text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Staff member</th>
                    <th className="px-4 py-3">Branch</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Employee code</th>
                    <th className="px-4 py-3">Paid sales · {month}</th>
                    <th className="px-4 py-3">Code discount (% / ₹)</th>
                    <th className="px-4 py-3">Staff target · {month}</th>
                    <th className="px-4 py-3">Active code discount</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredStaff.map((row) => {
                    const draft = staffDrafts[row.id] ?? {
                      employeeCode: row.employeeCode ?? "",
                      discountType: row.discountType === "amount" ? "amount" : "percent",
                      discountValue: row.discountValue == null ? "" : String(row.discountValue),
                      targetInr: row.targetInr === null ? "" : String(row.targetInr),
                    };
                    const category = row.staffCategory
                      ? staffCategoryLabel(row.staffCategory as StaffCategory)
                      : "Unassigned";
                    const status = row.archivedAt ? "Archived" : row.isActive ? "Active" : "Inactive";
                    return (
                      <tr key={row.id} className="border-t border-slate-100">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{row.name}</div>
                          <div className="text-xs text-slate-500">{row.email}</div>
                          {row.username && <div className="text-xs text-slate-500">@{row.username}</div>}
                          <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${row.isActive && !row.archivedAt ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                            {status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-700">{row.gymName ?? "No branch assigned"}</td>
                        <td className="px-4 py-3 text-slate-700">{category}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <input
                              aria-label={`${row.name} employee code`}
                              value={draft.employeeCode}
                              onChange={(event) => changeStaffDraft(row.id, "employeeCode", event.target.value)}
                              placeholder={row.suggestedEmployeeCode}
                              maxLength={24}
                              className="w-36 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm uppercase text-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-500/60"
                            />
                            {!row.employeeCode && !draft.employeeCode && (
                              <button
                                type="button"
                                data-testid={`button-create-employee-code-${row.id}`}
                                onClick={() => void saveStaff(row)}
                                disabled={savingStaffId !== null}
                                className="whitespace-nowrap text-xs font-semibold text-lime-700 underline disabled:opacity-50"
                              >
                                Create & save
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-800">{rupees(row.paidSalesInr)}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5 text-xs font-bold">
                              <button
                                type="button"
                                onClick={() => changeStaffDraft(row.id, "discountType", "percent")}
                                className={`rounded-md px-2 py-1 ${draft.discountType === "percent" ? "bg-lime-600 text-white" : "text-slate-600 hover:text-slate-900"}`}
                              >
                                %
                              </button>
                              <button
                                type="button"
                                onClick={() => changeStaffDraft(row.id, "discountType", "amount")}
                                className={`rounded-md px-2 py-1 ${draft.discountType === "amount" ? "bg-lime-600 text-white" : "text-slate-600 hover:text-slate-900"}`}
                              >
                                ₹
                              </button>
                            </div>
                            <input
                              aria-label={`${row.name} employee code discount`}
                              type="number"
                              min={0}
                              max={draft.discountType === "percent" ? 100 : undefined}
                              step="any"
                              value={draft.discountValue}
                              onChange={(event) => changeStaffDraft(row.id, "discountValue", event.target.value)}
                              placeholder={draft.discountType === "percent" ? "% off" : "₹ off"}
                              className="w-24 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-500/60"
                            />
                          </div>
                          <button
                            type="button"
                            data-testid={`button-save-staff-sales-settings-${row.id}`}
                            onClick={() => void saveStaff(row)}
                            disabled={savingStaffId !== null}
                            className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-lime-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-lime-700 disabled:opacity-50"
                          >
                            {savingStaffId === row.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                            {savedStaffId === row.id ? "Saved" : "Save"}
                          </button>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="text-slate-500">₹</span>
                            <input
                              aria-label={`${row.name} monthly staff target`}
                              type="number"
                              min={1}
                              step={1}
                              value={draft.targetInr}
                              onChange={(event) => changeStaffDraft(row.id, "targetInr", event.target.value)}
                              placeholder="Not set"
                              className="w-28 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-500/60"
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-800">
                          {row.discountValue && row.discountValue > 0
                            ? row.discountType === "amount"
                              ? `${rupees(row.discountValue)} off`
                              : `${row.discountValue}% off`
                            : "No discount"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </AdminCard>
        )}
    </div>
  );
  return embedded
    ? content
    : <AdminLayout title="Branch Sales Targets">{content}</AdminLayout>;
}
