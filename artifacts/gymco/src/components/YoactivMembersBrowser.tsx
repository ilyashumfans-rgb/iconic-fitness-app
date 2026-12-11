import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import type {
  YoactivBranchOption,
  YoactivMemberDetail,
  YoactivMemberRow,
  YoactivStaffTrainer,
} from "@/lib/adminApi";
import { ChevronDown, ChevronRight, Download, FileSpreadsheet, RefreshCw, Search, Upload, User } from "lucide-react";
import FileUpload from "@/components/FileUpload";
import * as XLSX from "xlsx";
import { memberDirectorySourceBranches, type MemberDirectorySource } from "@/lib/memberDirectorySource";
import { parseMemberWorkbook } from "@/lib/memberWorkbookImport";

type StatusFilter = "all" | "active" | "inactive";
type View = "members" | "trainers";

export type YoactivMembersApi = {
  branches: () => Promise<YoactivBranchOption[]>;
  members: (branchId: number) => Promise<YoactivMemberRow[]>;
  memberDetail: (mobile: string, branchId?: number, memberId?: number) => Promise<YoactivMemberDetail>;
  refreshMembers: (branchId: number) => Promise<{ memberCount: number; detailsRefreshed: number; detailsFailed: number }>;
  exportMembers: (branchId: number) => Promise<import("@/lib/adminApi").YoactivMemberWorkbook>;
  importMembers: (branchId: number, members: unknown[], memberships: unknown[]) => Promise<{ ok: true; importedMembers: number; importedMemberships: number }>;
  trainers?: (branchId: number) => Promise<YoactivStaffTrainer[]>;
  setTrainerPhoto?: (
    trainerId: string,
    imageUrl: string,
    branchId: number,
  ) => Promise<{ ok: boolean }>;
  removeTrainerPhoto?: (
    trainerId: string,
    branchId: number,
  ) => Promise<{ ok: boolean }>;
};

const MEMBER_COLUMNS = [
  "Branch ID",
  "Member ID",
  "Name",
  "Mobile",
  "Email",
  "Status",
  "Photo URL",
];
const MEMBERSHIP_COLUMNS = [
  "Branch ID",
  "Member ID",
  "Branch Name",
  "Plan Name",
  "Service Name",
  "Status",
  "Start Date",
  "Expiry Date",
  "Sessions Total",
  "Sessions Used",
  "Bill ID",
  "Invoice Date",
  "Amount INR",
  "Discount INR",
];

function cellText(value: unknown): string {
  return String(value ?? "").trim();
}

function optionalNumberCell(value: unknown): number | undefined {
  if (value === "" || value === null || value === undefined) return undefined;
  const n = typeof value === "number" ? value : Number(String(value).replace(/,/g, "").trim());
  if (!Number.isFinite(n)) throw new Error(`Expected a number, received "${String(value)}".`);
  return n;
}

function dateCell(value: unknown): string | undefined {
  if (value === "" || value === null || value === undefined) return undefined;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  }
  if (typeof value === "number") {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) {
      return `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
    }
  }
  const text = cellText(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  throw new Error(`Unsupported date value: ${text}`);
}

function statusBadge(status: string) {
  const s = status.toLowerCase();
  const cls =
    s === "active"
      ? "bg-emerald-500/15 text-emerald-400"
      : s === "inactive" || s === "expired"
        ? "bg-red-500/15 text-red-400"
        : s === "paused"
          ? "bg-amber-500/15 text-amber-400"
          : "bg-slate-500/15 text-slate-400";
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>
      {status}
    </span>
  );
}

function formatDate(iso: string | null) {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

function visibleMemberBranches(branches: YoactivBranchOption[]) {
  const pairedPtBranchIds = new Set(
    branches
      .map((branch) => branch.ptBranchId)
      .filter((id): id is number => id !== null),
  );
  const merged = branches.filter((branch) => !pairedPtBranchIds.has(branch.branchId));
  return merged.length > 0 ? merged : branches;
}

function MemberDetailRow({
  mobile,
  branchId,
  memberId,
  api,
}: {
  mobile: string;
  branchId: number;
  memberId: number;
  api: YoactivMembersApi;
}) {
  const [detail, setDetail] = useState<YoactivMemberDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setErr(null);
    api
      .memberDetail(mobile, branchId, memberId)
      .then((d) => alive && setDetail(d))
      .catch((e) => alive && setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [mobile, branchId, memberId, api]);

  if (loading)
    return <p className="px-4 py-3 text-sm text-slate-400">Loading plan details…</p>;
  if (err) return <p className="px-4 py-3 text-sm text-red-400">{err}</p>;
  if (!detail || detail.memberships.length === 0)
    return (
      <p className="px-4 py-3 text-sm text-slate-400">
        No plan history found for this member.
      </p>
    );

  return (
    <div className="overflow-x-auto px-4 py-3">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="text-xs uppercase tracking-wide text-slate-500">
            <th className="pb-2 pr-4">Plan</th>
            <th className="pb-2 pr-4">Branch</th>
            <th className="pb-2 pr-4">Status</th>
            <th className="pb-2 pr-4">Start</th>
            <th className="pb-2 pr-4">Expiry</th>
            <th className="pb-2 pr-4">Sessions</th>
            <th className="pb-2 pr-4">Amount</th>
          </tr>
        </thead>
        <tbody>
          {detail.memberships.map((m, i) => (
            <tr key={i} className="border-t border-slate-800">
              <td className="py-2 pr-4">
                <div className="font-medium text-slate-200">{m.planName}</div>
                {m.serviceName && m.serviceName !== m.planName && (
                  <div className="text-xs text-slate-500">{m.serviceName}</div>
                )}
              </td>
              <td className="py-2 pr-4 text-slate-300">
                <div>{m.branchName || `Branch ${m.branchId}`}</div>
                <div className="text-xs text-slate-500">Branch ID {m.branchId}</div>
              </td>
              <td className="py-2 pr-4">{statusBadge(m.status)}</td>
              <td className="py-2 pr-4 text-slate-300">{formatDate(m.startDate)}</td>
              <td className="py-2 pr-4 text-slate-300">{formatDate(m.expiryDate)}</td>
              <td className="py-2 pr-4 text-slate-300">
                {m.sessionsTotal !== null
                  ? `${m.sessionsUsed ?? 0}/${m.sessionsTotal}`
                  : "—"}
              </td>
              <td className="py-2 pr-4 text-slate-300">
                {m.amountInr !== null
                  ? `₹${m.amountInr.toLocaleString("en-IN")}`
                  : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function YoactivMembersBrowser({
  api,
  emptyBranchesMessage,
  onOpenProfile,
  onBranchOptionChange,
  renderTrainerAccountCell,
  initialSearch,
  initialView = "members",
  showViewTabs = true,
  searchBy = "all",
  canManageDirectory = true,
  canViewTrainers = true,
}: {
  api: YoactivMembersApi;
  emptyBranchesMessage: string;
  onOpenProfile?: (branchId: number, memberId: number) => void;
  /** Optional host callback for branch-scoped CRM data. */
  onBranchOptionChange?: (branch: YoactivBranchOption | null) => void;
  /** Optional management cell for CRM accounts linked to each YoActiv trainer. */
  renderTrainerAccountCell?: (trainer: YoactivStaffTrainer) => ReactNode;
  /** Optional search seeded from outside (e.g. header search via URL query). */
  initialSearch?: string;
  /** Select the initial view when this browser is embedded in another page. */
  initialView?: View;
  /** Hide the member/trainer switch when the host page provides its own navigation. */
  showViewTabs?: boolean;
  searchBy?: "all" | "name" | "mobile" | "email" | "memberId";
  canManageDirectory?: boolean;
  canViewTrainers?: boolean;
}) {
  const [branches, setBranches] = useState<YoactivBranchOption[]>([]);
  const visibleBranches = useMemo(() => visibleMemberBranches(branches), [branches]);
  const ptBranchIds = useMemo(
    () => new Set(branches.map((branch) => branch.ptBranchId).filter((id): id is number => id !== null)),
    [branches],
  );
  const [branchId, setBranchId] = useState<number | null>(null);
  const [view, setView] = useState<View>(initialView);
  const [memberSource, setMemberSource] = useState<MemberDirectorySource>("members");
  const selectedSourceBranches = branchId === null ? [] : memberDirectorySourceBranches(
    branches.find(branch => branch.branchId === branchId) ?? { branchId }, memberSource,
  );
  const [members, setMembers] = useState<YoactivMemberRow[]>([]);
  const [trainers, setTrainers] = useState<YoactivStaffTrainer[]>([]);
  const [loadingBranches, setLoadingBranches] = useState(true);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [search, setSearch] = useState(initialSearch ?? "");
  const [importBusy, setImportBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const selectedBranchRef = useRef<number | null>(null);
  useEffect(() => {
    if (initialSearch !== undefined) {
      setSearch(initialSearch);
      setView(initialView);
    }
  }, [initialSearch, initialView]);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  useEffect(() => {
    if (!onBranchOptionChange) return;
    onBranchOptionChange(
      branchId === null
        ? null
        : visibleBranches.find((branch) => branch.branchId === branchId) ?? null,
    );
  }, [branchId, visibleBranches, onBranchOptionChange]);

  // Monotonic request token: only the latest branch/view request may update
  // state, so out-of-order responses never render another branch's data.
  const loadSeq = useRef(0);

  useEffect(() => {
    api
      .branches()
      .then((b) => {
        setBranches(b);
        const firstBranch = visibleMemberBranches(b)[0];
        if (firstBranch) {
          selectedBranchRef.current = firstBranch.branchId;
          setBranchId(firstBranch.branchId);
        }
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoadingBranches(false));
  }, [api]);

  const loadMembers = (id: number, which: View, refreshFromYoactiv = false) => {
    const seq = ++loadSeq.current;
    const selected = branches.find((branch) => branch.branchId === id);
    const sourceBranchIds = which === "members"
      ? memberDirectorySourceBranches(selected ?? { branchId: id }, memberSource)
      : [...new Set([id, ...(selected?.ptBranchId ? [selected.ptBranchId] : [])])];
    setLoadingMembers(true);
    setErr(null);
    setExpanded(null);
    const load = which === "members"
      ? (refreshFromYoactiv
        ? (async () => {
            const results = [];
            for (const sourceBranchId of sourceBranchIds) {
              results.push(await api.refreshMembers(sourceBranchId));
            }
            return results;
          })().then((results) => {
            if (loadSeq.current === seq) {
              const memberCount = results.reduce((sum, result) => sum + result.memberCount, 0);
              const detailsRefreshed = results.reduce((sum, result) => sum + result.detailsRefreshed, 0);
              const detailsFailed = results.reduce((sum, result) => sum + result.detailsFailed, 0);
              setNotice(
                detailsFailed
                  ? `Saved ${memberCount} members across this studio; plan details refreshed for ${detailsRefreshed}. ${detailsFailed} plan records could not be refreshed and any saved history was kept.`
                  : `Saved ${memberCount} members across this studio and refreshed their plan history.`,
              );
            }
          })
        : Promise.resolve()
      ).then(() => Promise.all(sourceBranchIds.map((sourceBranchId) => api.members(sourceBranchId))))
        .then((lists) => {
            if (loadSeq.current === seq) {
              setMembers(lists.flatMap((rows, index) => rows.map((row) => ({
                ...row,
                sourceBranchId: sourceBranchIds[index],
              }))));
            }
          })
        : api.trainers
          ? Promise.all(sourceBranchIds.map((sourceBranchId) => api.trainers!(sourceBranchId)))
          .then((lists) => {
            if (loadSeq.current === seq) {
              const byId = new Map<string, YoactivStaffTrainer>();
              lists.forEach((rows, index) => rows.forEach((row) => {
                const current = byId.get(row.id);
                if (current) {
                  if (!current.photoUrl && row.photoUrl) current.photoUrl = row.photoUrl;
                } else {
                  byId.set(row.id, { ...row, sourceBranchId: sourceBranchIds[index] });
                }
              }));
              setTrainers([...byId.values()]);
            }
          })
          : Promise.resolve().then(() => {
            if (loadSeq.current === seq) setTrainers([]);
          });
    load
      .catch((e) => {
        if (loadSeq.current === seq)
          setErr(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (loadSeq.current === seq) setLoadingMembers(false);
      });
  };

  const makeWorkbook = (
    branch: number,
    data: import("@/lib/adminApi").YoactivMemberWorkbook = { members: [], memberships: [] },
  ) => {
    const workbook = XLSX.utils.book_new();
    const memberSheetRows = data.members.map((member) => ({
      "Branch ID": member.branchId ?? branch,
      "Member ID": member.memberId,
      Name: member.name,
      Mobile: member.mobile,
      Email: member.email,
      Status: member.status,
      "Photo URL": member.photoUrl ?? "",
    }));
    const membershipSheetRows = data.memberships.map((membership) => ({
      "Branch ID": membership.branchId ?? branch,
      "Member ID": membership.memberId,
      "Branch Name": membership.branchName,
      "Plan Name": membership.planName,
      "Service Name": membership.serviceName,
      Status: membership.status,
      "Start Date": membership.startDate ?? "",
      "Expiry Date": membership.expiryDate ?? "",
      "Sessions Total": membership.sessionsTotal ?? "",
      "Sessions Used": membership.sessionsUsed ?? "",
      "Bill ID": membership.billId,
      "Invoice Date": membership.invoiceDate ?? "",
      "Amount INR": membership.amountInr ?? "",
      "Discount INR": membership.discountInr ?? "",
    }));
    XLSX.utils.book_append_sheet(
      workbook,
      memberSheetRows.length
        ? XLSX.utils.json_to_sheet(memberSheetRows, { header: MEMBER_COLUMNS })
        : XLSX.utils.aoa_to_sheet([MEMBER_COLUMNS]),
      "Members",
    );
    XLSX.utils.book_append_sheet(
      workbook,
      membershipSheetRows.length
        ? XLSX.utils.json_to_sheet(membershipSheetRows, { header: MEMBERSHIP_COLUMNS })
        : XLSX.utils.aoa_to_sheet([MEMBERSHIP_COLUMNS]),
      "Memberships",
    );
    return workbook;
  };

  const exportWorkbook = async () => {
    if (branchId === null) return;
    const sourceBranchIds = selectedSourceBranches;
    if (!sourceBranchIds.length) return;
    setErr(null);
    setNotice(null);
    try {
      const workbooks = await Promise.all(sourceBranchIds.map((sourceBranchId) => api.exportMembers(sourceBranchId)));
      const data = {
        members: workbooks.flatMap((workbook) => workbook.members),
        memberships: workbooks.flatMap((workbook) => workbook.memberships),
      };
      XLSX.writeFile(makeWorkbook(sourceBranchIds[0], data), `iconic-fitness-${memberSource}-${sourceBranchIds[0]}.xlsx`);
      if (selectedBranchRef.current === branchId) {
        setNotice(`Exported ${data.members.length} ${memberSource === "pt" ? "PT Sales" : "membership"} records and ${data.memberships.length} plan records.`);
      }
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Could not export the member workbook.");
    }
  };

  const downloadTemplate = () => {
    const sourceBranch = selectedSourceBranches[0];
    if (!sourceBranch) return;
    XLSX.writeFile(makeWorkbook(sourceBranch), `iconic-fitness-${memberSource}-template-${sourceBranch}.xlsx`);
  };

  const importWorkbook = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || branchId === null || !selectedSourceBranches.length) return;
    setImportBusy(true);
    setErr(null);
    setNotice(null);
    try {
      const defaultSourceBranch = selectedSourceBranches[0];
      const parsed = parseMemberWorkbook(await file.arrayBuffer(), {
        defaultBranchId: defaultSourceBranch,
        allowedBranchIds: selectedSourceBranches,
        sourceLabel: memberSource === "pt" ? "PT Sales" : "Members",
      });
      const result = await api.importMembers(defaultSourceBranch, parsed.members, parsed.memberships);
      if (selectedBranchRef.current === branchId) {
        const dupCount = parsed.duplicateMembersRemoved + parsed.duplicateMembershipsRemoved;
        const dupNote = dupCount > 0 ? ` Removed ${dupCount} duplicate row${dupCount === 1 ? "" : "s"} automatically.` : "";
        setNotice(`Imported ${result.importedMembers} members and ${result.importedMemberships} plan rows.${dupNote} Blank cells kept saved values.`);
        loadMembers(branchId, "members");
      }
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Could not import the member workbook.");
    } finally {
      setImportBusy(false);
    }
  };

  useEffect(() => {
    setNotice(null);
    if (branchId !== null) loadMembers(branchId, view);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId, view, memberSource]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((m) => {
      if (statusFilter !== "all") {
        const active = m.status.toLowerCase() === "active";
        if (statusFilter === "active" && !active) return false;
        if (statusFilter === "inactive" && active) return false;
      }
      if (!q) return true;
      if (searchBy === "name") return m.name.toLowerCase().includes(q);
      if (searchBy === "email") return m.email.toLowerCase().includes(q);
      if (searchBy === "memberId") return String(m.memberId) === q;
      if (searchBy === "mobile") {
        const digits = q.replace(/\D/g, "");
        return !!digits && m.mobile.replace(/\D/g, "").includes(digits);
      }
      return (
        m.name.toLowerCase().includes(q) ||
        m.mobile.includes(q) ||
        m.email.toLowerCase().includes(q)
      );
    });
  }, [members, search, statusFilter, searchBy]);

  const filteredTrainers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return trainers;
    return trainers.filter(
      (t) => t.name.toLowerCase().includes(q) || t.mobile.includes(q),
    );
  }, [trainers, search]);

  const activeCount = members.filter(
    (m) => m.status.toLowerCase() === "active",
  ).length;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <select
          className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-200"
          value={branchId ?? ""}
          onChange={(e) => {
            const nextBranchId = Number(e.target.value);
            selectedBranchRef.current = nextBranchId;
            setBranchId(nextBranchId);
          }}
          disabled={loadingBranches || branches.length === 0}
        >
          {visibleBranches.map((b) => (
            <option key={b.branchId} value={b.branchId}>
              {b.branchId} — {b.branchName ?? b.gymLabel ?? "Unnamed branch"}
              {!b.branchName && b.gymLabel ? ` · ${b.gymLabel}` : ""}
            </option>
          ))}
        </select>
        {showViewTabs && (
          <div className="flex overflow-hidden rounded-lg border border-slate-700 text-sm">
            {(["members", ...(canViewTrainers ? ["trainers"] : [])] as View[]).map((v) => (
              <button
                key={v}
                onClick={() => setView(v)}
                className={`px-3 py-2 capitalize ${
                  view === v
                    ? "bg-slate-700 text-white"
                    : "bg-slate-900 text-slate-400 hover:text-slate-200"
                }`}
              >
                {v === "members" ? "Directory" : "Trainers"}
              </button>
            ))}
          </div>
        )}
        {view === "members" && (
          <div className="flex overflow-hidden rounded-lg border border-slate-700 text-sm" role="group" aria-label="Member record source">
            {(["members", "pt"] as const).map(source => (
              <button
                key={source}
                type="button"
                aria-pressed={memberSource === source}
                disabled={importBusy}
                data-testid={`directory-source-${source}`}
                onClick={() => {
                  if (source === memberSource) return;
                  ++loadSeq.current;
                  setMembers([]);
                  setExpanded(null);
                  setLoadingMembers(true);
                  setMemberSource(source);
                }}
                className={`px-3 py-2 ${memberSource === source ? "bg-slate-700 text-white" : "bg-slate-900 text-slate-400 hover:text-slate-200"} disabled:opacity-50`}
              >
                {source === "pt" ? "PT Sales" : "Members"}
              </button>
            ))}
          </div>
        )}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
          <input
            className="w-64 rounded-lg border border-slate-700 bg-slate-900 py-2 pl-9 pr-3 text-sm text-slate-200 placeholder:text-slate-500"
            placeholder={
              view === "members"
                ? searchBy === "all" ? "Search name, mobile, email…" : `Search ${searchBy === "memberId" ? "member ID" : searchBy}…`
                : "Search name, mobile…"
            }
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {view === "members" && (
          <div className="flex overflow-hidden rounded-lg border border-slate-700 text-sm">
            {(["all", "active", "inactive"] as const).map((f) => (
              <button
                key={f}
                onClick={() => setStatusFilter(f)}
                className={`px-3 py-2 capitalize ${
                  statusFilter === f
                    ? "bg-slate-700 text-white"
                    : "bg-slate-900 text-slate-400 hover:text-slate-200"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        )}
        {view === "members" && (
          <>
            {canManageDirectory && (
              <input
                ref={importInputRef}
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                onChange={importWorkbook}
              />
            )}
            {canManageDirectory && (
            <button
              type="button"
              onClick={downloadTemplate}
              disabled={branchId === null || !selectedSourceBranches.length || importBusy}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-300 hover:text-white disabled:opacity-50"
            >
              <FileSpreadsheet className="h-4 w-4" />
              Template
            </button>
            )}
            {canManageDirectory && (
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              disabled={branchId === null || !selectedSourceBranches.length || importBusy}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-300 hover:text-white disabled:opacity-50"
            >
              <Upload className="h-4 w-4" />
              {importBusy ? "Importing…" : "Import Excel"}
            </button>
            )}
            <button
              type="button"
              onClick={() => void exportWorkbook()}
              disabled={branchId === null || !selectedSourceBranches.length || loadingMembers || importBusy}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-300 hover:text-white disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              Export Excel
            </button>
          </>
        )}
        {canManageDirectory && <button
          onClick={() => branchId !== null && loadMembers(branchId, view, view === "members")}
          className="ml-auto inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-300 hover:text-white"
          disabled={loadingMembers || importBusy || (view === "members" && !selectedSourceBranches.length)}
        >
          <RefreshCw className={`h-4 w-4 ${loadingMembers ? "animate-spin" : ""}`} />
          Refresh
        </button>}
      </div>

      {branches.length > 0 && view === "members" && (
        <p className="mb-3 text-xs text-slate-500">
          {memberSource === "pt" ? "PT Sales" : "Membership"} records are stored separately in Iconic Fitness. YoActiv is contacted only when you refresh.
          {memberSource === "pt" && !selectedSourceBranches.length && " No separate PT Sales branch is mapped for this studio."}
        </p>
      )}
      {notice && <p className="mb-3 text-sm text-emerald-400" role="status">{notice}</p>}
      {loadingBranches ? (
        <p className="text-sm text-slate-400">Loading branches…</p>
      ) : branches.length === 0 ? (
        <p className="text-sm text-slate-400">{emptyBranchesMessage}</p>
      ) : err ? (
        <p className="text-sm text-red-400">{err}</p>
      ) : loadingMembers ? (
        <p className="text-sm text-slate-400">
          {view === "members" ? "Loading members…" : "Loading trainers…"}
        </p>
      ) : view === "trainers" ? (
        <>
          <p className="mb-3 text-sm text-slate-400">
            {trainers.length} personal trainers
            {filteredTrainers.length !== trainers.length &&
              ` · showing ${filteredTrainers.length}`}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-wide text-slate-500">
                  <th className="pb-2 pr-4">Photo</th>
                  <th className="pb-2 pr-4">Name</th>
                  <th className="pb-2 pr-4">Mobile</th>
                  <th className="pb-2 pr-4" />
                  {renderTrainerAccountCell && <th className="pb-2 pr-4">CRM account</th>}
                </tr>
              </thead>
              <tbody>
                {filteredTrainers.map((t) => (
                  <TrainerRow
                    key={t.id}
                    trainer={t}
                    branchId={t.sourceBranchId ?? branchId!}
                    isPtSales={t.sourceBranchId !== undefined && ptBranchIds.has(t.sourceBranchId)}
                    api={api}
                    renderTrainerAccountCell={renderTrainerAccountCell}
                    onPhotoChange={(url) =>
                      setTrainers((cur) =>
                        cur.map((x) =>
                          x.id === t.id ? { ...x, photoUrl: url } : x,
                        ),
                      )
                    }
                  />
                ))}
              </tbody>
            </table>
            {filteredTrainers.length === 0 && (
              <p className="py-6 text-center text-sm text-slate-400">
                {trainers.length === 0
                  ? "No personal trainers found for this branch."
                  : "No trainers match the current search."}
              </p>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="mb-3 text-sm text-slate-400">
            {members.length} {memberSource === "pt" ? "PT Sales records" : "members"} · {activeCount} active ·{" "}
            {members.length - activeCount} inactive
            {filtered.length !== members.length && ` · showing ${filtered.length}`}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-wide text-slate-500">
                  <th className="pb-2 pr-2" />
                  <th className="pb-2 pr-4">Photo</th>
                  <th className="pb-2 pr-4">Name</th>
                  <th className="pb-2 pr-4">Mobile</th>
                  <th className="pb-2 pr-4">Email</th>
                  <th className="pb-2 pr-4">Source</th>
                  <th className="pb-2 pr-4">Status</th>
                  {onOpenProfile && <th className="pb-2 pr-4"><span className="sr-only">Profile</span></th>}
                </tr>
              </thead>
              <tbody>
                {filtered.map((m) => (
                  <MemberRows
                    key={`${m.sourceBranchId ?? branchId}:${m.memberId}`}
                    member={m}
                    branchId={m.sourceBranchId ?? branchId!}
                    api={api}
                    expanded={expanded === `${m.sourceBranchId ?? branchId}:${m.memberId}`}
                    onOpenProfile={
                      onOpenProfile && branchId !== null
                        ? () => onOpenProfile(m.sourceBranchId ?? branchId, m.memberId)
                        : undefined
                    }
                    onToggle={() =>
                      setExpanded((cur) =>
                        cur === `${m.sourceBranchId ?? branchId}:${m.memberId}`
                          ? null
                          : `${m.sourceBranchId ?? branchId}:${m.memberId}`,
                      )
                    }
                    isPtSales={m.sourceBranchId !== undefined && ptBranchIds.has(m.sourceBranchId)}
                  />
                ))}
              </tbody>
            </table>
            {filtered.length === 0 && (
              <p className="py-6 text-center text-sm text-slate-400">
                No members match the current filters.
              </p>
            )}
          </div>
        </>
      )}
    </>
  );
}

function TrainerRow({
  trainer,
  branchId,
  isPtSales,
  api,
  renderTrainerAccountCell,
  onPhotoChange,
}: {
  trainer: YoactivStaffTrainer;
  branchId: number;
  isPtSales: boolean;
  api: YoactivMembersApi;
  renderTrainerAccountCell?: (trainer: YoactivStaffTrainer) => ReactNode;
  onPhotoChange: (url: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async (url: string) => {
    setErr(null);
    setBusy(true);
    try {
              if (!api.setTrainerPhoto) throw new Error("Trainer photo updates are not available for this account.");
              await api.setTrainerPhoto(trainer.id, url, branchId);
      onPhotoChange(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save photo");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setErr(null);
    setBusy(true);
    try {
      if (!api.removeTrainerPhoto) throw new Error("Trainer photo updates are not available for this account.");
      await api.removeTrainerPhoto(trainer.id, branchId);
      onPhotoChange(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not remove photo");
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr className="border-t border-slate-800">
      <td className="py-2 pr-4">
        {trainer.photoUrl ? (
          <img
            src={trainer.photoUrl}
            alt={trainer.name || "Trainer"}
            className="h-10 w-10 rounded-full object-cover"
          />
        ) : (
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-800 text-slate-500">
            <User className="h-5 w-5" />
          </span>
        )}
      </td>
      <td className="py-2 pr-4 font-medium text-slate-200">
        <div>{trainer.name || "—"}</div>
        {isPtSales && <span className="text-xs font-normal text-amber-400">PT Sales roster</span>}
      </td>
      <td className="py-2 pr-4 text-slate-300">{trainer.mobile || "—"}</td>
      <td className="py-2 pr-4">
        <div className="flex items-center gap-2">
          <FileUpload
            label={trainer.photoUrl ? "Change photo" : "Add photo"}
            accept="image/*"
            onUploaded={(urls) => {
              if (urls[0]) void save(urls[0]);
            }}
          />
          {trainer.photoUrl && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void remove()}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:text-white disabled:opacity-60"
            >
              Remove
            </button>
          )}
        </div>
        {err && <div className="mt-1 text-[11px] text-rose-400">{err}</div>}
      </td>
      {renderTrainerAccountCell && (
        <td className="py-2 pr-4">{renderTrainerAccountCell(trainer)}</td>
      )}
    </tr>
  );
}

function MemberRows({
  member,
  branchId,
  isPtSales,
  api,
  expanded,
  onToggle,
  onOpenProfile,
}: {
  member: YoactivMemberRow;
  branchId: number;
  isPtSales: boolean;
  api: YoactivMembersApi;
  expanded: boolean;
  onToggle: () => void;
  onOpenProfile?: () => void;
}) {
  return (
    <>
      <tr
        className="cursor-pointer border-t border-slate-800 hover:bg-slate-800/40"
        onClick={onToggle}
      >
        <td className="py-2 pr-2 text-slate-500">
          {expanded ? (
            <ChevronDown className="h-4 w-4" />
          ) : (
            <ChevronRight className="h-4 w-4" />
          )}
        </td>
        <td className="py-2 pr-4">
          {member.photoUrl ? (
            <img
              src={member.photoUrl}
              alt={member.name || "Member"}
              className="h-10 w-10 rounded-full object-cover"
            />
          ) : (
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-800 text-slate-500">
              <User className="h-5 w-5" />
            </span>
          )}
        </td>
        <td className="py-2 pr-4 font-medium text-slate-200">
          {onOpenProfile ? (
            <button
              type="button"
              className="text-left hover:underline focus-visible:underline"
              onClick={(event) => { event.stopPropagation(); onOpenProfile(); }}
            >
              {member.name || "Unnamed member"}
            </button>
          ) : member.name || "—"}
        </td>
        <td className="py-2 pr-4 text-slate-300">{member.mobile || "—"}</td>
        <td className="py-2 pr-4 text-slate-400">{member.email || "—"}</td>
        <td className="py-2 pr-4">
          <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${isPtSales ? "bg-amber-500/15 text-amber-400" : "bg-slate-700 text-slate-300"}`}>
            {isPtSales ? "PT Sales" : "Members"}
          </span>
        </td>
        <td className="py-2 pr-4">{statusBadge(member.status)}</td>
        {onOpenProfile && (
          <td className="py-2 pr-4">
            <button
              type="button"
              data-testid={`button-view-profile-${member.memberId}`}
              onClick={(e) => {
                e.stopPropagation();
                onOpenProfile();
              }}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
            >
              View profile
            </button>
          </td>
        )}
      </tr>
      {expanded && (
        <tr className="border-t border-slate-800 bg-slate-900/60">
          <td colSpan={onOpenProfile ? 8 : 7}>
            <MemberDetailRow
              mobile={member.mobile}
              branchId={branchId}
              memberId={member.memberId}
              api={api}
            />
          </td>
        </tr>
      )}
    </>
  );
}
