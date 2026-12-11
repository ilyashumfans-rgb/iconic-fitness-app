import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { KeyRound, Loader2, Pencil, Trash2 } from "lucide-react";
import {
  getGetPartnerBranchTrainerRosterQueryKey,
  getGetPartnerBranchWorkforceQueryKey,
  useArchivePartnerBranchWorkforceMember,
  useGetPartnerBranchWorkforce,
  useResetPartnerBranchWorkforcePassword,
  useUpdatePartnerBranchWorkforceMember,
  type BranchWorkforceMember,
} from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  YoactivMembersBrowser,
  type YoactivMembersApi,
} from "@/components/YoactivMembersBrowser";
import { PartnerCard } from "@/components/partner/PartnerLayout";
import { partnerApi } from "@/lib/partnerApi";
import type { YoactivBranchOption, YoactivStaffTrainer } from "@/lib/adminApi";

const trainerDirectoryApi: YoactivMembersApi = {
  branches: partnerApi.yoactiv.branches,
  members: partnerApi.yoactiv.members,
  memberDetail: partnerApi.yoactiv.memberDetail,
  refreshMembers: partnerApi.yoactiv.refreshMembers,
  exportMembers: partnerApi.yoactiv.exportMembers,
  importMembers: partnerApi.yoactiv.importMembers,
  trainers: partnerApi.yoactiv.trainers,
  setTrainerPhoto: partnerApi.yoactiv.setTrainerPhoto,
  removeTrainerPhoto: partnerApi.yoactiv.removeTrainerPhoto,
};

export default function PartnerBranchTrainerDirectory() {
  const [selectedBranch, setSelectedBranch] = useState<YoactivBranchOption | null>(null);
  const [viewer, setViewer] = useState<string | null>(null);
  const [viewerResolved, setViewerResolved] = useState(false);
  const onBranchOptionChange = useCallback((branch: YoactivBranchOption | null) => {
    setSelectedBranch(branch);
  }, []);

  useEffect(() => {
    let active = true;
    partnerApi.me()
      .then((account) => {
        if (active && !account.isStaff) setViewer(`${account.id}:owner`);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setViewerResolved(true);
      });
    return () => { active = false; };
  }, []);

  const gymId = selectedBranch?.gymId ?? 0;
  const workforce = useGetPartnerBranchWorkforce(
    { gymId },
    {
      query: {
        queryKey: [...getGetPartnerBranchWorkforceQueryKey({ gymId }), viewer],
        enabled: Boolean(viewer && gymId > 0),
      },
    },
  );
  const linkedAccounts = useMemo(() => {
    const byYoactivId = new Map<string, BranchWorkforceMember[]>();
    for (const account of workforce.data ?? []) {
      const isTrainer = ["trainer", "pt_trainer", "general_trainer", "self_experts"].includes(account.staffCategory ?? "")
        || account.permissions.includes("pt.manage");
      const yoactivId = account.yoactivStaffId?.trim();
      if (!isTrainer || !yoactivId) continue;
      const matches = byYoactivId.get(yoactivId) ?? [];
      matches.push(account);
      byYoactivId.set(yoactivId, matches);
    }
    return byYoactivId;
  }, [workforce.data]);

  const renderTrainerAccountCell = useCallback((trainer: YoactivStaffTrainer) => {
    if (!viewerResolved) return <span data-testid={`status-trainer-crm-loading-${trainer.id}`} className="text-xs text-slate-500">Checking CRM account…</span>;
    if (!viewer) return <span data-testid={`status-trainer-crm-unavailable-${trainer.id}`} className="text-xs text-slate-500">CRM account controls unavailable.</span>;
    if (workforce.isLoading) return <span data-testid={`status-trainer-crm-loading-${trainer.id}`} className="text-xs text-slate-500">Loading linked account…</span>;
    if (workforce.isError) return <span data-testid={`status-trainer-crm-error-${trainer.id}`} className="text-xs text-red-700">Could not load linked account.</span>;
    const matches = linkedAccounts.get(trainer.id.trim()) ?? [];
    if (matches.length > 1) {
      return <span data-testid={`status-trainer-crm-duplicate-${trainer.id}`} className="text-xs text-amber-700">Multiple CRM accounts linked. Ask an admin to resolve.</span>;
    }
    const account = matches[0];
    if (!account) return <span data-testid={`status-trainer-crm-unlinked-${trainer.id}`} className="text-xs text-slate-500">No linked CRM login</span>;
    return <LinkedTrainerAccountActions account={account} gymId={gymId} />;
  }, [gymId, linkedAccounts, viewer, viewerResolved, workforce.isError, workforce.isLoading]);

  return (
    <PartnerCard className="p-5">
      <h2 className="mb-1 text-base font-semibold text-slate-900">
        Trainers by branch
      </h2>
      <p className="mb-4 text-sm text-slate-500">
        Select one of your branches to view and manage its existing trainer details.
      </p>
      <YoactivMembersBrowser
        api={trainerDirectoryApi}
        initialView="trainers"
        showViewTabs={false}
        canManageDirectory={false}
        canViewTrainers
        onBranchOptionChange={onBranchOptionChange}
        renderTrainerAccountCell={renderTrainerAccountCell}
        emptyBranchesMessage="No trainer branches are available for this partner account."
      />
    </PartnerCard>
  );
}

function LinkedTrainerAccountActions({
  account,
  gymId,
}: {
  account: BranchWorkforceMember;
  gymId: number;
}) {
  const client = useQueryClient();
  const update = useUpdatePartnerBranchWorkforceMember();
  const resetPassword = useResetPartnerBranchWorkforcePassword();
  const archive = useArchivePartnerBranchWorkforceMember();
  const [dialog, setDialog] = useState<"change" | "password" | null>(null);
  const [name, setName] = useState(account.name);
  const [username, setUsername] = useState(account.username ?? "");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pending = update.isPending || resetPassword.isPending || archive.isPending;
  const usernameOrEmail = account.username || account.email;
  const inputClass = "mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#ff6933] focus:ring-1 focus:ring-[#ff6933]";
  const actionClass = "inline-flex items-center gap-1 rounded-md border border-[#e7b6a3] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#bf6140] hover:bg-[#fff4ef] disabled:opacity-50";

  async function refreshLinkedAccounts() {
    await Promise.all([
      client.invalidateQueries({ queryKey: getGetPartnerBranchWorkforceQueryKey({ gymId }) }),
      client.invalidateQueries({ queryKey: getGetPartnerBranchTrainerRosterQueryKey({ gymId }) }),
    ]);
  }

  function openChange() {
    setName(account.name);
    setUsername(account.username ?? "");
    setError(null);
    setNotice(null);
    setDialog("change");
  }

  function openPassword() {
    setPassword("");
    setConfirmPassword("");
    setError(null);
    setNotice(null);
    setDialog("password");
  }

  function closeDialog() {
    if (pending) return;
    setDialog(null);
    setPassword("");
    setConfirmPassword("");
    setError(null);
  }

  async function saveDetails(event: FormEvent) {
    event.preventDefault();
    if (pending || name.trim().length < 2) return;
    setError(null);
    try {
      await update.mutateAsync({
        id: account.id,
        params: { gymId },
        data: { name: name.trim(), username: username.trim() },
      });
      await refreshLinkedAccounts();
      setDialog(null);
      setNotice("CRM login details updated. The YoActiv trainer profile was not changed.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update this CRM login.");
    }
  }

  async function savePassword(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (password.length < 6) {
      setError("Use at least 6 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    setError(null);
    try {
      await resetPassword.mutateAsync({
        id: account.id,
        data: { gymId, password },
      });
      await refreshLinkedAccounts();
      setDialog(null);
      setPassword("");
      setConfirmPassword("");
      setNotice("CRM login password updated.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update this password.");
    }
  }

  async function toggleActive() {
    if (pending) return;
    if (account.isActive && !window.confirm(`Disable ${account.name}'s local CRM login?`)) return;
    setError(null);
    setNotice(null);
    try {
      await update.mutateAsync({
        id: account.id,
        params: { gymId },
        data: { isActive: !account.isActive },
      });
      await refreshLinkedAccounts();
      setNotice(account.isActive ? "CRM login disabled." : "CRM login enabled.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update this CRM login.");
    }
  }

  async function archiveAccount() {
    if (pending || !window.confirm(
      `Hide ${account.name}'s local CRM login from this branch? Sign-in will be disabled and the record retained for Super Admin. The YoActiv trainer remains unchanged.`,
    )) return;
    setError(null);
    setNotice(null);
    try {
      await archive.mutateAsync({ id: account.id, params: { gymId } });
      await refreshLinkedAccounts();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not archive this CRM login.");
    }
  }

  return (
    <div className="min-w-[280px] space-y-2" data-testid={`linked-trainer-crm-${account.id}`}>
      <div>
        <p className="text-xs font-semibold text-slate-700">Linked CRM login</p>
        <p className="text-xs text-slate-500">{account.name} · {usernameOrEmail}</p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={actionClass} disabled={pending} onClick={openChange}
          aria-label={`Change CRM login for ${account.name}`} data-testid={`button-change-trainer-login-${account.id}`}>
          <Pencil className="h-3 w-3" /> Change
        </button>
        <button type="button" className={actionClass} disabled={pending} onClick={openPassword}
          aria-label={`Change password for ${account.name}`} data-testid={`button-trainer-login-password-${account.id}`}>
          <KeyRound className="h-3 w-3" /> Password
        </button>
        <button type="button" className={`${actionClass} border-red-200 text-red-700 hover:bg-red-50`}
          disabled={pending} onClick={() => void archiveAccount()}
          aria-label={`Archive CRM login for ${account.name}`} data-testid={`button-archive-trainer-login-${account.id}`}>
          <Trash2 className="h-3 w-3" /> Delete
        </button>
        <button type="button" disabled={pending} onClick={() => void toggleActive()}
          aria-label={`${account.isActive ? "Disable" : "Enable"} CRM login for ${account.name}`}
          data-testid={`button-toggle-trainer-login-${account.id}`}
          className={`rounded-md border px-2.5 py-1.5 text-xs font-bold disabled:opacity-50 ${account.isActive ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-300 bg-slate-50 text-slate-600"}`}>
          {account.isActive ? "ON" : "OFF"}
        </button>
      </div>
      {notice && <p role="status" className="text-xs text-emerald-700">{notice}</p>}
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}

      <Dialog open={dialog !== null} onOpenChange={(open) => { if (!open) closeDialog(); }}>
        <DialogContent className="max-w-md bg-white text-zinc-900" style={{ backgroundColor: "#ffffff", colorScheme: "light" }}>
          <DialogTitle className="text-lg font-semibold text-zinc-900">
            {dialog === "password" ? "Change CRM login password" : "Change CRM login"}
          </DialogTitle>
          <DialogDescription className="text-sm text-zinc-600">
            These changes apply to the linked CRM login only. The trainer name and mobile in YoActiv remain unchanged.
          </DialogDescription>
          {dialog === "change" ? (
            <form onSubmit={(event) => void saveDetails(event)} className="space-y-3">
              <label className="block text-sm font-medium text-zinc-700">CRM login name
                <input className={inputClass} value={name} minLength={2} maxLength={120} required
                  onChange={(event) => setName(event.target.value)} data-testid={`input-trainer-login-name-${account.id}`} />
              </label>
              <label className="block text-sm font-medium text-zinc-700">Username <span className="font-normal text-zinc-500">(optional)</span>
                <input className={inputClass} value={username} maxLength={30} autoComplete="off"
                  onChange={(event) => setUsername(event.target.value)} data-testid={`input-trainer-login-username-${account.id}`} />
              </label>
              {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" disabled={pending} onClick={closeDialog} data-testid={`button-cancel-trainer-login-edit-${account.id}`} className="h-10 rounded-md border border-zinc-300 px-4 text-sm text-zinc-700 disabled:opacity-50">Cancel</button>
                <button type="submit" disabled={pending || name.trim().length < 2} data-testid={`button-save-trainer-login-edit-${account.id}`} className="inline-flex h-10 items-center gap-2 rounded-md bg-[#ff6933] px-4 text-sm font-semibold text-white disabled:opacity-60">
                  {pending && <Loader2 className="h-4 w-4 animate-spin" />} Save changes
                </button>
              </div>
            </form>
          ) : dialog === "password" ? (
            <form onSubmit={(event) => void savePassword(event)} className="space-y-3">
              <label className="block text-sm font-medium text-zinc-700">New password
                <input className={inputClass} type="password" minLength={6} maxLength={200} required value={password}
                  autoComplete="new-password" onChange={(event) => setPassword(event.target.value)} data-testid={`input-trainer-login-new-password-${account.id}`} />
              </label>
              <label className="block text-sm font-medium text-zinc-700">Confirm password
                <input className={inputClass} type="password" minLength={6} maxLength={200} required value={confirmPassword}
                  autoComplete="new-password" onChange={(event) => setConfirmPassword(event.target.value)} data-testid={`input-trainer-login-confirm-password-${account.id}`} />
              </label>
              {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" disabled={pending} onClick={closeDialog} data-testid={`button-cancel-trainer-login-password-${account.id}`} className="h-10 rounded-md border border-zinc-300 px-4 text-sm text-zinc-700 disabled:opacity-50">Cancel</button>
                <button type="submit" disabled={pending || password.length < 6 || password !== confirmPassword} data-testid={`button-save-trainer-login-password-${account.id}`} className="inline-flex h-10 items-center gap-2 rounded-md bg-[#ff6933] px-4 text-sm font-semibold text-white disabled:opacity-60">
                  {pending && <Loader2 className="h-4 w-4 animate-spin" />} Save password
                </button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
