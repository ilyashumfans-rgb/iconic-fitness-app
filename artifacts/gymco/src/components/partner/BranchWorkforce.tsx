import { useEffect, useId, useMemo, useState } from "react";
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, KeyRound, Loader2, Trash2, UserPlus } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetPartnerBranchWorkforceQueryKey,
  getGetPartnerBranchTrainerRosterQueryKey,
  getGetPartnerWorkforceBranchesQueryKey,
  useArchivePartnerBranchWorkforceMember,
  useGetPartnerWorkforceBranches,
  useGetPartnerBranchWorkforce,
  useGetPartnerBranchTrainerRoster,
  useUpdatePartnerBranchWorkforceMember,
  useCreatePartnerBranchWorkforceMember,
  useResetPartnerBranchWorkforcePassword,
  type BranchWorkforceCreate,
  type BranchWorkforceMember,
  type BranchWorkforceUpdate,
  type BranchWorkforceUpdateStaffCategory,
} from "@workspace/api-client-react";
import { PartnerCard } from "./PartnerLayout";
import { partnerApi, type PartnerBranchWorkforceCategory } from "@/lib/partnerApi";

const categories: Record<string, string> = {
  club_manager: "CM — Club Manager",
  assistant_club_manager: "ACM — Assistant Club Manager",
  sales_experts: "SM — Sales Manager",
  fitness_manager: "FM — Fitness Manager",
  member_coordinator: "MC — Member Coordinator",
  maintenance: "Housekeeping",
  technicians: "Technicians",
  pt_trainer: "PT — Personal Trainer",
  general_trainer: "GT — General Trainer",
  self_experts: "GT/PT — General Trainer / Personal Trainer",
  finance: "Finance",
  hr: "HR",
  trainer: "Trainer",
};
const ASSIGNABLE_CATEGORIES: { value: BranchWorkforceUpdateStaffCategory; label: string }[] = [
  { value: "club_manager", label: "CM — Club Manager" },
  { value: "assistant_club_manager", label: "ACM — Assistant Club Manager" },
  { value: "sales_experts", label: "SM — Sales Manager" },
  { value: "fitness_manager", label: "FM — Fitness Manager" },
  { value: "member_coordinator", label: "MC — Member Coordinator" },
  { value: "pt_trainer", label: "PT — Personal Trainer" },
  { value: "self_experts", label: "GT/PT — General Trainer / Personal Trainer" },
  { value: "general_trainer", label: "GT — General Trainer" },
  { value: "finance", label: "Finance" },
  { value: "technicians", label: "Technicians" },
  { value: "maintenance", label: "Housekeeping" },
  { value: "hr", label: "HR" },
  { value: "dietician", label: "Dietician" },
  { value: "physiotherapist", label: "Physiotherapist" },
];
const compactButton =
  "rounded border border-[#e7b6a3] bg-white px-2 py-1 text-[10px] font-medium text-[#bf6140] hover:bg-[#fff4ef] disabled:opacity-50";
const pageSize = 18;

/** Reads canonical staff accounts: never creates duplicate team logins. */
/** Local 10-digit view of a saved 91XXXXXXXXXX (or typed) staff number. */
function whatsappLocal(value: string | null | undefined): string {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
}

export default function BranchWorkforce({ trainersOnly = false }: { trainersOnly?: boolean }) {
  const labelId = useId();
  const client = useQueryClient();
  const [viewer, setViewer] = useState<string | null>(null);
  const [authError, setAuthError] = useState(false);
  useEffect(() => {
    let mounted = true;
    partnerApi.me().then((account) => {
      if (mounted) setViewer(`${account.id}:${account.isStaff ? "team" : "owner"}`);
    }).catch(() => { if (mounted) setAuthError(true); });
    return () => { mounted = false; };
  }, []);
  // Private cached results must never flash another owner's staff on a
  // shared browser after signing out and into a different branch account.
  const branches = useGetPartnerWorkforceBranches({
    query: { queryKey: [...getGetPartnerWorkforceBranchesQueryKey(), viewer], enabled: viewer !== null },
  });
  const [gymId, setGymId] = useState(0);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draftName, setDraftName] = useState("");
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const mutation = useUpdatePartnerBranchWorkforceMember();
  const createMutation = useCreatePartnerBranchWorkforceMember();
  const passwordMutation = useResetPartnerBranchWorkforcePassword();
  const archiveMutation = useArchivePartnerBranchWorkforceMember();

  async function create(branchId: number, data: BranchWorkforceCreate): Promise<string | null> {
    try {
      await createMutation.mutateAsync({ params: { gymId: branchId }, data });
      await Promise.all([
        client.invalidateQueries({ queryKey: getGetPartnerBranchWorkforceQueryKey({ gymId: branchId }) }),
        client.invalidateQueries({ queryKey: getGetPartnerBranchTrainerRosterQueryKey({ gymId: branchId }) }),
      ]);
      if (branchId !== gymId) setGymId(branchId);
      setNotice({ error: false, text: `${data.name} was added. They can sign in at /staff/login with their email or username and password.` });
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : "Could not add this staff member.";
    }
  }

  async function updatePassword(member: BranchWorkforceMember, password: string) {
    await passwordMutation.mutateAsync({
      id: member.id,
      data: { gymId, password },
    });
    await client.invalidateQueries({ queryKey: getGetPartnerBranchWorkforceQueryKey({ gymId }) });
    setNotice({ error: false, text: `Password updated for ${member.name}. Share the new password securely.` });
  }

  async function archiveMember(member: BranchWorkforceMember) {
    if (!window.confirm(
      `Hide ${member.name} from this branch? Their login will be disabled, and the record will remain visible to Super Admin.`,
    )) return;
    setNotice(null);
    try {
      await archiveMutation.mutateAsync({ id: member.id, params: { gymId } });
      await Promise.all([
        client.invalidateQueries({ queryKey: getGetPartnerBranchWorkforceQueryKey({ gymId }) }),
        client.invalidateQueries({ queryKey: getGetPartnerBranchTrainerRosterQueryKey({ gymId }) }),
      ]);
      setEditingId(null);
      setNotice({ error: false, text: `${member.name} was hidden from this branch. Super Admin can still view the archived record.` });
    } catch (error) {
      setNotice({ error: true, text: error instanceof Error ? error.message : "Could not archive this staff account." });
    }
  }

  useEffect(() => {
    if (branches.data?.length === 1) setGymId(branches.data[0].id);
    else if (branches.data && !branches.data.some((branch) => branch.id === gymId)) setGymId(0);
  }, [branches.data, gymId]);

  const accounts = useGetPartnerBranchWorkforce(
    { gymId },
    { query: { queryKey: [...getGetPartnerBranchWorkforceQueryKey({ gymId }), viewer], enabled: viewer !== null && gymId > 0 && !trainersOnly } },
  );
  const trainers = useGetPartnerBranchTrainerRoster(
    { gymId },
    { query: { queryKey: [...getGetPartnerBranchTrainerRosterQueryKey({ gymId }), viewer], enabled: viewer !== null && gymId > 0 && trainersOnly } },
  );
  const query = trainersOnly ? trainers : accounts;
  const rows = trainersOnly ? trainers.data ?? [] : accounts.data ?? [];
  const currentBranch = branches.data?.find((branch) => branch.id === gymId);

  async function save(row: BranchWorkforceMember, data: BranchWorkforceUpdate) {
    if (data.isActive === false && !window.confirm(`Disable ${row.name}'s existing staff login at ${row.gymName}?`)) return;
    setNotice(null);
    try {
      await mutation.mutateAsync({ id: row.id, params: { gymId }, data });
      await Promise.all([
        client.invalidateQueries({ queryKey: getGetPartnerBranchWorkforceQueryKey({ gymId }) }),
        client.invalidateQueries({ queryKey: getGetPartnerBranchTrainerRosterQueryKey({ gymId }) }),
      ]);
      setEditingId(null);
      setNotice({ error: false, text: "Existing staff account updated. Login identity, branch and client assignments were preserved." });
    } catch (error) {
      setNotice({ error: true, text: error instanceof Error ? error.message : "Could not update this account." });
    }
  }

  const commonState = authError || branches.isError || (gymId > 0 && query.isError)
    ? "error"
    : viewer === null || branches.isLoading || (gymId > 0 && query.isLoading)
      ? "loading"
      : gymId === 0
        ? "select"
        : rows.length === 0
          ? "empty"
          : "ready";

  if (!trainersOnly) {
    return (
      <BranchStaffRegister
        branches={branches.data ?? []}
        gymId={gymId}
        currentBranch={currentBranch?.name}
        state={commonState}
        rows={accounts.data ?? []}
        authError={authError}
        onSelectBranch={(value) => { setGymId(value); setEditingId(null); setNotice(null); }}
        onRetry={() => { if (authError) window.location.reload(); else void (branches.isError ? branches.refetch() : accounts.refetch()); }}
        editingId={editingId}
        draftName={draftName}
        setDraftName={setDraftName}
        setEditingId={setEditingId}
        mutationPending={mutation.isPending}
        notice={notice}
        onSave={save}
        onCreate={create}
        createPending={createMutation.isPending}
        onResetPassword={updatePassword}
        resetPasswordPending={passwordMutation.isPending}
        onArchive={archiveMember}
        archivePending={archiveMutation.isPending}
      />
    );
  }

  return (
    <PartnerCard className="mb-6 overflow-hidden">
      <div className="space-y-3 border-b border-slate-200 p-5">
        <h2 className="text-lg font-extrabold text-slate-900">Existing branch trainer logins</h2>
        <p className="text-sm text-slate-600">Trainers already assigned to this branch in the CRM. These are existing staff identities, not new trainer profiles.</p>
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor={labelId} className="text-sm font-bold text-slate-800">Branch</label>
          <select id={labelId} aria-label="Trainer login branch"
            className="min-h-11 max-w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900"
            value={gymId || ""} disabled={branches.isLoading || mutation.isPending}
            onChange={(event) => { setGymId(Number(event.target.value)); setEditingId(null); setNotice(null); }}>
            <option value="">Select your branch</option>
            {(branches.data ?? []).map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
          {currentBranch && !query.isLoading && !query.isError && (
            <span className="text-sm font-bold text-[#ff6933]">{rows.length} trainer{rows.length === 1 ? "" : "s"}</span>
          )}
        </div>
      </div>
      {authError || branches.isError || (gymId > 0 && query.isError) ? (
        <div role="alert" className="p-5 text-sm text-red-700">
          Could not load this branch's trainers. No other branch's data has been substituted.
          <button className={`${compactButton} ml-3`} onClick={() => { if (authError) window.location.reload(); else void (branches.isError ? branches.refetch() : query.refetch()); }}>Retry</button>
        </div>
      ) : viewer === null || branches.isLoading || (gymId > 0 && query.isLoading) ? (
        <p role="status" className="p-5 text-sm text-slate-600">Loading branch trainers…</p>
      ) : gymId === 0 ? (
        <p className="p-5 text-sm text-slate-600">{branches.data?.length ? "Select a branch to see its saved trainer logins." : "No branch is assigned to this account."}</p>
      ) : rows.length === 0 ? (
        <p className="p-5 text-sm text-slate-600">No existing trainer logins are assigned to this branch. Accounts from other branches are never shown here.</p>
      ) : (
        <div className="overflow-x-auto" role="region" aria-label="Branch trainer logins" tabIndex={0}>
          <table className="w-full min-w-[660px] text-left text-sm">
            <thead className="bg-slate-50 text-slate-800"><tr>
              <th className="px-5 py-3 font-bold">Name</th>
              <th className="px-5 py-3 font-bold">Category</th>
              <th className="px-5 py-3 font-bold">Branch</th>
              <th className="px-5 py-3 font-bold">Status</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {trainers.data?.map((row) => (
                <tr key={row.id} data-testid={`branch-trainer-${row.id}`}>
                  <td className="px-5 py-3 font-semibold text-slate-900">{row.name}</td>
                  <td className="px-5 py-3 text-slate-700">{row.staffCategory ? categories[row.staffCategory] ?? row.staffCategory : "Unassigned category"}</td>
                  <td className="px-5 py-3 text-slate-700">{row.gymName}</td>
                  <td className="px-5 py-3"><span className={`rounded-full px-2.5 py-1 font-semibold ${row.isActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{row.isActive ? "Active" : "Disabled"}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </PartnerCard>
  );
}

function BranchStaffRegister({
  branches,
  gymId,
  currentBranch,
  state,
  rows,
  authError,
  onSelectBranch,
  onRetry,
  editingId,
  draftName,
  setDraftName,
  setEditingId,
  mutationPending,
  notice,
  onSave,
  onCreate,
  createPending,
  onResetPassword,
  resetPasswordPending,
  onArchive,
  archivePending,
}: {
  branches: { id: number; name: string }[];
  gymId: number;
  currentBranch?: string;
  state: "error" | "loading" | "select" | "empty" | "ready";
  rows: BranchWorkforceMember[];
  authError: boolean;
  onSelectBranch: (value: number) => void;
  onRetry: () => void;
  editingId: number | null;
  draftName: string;
  setDraftName: (value: string) => void;
  setEditingId: (value: number | null) => void;
  mutationPending: boolean;
  notice: { error: boolean; text: string } | null;
  onSave: (row: BranchWorkforceMember, data: BranchWorkforceUpdate) => void;
  onCreate: (gymId: number, data: BranchWorkforceCreate) => Promise<string | null>;
  createPending: boolean;
  onResetPassword: (member: BranchWorkforceMember, password: string) => Promise<void>;
  resetPasswordPending: boolean;
  onArchive: (member: BranchWorkforceMember) => Promise<void>;
  archivePending: boolean;
}) {
  const [addOpen, setAddOpen] = useState(false);
  const [draftStaffCategory, setDraftStaffCategory] = useState("");
  const [draftUsername, setDraftUsername] = useState("");
  const [draftEmail, setDraftEmail] = useState("");
  const [draftWhatsapp, setDraftWhatsapp] = useState("");
  const [draftTargetInr, setDraftTargetInr] = useState("");
  const [passwordTarget, setPasswordTarget] = useState<BranchWorkforceMember | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [draftSearch, setDraftSearch] = useState("");
  const [draftCategory, setDraftCategory] = useState("all");
  const [draftStatus, setDraftStatus] = useState("all");
  const [draftRights, setDraftRights] = useState("all");
  const [filters, setFilters] = useState({ search: "", category: "all", status: "all", rights: "all" });
  const [page, setPage] = useState(1);

  const categoriesInBranch = useMemo(
    () => [...new Set(rows.map((row) => row.staffCategory).filter((value): value is string => Boolean(value)))].sort(),
    [rows],
  );
  const filteredRows = useMemo(() => rows.filter((row) => {
    const search = filters.search.trim().toLowerCase();
    const matchesSearch = !search || [row.name, row.email, row.username ?? "", row.whatsappMobile ?? ""].some((value) => value.toLowerCase().includes(search));
    const matchesCategory = filters.category === "all" || row.staffCategory === filters.category;
    const matchesStatus = filters.status === "all" || (filters.status === "active" ? row.isActive : !row.isActive);
    const matchesRights = filters.rights === "all" || (filters.rights === "assigned" ? row.permissions.length > 0 : row.permissions.length === 0);
    return matchesSearch && matchesCategory && matchesStatus && matchesRights;
  }), [rows, filters]);
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const visibleRows = filteredRows.slice((page - 1) * pageSize, page * pageSize);

  useEffect(() => { if (page > pageCount) setPage(pageCount); }, [page, pageCount]);

  function applyFilters() {
    setFilters({ search: draftSearch, category: draftCategory, status: draftStatus, rights: draftRights });
    setPage(1);
  }

  function closePasswordDialog() {
    setPasswordTarget(null);
    setNewPassword("");
    setConfirmPassword("");
    setPasswordError(null);
  }

  async function resetPassword(event: React.FormEvent) {
    event.preventDefault();
    if (!passwordTarget || resetPasswordPending) return;
    if (newPassword.length < 6) {
      setPasswordError("Use at least 6 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("The passwords do not match.");
      return;
    }
    setPasswordError(null);
    try {
      await onResetPassword(passwordTarget, newPassword);
      closePasswordDialog();
    } catch (error) {
      setPasswordError(error instanceof Error ? error.message : "Could not update this password.");
    }
  }

  return (
    <section className="branch-staff-register mb-6 overflow-hidden bg-white" aria-label="Staff management">
      <div className="branch-staff-register__filters">
        <label className="branch-staff-register__search-label" htmlFor="branch-staff-search">Search by Staff Name / Mail</label>
        <input id="branch-staff-search" data-testid="input-branch-staff-search" value={draftSearch}
          onChange={(event) => setDraftSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") applyFilters(); }}
          placeholder="Search by Staff Name / Mail" aria-label="Search by staff name or mail" />
        <label htmlFor="branch-staff-status">Status</label>
        <select id="branch-staff-status" data-testid="select-branch-staff-status" value={draftStatus} onChange={(event) => setDraftStatus(event.target.value)}>
          <option value="all">All</option><option value="active">Active</option><option value="inactive">Off</option>
        </select>
        <label htmlFor="branch-staff-category">Designation</label>
        <select id="branch-staff-category" data-testid="select-branch-staff-category" value={draftCategory} onChange={(event) => setDraftCategory(event.target.value)}>
          <option value="all">All</option>
          {categoriesInBranch.map((value) => <option key={value} value={value}>{categories[value] ?? value}</option>)}
        </select>
        <label htmlFor="branch-staff-rights">Admin Rights</label>
        <select id="branch-staff-rights" data-testid="select-branch-staff-rights" value={draftRights} onChange={(event) => setDraftRights(event.target.value)}>
          <option value="all">All</option><option value="assigned">Assigned</option><option value="none">None</option>
        </select>
        <label className="branch-staff-register__branch-label" htmlFor="branch-staff-branch">Branch</label>
        <select id="branch-staff-branch" data-testid="select-branch-staff-branch" value={gymId || ""}
          disabled={!branches.length} onChange={(event) => onSelectBranch(Number(event.target.value))}>
          <option value="">Select</option>
          {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
        </select>
        <button type="button" data-testid="button-branch-staff-filter" onClick={applyFilters}>Go</button>
        <button type="button" data-testid="button-add-branch-staff" className="branch-staff-register__add"
          disabled={!branches.length} onClick={() => setAddOpen(true)}>
          <UserPlus className="h-3.5 w-3.5" /> Add Staff
        </button>
      </div>
      <AddStaffDialog open={addOpen} onOpenChange={setAddOpen} branches={branches} defaultGymId={gymId}
        pending={createPending} onCreate={onCreate} />
      <Dialog open={passwordTarget !== null} onOpenChange={(open) => {
        if (!open && !resetPasswordPending) closePasswordDialog();
      }}>
        <DialogContent className="max-w-md bg-white text-zinc-900" style={{ backgroundColor: "#ffffff", colorScheme: "light" }}>
          <DialogTitle className="text-lg font-semibold text-zinc-900">Set staff password</DialogTitle>
          <DialogDescription className="text-sm text-zinc-600">
            Choose a new password for {passwordTarget?.name}. Saved passwords cannot be viewed.
          </DialogDescription>
          <form onSubmit={resetPassword} className="space-y-3">
            <label className="block text-sm font-medium text-zinc-700">
              New password
              <input className="mt-1 h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900"
                type="password" minLength={6} maxLength={200} required value={newPassword}
                autoComplete="new-password" onChange={(event) => setNewPassword(event.target.value)}
                data-testid="input-reset-branch-staff-password" />
            </label>
            <label className="block text-sm font-medium text-zinc-700">
              Confirm new password
              <input className="mt-1 h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900"
                type="password" minLength={6} maxLength={200} required value={confirmPassword}
                autoComplete="new-password" onChange={(event) => setConfirmPassword(event.target.value)}
                data-testid="input-confirm-branch-staff-password" />
            </label>
            {passwordError && <p role="alert" className="text-sm text-red-700">{passwordError}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" disabled={resetPasswordPending}
                onClick={closePasswordDialog}
                className="h-10 rounded-md border border-zinc-300 px-4 text-sm text-zinc-700 hover:bg-zinc-50 disabled:opacity-50">Cancel</button>
              <button type="submit" disabled={resetPasswordPending}
                className="inline-flex h-10 items-center gap-2 rounded-md bg-[#ff6933] px-4 text-sm font-semibold text-white hover:bg-[#e85a28] disabled:opacity-60">
                {resetPasswordPending && <Loader2 className="h-4 w-4 animate-spin" />} Save password
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <div className="branch-staff-register__pagination" aria-label="Staff table pagination">
        <span className="branch-staff-register__result-count">{currentBranch ? `${filteredRows.length} staff` : ""}</span>
        <div className="branch-staff-register__page-controls">
          <button type="button" aria-label="First page" data-testid="button-branch-staff-first-page" disabled={page <= 1} onClick={() => setPage(1)}><ChevronFirst /></button>
          <button type="button" aria-label="Previous page" data-testid="button-branch-staff-previous-page" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft /></button>
          <span>Page {page} of {pageCount}</span>
          <button type="button" aria-label="Next page" data-testid="button-branch-staff-next-page" disabled={page >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}><ChevronRight /></button>
          <button type="button" aria-label="Last page" data-testid="button-branch-staff-last-page" disabled={page >= pageCount} onClick={() => setPage(pageCount)}><ChevronLast /></button>
        </div>
        <span className="branch-staff-register__result-count">{currentBranch ?? ""}</span>
      </div>

      {state === "error" ? (
        <div role="alert" className="branch-staff-register__message branch-staff-register__message--error">
          Could not load this branch's accounts. No other branch's data has been substituted.
          <button type="button" className={compactButton} onClick={onRetry}>Retry</button>
        </div>
      ) : state === "loading" ? (
        <div role="status" className="branch-staff-register__message">Loading branch staff…</div>
      ) : state === "select" ? (
        <div className="branch-staff-register__message">{branches.length ? "Select a branch to see only its saved staff accounts." : "No branch is assigned to this account."}</div>
      ) : state === "empty" || filteredRows.length === 0 ? (
        <div className="branch-staff-register__message">
          {state === "empty" ? "No existing staff logins are assigned to this branch. Unassigned accounts must be assigned by an admin." : "No staff accounts match these filters."}
        </div>
      ) : (
        <div className="branch-staff-register__table-wrap" role="region" aria-label="Branch staff accounts" tabIndex={0}>
          <table className="branch-staff-register__table">
            <thead><tr>
              <th>S.No</th><th>Staff ID</th><th>Staff Name</th><th>Mail</th><th>WhatsApp Mobile</th><th>Username</th><th>Designation</th><th>Monthly Target</th><th>Active</th><th>Admin Rights</th><th>Option</th>
            </tr></thead>
            <tbody>
              {visibleRows.map((row, index) => (
                <tr key={row.id} data-testid={`branch-staff-${row.id}`}>
                  <td>{(page - 1) * pageSize + index + 1}</td>
                  <td>{row.id}</td>
                  <td className="branch-staff-register__name">
                    {editingId === row.id ? (
                      <form id={`branch-staff-edit-${row.id}`} className="branch-staff-register__edit-form" onSubmit={(event) => {
                        event.preventDefault();
                        const rawTarget = draftTargetInr.trim();
                        const parsedTarget = rawTarget === "" ? null : Number(rawTarget);
                        const prevTarget = row.targetInr ?? null;
                        if (parsedTarget !== null && (!Number.isSafeInteger(parsedTarget) || parsedTarget <= 0)) {
                          return;
                        }
                        onSave(row, {
                          name: draftName.trim(),
                          ...(draftEmail.trim().toLowerCase() !== row.email.toLowerCase() ? { email: draftEmail.trim() } : {}),
                          username: draftUsername.trim(),
                          ...(draftWhatsapp.trim() !== whatsappLocal(row.whatsappMobile) ? { whatsappMobile: draftWhatsapp.trim() } : {}),
                          ...(draftStaffCategory && draftStaffCategory !== row.staffCategory
                            ? { staffCategory: draftStaffCategory as BranchWorkforceUpdateStaffCategory }
                            : {}),
                          ...(parsedTarget !== prevTarget ? { targetInr: parsedTarget } : {}),
                        });
                      }}>
                        <input aria-label="Staff name" minLength={2} maxLength={120} required value={draftName}
                          onChange={(event) => setDraftName(event.target.value)} />
                      </form>
                    ) : row.name}
                  </td>
                  <td>
                    {editingId === row.id ? (
                      <input form={`branch-staff-edit-${row.id}`} aria-label="Staff email" type="email" required maxLength={254}
                        autoComplete="off" value={draftEmail} onChange={(event) => setDraftEmail(event.target.value)}
                        data-testid={`input-edit-branch-staff-email-${row.id}`} />
                    ) : row.email}
                  </td>
                  <td>
                    {editingId === row.id ? (
                      <input form={`branch-staff-edit-${row.id}`} aria-label="Staff WhatsApp mobile" maxLength={16}
                        inputMode="tel" autoComplete="off" value={draftWhatsapp} onChange={(event) => setDraftWhatsapp(event.target.value)}
                        placeholder="10-digit mobile" data-testid={`input-edit-branch-staff-whatsapp-${row.id}`} />
                    ) : row.whatsappMobile ? `+91 ${whatsappLocal(row.whatsappMobile)}` : "Not set"}
                  </td>
                  <td>
                    {editingId === row.id ? (
                      <input form={`branch-staff-edit-${row.id}`} aria-label="Staff username" maxLength={30}
                        autoComplete="off" value={draftUsername} onChange={(event) => setDraftUsername(event.target.value)}
                        placeholder="Optional" data-testid={`input-edit-branch-staff-username-${row.id}`} />
                    ) : row.username || "—"}
                  </td>
                  <td>
                    {editingId === row.id ? (
                      <select form={`branch-staff-edit-${row.id}`} aria-label="Staff category" data-testid={`select-edit-branch-staff-category-${row.id}`}
                        className="branch-staff-register__category-select"
                        value={draftStaffCategory} onChange={(event) => setDraftStaffCategory(event.target.value)}>
                        {!draftStaffCategory && <option value="">Select category</option>}
                        {draftStaffCategory && !ASSIGNABLE_CATEGORIES.some((item) => item.value === draftStaffCategory) && (
                          <option value={draftStaffCategory}>{categories[draftStaffCategory] ?? draftStaffCategory}</option>
                        )}
                        {ASSIGNABLE_CATEGORIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                      </select>
                    ) : row.staffCategoryLabel ?? (row.staffCategory ? categories[row.staffCategory] ?? row.staffCategory : "Unassigned category")}
                  </td>
                  <td>
                    {editingId === row.id ? (
                      <input form={`branch-staff-edit-${row.id}`} aria-label="Monthly target in rupees" type="number" min={1} step={1}
                        value={draftTargetInr} onChange={(event) => setDraftTargetInr(event.target.value)}
                        placeholder="₹ Target" data-testid={`input-edit-branch-staff-target-${row.id}`} className="w-28" />
                    ) : row.targetInr ? `₹${Math.round(row.targetInr).toLocaleString("en-IN")}` : "Not set"}
                  </td>
                  <td>
                    <button type="button" data-testid={`button-toggle-branch-staff-${row.id}`}
                      aria-label={`${row.isActive ? "Disable" : "Enable"} ${row.name}`}
                      disabled={mutationPending || editingId !== null}
                      className={`branch-staff-register__active ${row.isActive ? "is-on" : "is-off"}`}
                      onClick={() => onSave(row, { isActive: !row.isActive })}>
                      {row.isActive ? "ON" : "OFF"}
                    </button>
                  </td>
                  <td>
                    {row.permissions.length ? (
                      <span
                        className="branch-staff-register__rights"
                        title={row.permissions.map((permission) => permission.replace(/[._-]/g, " ")).join(", ")}
                        aria-label={`Admin rights: ${row.permissions.map((permission) => permission.replace(/[._-]/g, " ")).join(", ")}`}
                        tabIndex={0}
                      >
                        {row.permissions.length} {row.permissions.length === 1 ? "right" : "rights"}
                      </span>
                    ) : <span className="branch-staff-register__no-rights">No extra rights</span>}
                  </td>
                  <td>
                    {editingId === row.id ? (
                      <div className="flex items-center gap-1.5">
                        <button type="submit" form={`branch-staff-edit-${row.id}`} className={compactButton}
                          data-testid={`button-save-branch-staff-${row.id}`}
                          disabled={mutationPending || draftName.trim().length < 2}>Save</button>
                        <button type="button" className={compactButton}
                          data-testid={`button-cancel-branch-staff-${row.id}`}
                          disabled={mutationPending} onClick={() => setEditingId(null)}>Cancel</button>
                      </div>
                    ) : (
                      <>
                        <button type="button" className="branch-staff-register__action" data-testid={`button-edit-branch-staff-${row.id}`}
                          disabled={mutationPending || editingId !== null}
                          onClick={() => { setEditingId(row.id); setDraftName(row.name); setDraftEmail(row.email); setDraftUsername(row.username ?? ""); setDraftWhatsapp(whatsappLocal(row.whatsappMobile)); setDraftStaffCategory(row.staffCategory ?? ""); setDraftTargetInr(row.targetInr ? String(row.targetInr) : ""); }}>Change</button>
                        <button type="button" className="branch-staff-register__action ml-2"
                          data-testid={`button-reset-branch-staff-password-${row.id}`}
                          disabled={mutationPending || resetPasswordPending || editingId !== null}
                          onClick={() => { setPasswordTarget(row); setNewPassword(""); setConfirmPassword(""); setPasswordError(null); }}>
                          <KeyRound className="mr-1 inline h-3 w-3" />Password
                        </button>
                        <button type="button" className="branch-staff-register__action ml-2 text-red-700"
                          data-testid={`button-archive-branch-staff-${row.id}`}
                          title="Hide from the branch roster and retain the record for Super Admin"
                          disabled={mutationPending || resetPasswordPending || archivePending || editingId !== null}
                          onClick={() => void onArchive(row)}>
                          <Trash2 className="mr-1 inline h-3 w-3" />Delete
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {notice && <p role={notice.error ? "alert" : "status"} className={`branch-staff-register__notice ${notice.error ? "is-error" : ""}`}>{notice.text}</p>}
    </section>
  );
}

function AddStaffDialog({
  open,
  onOpenChange,
  branches,
  defaultGymId,
  pending,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branches: { id: number; name: string }[];
  defaultGymId: number;
  pending: boolean;
  onCreate: (gymId: number, data: BranchWorkforceCreate) => Promise<string | null>;
}) {
  const [branchId, setBranchId] = useState(0);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [whatsappMobile, setWhatsappMobile] = useState("");
  const [password, setPassword] = useState("");
  const [category, setCategory] = useState("");
  const [targetInr, setTargetInr] = useState("");
  const [availableCategories, setAvailableCategories] = useState<PartnerBranchWorkforceCategory[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(false);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setBranchId(defaultGymId || (branches.length === 1 ? branches[0]!.id : 0));
    setName("");
    setEmail("");
    setUsername("");
    setWhatsappMobile("");
    setPassword("");
    setCategory("");
    setTargetInr("");
    setError(null);
  }, [open, defaultGymId, branches]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setCategoriesLoading(true);
    setCategoriesError(null);
    partnerApi.branchWorkforce.categories()
      .then((items) => {
        if (alive) setAvailableCategories(items);
      })
      .catch((reason: unknown) => {
        if (!alive) return;
        setAvailableCategories([]);
        setCategoriesError(reason instanceof Error ? reason.message : "Could not load staff categories.");
      })
      .finally(() => {
        if (alive) setCategoriesLoading(false);
      });
    return () => { alive = false; };
  }, [open]);

  const field = "mt-1 h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 outline-none focus:border-[#ff6933] focus:ring-1 focus:ring-[#ff6933]";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (!branchId || name.trim().length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || password.length < 6 || !category) {
      setError("Choose a branch and category, and enter a name, a valid email and a password of at least 6 characters.");
      return;
    }
    if (!/^[6-9]\d{9}$/.test(whatsappLocal(whatsappMobile))) {
      setError("Enter a valid 10-digit Indian WhatsApp mobile number. Staff use it to sign in with a WhatsApp code.");
      return;
    }
    const parsedTarget = targetInr.trim() === "" ? null : Number(targetInr.trim());
    if (parsedTarget !== null && (!Number.isSafeInteger(parsedTarget) || parsedTarget <= 0)) {
      setError("Enter a positive whole-rupee monthly target, or leave it blank.");
      return;
    }
    setError(null);
    const message = await onCreate(branchId, {
      name: name.trim(),
      email: email.trim(),
      whatsappMobile: whatsappLocal(whatsappMobile),
      password,
      categoryKey: category,
      ...(username.trim() ? { username: username.trim() } : {}),
      ...(parsedTarget !== null ? { targetInr: parsedTarget } : {}),
    });
    if (message) setError(message);
    else onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="max-w-lg bg-white text-zinc-900" style={{ backgroundColor: "#ffffff", colorScheme: "light" }} data-testid="dialog-add-branch-staff">
        <DialogTitle className="text-lg font-semibold text-zinc-900">Add Staff</DialogTitle>
        <DialogDescription className="text-sm text-zinc-600">
          Create a staff login for your branch and choose their category. They can sign in at /staff/login with a WhatsApp code sent to their mobile, or with their email or username and password.
        </DialogDescription>
        <form onSubmit={submit} noValidate className="space-y-3">
          <label className="block text-sm font-medium text-zinc-700">Branch<span className="text-red-600">*</span>
            <select className={field} value={branchId || ""} onChange={(event) => setBranchId(Number(event.target.value))} data-testid="select-add-staff-branch">
              <option value="">Select branch</option>
              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium text-zinc-700">Category<span className="text-red-600">*</span>
            <select className={field} value={category} disabled={categoriesLoading || Boolean(categoriesError) || availableCategories.length === 0}
              onChange={(event) => setCategory(event.target.value)} data-testid="select-add-staff-category">
              <option value="">Select category</option>
              {availableCategories.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
            </select>
          </label>
          {categoriesLoading && <p role="status" className="text-xs text-zinc-500">Loading admin staff categories…</p>}
          {categoriesError && <p role="alert" className="text-xs text-red-700">{categoriesError}</p>}
          {!categoriesLoading && !categoriesError && availableCategories.length === 0 && (
            <p role="alert" className="text-xs text-red-700">No staff categories are available. Ask an admin to configure them.</p>
          )}
          <label className="block text-sm font-medium text-zinc-700">Full name<span className="text-red-600">*</span>
            <input className={field} value={name} maxLength={120} onChange={(event) => setName(event.target.value)} data-testid="input-add-staff-name" />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-medium text-zinc-700">Email<span className="text-red-600">*</span>
              <input className={field} type="email" value={email} maxLength={254} autoComplete="off" onChange={(event) => setEmail(event.target.value)} data-testid="input-add-staff-email" />
            </label>
            <label className="block text-sm font-medium text-zinc-700">Username <span className="font-normal text-zinc-500">(optional)</span>
              <input className={field} value={username} maxLength={30} autoComplete="off" onChange={(event) => setUsername(event.target.value)} data-testid="input-add-staff-username" />
            </label>
          </div>
          <label className="block text-sm font-medium text-zinc-700">WhatsApp mobile<span className="text-red-600">*</span>
            <div className="mt-1 flex gap-2">
              <span className="inline-flex h-10 items-center rounded-md border border-zinc-300 bg-zinc-50 px-3 text-sm text-zinc-700">+91</span>
              <input className={field.replace("mt-1 ", "")} type="tel" inputMode="tel" value={whatsappMobile} maxLength={16} autoComplete="off"
                placeholder="10-digit mobile" onChange={(event) => setWhatsappMobile(event.target.value)} data-testid="input-add-staff-whatsapp" />
            </div>
            <span className="mt-1 block text-xs font-normal text-zinc-500">Used only for the staff WhatsApp code login to their category dashboard.</span>
          </label>
          <label className="block text-sm font-medium text-zinc-700">Password<span className="text-red-600">*</span>
            <input className={field} type="password" value={password} autoComplete="new-password" onChange={(event) => setPassword(event.target.value)} data-testid="input-add-staff-password" />
          </label>
          <label className="block text-sm font-medium text-zinc-700">Monthly Target (₹) <span className="font-normal text-zinc-500">(optional)</span>
            <input className={field} type="number" min={1} step={1} value={targetInr} placeholder="e.g. 300000" onChange={(event) => setTargetInr(event.target.value)} data-testid="input-add-staff-target" />
          </label>
          <p className="text-xs text-zinc-500">Extra access rights (for example the PT trainer workspace) are granted by the admin team.</p>
          {error && <p role="alert" className="rounded border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" disabled={pending} onClick={() => onOpenChange(false)} className="h-10 rounded-md border border-zinc-300 px-4 text-sm text-zinc-700 hover:bg-zinc-50 disabled:opacity-50">Cancel</button>
            <button type="submit" disabled={pending} data-testid="button-submit-add-staff" className="inline-flex h-10 items-center gap-2 rounded-md bg-[#ff6933] px-4 text-sm font-semibold text-white hover:bg-[#e85a28] disabled:opacity-60">
              {pending && <Loader2 className="h-4 w-4 animate-spin" />} Add Staff
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
