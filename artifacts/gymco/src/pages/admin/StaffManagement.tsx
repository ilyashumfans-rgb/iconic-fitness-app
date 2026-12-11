import { useEffect, useRef, useState, type FormEvent } from "react";
import { AdminLayout, AdminCard } from "@/components/admin/AdminLayout";
import {
  CategorySelect,
  RightsChecklist,
  StaffCategoriesPanel,
  StaffCategoriesProvider,
  applyCategoryRights,
  assignStaffCategory,
  staffCategoryKey,
  useStaffCategories,
  useStaffCategoriesState,
  useStaffRightLabel,
} from "@/components/admin/StaffCategoriesRights";
import {
  staffCategoryLabel,
  type StaffCategory,
} from "@/components/admin/staffCategoryOptions";
import { adminApi, request } from "@/lib/adminApi";
import { Dumbbell, KeyRound, RefreshCw, Trash2, UserPlus } from "lucide-react";
import "./StaffManagement.css";

type Staff = {
  id: number;
  name: string;
  email: string;
  username: string | null;
  whatsappMobile: string | null;
  gymId: number | null;
  gymName: string | null;
  staffCategory: StaffCategory | null;
  yoactivStaffId: string | null;
  isActive: boolean;
  archivedAt: string | null;
  permissions: string[];
  journeyRole: JourneyRole;
  journeyGymIds: number[];
  createdAt: string;
};

type StaffRosterDownload = {
  id: number;
  staffId: number;
  staffName: string;
  staffEmail: string;
  gymId: number;
  gymName: string;
  downloadedAt: string;
};

type JourneyRole =
  | "club_manager"
  | "trainer"
  | "member_coordinator"
  | "dietician"
  | "corporate";

type StaffBranch = {
  gymId: number;
  gymName: string;
  gymArea: string;
  yoactivBranchId: number | null;
  label: string;
};

type JourneyGym = {
  id: number;
  name: string;
  area?: string | null;
};

const inputCls =
  "w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-black placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-lime-500/60";

const CRM_PERMISSION_KEYS = [
  "crm.billing",
  "enquiry.manage",
  "enquiry_calls.manage",
  "clients.manage",
  "client_renewals.manage",
  "new_joiners.manage",
  "member.personal_info.edit",
] as const;

function withAllCrmPermissions(permissions: string[]) {
  return [...new Set([...permissions, ...CRM_PERMISSION_KEYS])];
}

const JOURNEY_ROLE_LABELS: Record<JourneyRole, string> = {
  club_manager: "Club manager",
  trainer: "Trainer",
  member_coordinator: "Member coordinator",
  dietician: "Dietician",
  corporate: "Corporate (read only)",
};

function restrictJourneyPermissionsForRole(
  permissions: string[],
  role: JourneyRole,
): string[] {
  return role === "corporate"
    ? permissions.filter((permission) => permission !== "journey.manage")
    : permissions;
}

function JourneyAccessFields({
  role,
  gymIds,
  permissions,
  gyms,
  onRoleChange,
  onGymIdsChange,
  onPermissionsChange,
}: {
  role: JourneyRole;
  gymIds: number[];
  permissions: string[];
  gyms: JourneyGym[];
  onRoleChange: (role: JourneyRole) => void;
  onGymIdsChange: (gymIds: number[]) => void;
  onPermissionsChange: (permissions: string[]) => void;
}) {
  const rightLabel = useStaffRightLabel();
  const hasView = permissions.includes("journey.view");
  const hasManage = permissions.includes("journey.manage");
  const hasJourneyGrant = hasView || hasManage;
  const setCapability = (
    capability: "journey.view" | "journey.manage",
    on: boolean,
  ) => {
    const next = permissions.filter((permission) => permission !== capability);
    onPermissionsChange(on ? [...next, capability] : next);
  };
  const toggleGym = (gymId: number) =>
    onGymIdsChange(
      gymIds.includes(gymId)
        ? gymIds.filter((id) => id !== gymId)
        : [...gymIds, gymId],
    );

  return (
    <div className="rounded-xl border border-slate-700 bg-slate-800/40 p-4 space-y-4">
      <div>
        <div className="text-sm font-semibold text-white">Member journey access</div>
        <div className="text-[11px] text-slate-400 mt-1">
          The role limits what journey actions are possible. Permissions decide
          whether this person can open or manage journeys; access stays within
          the selected branches.
        </div>
      </div>
      <div>
        <label className="text-xs uppercase tracking-wide text-slate-400 block mb-1.5">
          Journey role
        </label>
        <select
          className={inputCls}
          value={role}
          onChange={(event) => onRoleChange(event.target.value as JourneyRole)}
        >
          {Object.entries(JOURNEY_ROLE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <div className="text-[11px] text-slate-500 mt-1">
          Club managers, member coordinators, and dieticians work across
          selected branches. Trainers work with assigned members in their
          selected branches.
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <label className="flex items-center gap-3 px-3 py-2 rounded-xl border bg-slate-800 border-slate-700">
          <input
            type="checkbox"
            checked={hasView}
            onChange={(event) =>
              setCapability("journey.view", event.target.checked)
            }
            className="rounded border-slate-600 bg-slate-900 text-lime-500 focus:ring-lime-500/60"
          />
          <span className="text-sm font-medium text-slate-100">
            {rightLabel("journey.view")}
          </span>
        </label>
        <label
          className={`flex items-center gap-3 px-3 py-2 rounded-xl border bg-slate-800 border-slate-700 ${
            role === "corporate" ? "opacity-50 cursor-not-allowed" : ""
          }`}
        >
          <input
            type="checkbox"
            checked={role === "corporate" ? false : hasManage}
            disabled={role === "corporate"}
            onChange={(event) =>
              setCapability("journey.manage", event.target.checked)
            }
            className="rounded border-slate-600 bg-slate-900 text-lime-500 focus:ring-lime-500/60"
          />
          <span className="text-sm font-medium text-slate-100">
            {rightLabel("journey.manage")}
          </span>
        </label>
      </div>
      {role === "corporate" && (
        <div className="text-[11px] text-sky-300">
          Corporate access is read only. Management cannot be selected.
        </div>
      )}
      <div>
        <div className="text-xs uppercase tracking-wide text-slate-400 mb-2">
          Journey branches
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
          {gyms.map((gym) => (
            <label
              key={gym.id}
              className="flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-700 bg-slate-800 text-sm text-slate-100"
            >
              <input
                type="checkbox"
                checked={gymIds.includes(gym.id)}
                onChange={() => toggleGym(gym.id)}
                className="rounded border-slate-600 bg-slate-900 text-lime-500 focus:ring-lime-500/60"
              />
              <span>
                {gym.name}
                {gym.area ? ` (${gym.area})` : ""}
              </span>
            </label>
          ))}
        </div>
        {gymIds.length === 0 && (
          <div className="text-xs text-amber-300 mt-2">
            No branches selected — this staff member will have no member journey access.
          </div>
        )}
        {!hasJourneyGrant && (
          <div className="text-[11px] text-slate-500 mt-2">
            No journey capability is granted. Other staff permissions are unchanged.
          </div>
        )}
      </div>
    </div>
  );
}

function PermissionCheckboxes({
  value,
  onChange,
  idPrefix = "staff",
  disabledKeys = [],
  disabled = false,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  idPrefix?: string;
  disabledKeys?: string[];
  disabled?: boolean;
}) {
  return <RightsChecklist value={value} onChange={onChange} idPrefix={idPrefix} disabledKeys={disabledKeys} disabled={disabled} />;
}

export type StaffPrefill = {
  name: string;
  email: string | null;
  whatsappMobile: string;
  gymId: number | null;
  yoactivStaffId: string;
  seq: number;
};

function CreateStaffForm({
  onCreated,
  prefill,
  branches,
  journeyGyms,
}: {
  onCreated: () => void;
  prefill: StaffPrefill | null;
  branches: StaffBranch[];
  journeyGyms: JourneyGym[];
}) {
  const [f, setF] = useState({
    name: "",
    email: "",
    whatsappMobile: "",
    username: "",
    password: "",
    gymId: "",
    staffCategory: "" as StaffCategory | "",
    categoryKey: "",
    yoactivStaffId: "",
    permissions: [] as string[],
    journeyRole: "trainer" as JourneyRole,
    journeyGymIds: [] as number[],
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [created, setCreated] = useState<{
    name: string;
    email: string;
    username: string;
    password: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const categoriesState = useStaffCategories();
  const restrictedCategory = ["legacy_finance", "legacy_marketing"].includes(f.categoryKey);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const emailRef = useRef<HTMLInputElement | null>(null);

  // "Create login" from the YoActiv trainers panel prefills the trainer's
  // name here and jumps to the form so the admin only types email + password.
  useEffect(() => {
    if (!prefill) return;
    setF((prev) => ({
      ...prev,
      name: prefill.name,
      email: prefill.email ?? prev.email,
      whatsappMobile: prefill.whatsappMobile || prev.whatsappMobile,
      gymId: prefill.gymId ? String(prefill.gymId) : prev.gymId,
      staffCategory: "pt_trainer",
      categoryKey: "pt_trainer",
      yoactivStaffId: prefill.yoactivStaffId,
      permissions: prev.permissions.includes("pt.manage")
        ? prev.permissions
        : [...prev.permissions, "pt.manage"],
    }));
    cardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    emailRef.current?.focus();
  }, [prefill]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.categoryKey) {
      setCategoryError("Select a category before creating this staff member.");
      setErr(null);
      document.getElementById("new-staff-category-trigger")?.focus();
      return;
    }
    setCategoryError(null);
    setBusy(true);
    setErr(null);
    try {
      const createdStaff = await adminApi.staff.create({
        name: f.name,
        email: f.email,
        whatsappMobile: f.whatsappMobile,
        username: f.username.trim() || undefined,
        password: f.password,
        gymId: f.gymId ? Number(f.gymId) : null,
        staffCategory: f.staffCategory || null,
        yoactivStaffId: f.yoactivStaffId || null,
        permissions:
          f.journeyRole === "corporate"
            ? f.permissions.filter(
                (permission) => permission !== "journey.manage",
              )
            : f.permissions,
        journeyRole: f.journeyRole,
        journeyGymIds: f.journeyGymIds,
        isActive: true,
      });
      if (createdStaff?.id && f.categoryKey !== f.staffCategory) {
        await assignStaffCategory(createdStaff.id, f.categoryKey, f.permissions);
      }
      void categoriesState.reload();
      setOk(true);
      // Show the credentials the admin just set so they can be shared with
      // the staff member. This is the ONLY time the password is visible —
      // it's stored hashed and can never be viewed again, only reset.
      setCreated({
        name: f.name,
        email: f.email,
        username: f.username.trim(),
        password: f.password,
      });
      setCopied(false);
      setF({
        name: "",
        email: "",
        whatsappMobile: "",
        username: "",
        password: "",
        gymId: "",
        staffCategory: "",
        categoryKey: "",
        yoactivStaffId: "",
        permissions: [],
        journeyRole: "trainer",
        journeyGymIds: [],
      });
      onCreated();
      setTimeout(() => setOk(false), 1500);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={cardRef}>
    <AdminCard className="p-6">
      <div className="flex items-center gap-2 mb-4">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#ff6933] text-sm font-bold text-white">2</span>
        <UserPlus className="h-5 w-5 text-[#ff6933]" />
        <h2 className="text-lg font-bold text-white">Add a staff member</h2>
      </div>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs uppercase tracking-wide text-slate-400 block mb-1.5">
              Name
            </label>
            <input
              required
              className={inputCls}
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
              placeholder="Ananya Sharma"
            />
          </div>
          <div>
            <label className="text-xs uppercase tracking-wide text-slate-400 block mb-1.5">
              Email
            </label>
            <input
              required
              type="email"
              ref={emailRef}
              className={inputCls}
              value={f.email}
              onChange={(e) => setF({ ...f, email: e.target.value })}
              placeholder="staff@iconicfitnessindia.com"
            />
          </div>
          <div>
            <label className="text-xs uppercase tracking-wide text-slate-400 block mb-1.5">
              Username <span className="text-slate-500 normal-case">(optional)</span>
            </label>
            <input
              className={inputCls}
              value={f.username}
              onChange={(e) => setF({ ...f, username: e.target.value })}
              placeholder="e.g. trainer.ananya"
              pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,29}"
              title="3-30 characters: letters, numbers, dot, dash or underscore"
            />
          </div>
          <div>
            <label className="text-xs uppercase tracking-wide text-slate-400 block mb-1.5">
              WhatsApp mobile <span className="text-slate-500 normal-case">(for OTP login)</span>
            </label>
            <input
              type="tel"
              className={inputCls}
              value={f.whatsappMobile}
              onChange={(e) => setF({ ...f, whatsappMobile: e.target.value })}
              placeholder="9876543210"
              autoComplete="tel"
            />
            <div className="text-[11px] text-slate-500 mt-1">
              Use a unique Indian number the staff member controls.
            </div>
          </div>
          <div>
            <label className="text-xs uppercase tracking-wide text-slate-400 block mb-1.5">
              Initial Password
            </label>
            <input
              required
              minLength={6}
              type="text"
              className={inputCls}
              value={f.password}
              onChange={(e) => setF({ ...f, password: e.target.value })}
              placeholder="At least 6 characters"
            />
          </div>
          <div className="sm:col-span-2">
            <label
              htmlFor="new-staff-category-trigger"
              className="text-xs uppercase tracking-wide text-slate-400 block mb-1.5"
            >
              Staff category <span className="text-red-400 normal-case">(required)</span>
            </label>
            <CategorySelect
              id="new-staff-category-trigger"
              value={f.categoryKey}
              required
              className={inputCls}
              onChange={(category) => {
                setF((current) => ({
                  ...current,
                  categoryKey: category?.key ?? "",
                  staffCategory: category?.baseCategory ?? "",
                  permissions: category && ["legacy_finance", "legacy_marketing"].includes(category.key)
                    ? []
                    : applyCategoryRights(
                        current.permissions,
                        category,
                        Boolean(current.yoactivStaffId),
                          categoriesState.rights.map((right) => right.key),
                      ),
                }));
                setCategoryError(null);
              }}
            />
            {categoryError ? (
              <div role="alert" className="text-[12px] text-red-500 mt-1">{categoryError}</div>
            ) : (
              <div className="text-[11px] text-slate-500 mt-1">
                Picking a category ticks its rights below automatically. Manage categories in step 1 above.
              </div>
            )}
          </div>
          <div className="sm:col-span-2">
            <label className="text-xs uppercase tracking-wide text-slate-400 block mb-1.5">
              Branch <span className="text-red-400 normal-case">(required)</span>
            </label>
            <select
              className={inputCls}
              value={f.gymId}
              required
              onChange={(e) => setF({ ...f, gymId: e.target.value })}
            >
              <option value="">Select branch</option>
              {branches.map((b) => (
                <option key={b.gymId} value={b.gymId}>
                  {b.label}
                </option>
              ))}
            </select>
            <div className="text-[11px] text-slate-500 mt-1">
              Staff enrollment and member access stay scoped to this branch.
            </div>
          </div>
        </div>
        <div>
          <label className="text-xs uppercase tracking-wide text-slate-400 block mb-1">
            What can this person do?
          </label>
          <div className="text-[11px] text-slate-500 mb-2">
            {restrictedCategory
              ? "Finance and Marketing receive no staff permissions."
              : f.categoryKey
              ? "Ticked from the category. Untick or tick extra rights for this person only."
              : "Choose a category first — its rights will be ticked here."}
          </div>
          {!restrictedCategory && (
            <button
              type="button"
              onClick={() => setF((current) => ({
                ...current,
                permissions: withAllCrmPermissions(current.permissions),
              }))}
              className="mb-2 rounded-lg border border-[#ff6933]/40 bg-[#ff6933]/10 px-3 py-2 text-xs font-semibold text-[#9e3d12] hover:bg-[#ff6933]/15"
            >
              Select all CRM permissions
            </button>
          )}
          <PermissionCheckboxes
            idPrefix="new-staff"
            value={f.permissions}
            onChange={(next) => setF({ ...f, permissions: next })}
            disabledKeys={f.yoactivStaffId ? [] : ["pt.manage"]}
            disabled={restrictedCategory}
          />
          <div className="text-[11px] text-slate-500 mt-2">
            Staff can use WhatsApp OTP with this number, their existing
            password, or Google with this email. For trainers, take email IDs
            from Gym Members → View Active.
          </div>
        </div>
        {restrictedCategory ? (
          <p className="text-xs text-amber-300">Finance and Marketing staff receive no staff or member-journey permissions.</p>
        ) : (
          <JourneyAccessFields
            role={f.journeyRole}
            gymIds={f.journeyGymIds}
            permissions={f.permissions}
            gyms={journeyGyms}
            onRoleChange={(journeyRole) =>
              setF({
                ...f,
                journeyRole,
                permissions: restrictJourneyPermissionsForRole(f.permissions, journeyRole),
              })
            }
            onGymIdsChange={(journeyGymIds) => setF({ ...f, journeyGymIds })}
            onPermissionsChange={(permissions) => setF({ ...f, permissions })}
          />
        )}
        {err && (
          <div className="text-sm text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg p-3">
            {err}
          </div>
        )}
        {ok && (
          <div className="text-sm text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded-lg p-3">
            Staff member created.
          </div>
        )}
        {created && (
          <div className="bg-slate-800/70 border border-lime-500/40 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <div className="text-sm font-bold text-lime-300">
                Login details for {created.name} — share these now
              </div>
              <button
                type="button"
                onClick={() => setCreated(null)}
                className="text-xs text-slate-400 hover:text-slate-200"
              >
                ✕ Dismiss
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-sm font-mono">
              <div>
                <span className="text-slate-500">Email: </span>
                <span className="text-white">{created.email}</span>
              </div>
              {created.username && (
                <div>
                  <span className="text-slate-500">Username: </span>
                  <span className="text-white">{created.username}</span>
                </div>
              )}
              <div>
                <span className="text-slate-500">Password: </span>
                <span className="text-white">{created.password}</span>
              </div>
            </div>
            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => {
                  const lines = [
                    `Iconic Fitness — Studio login for ${created.name}`,
                    `Email: ${created.email}`,
                    created.username ? `Username: ${created.username}` : null,
                    `Password: ${created.password}`,
                    `Login: mobile app → Studio Login, or /staff/login`,
                  ].filter(Boolean);
                  navigator.clipboard
                    .writeText(lines.join("\n"))
                    .then(() => setCopied(true))
                    .catch(() => {});
                }}
                className="text-xs px-3 py-1.5 rounded bg-lime-500/20 text-lime-300 border border-lime-500/40 hover:bg-lime-500/30"
              >
                {copied ? "Copied ✓" : "Copy login details"}
              </button>
              <span className="text-[11px] text-slate-500">
                The password is shown only now — once dismissed it can only be
                reset, never viewed.
              </span>
            </div>
          </div>
        )}
        <button
          disabled={busy}
          className="px-5 py-2.5 rounded-lg bg-gradient-to-r from-lime-500 to-lime-600 hover:from-lime-400 hover:to-lime-500 text-white font-semibold transition-colors disabled:opacity-60"
        >
          {busy ? "Creating…" : "Create Staff"}
        </button>
      </form>
    </AdminCard>
    </div>
  );
}

type YoactivBranch = {
  branchId: number;
  gymId: number | null;
  branchName: string | null;
  gymLabel: string | null;
};
type YoactivRosterMember = {
  id: string;
  name: string;
  mobile: string;
  photoUrl: string | null;
  role: "trainer" | "staff";
  /** Email from their YoActiv MEMBER registration (matched by mobile). */
  memberEmail: string | null;
};
type RoleFilter = "all" | "trainer" | "staff";

/**
 * YoActiv trainer roster, right inside Staff Management. YoActiv only gives
 * us name + mobile for trainers (no email, no passwords) — login details
 * live in OUR staff table. This panel shows which trainers already have a
 * login (matched by name) and prefills the create form for the rest.
 */
function YoactivTrainersPanel({
  staffRows,
  branches,
  branchFilter,
  onBranchChange,
  onCreateLogin,
  onLinkLogin,
}: {
  staffRows: Staff[];
  branches: YoactivBranch[];
  branchFilter: string;
  onBranchChange: (branch: string) => void;
  onCreateLogin: (
    name: string,
    email: string | null,
    mobile: string,
    gymId: number | null,
    yoactivStaffId: string,
  ) => void;
  onLinkLogin: (
    staff: Staff,
    gymId: number,
    yoactivStaffId: string,
  ) => Promise<void>;
}) {
  const branchId = branches.find(b => String(b.branchId) === branchFilter)?.branchId ?? null;
  const [rosterResult, setRosterResult] = useState<{ branchId: number; rows: YoactivRosterMember[] } | null>(null);
  const roster = rosterResult?.branchId === branchId ? rosterResult.rows : [];
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [reloadRoster, setReloadRoster] = useState(0);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setErr(null);
    if (branchId == null) {
      setLoading(false);
      return;
    }
    setLoading(true);
    adminApi.yoactiv
      .staff(branchId)
      .then((rows) => {
        if (!cancelled) setRosterResult({ branchId, rows: rows as YoactivRosterMember[] });
      })
      .catch(() => { if (!cancelled) setErr("Couldn't load the staff roster"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [branchId, reloadRoster]);

  const syncTrainerDirectory = async () => {
    setSyncing(true);
    setSyncNotice(null);
    setErr(null);
    try {
      const result = await adminApi.yoactiv.syncTrainerDirectory();
      setSyncNotice(
        result.branchesFailed > 0
          ? `Saved ${result.trainersSaved} trainer entries. ${result.branchesFailed} of ${result.branchCount} branch rosters need retry; existing saved data was kept.`
          : `Saved ${result.trainersSaved} trainer entries from ${result.branchesSucceeded} branch rosters.`,
      );
      setReloadRoster((value) => value + 1);
    } catch {
      setErr("Couldn't save the YoActiv trainer rosters");
    } finally {
      setSyncing(false);
    }
  };

  const counts = {
    all: roster.length,
    trainer: roster.filter((m) => m.role === "trainer").length,
    staff: roster.filter((m) => m.role === "staff").length,
  };
  const visible =
    roleFilter === "all"
      ? roster
      : roster.filter((m) => m.role === roleFilter);

  const filterBtn = (value: RoleFilter, label: string) => (
    <button
      key={value}
      onClick={() => setRoleFilter(value)}
      className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${
        roleFilter === value
          ? "bg-lime-500/20 text-lime-300 border-lime-500/50"
          : "bg-slate-800 text-slate-400 border-slate-700 hover:border-lime-500/40"
      }`}
    >
      {label}{" "}
      <span className="opacity-70">({counts[value]})</span>
    </button>
  );

  return (
    <AdminCard className="p-0 overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Dumbbell className="h-5 w-5 text-lime-400" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300">
            YoActiv Staff — Login Status
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={syncTrainerDirectory}
            disabled={syncing}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-lime-500/40 bg-lime-500/10 text-lime-300 text-sm hover:bg-lime-500/20 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Saving rosters…" : "Save all trainer rosters"}
          </button>
          {branches.length > 1 && (
          <select
            aria-label="YoActiv branch"
            className="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-sm text-white focus:outline-none focus:ring-2 focus:ring-lime-500/60"
            value={branchFilter}
            onChange={(e) => onBranchChange(e.target.value)}
          >
            {!branchFilter && <option value="">Select a branch</option>}
            <option value="all">All branches</option>
            {branches.map((b) => (
              <option key={b.branchId} value={b.branchId}>
                {b.gymLabel ?? b.branchName ?? `Branch ${b.branchId}`}
              </option>
            ))}
            <option value="unassigned">No branch assigned</option>
          </select>
          )}
        </div>
      </div>
      {syncNotice && (
        <div aria-live="polite" className="px-5 py-3 text-sm text-lime-300 border-b border-slate-800/60">
          {syncNotice}
        </div>
      )}
      <div className="px-5 py-3 border-b border-slate-800/60 flex flex-wrap items-center gap-2">
        {filterBtn("all", "All")}
        {filterBtn("trainer", "Trainers")}
        {filterBtn("staff", "Other staff (MCs, sales…)")}
      </div>
      <div className="px-5 py-3 text-[11px] text-slate-500 border-b border-slate-800/60 leading-relaxed">
        YoActiv shares only each person's name and mobile — email IDs and
        passwords are never stored in YoActiv, and it doesn't label exact
        designations, so people are grouped as Trainers (PT roster) and Other
        staff. Login details live here: an Active or Inactive badge means the
        trainer is already linked to this branch. For the rest, press{" "}
        <span className="text-slate-300">Create login</span>, add their email
        ID (copy it from Gym Members → View Active if they're also a member)
        and set a password.
      </div>
      {err && (
        <div className="px-5 py-3 text-sm text-red-400">{err}</div>
      )}
      {branchId == null ? (
        <div className="px-5 py-8 text-center text-sm">
          Select a specific branch to view its YoActiv staff roster.
        </div>
      ) : loading ? (
        <div className="px-5 py-8 text-center text-sm text-slate-500">
          Loading staff roster…
        </div>
      ) : visible.length === 0 ? (
        <div className="px-5 py-8 text-center text-sm text-slate-500">
          No staff found for this branch.
        </div>
      ) : (
        <ul className="divide-y divide-slate-800/60">
          {visible.map((t) => {
            const selectedBranch = branches.find((b) => b.branchId === branchId);
            const existing =
              staffRows.find(
                (s) =>
                  s.yoactivStaffId === t.id &&
                  s.gymId === selectedBranch?.gymId,
              ) ??
              [...staffRows]
                .reverse()
                .find(
                  (s) =>
                    !s.yoactivStaffId &&
                    s.name.trim().toLowerCase() ===
                      t.name.trim().toLowerCase(),
                );
            const linked =
              existing?.yoactivStaffId === t.id &&
              existing.gymId === selectedBranch?.gymId;
            return (
              <li
                key={t.id}
                className="px-5 py-3 flex items-center gap-4"
              >
                {t.photoUrl ? (
                  <img
                    src={t.photoUrl}
                    alt=""
                    className="h-10 w-10 rounded-full object-cover border border-slate-700"
                  />
                ) : (
                  <div className="h-10 w-10 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-sm font-bold text-lime-400">
                    {t.name.trim().charAt(0).toUpperCase() || "?"}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-white truncate">
                    {t.name}
                  </div>
                  <div className="text-xs text-slate-400 flex items-center gap-2">
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded border ${
                        t.role === "trainer"
                          ? "bg-lime-500/10 text-lime-300 border-lime-500/30"
                          : "bg-sky-500/10 text-sky-300 border-sky-500/30"
                      }`}
                    >
                      {t.role === "trainer" ? "Trainer" : "Staff"}
                    </span>
                    <span>{t.mobile || "No mobile on record"}</span>
                  </div>
                  {t.memberEmail ? (
                    <div className="text-xs text-slate-300 mt-0.5 truncate">
                      <span className="text-slate-500">Registered email:</span>{" "}
                      {t.memberEmail}
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      No email in YoActiv (not registered as a member)
                    </div>
                  )}
                </div>
                {existing ? (
                  <div className="text-right">
                    {linked ? (
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-md border ${
                          existing.isActive
                            ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                            : "bg-slate-700/60 text-slate-400 border-slate-600"
                        }`}
                      >
                        {existing.isActive ? "Active login" : "Inactive login"}
                      </span>
                    ) : selectedBranch?.gymId ? (
                      <button
                        type="button"
                        onClick={() =>
                          void onLinkLogin(existing, selectedBranch.gymId!, t.id)
                        }
                        className="text-xs px-3 py-1.5 rounded bg-sky-500/15 text-sky-200 font-semibold border border-sky-500/35 hover:bg-sky-500/25"
                      >
                        Link to this branch
                      </button>
                    ) : (
                      <span className="text-[11px] text-amber-300">
                        Map this gym to YoActiv first
                      </span>
                    )}
                    <div className="text-[11px] text-slate-400 mt-1 font-mono truncate max-w-[180px]">
                      {existing.username
                        ? `@${existing.username}`
                        : existing.email}
                    </div>
                  </div>
                ) : selectedBranch?.gymId ? (
                  <button
                    type="button"
                    onClick={() =>
                      onCreateLogin(
                        t.name.trim(),
                        t.memberEmail,
                        t.mobile,
                        selectedBranch?.gymId ?? null,
                        t.id,
                      )
                    }
                    className="text-xs px-3 py-1.5 rounded bg-lime-500/20 text-black font-semibold border border-lime-500/40 hover:bg-lime-500/30 shrink-0"
                  >
                    Create login
                  </button>
                ) : (
                  <span className="text-[11px] text-amber-300 text-right max-w-[150px]">
                    Map this gym to YoActiv first
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </AdminCard>
  );
}

function EditStaffRow({
  row,
  onChanged,
  branches,
  journeyGyms,
}: {
  row: Staff;
  onChanged: () => void;
  branches: StaffBranch[];
  journeyGyms: JourneyGym[];
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(row.name);
  const [username, setUsername] = useState(row.username ?? "");
  const [whatsappMobile, setWhatsappMobile] = useState(row.whatsappMobile ?? "");
  const [gymId, setGymId] = useState(row.gymId ? String(row.gymId) : "");
  const [staffCategory, setStaffCategory] = useState<StaffCategory | "">(
    row.staffCategory ?? "",
  );
  const categoriesState = useStaffCategories();
  const rightLabel = useStaffRightLabel();
  const savedCategoryKey = staffCategoryKey(categoriesState, row.id, row.staffCategory);
  const [categoryKey, setCategoryKey] = useState(savedCategoryKey);
  const [editErr, setEditErr] = useState<string | null>(null);
  const categoryRightsLocked = ["legacy_finance", "legacy_marketing"].includes(categoryKey);
  const [perms, setPerms] = useState<string[]>(
    categoryRightsLocked ? [] : row.permissions ?? [],
  );
  const [journeyRole, setJourneyRole] = useState<JourneyRole>(
    row.journeyRole ?? "trainer",
  );
  const [journeyGymIds, setJourneyGymIds] = useState<number[]>(
    row.journeyGymIds ?? [],
  );
  const [isActive, setIsActive] = useState(row.isActive);
  const [resetting, setResetting] = useState(false);
  const [newPwd, setNewPwd] = useState("");
  const [changingUser, setChangingUser] = useState(false);
  const [newUsername, setNewUsername] = useState(row.username ?? "");
  const [userErr, setUserErr] = useState<string | null>(null);
  const [lastReset, setLastReset] = useState<string | null>(null);
  const [resetCopied, setResetCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setEditErr(null);
    try {
      if (categoryKey && categoryKey !== savedCategoryKey) {
        await assignStaffCategory(row.id, categoryKey, perms);
      }
      await adminApi.staff.update(row.id, {
        name,
        username: username.trim() || null,
        whatsappMobile: whatsappMobile.trim() || null,
        gymId: gymId ? Number(gymId) : null,
        staffCategory: staffCategory || null,
        permissions: categoryRightsLocked ? [] :
          journeyRole === "corporate"
            ? perms.filter((permission) => permission !== "journey.manage")
            : perms,
        journeyRole,
        journeyGymIds,
        isActive,
      });
      if (categoryKey && categoryKey !== savedCategoryKey) {
        void categoriesState.reload();
      }
      setEditing(false);
      onChanged();
    } catch (e) {
      setEditErr(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setBusy(false);
    }
  };

  const resetPwd = async () => {
    if (newPwd.length < 6) return;
    setBusy(true);
    try {
      await adminApi.staff.resetPassword(row.id, newPwd);
      setLastReset(newPwd);
      setResetCopied(false);
      setNewPwd("");
      setResetting(false);
    } finally {
      setBusy(false);
    }
  };

  const saveUsername = async () => {
    setBusy(true);
    setUserErr(null);
    try {
      await adminApi.staff.update(row.id, {
        username: newUsername.trim() || null,
      });
      setChangingUser(false);
      onChanged();
    } catch (e) {
      setUserErr(e instanceof Error ? e.message : "Failed to save username");
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async () => {
    setBusy(true);
    try {
      await adminApi.staff.update(row.id, { isActive: !row.isActive });
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const toggleOnlineCoach = async (enabled: boolean) => {
    setBusy(true);
    setEditErr(null);
    try {
      const updated = await request<{ permissions: string[] }>(`/admin/staff/${row.id}/online-coach`, {
        method: "PATCH", body: JSON.stringify({ enabled }),
      });
      setPerms(updated.permissions);
      onChanged();
    } catch (error) {
      setEditErr(error instanceof Error ? error.message : "Could not update Online coach.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Delete staff member "${row.name}"?`)) return;
    setBusy(true);
    try {
      await adminApi.staff.remove(row.id);
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr className="border-b border-slate-800/60 align-top">
      <td className="px-5 py-4">
        {row.archivedAt ? (
          <span className="text-[11px] px-2 py-0.5 rounded-md border bg-amber-500/10 text-amber-300 border-amber-500/30">
            Archived
          </span>
        ) : editing ? (
          <div className="space-y-2">
            <input
              className={inputCls}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <input
              className={inputCls}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Username (optional)"
            />
            <input
              type="tel"
              aria-label={`WhatsApp mobile for ${row.name}`}
              className={inputCls}
              value={whatsappMobile}
              onChange={(e) => setWhatsappMobile(e.target.value)}
              placeholder="WhatsApp mobile for OTP"
              autoComplete="tel"
            />
            <CategorySelect
              id={`staff-category-${row.id}`}
              ariaLabel={`Staff category for ${row.name}`}
              value={categoryKey}
              className={inputCls}
              onChange={(category) => {
                setCategoryKey(category?.key ?? "");
                setStaffCategory(category?.baseCategory ?? "");
                if (category) {
                  setPerms((current) =>
                    ["legacy_finance", "legacy_marketing"].includes(category.key)
                      ? []
                      : applyCategoryRights(
                          current,
                          category,
                          Boolean(row.yoactivStaffId),
                          categoriesState.rights.map((right) => right.key),
                        ),
                  );
                }
              }}
            />
            <select
              aria-label={`Branch for ${row.name}`}
              className={inputCls}
              value={gymId}
              onChange={(e) => setGymId(e.target.value)}
            >
              <option value="">Select branch</option>
              {branches.map((b) => (
                <option key={b.gymId} value={b.gymId}>
                  {b.label}
                </option>
              ))}
            </select>
            {editErr && (
              <div className="text-xs text-red-400">{editErr}</div>
            )}
          </div>
        ) : (
          <div className="font-medium text-white">{row.name}</div>
        )}
        <div className="text-xs text-slate-400 mt-1">{row.email}</div>
        {!editing && (
          <div className="text-[11px] text-lime-300/80 mt-0.5">
            {row.whatsappMobile ? `WhatsApp · +${row.whatsappMobile}` : "WhatsApp OTP not set"}
          </div>
        )}
        {!editing && (
          <div className="text-[11px] text-sky-600 mt-0.5">
            {row.gymName ?? "No branch assigned"}
          </div>
        )}
        {!editing && (
          <div className="mt-1 inline-flex rounded-md border border-violet-500/30 bg-violet-500/10 px-2 py-0.5 text-[11px] text-violet-200">
            {categoriesState.categories.find((category) => category.key === savedCategoryKey)?.label ??
              staffCategoryLabel(row.staffCategory)}
          </div>
        )}
        {!editing && row.username ? (
          <div className="text-[11px] text-lime-300/80 mt-0.5 font-mono">
            @{row.username}
          </div>
        ) : null}
      </td>
      <td className="px-5 py-4">
        {editing ? (
          <div className="space-y-3 min-w-[340px]">
            {!categoryRightsLocked && (
              <button
                type="button"
                onClick={() => setPerms((current) => withAllCrmPermissions(current))}
                className="rounded-lg border border-[#ff6933]/40 bg-[#ff6933]/10 px-3 py-2 text-xs font-semibold text-[#9e3d12] hover:bg-[#ff6933]/15"
              >
                Select all CRM permissions
              </button>
            )}
            <PermissionCheckboxes
              idPrefix={`staff-${row.id}`}
              value={perms}
              onChange={setPerms}
              disabledKeys={row.yoactivStaffId ? [] : ["pt.manage"]}
              disabled={categoryRightsLocked}
            />
            {categoryRightsLocked ? (
              <p className="text-xs text-amber-300">Finance and Marketing staff receive no staff or member-journey permissions.</p>
            ) : (
              <JourneyAccessFields
                role={journeyRole}
                gymIds={journeyGymIds}
                permissions={perms}
                gyms={journeyGyms}
                onRoleChange={(nextRole) => {
                  setJourneyRole(nextRole);
                  setPerms((current) => restrictJourneyPermissionsForRole(current, nextRole));
                }}
                onGymIdsChange={setJourneyGymIds}
                onPermissionsChange={setPerms}
              />
            )}
          </div>
        ) : row.permissions.length === 0 ? (
          <span className="text-xs text-slate-500">No permissions</span>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {row.permissions.map((p) => (
              <span
                key={p}
                className="text-[11px] px-2 py-0.5 rounded-md bg-lime-500/15 text-lime-300 border border-lime-500/30"
              >
                {rightLabel(p)}
              </span>
            ))}
          </div>
        )}
      </td>
      <td className="px-5 py-4">
        {row.archivedAt ? (
          <span className="text-[11px] px-2 py-0.5 rounded-md border bg-amber-500/10 text-amber-300 border-amber-500/30">
            Archived
          </span>
        ) : (
        <>
        {!editing && <div className="mb-3">
          <label className="flex items-center gap-2 text-sm text-slate-200">
            <input type="checkbox" aria-label={`Online coach for ${row.name}`}
              checked={row.permissions.includes("online_coach.manage")} disabled={busy}
              onChange={event => void toggleOnlineCoach(event.target.checked)} />
            Online coach
          </label>
          <p className="mt-1 text-[11px] text-slate-400">Appears in Trainer Profiles when active. Saves automatically.</p>
          {editErr && <p role="alert" className="mt-1 text-xs text-red-400">{editErr}</p>}
        </div>}
        {editing ? (
          <label className="flex items-center gap-2 text-sm text-slate-200">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900 text-lime-500 focus:ring-lime-500/60"
            />
            Active
          </label>
        ) : (
          <div className="flex flex-col gap-1.5 items-start">
            <span
              className={`text-[11px] px-2 py-0.5 rounded-md border ${
                row.isActive
                  ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                  : "bg-slate-700/40 text-slate-400 border-slate-600/40"
              }`}
            >
              {row.isActive ? "Active" : "Inactive"}
            </span>
            <button
              onClick={toggleActive}
              disabled={busy}
              className={`text-[11px] px-2 py-0.5 rounded border disabled:opacity-50 ${
                row.isActive
                  ? "bg-red-500/10 text-red-300 border-red-500/30 hover:bg-red-500/20"
                  : "bg-emerald-500/10 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/20"
              }`}
            >
              {row.isActive ? "Deactivate" : "Activate"}
            </button>
          </div>
        )}
        </>
        )}
      </td>
      <td className="px-5 py-4">
        {row.archivedAt ? (
          <span className="text-xs text-slate-400">Archived record — view only</span>
        ) : (
        <div className="flex flex-col gap-2">
          {editing ? (
            <div className="flex gap-2">
              <button
                onClick={save}
                disabled={busy || !gymId}
                className="text-xs px-3 py-1.5 rounded bg-lime-500/20 text-lime-300 border border-lime-500/40 hover:bg-lime-500/30 disabled:opacity-60"
              >
                Save
              </button>
              <button
                onClick={() => {
                  setName(row.name);
                  setUsername(row.username ?? "");
                  setWhatsappMobile(row.whatsappMobile ?? "");
                  setGymId(row.gymId ? String(row.gymId) : "");
                  setStaffCategory(row.staffCategory ?? "");
                  setCategoryKey(savedCategoryKey);
                  setPerms(row.permissions ?? []);
                  setJourneyRole(row.journeyRole ?? "trainer");
                  setJourneyGymIds(row.journeyGymIds ?? []);
                  setIsActive(row.isActive);
                  setEditErr(null);
                  setEditing(false);
                }}
                className="text-xs px-3 py-1.5 rounded bg-slate-700/40 text-slate-300 border border-slate-600/40"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="text-xs px-3 py-1.5 rounded bg-slate-700/60 text-slate-200 border border-slate-600/60 hover:border-lime-500/40 w-fit"
            >
              Edit
            </button>
          )}
          {changingUser ? (
            <div className="space-y-1">
              <div className="flex gap-1">
                <input
                  type="text"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="New username"
                  className="text-xs px-2 py-1 rounded bg-white border border-slate-300 text-black placeholder:text-slate-400 w-32"
                />
                <button
                  onClick={saveUsername}
                  disabled={busy}
                  className="text-xs px-2 py-1 rounded bg-lime-500/20 text-lime-300 border border-lime-500/40 disabled:opacity-40"
                >
                  Save
                </button>
                <button
                  onClick={() => {
                    setChangingUser(false);
                    setNewUsername(row.username ?? "");
                    setUserErr(null);
                  }}
                  className="text-xs px-2 py-1 rounded bg-slate-700/40 text-slate-300 border border-slate-600/40"
                >
                  ✕
                </button>
              </div>
              {userErr && (
                <div className="text-[11px] text-red-400 max-w-[200px]">
                  {userErr}
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setNewUsername(row.username ?? "");
                setChangingUser(true);
              }}
              className="text-xs px-3 py-1.5 rounded bg-slate-700/60 text-slate-200 border border-slate-600/60 hover:border-lime-500/40 w-fit"
            >
              Change Username
            </button>
          )}
          {resetting ? (
            <div className="flex gap-1">
              <input
                type="text"
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                placeholder="New password"
                className="text-xs px-2 py-1 rounded bg-white border border-slate-300 text-black placeholder:text-slate-400 w-32"
              />
              <button
                onClick={resetPwd}
                disabled={busy || newPwd.length < 6}
                className="text-xs px-2 py-1 rounded bg-lime-500/20 text-lime-300 border border-lime-500/40 disabled:opacity-40"
              >
                Set
              </button>
              <button
                onClick={() => {
                  setResetting(false);
                  setNewPwd("");
                }}
                className="text-xs px-2 py-1 rounded bg-slate-700/40 text-slate-300 border border-slate-600/40"
              >
                ✕
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setResetting(true)}
              className="text-xs px-3 py-1.5 rounded bg-slate-700/60 text-slate-200 border border-slate-600/60 hover:border-lime-500/40 inline-flex items-center gap-1 w-fit"
            >
              <KeyRound className="h-3 w-3" /> Change Password
            </button>
          )}
          {lastReset && (
            <div className="text-xs bg-slate-800/70 border border-lime-500/40 rounded-lg p-2 space-y-1 max-w-[240px]">
              <div className="text-lime-300 font-semibold">
                New password set:
              </div>
              <div className="font-mono text-white break-all">{lastReset}</div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    navigator.clipboard
                      .writeText(
                        `Iconic Fitness — new password for ${row.name}\n${
                          row.username ? `Username: ${row.username}\n` : ""
                        }Email: ${row.email}\nPassword: ${lastReset}`,
                      )
                      .then(() => setResetCopied(true))
                      .catch(() => {});
                  }}
                  className="px-2 py-0.5 rounded bg-lime-500/20 text-lime-300 border border-lime-500/40"
                >
                  {resetCopied ? "Copied ✓" : "Copy"}
                </button>
                <button
                  onClick={() => setLastReset(null)}
                  className="text-slate-400 hover:text-slate-200"
                >
                  Dismiss
                </button>
              </div>
              <div className="text-[10px] text-slate-500">
                Visible only now — share it, then dismiss.
              </div>
            </div>
          )}
          <button
            onClick={remove}
            disabled={busy}
            className="text-xs px-3 py-1.5 rounded bg-red-500/10 text-red-300 border border-red-500/30 hover:bg-red-500/20 inline-flex items-center gap-1 w-fit disabled:opacity-60"
          >
            <Trash2 className="h-3 w-3" /> Delete
          </button>
        </div>
        )}
      </td>
    </tr>
  );
}

export default function AdminStaffManagement({ embedded = false }: { embedded?: boolean } = {}) {
  const staffCategories = useStaffCategoriesState();
  const [rows, setRows] = useState<Staff[]>([]);
  const [branches, setBranches] = useState<StaffBranch[]>([]);
  const [journeyGyms, setJourneyGyms] = useState<JourneyGym[]>([]);
  const [yoactivBranches, setYoactivBranches] = useState<YoactivBranch[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<StaffPrefill | null>(null);
  const [branchFilter, setBranchFilter] = useState("");
  const [staffSearch, setStaffSearch] = useState("");
  const [branchError, setBranchError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<
    "active" | "inactive" | "archived" | "all"
  >("active");
  const [rosterDownloads, setRosterDownloads] = useState<StaffRosterDownload[]>([]);
  const [rosterDownloadsLoading, setRosterDownloadsLoading] = useState(true);
  const [rosterDownloadsError, setRosterDownloadsError] = useState<string | null>(null);

  const load = async () => {
    setLoadError(null);
    try {
      const data = (await adminApi.staff.list()) as Staff[];
      setRows(data);
    } catch (e) {
      setLoadError(
        e instanceof Error ? e.message : "Couldn't load staff members",
      );
    } finally {
      setLoading(false);
    }
  };

  const loadRosterDownloads = async () => {
    setRosterDownloadsError(null);
    setRosterDownloadsLoading(true);
    try {
      setRosterDownloads(await adminApi.staff.rosterDownloads());
    } catch (e) {
      setRosterDownloadsError(
        e instanceof Error ? e.message : "Couldn't load roster download history",
      );
    } finally {
      setRosterDownloadsLoading(false);
    }
  };

  useEffect(() => {
    void load();
    void loadRosterDownloads();
    adminApi.staff
      .branches()
      .then((data) => setBranches(data as StaffBranch[]))
      .catch(() => setBranches([]));
    adminApi.gyms
      .list()
      .then((data) => setJourneyGyms(data as JourneyGym[]))
      .catch(() => setJourneyGyms([]));
    adminApi.yoactiv
      .branches()
      .then((data) => {
        const mappedBranches = data as YoactivBranch[];
        setYoactivBranches(mappedBranches);
        setBranchFilter(current => current || (mappedBranches[0] ? String(mappedBranches[0].branchId) : "unassigned"));
      })
      .catch(() => setBranchError("Couldn't load branches. Refresh the page to try again."));
  }, []);

  const branchRows = rows.filter((row) => {
    return (
      branchFilter === "all"
        ? true
        : branchFilter === "unassigned"
          ? row.gymId === null
          : row.gymId ===
            (yoactivBranches.find(
              (branch) => branch.branchId === Number(branchFilter),
            )?.gymId ?? -1)
    );
  });
  const filteredRows = branchRows.filter((row) => {
    const query = staffSearch.trim().toLocaleLowerCase();
    const matchesSearch = !query || [
      row.name,
      row.email,
      row.username ?? "",
      row.whatsappMobile ?? "",
      row.gymName ?? "",
      row.staffCategory ?? "",
      String(row.id),
    ].some((value) => value.toLocaleLowerCase().includes(query));
    return matchesSearch && (
        statusFilter === "all"
        ? true
          : statusFilter === "archived"
            ? Boolean(row.archivedAt)
        : statusFilter === "active"
            ? !row.archivedAt && row.isActive
            : !row.archivedAt && !row.isActive
    );
  });

  const content = (
    <StaffCategoriesProvider value={staffCategories}>
      <div id="staff-management" className="space-y-6">
        {branchError && <p role="alert">{branchError}</p>}
        <StaffCategoriesPanel />
        <CreateStaffForm
          onCreated={load}
          prefill={prefill}
          branches={branches}
          journeyGyms={journeyGyms}
        />

        <YoactivTrainersPanel
          staffRows={rows}
          branches={yoactivBranches}
          branchFilter={branchFilter}
          onBranchChange={setBranchFilter}
          onCreateLogin={(name, email, whatsappMobile, gymId, yoactivStaffId) =>
            setPrefill((p) => ({
              name,
              email,
              whatsappMobile,
              gymId,
              yoactivStaffId,
              seq: (p?.seq ?? 0) + 1,
            }))
          }
          onLinkLogin={async (staff, gymId, yoactivStaffId) => {
            try {
              await adminApi.staff.update(staff.id, {
                gymId,
                yoactivStaffId,
                permissions: staff.permissions.includes("pt.manage")
                  ? staff.permissions
                  : [...staff.permissions, "pt.manage"],
              });
              await load();
            } catch (e) {
              window.alert(
                e instanceof Error
                  ? e.message
                  : "Couldn't link this trainer to the branch",
              );
            }
          }}
        />

        <AdminCard className="p-0 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300">
              Staff Members
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                aria-label="Search staff by name, email, branch, mobile, or ID"
                placeholder="Search staff…"
                className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-sm text-black placeholder:text-slate-400"
                value={staffSearch}
                onChange={(e) => setStaffSearch(e.target.value)}
              />
              <select
                aria-label="Staff members branch"
                className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-sm text-black"
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
              >
                {!branchFilter && <option value="">Select a branch</option>}
                <option value="all">All branches</option>
                {yoactivBranches.map((b) => (
                  <option key={b.branchId} value={b.branchId}>
                    {b.gymLabel ??
                      b.branchName ??
                      `Branch ${b.branchId}`}
                  </option>
                ))}
                <option value="unassigned">No branch assigned</option>
              </select>
              <select
                aria-label="Staff members status"
                className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-sm text-black"
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(
                    e.target.value as "active" | "inactive" | "archived" | "all",
                  )
                }
              >
                <option value="active">Active only</option>
                <option value="inactive">Inactive only</option>
                <option value="archived">Archived only</option>
                <option value="all">All statuses</option>
              </select>
              <span className="text-xs text-slate-500">
                {filteredRows.length} shown / {branchRows.length} in selected branch scope
              </span>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-500 border-b border-slate-800">
                  <th className="px-5 py-3">Name</th>
                  <th className="px-5 py-3">Permissions</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loadError ? (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-red-500">
                      {loadError}. Refresh the page or sign in again.
                    </td>
                  </tr>
                ) : loading ? (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-slate-500">
                      Loading…
                    </td>
                  </tr>
                ) : filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-slate-500">
                      {staffSearch.trim()
                        ? `No staff found for “${staffSearch.trim()}”. Try another name, email, branch, mobile, or ID.`
                        : "No staff members match the selected branch and status."}
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((r) => (
                    <EditStaffRow
                      key={r.id}
                      row={r}
                      onChanged={load}
                      branches={branches}
                      journeyGyms={journeyGyms}
                    />
                  ))
                )}
              </tbody>
            </table>
          </div>
        </AdminCard>

        <AdminCard className="p-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-4">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-300">
                Roster download history
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Staff enrollment CSV exports · latest 500 records
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadRosterDownloads()}
              disabled={rosterDownloadsLoading}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:border-lime-500/50 disabled:opacity-50"
              data-testid="button-refresh-roster-downloads"
            >
              {rosterDownloadsLoading ? "Loading…" : "Refresh history"}
            </button>
          </div>
          {rosterDownloadsError ? (
            <div role="alert" className="px-5 py-6 text-sm text-red-400">
              {rosterDownloadsError}
            </div>
          ) : rosterDownloadsLoading ? (
            <div className="px-5 py-6 text-sm text-slate-500">Loading history…</div>
          ) : rosterDownloads.length === 0 ? (
            <div className="px-5 py-6 text-sm text-slate-500">
              No staff roster downloads have been recorded.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-sm">
                <thead>
                  <tr className="border-b border-slate-800 text-left text-xs uppercase tracking-wide text-slate-500">
                    <th className="px-5 py-3">Downloaded</th>
                    <th className="px-5 py-3">Staff account</th>
                    <th className="px-5 py-3">Assigned branch</th>
                  </tr>
                </thead>
                <tbody>
                  {rosterDownloads.map((download) => (
                    <tr
                      key={download.id}
                      data-testid={`row-roster-download-${download.id}`}
                      className="border-b border-slate-800/60 last:border-0"
                    >
                      <td className="whitespace-nowrap px-5 py-3 text-slate-300">
                        {new Date(download.downloadedAt).toLocaleString()}
                      </td>
                      <td className="px-5 py-3">
                        <div className="font-medium text-slate-200">
                          {download.staffName} <span className="text-slate-500">· #{download.staffId}</span>
                        </div>
                        <div className="text-xs text-slate-500">{download.staffEmail}</div>
                      </td>
                      <td className="px-5 py-3 text-slate-300">
                        {download.gymName} <span className="text-slate-500">· #{download.gymId}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AdminCard>
      </div>
    </StaffCategoriesProvider>
  );
  return embedded ? content : <AdminLayout title="Staff Management">{content}</AdminLayout>;
}
