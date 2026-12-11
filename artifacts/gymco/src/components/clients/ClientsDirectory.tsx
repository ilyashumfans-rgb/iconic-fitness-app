import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  exportAdminYoactivMembers,
  exportPartnerYoactivMembers,
  exportStaffYoactivMembers,
  getListAdminYoactivBranchesQueryKey,
  getListClientCallLogsQueryKey,
  getListClientGroupsQueryKey,
  getListClientsQueryKey,
  getListPartnerYoactivBranchesQueryKey,
  getListStaffYoactivBranchesQueryKey,
  useAddClientsToGroup,
  useCreateClientCallLog,
  useCreateClientGroup,
  useImportAdminYoactivMembers,
  useImportPartnerYoactivMembers,
  useImportStaffYoactivMembers,
  useListAdminYoactivBranches,
  useListClientCallLogs,
  useListClientGroups,
  useListClients,
  useListPartnerYoactivBranches,
  useListStaffYoactivBranches,
  useRefreshAdminYoactivMembers,
  useRefreshPartnerYoactivMembers,
  useRefreshStaffYoactivMembers,
  useUpdateClientState,
  type ClientCallLog,
  type ClientDirectoryRow,
  type ClientGroupInput,
  type ClientStateInput,
  type YoactivDirectoryBranch,
} from "@workspace/api-client-react";
import { AlertTriangle, Archive, ArrowDownToLine, ArrowUpFromLine, CalendarDays, Check, ClipboardCheck, CreditCard, Dumbbell, FileSpreadsheet, Info, LoaderCircle, MessageCircle, Phone, Plus, RefreshCw, Search, ShieldCheck, Trash2, UserRound, Users, X } from "lucide-react";
import * as XLSX from "xlsx";
import { parseMemberWorkbook } from "@/lib/memberWorkbookImport";

type Portal = "admin" | "staff" | "partner";
type ActionKind = "billing" | "service" | "attendance" | "calls" | "info";
type FilterState = { validity: string; purchase: string; service: string; behavior: string; gender: string; age: string; multi: string; group: string; archived: boolean };
type SegmentTab = "all" | "validity" | "purchase" | "service" | "behavior" | "gender" | "age" | "multi" | "group";
const EMPTY_FILTERS: FilterState = { validity: "all", purchase: "all", service: "all", behavior: "all", gender: "all", age: "all", multi: "all", group: "all", archived: false };

const MEMBER_HEADERS = ["Branch ID", "Member ID", "Name", "Mobile", "Email", "Status", "Photo URL"];
const MEMBERSHIP_HEADERS = ["Branch ID", "Member ID", "Branch Name", "Plan Name", "Service Name", "Status", "Start Date", "Expiry Date", "Sessions Total", "Sessions Used", "Bill ID", "Invoice Date", "Amount INR", "Discount INR"];
const date = (value?: string | null) => value ? new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const membershipValid = (row: ClientDirectoryRow) => row.memberships.length
  ? row.memberships.some((item) => item.status === "active" && (!item.expiryDate || item.expiryDate >= new Date().toISOString().slice(0, 10)))
  : row.status.toLowerCase() === "active";
const validityKnown = (row: ClientDirectoryRow) => row.memberships.length > 0 || ["active", "inactive", "expired", "paused"].includes(row.status.toLowerCase());
const avatarLetters = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "CL";
const ageGroup = (age: number | null | undefined) => age == null ? "Unknown" : age < 25 ? "Under 25" : age < 36 ? "25–35" : age < 51 ? "36–50" : "51+";
const dialablePhone = (row: ClientDirectoryRow) => {
  const digits = row.mobile.replace(/\D/g, "");
  if (digits.length > 10) return digits;
  const countryCode = (row.profile?.countryCode ?? "").replace(/\D/g, "");
  return countryCode ? `${countryCode}${digits}` : "";
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="client-field"><span>{label}</span>{children}</label>;
}

function Modal({ title, children, onClose, wide = false }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  return <div className="client-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className={`client-modal${wide ? " client-modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
      <header><div><span className="client-kicker">ICONIC FITNESS · CLIENT FILE</span><h2>{title}</h2></div><button data-testid="button-close-dialog" aria-label="Close dialog" onClick={onClose}><X size={18} /></button></header>
      <div className="client-modal-body">{children}</div>
    </section>
  </div>;
}

function loadWorkbook(branchId: number, members: Array<Record<string, unknown>>, memberships: Array<Record<string, unknown>>) {
  const workbook = XLSX.utils.book_new();
  const memberRows = members.map((member) => ({
    "Branch ID": branchId, "Member ID": member.memberId, Name: member.name ?? "", Mobile: member.mobile ?? "",
    Email: member.email ?? "", Status: member.status ?? "", "Photo URL": member.photoUrl ?? "",
  }));
  const membershipRows = memberships.map((item) => ({
    "Branch ID": branchId, "Member ID": item.memberId, "Branch Name": item.branchName ?? "",
    "Plan Name": item.planName ?? "", "Service Name": item.serviceName ?? "", Status: item.status ?? "",
    "Start Date": item.startDate ?? "", "Expiry Date": item.expiryDate ?? "", "Sessions Total": item.sessionsTotal ?? "",
    "Sessions Used": item.sessionsUsed ?? "", "Bill ID": item.billId ?? "", "Invoice Date": item.invoiceDate ?? "",
    "Amount INR": item.amountInr ?? "", "Discount INR": item.discountInr ?? "",
  }));
  XLSX.utils.book_append_sheet(workbook, memberRows.length ? XLSX.utils.json_to_sheet(memberRows, { header: MEMBER_HEADERS }) : XLSX.utils.aoa_to_sheet([MEMBER_HEADERS]), "Members");
  XLSX.utils.book_append_sheet(workbook, membershipRows.length ? XLSX.utils.json_to_sheet(membershipRows, { header: MEMBERSHIP_HEADERS }) : XLSX.utils.aoa_to_sheet([MEMBERSHIP_HEADERS]), "Memberships");
  return workbook;
}

export function ClientsDirectory({ portal, appointmentsHref, trainingHref, fixedBranchName }: {
  portal: Portal; appointmentsHref?: string; trainingHref: string; fixedBranchName?: string | null;
}) {
  const queryClient = useQueryClient();
  const adminBranches = useListAdminYoactivBranches({ query: { enabled: portal === "admin", queryKey: getListAdminYoactivBranchesQueryKey() } });
  const partnerBranches = useListPartnerYoactivBranches({ query: { enabled: portal === "partner", queryKey: getListPartnerYoactivBranchesQueryKey() } });
  const staffBranches = useListStaffYoactivBranches({ query: { enabled: portal === "staff", queryKey: getListStaffYoactivBranchesQueryKey() } });
  const branchQuery = portal === "admin" ? adminBranches : portal === "partner" ? partnerBranches : staffBranches;
  const branches = (branchQuery?.data ?? []) as YoactivDirectoryBranch[];
  const [branchId, setBranchId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState<"clients" | "groups">("clients");
  const [activeSegmentTab, setActiveSegmentTab] = useState<SegmentTab>("all");
  const [selected, setSelected] = useState<string[]>([]);
  const [communicationChannel, setCommunicationChannel] = useState<"email" | "sms" | "whatsapp">("email");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [action, setAction] = useState<{ kind: ActionKind; row: ClientDirectoryRow } | null>(null);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupKind, setNewGroupKind] = useState<"custom" | "mailer">("custom");
  const [targetGroup, setTargetGroup] = useState("");
  const [callOutcome, setCallOutcome] = useState<"connected" | "no_answer" | "callback" | "voicemail" | "other">("connected");
  const [callNote, setCallNote] = useState("");
  const [callLogs, setCallLogs] = useState<ClientCallLog[]>([]);
  const [filters, setFilters] = useState<FilterState>({ ...EMPTY_FILTERS });
  const importRef = useRef<HTMLInputElement>(null);
  const scopeBranchId = portal === "staff" ? undefined : branchId ?? undefined;
  const scopeReady = !!branchId;
  const queryParams = useMemo(() => scopeBranchId ? { branchId: scopeBranchId, includeDeleted: filters.archived } : portal === "staff" && filters.archived ? { includeDeleted: true } : undefined, [scopeBranchId, filters.archived, portal]);
  const clientQuery = useListClients(portal, queryParams, { query: { enabled: scopeReady, queryKey: getListClientsQueryKey(portal, queryParams) } });
  const groupParams = useMemo(() => scopeBranchId ? { branchId: scopeBranchId } : undefined, [scopeBranchId]);
  const groupQuery = useListClientGroups(portal, groupParams, { query: { enabled: scopeReady, queryKey: getListClientGroupsQueryKey(portal, groupParams) } });
  const callClientKey = action?.kind === "calls" ? action.row.clientKey : "";
  const callParams = useMemo(() => scopeBranchId ? { branchId: scopeBranchId } : undefined, [scopeBranchId]);
  const callQuery = useListClientCallLogs(portal, callClientKey, callParams, { query: { enabled: !!callClientKey, queryKey: getListClientCallLogsQueryKey(portal, callClientKey, callParams) } });
  const updateState = useUpdateClientState();
  const createGroup = useCreateClientGroup();
  const addToGroup = useAddClientsToGroup();
  const createCall = useCreateClientCallLog();
  const refreshAdmin = useRefreshAdminYoactivMembers();
  const refreshPartner = useRefreshPartnerYoactivMembers();
  const refreshStaff = useRefreshStaffYoactivMembers();
  const importAdmin = useImportAdminYoactivMembers();
  const importPartner = useImportPartnerYoactivMembers();
  const importStaff = useImportStaffYoactivMembers();
  const [importBusy, setImportBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [refreshBusy, setRefreshBusy] = useState(false);
  const rows = clientQuery.data ?? [];
  const groups = groupQuery.data ?? [];

  useEffect(() => {
    if (branchId === null && branches.length) setBranchId(branches[0].branchId);
  }, [portal, branchId, branches]);
  useEffect(() => { setSelected([]); }, [branchId]);
  useEffect(() => { setCallLogs(callQuery.data ?? []); }, [callQuery.data]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      const valid = membershipValid(row);
      const memberships = row.memberships;
      const profile = row.profile;
      const behavior = valid ? "active" : memberships.length ? "lapsed" : "no-membership";
      if (!filters.archived && (row.archived || row.deleted)) return false;
       if (filters.validity !== "all" && (!validityKnown(row) || (filters.validity === "valid") !== valid)) return false;
      if (filters.purchase === "membership" && !memberships.length) return false;
      if (filters.purchase === "profile" && row.source !== "sales_profile") return false;
       const serviceNames = [...memberships.map((item) => item.serviceName), profile?.serviceCard?.serviceName ?? ""];
       if (filters.service !== "all" && !serviceNames.some((service) => service.toLowerCase() === filters.service.toLowerCase())) return false;
      if (filters.behavior !== "all" && behavior !== filters.behavior) return false;
      if (filters.gender !== "all" && (profile?.gender ?? "Unknown").toLowerCase() !== filters.gender.toLowerCase()) return false;
      if (filters.age !== "all" && ageGroup(profile?.age) !== filters.age) return false;
      if (filters.multi !== "all" && (filters.multi === "yes") !== (new Set(memberships.map((item) => item.branchId)).size > 1)) return false;
       if (filters.group !== "all" && !row.groupIds.includes(Number(filters.group))) return false;
      return !q || `${row.name} ${row.mobile} ${row.email} ${row.memberId ?? ""}`.toLowerCase().includes(q);
    });
  }, [rows, search, filters]);

  const activeCount = rows.filter((row) => !row.archived && !row.deleted && membershipValid(row)).length;
  const inactiveCount = rows.filter((row) => !row.archived && !row.deleted && validityKnown(row) && !membershipValid(row)).length;
  const serviceOptions = Array.from(new Set(rows.flatMap((row) => [
    ...row.memberships.map((item) => item.serviceName),
    row.profile?.serviceCard?.serviceName ?? "",
  ]).filter(Boolean)));

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: getListClientsQueryKey(portal, queryParams) }),
      queryClient.invalidateQueries({ queryKey: getListClientGroupsQueryKey(portal, groupParams) }),
    ]);
  };

  const refresh = async () => {
    if (!branchId) return;
    setError(""); setNotice(""); setRefreshBusy(true);
    try {
      const result = portal === "admin"
        ? await refreshAdmin.mutateAsync({ data: { branchId } })
        : portal === "partner"
          ? await refreshPartner.mutateAsync({ data: { branchId } })
          : await refreshStaff.mutateAsync({ data: { branchId } });
      setNotice(`YoActiv refresh complete · ${result.memberCount} members · ${result.detailsRefreshed} plan histories refreshed${result.detailsFailed ? ` · ${result.detailsFailed} plan histories could not be refreshed` : ""}. Saved history was retained.`);
      await invalidate();
    } catch (e) { setError(e instanceof Error ? e.message : "YoActiv refresh failed."); }
    finally { setRefreshBusy(false); }
  };

  const exportExcel = async () => {
    if (!branchId) return;
    setError(""); setExportBusy(true);
    try {
      const data = portal === "admin"
        ? await exportAdminYoactivMembers({ branchId })
        : portal === "partner"
          ? await exportPartnerYoactivMembers({ branchId })
          : await exportStaffYoactivMembers();
      XLSX.writeFile(loadWorkbook(branchId, data.members as unknown as Array<Record<string, unknown>>, data.memberships as unknown as Array<Record<string, unknown>>), `iconic-fitness-clients-${branchId}.xlsx`);
      setNotice(`Workbook exported · ${data.members.length} members and ${data.memberships.length} membership records.`);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not export the workbook."); }
    finally { setExportBusy(false); }
  };

  const downloadTemplate = () => {
    if (!branchId) return;
    XLSX.writeFile(loadWorkbook(branchId, [], []), `iconic-fitness-client-template-${branchId}.xlsx`);
    setNotice("Workbook template downloaded. Keep both Members and Memberships sheets in the file.");
  };

  const importExcel = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
      if (!file || !branchId) return;
    setError(""); setNotice(""); setImportBusy(true);
    try {
      const parsed = parseMemberWorkbook(await file.arrayBuffer(), {
        defaultBranchId: branchId,
        allowedBranchIds: [branchId],
      });
      const input = { branchId, members: parsed.members, memberships: parsed.memberships };
      const result = portal === "admin"
        ? await importAdmin.mutateAsync({ data: input })
        : portal === "partner"
          ? await importPartner.mutateAsync({ data: input })
          : await importStaff.mutateAsync({ data: input });
      const dupCount = parsed.duplicateMembersRemoved + parsed.duplicateMembershipsRemoved;
      const dupNote = dupCount > 0 ? ` Removed ${dupCount} duplicate row${dupCount === 1 ? "" : "s"} automatically.` : "";
      setNotice(`Imported ${result.importedMembers} clients and ${result.importedMemberships} membership records.${dupNote} Blank cells keep saved values.`);
      await invalidate();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not import the workbook."); }
    finally { setImportBusy(false); }
  };

  const performState = async (row: ClientDirectoryRow, state: ClientStateInput) => {
    if (!branchId) return;
    setError(""); setNotice("");
    try {
      await updateState.mutateAsync({ portal, clientKey: row.clientKey, data: state, params: scopeBranchId ? { branchId: scopeBranchId } : undefined });
      setNotice(state.deleted ? `${row.name} moved to deleted records.` : state.archived ? `${row.name} archived. Membership history remains unchanged.` : `${row.name} restored to the directory.`);
      setAction(null); await invalidate();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update client state."); }
  };

  const openCalls = (row: ClientDirectoryRow) => {
    setAction({ kind: "calls", row }); setCallLogs([]); setCallNote(""); setCallOutcome("connected");
  };
  const submitCall = async () => {
    if (!action || action.kind !== "calls") return;
    try {
      const entry = await createCall.mutateAsync({ portal, clientKey: action.row.clientKey, data: { outcome: callOutcome, note: callNote }, params: callParams });
      setCallLogs((current) => [entry, ...current]); setCallNote(""); setNotice("Call note saved.");
      await queryClient.invalidateQueries({ queryKey: getListClientCallLogsQueryKey(portal, action.row.clientKey, callParams) });
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save call note."); }
  };
  const saveGroup = async () => {
    if (!scopeReady || !newGroupName.trim()) return;
    try {
      await createGroup.mutateAsync({ portal, data: { name: newGroupName.trim(), kind: newGroupKind } satisfies ClientGroupInput, params: scopeBranchId ? { branchId: scopeBranchId } : undefined });
      setNotice(`${newGroupKind === "mailer" ? "Mailer list" : "Client group"} created.`); setNewGroupName(""); setNewGroupOpen(false); await invalidate();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not create group."); }
  };
  const addSelected = async () => {
    if (!scopeReady || !targetGroup || selected.length === 0) return;
    const target = groups.find((group) => group.id === Number(targetGroup));
    const selectedRows = rows.filter((row) => selected.includes(row.clientKey));
    if (target?.kind === "mailer" && selectedRows.some((row) => !row.email || row.profile?.emailConsent !== true)) {
      setError("Mailer lists only accept clients with an email address and recorded email consent.");
      return;
    }
    try {
      await addToGroup.mutateAsync({ portal, groupId: Number(targetGroup), data: { clientKeys: selected }, params: scopeBranchId ? { branchId: scopeBranchId } : undefined });
      setNotice(`${selected.length} clients added to the selected list.`); setSelected([]); await invalidate();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not add clients to the list."); }
  };
  const communicateSelected = () => {
    const selectedRows = rows.filter((row) => selected.includes(row.clientKey));
    if (communicationChannel === "email") {
      const eligible = selectedRows.filter((row) => row.email && row.profile?.emailConsent === true);
      if (!eligible.length) {
        setError("No selected clients have both an email address and recorded email consent.");
        return;
      }
      window.location.href = `mailto:?bcc=${encodeURIComponent(eligible.map((row) => row.email).join(","))}`;
      setNotice(`Opened email for ${eligible.length} consented client${eligible.length === 1 ? "" : "s"}.`);
      return;
    }
    if (selectedRows.length !== 1) {
      setError("Select one client at a time for SMS or WhatsApp.");
      return;
    }
    const row = selectedRows[0]!;
    const hasConsent = communicationChannel === "sms"
      ? row.profile?.smsConsent === true
      : row.profile?.whatsappConsent === true;
    if (!hasConsent) {
      setError(`Recorded ${communicationChannel === "sms" ? "SMS" : "WhatsApp"} consent is required.`);
      return;
    }
    const phone = communicationChannel === "whatsapp"
      ? dialablePhone(row)
      : dialablePhone(row) || row.mobile.replace(/\D/g, "");
    if (!phone) {
      setError("A country code is needed before opening WhatsApp for this number.");
      return;
    }
    const url = communicationChannel === "whatsapp" ? `https://wa.me/${phone}` : `sms:${phone}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };
  const toggleSelected = (key: string) => setSelected((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
  const toggleAll = () => setSelected(filtered.length && filtered.every((row) => selected.includes(row.clientKey)) ? [] : filtered.map((row) => row.clientKey));

  const branchName = portal === "staff" ? fixedBranchName : branches.find((branch) => branch.branchId === branchId)?.branchName ?? branches.find((branch) => branch.branchId === branchId)?.gymLabel;
  const busy = clientQuery.isLoading || groupQuery.isLoading || (portal !== "staff" && !!branchQuery?.isLoading);
  const activeSegmentFilters: Record<SegmentTab, boolean> = {
    all: false,
    validity: filters.validity !== "all",
    purchase: filters.purchase !== "all",
    service: filters.service !== "all",
    behavior: filters.behavior !== "all",
    gender: filters.gender !== "all",
    age: filters.age !== "all",
    multi: filters.multi !== "all",
    group: filters.group !== "all",
  };
  const segmentTabs: { id: SegmentTab; label: string }[] = [
    { id: "all", label: "All Members" },
    { id: "validity", label: "Validity Based" },
    { id: "purchase", label: "Purchase Type" },
    { id: "service", label: "Service Category" },
    { id: "behavior", label: "Behavior Based" },
    { id: "gender", label: "Gender Based" },
    { id: "age", label: "Age Group" },
    { id: "multi", label: "Club Access" },
    { id: "group", label: "Custom Group" },
  ];
  const hasSegmentFilters = Object.values(activeSegmentFilters).some(Boolean);
  const resetSegmentFilters = () => {
    setFilters((current) => ({ ...current, validity: "all", purchase: "all", service: "all", behavior: "all", gender: "all", age: "all", multi: "all", group: "all" }));
    setActiveSegmentTab("all");
  };

  return <div className="client-directory">
    <div className="client-page-head">
      <div><div className="client-kicker"><span className="client-live-dot" /> CLIENT OPERATIONS <span className="client-head-sep">/</span> {portal === "admin" ? "GLOBAL ACCESS" : portal === "partner" ? "OWNED BRANCHES" : "ASSIGNED BRANCH"}</div>
        <h2>Clients <span className="client-count-chip" data-testid="text-client-count">{rows.length}</span></h2>
        <p>One working directory for branch members and Sales profiles. Contact permissions stay explicit.</p>
      </div>
      <div className="client-head-actions">
        {portal !== "staff" ? <Field label="Branch">
          <select data-testid="select-client-branch" value={branchId ?? ""} onChange={(event) => setBranchId(Number(event.target.value) || null)} disabled={!branches.length || branchQuery?.isLoading}>
            {branches.map((branch) => <option key={branch.branchId} value={branch.branchId}>{branch.branchName ?? branch.gymLabel ?? `Branch ${branch.branchId}`}</option>)}
          </select>
        </Field> : <div className="client-fixed-branch" data-testid="text-assigned-branch"><span>Assigned branch</span><strong>{branchName ?? "Loading branch…"}</strong></div>}
         <button className="client-btn client-btn-dark" data-testid="button-refresh-yoactiv" onClick={() => void refresh()} disabled={!branchId || refreshBusy}>
          {refreshBusy ? <LoaderCircle className="client-spin" size={15} /> : <RefreshCw size={15} />} Refresh YoActiv
         </button>
      </div>
    </div>

    <div className="client-notice-line" aria-live="polite">
      {notice && <p role="status" data-testid="status-client-notice"><Check size={14} />{notice}<button aria-label="Dismiss notice" data-testid="button-dismiss-notice" onClick={() => setNotice("")}><X size={13} /></button></p>}
      {error && <p role="alert" data-testid="status-client-error"><AlertTriangle size={14} />{error}<button aria-label="Dismiss error" data-testid="button-dismiss-error" onClick={() => setError("")}><X size={13} /></button></p>}
    </div>
    {!branchQuery.isLoading && branchQuery.isError && <div className="client-page-error" role="alert" data-testid="status-client-branches-error">Branch access could not be loaded. Refresh the page and try again.</div>}
    {!branchQuery.isLoading && !branchQuery.isError && branches.length === 0 && <div className="client-page-error" role="status" data-testid="status-client-no-branch">{portal === "staff" ? "This Sales account has no assigned YoActiv branch. Ask an administrator to map the branch before using Clients." : "No accessible branches are mapped to the member directory yet."}</div>}

    <div className="client-stat-strip">
      <div className="client-stat"><span className="client-stat-mark client-stat-green" /><div><small>ACTIVE</small><strong data-testid="text-active-count">{activeCount}</strong></div><span className="client-stat-caption">current validity</span></div>
      <div className="client-stat"><span className="client-stat-mark client-stat-amber" /><div><small>INACTIVE</small><strong data-testid="text-inactive-count">{inactiveCount}</strong></div><span className="client-stat-caption">expired or no active plan</span></div>
      <div className="client-stat client-stat-source"><ShieldCheck size={16} /><span>Records are scoped to your signed-in role. Archiving never removes source records or membership history.</span></div>
    </div>

    <div className="client-toolbar">
      <div className="client-tabs" role="tablist" aria-label="Client workspace tabs">
        <button role="tab" aria-selected={activeTab === "clients"} className={activeTab === "clients" ? "selected" : ""} data-testid="tab-clients" onClick={() => setActiveTab("clients")}><Users size={15} />Directory</button>
        <button role="tab" aria-selected={activeTab === "groups"} className={activeTab === "groups" ? "selected" : ""} data-testid="tab-client-groups" onClick={() => setActiveTab("groups")}><FileSpreadsheet size={15} />Groups & mailers <span>{groups.length}</span></button>
      </div>
      <div className="client-toolbar-actions">
        <input ref={importRef} type="file" accept=".xlsx,.xls" hidden onChange={importExcel} data-testid="input-import-workbook" />
        <button className="client-btn client-btn-quiet" data-testid="button-download-template" onClick={downloadTemplate} disabled={!branchId || importBusy}><FileSpreadsheet size={14} />Template</button>
        <button className="client-btn client-btn-quiet" data-testid="button-import-excel" onClick={() => importRef.current?.click()} disabled={!branchId || importBusy}><ArrowUpFromLine size={14} />{importBusy ? "Importing…" : "Import Excel"}</button>
        <button className="client-btn client-btn-quiet" data-testid="button-export-excel" onClick={() => void exportExcel()} disabled={!branchId || exportBusy}><ArrowDownToLine size={14} />{exportBusy ? "Exporting…" : "Export Excel"}</button>
      </div>
    </div>

    {activeTab === "clients" ? <>
      <div className="client-filter-panel">
        <div className="client-search">
          <Search size={16} /><input type="search" aria-label="Search clients" placeholder="Search name, mobile, email or member ID" value={search} onChange={(event) => setSearch(event.target.value)} data-testid="input-client-search" />
          {search && <button aria-label="Clear search" data-testid="button-clear-client-search" onClick={() => setSearch("")}><X size={14} /></button>}
        </div>
        <label className="client-archive-toggle"><input type="checkbox" checked={filters.archived} data-testid="toggle-include-archived" onChange={(event) => setFilters((current) => ({ ...current, archived: event.target.checked }))} />Show archived / deleted</label>
        <div className="client-segment-tabs" role="tablist" aria-label="Client segments">
          {segmentTabs.map((tab) => (
            <button key={tab.id} type="button" role="tab" id={`client-segment-tab-${tab.id}`}
              aria-selected={activeSegmentTab === tab.id} aria-controls="client-segment-panel"
              className={activeSegmentTab === tab.id ? "selected" : ""}
              data-testid={`tab-client-segment-${tab.id}`}
              onClick={() => {
                if (tab.id === "all") resetSegmentFilters();
                else setActiveSegmentTab(tab.id);
              }}>
              {tab.label}
              {activeSegmentFilters[tab.id] && <span aria-label="Filter active" />}
            </button>
          ))}
        </div>
        <div className="client-segment-panel" role="tabpanel" id="client-segment-panel" aria-labelledby={`client-segment-tab-${activeSegmentTab}`}>
          {activeSegmentTab === "all" && <p className="client-segment-all">Showing all current members. Choose a segment tab to narrow this directory.</p>}
          {activeSegmentTab === "validity" && <Field label="Membership validity"><select data-testid="filter-validity" value={filters.validity} onChange={(e) => setFilters((v) => ({ ...v, validity: e.target.value }))}><option value="all">Any validity</option><option value="valid">Valid</option><option value="invalid">Inactive / expired</option></select></Field>}
          {activeSegmentTab === "purchase" && <Field label="Purchase type"><select data-testid="filter-purchase-type" value={filters.purchase} onChange={(e) => setFilters((v) => ({ ...v, purchase: e.target.value }))}><option value="all">All records</option><option value="membership">Has membership</option><option value="profile">Sales profile</option></select></Field>}
          {activeSegmentTab === "service" && <Field label="Service category"><select data-testid="filter-service-category" value={filters.service} onChange={(e) => setFilters((v) => ({ ...v, service: e.target.value }))}><option value="all">All services</option>{serviceOptions.map((service) => <option key={service} value={service}>{service}</option>)}</select></Field>}
          {activeSegmentTab === "behavior" && <Field label="Behavior"><select data-testid="filter-behavior" value={filters.behavior} onChange={(e) => setFilters((v) => ({ ...v, behavior: e.target.value }))}><option value="all">All activity</option><option value="active">Active member</option><option value="lapsed">Lapsed member</option><option value="no-membership">No membership</option></select></Field>}
          {activeSegmentTab === "gender" && <Field label="Gender"><select data-testid="filter-gender" value={filters.gender} onChange={(e) => setFilters((v) => ({ ...v, gender: e.target.value }))}><option value="all">All genders</option>{Array.from(new Set(rows.map((r) => r.profile?.gender ?? "Unknown"))).map((gender) => <option key={gender} value={gender}>{gender}</option>)}</select></Field>}
          {activeSegmentTab === "age" && <Field label="Age group"><select data-testid="filter-age-group" value={filters.age} onChange={(e) => setFilters((v) => ({ ...v, age: e.target.value }))}><option value="all">All ages</option>{["Under 25", "25–35", "36–50", "51+", "Unknown"].map((age) => <option key={age} value={age}>{age}</option>)}</select></Field>}
          {activeSegmentTab === "multi" && <Field label="Club access"><select data-testid="filter-multi-club" value={filters.multi} onChange={(e) => setFilters((v) => ({ ...v, multi: e.target.value }))}><option value="all">Any club access</option><option value="yes">Multiple clubs</option><option value="no">Single club</option></select></Field>}
          {activeSegmentTab === "group" && <Field label="Custom group"><select data-testid="filter-client-group" value={filters.group} onChange={(e) => setFilters((v) => ({ ...v, group: e.target.value }))}><option value="all">All clients</option>{groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select></Field>}
          {hasSegmentFilters && <button type="button" className="client-segment-reset" data-testid="button-reset-segment-filters" onClick={resetSegmentFilters}>Reset segments</button>}
        </div>
      </div>

      {selected.length > 0 && <div className="client-bulk-bar" data-testid="panel-client-selection"><span><strong>{selected.length}</strong> selected</span><select aria-label="Choose group" value={targetGroup} onChange={(e) => setTargetGroup(e.target.value)} data-testid="select-target-group"><option value="">Choose group or mailer</option>{groups.map((group) => <option value={group.id} key={group.id}>{group.name}</option>)}</select><button className="client-btn client-btn-dark" onClick={() => void addSelected()} disabled={!targetGroup || addToGroup.isPending} data-testid="button-add-selected-to-group">Add to group</button><select aria-label="Communication channel" value={communicationChannel} onChange={(e) => setCommunicationChannel(e.target.value as typeof communicationChannel)} data-testid="select-communication-channel"><option value="email">Email</option><option value="sms">SMS</option><option value="whatsapp">WhatsApp</option></select><button className="client-btn client-btn-quiet" onClick={communicateSelected} data-testid="button-communicate-selected">Communicate</button><button className="client-btn client-btn-quiet" onClick={() => setSelected([])} data-testid="button-clear-selection">Clear</button></div>}

      <div className="client-table-wrap">
        {busy ? <div className="client-skeleton" role="status" data-testid="status-clients-loading"><div /><div /><div /><div /></div> : clientQuery.isError ? <div className="client-empty client-error"><AlertTriangle size={23} /><strong>Directory could not be loaded</strong><span>Check your connection and try again.</span><button className="client-btn client-btn-dark" data-testid="button-retry-clients" onClick={() => void clientQuery.refetch()}>Retry</button></div> : filtered.length === 0 ? <div className="client-empty" data-testid="status-clients-empty"><span className="client-empty-icon"><Search size={20} /></span><strong>{rows.length ? "No clients match these filters" : "No client records yet"}</strong><span>{rows.length ? "Adjust the search or filters to widen this view." : "Refresh YoActiv to bring branch members into the shared directory."}</span>{rows.length > 0 && <button className="client-btn client-btn-quiet" data-testid="button-reset-client-filters" onClick={() => { setSearch(""); setFilters({ ...EMPTY_FILTERS }); setActiveSegmentTab("all"); }}>Reset filters</button>}</div> : <table className="client-table">
          <thead><tr><th><input type="checkbox" aria-label="Select visible clients" checked={filtered.length > 0 && filtered.every((row) => selected.includes(row.clientKey))} onChange={toggleAll} data-testid="checkbox-select-all-clients" /></th><th>Client</th><th>Membership</th><th>Contact permissions</th><th>Profile</th><th>State</th><th className="client-actions-heading">Quick actions</th></tr></thead>
          <tbody>{filtered.map((row) => {
             const valid = membershipValid(row);
             const knownValidity = validityKnown(row);
            const membership = row.memberships[0];
            const consent = row.profile;
            return <tr key={row.clientKey} data-testid={`row-client-${row.clientKey}`} data-status={row.deleted ? "deleted" : row.archived ? "archived" : valid ? "active" : "inactive"}>
              <td><input type="checkbox" aria-label={`Select ${row.name}`} checked={selected.includes(row.clientKey)} onChange={() => toggleSelected(row.clientKey)} data-testid={`checkbox-client-${row.clientKey}`} /></td>
              <td><div className="client-identity">
                {row.photoUrl ? <img src={row.photoUrl} alt="" className="client-avatar" data-testid={`img-client-${row.clientKey}`} /> : <span className="client-avatar client-avatar-fallback" data-testid={`avatar-client-${row.clientKey}`}>{avatarLetters(row.name)}</span>}
                <div className="client-identity-copy"><strong data-testid={`text-client-name-${row.clientKey}`}>{row.name || "Unnamed client"}</strong><span>{row.mobile || "No mobile"}{row.email ? ` · ${row.email}` : ""}</span><small>{row.source === "sales_profile" ? "Sales profile" : `Member ${row.memberId ?? "—"}`} · Branch {row.branchId}</small></div>
              </div></td>
               <td><span className={`client-status ${valid ? "is-active" : knownValidity ? "is-inactive" : ""}`} data-testid={`status-membership-${row.clientKey}`}>{valid ? "Active" : knownValidity ? "Inactive" : "Unknown"}</span><div className="client-membership-copy"><strong>{membership?.planName ?? "No plan on file"}</strong><span>{membership?.serviceName || "Membership details unavailable"}</span><small>{membership?.expiryDate ? `Expires ${date(membership.expiryDate)}` : membership ? `Started ${date(membership.startDate)}` : "—"}</small></div></td>
              <td><div className="client-consents" data-testid={`status-consents-${row.clientKey}`}><Consent label="Email" value={consent?.emailConsent ?? null} /><Consent label="SMS" value={consent?.smsConsent ?? null} /><Consent label="WhatsApp" value={consent?.whatsappConsent ?? null} /></div>
                <div className="client-contact-links">
                  {row.email && <a aria-disabled={consent?.emailConsent !== true} tabIndex={consent?.emailConsent === true ? 0 : -1} href={consent?.emailConsent === true ? `mailto:${row.email}` : undefined} title={consent?.emailConsent === true ? "Email consent recorded" : consent?.emailConsent === false ? "Email consent denied" : "Email consent unknown"} data-testid={`link-email-${row.clientKey}`}><MessageCircle size={12} />Email</a>}
                   {row.mobile && <a aria-disabled={consent?.smsConsent !== true} tabIndex={consent?.smsConsent === true ? 0 : -1} href={consent?.smsConsent === true ? `sms:${dialablePhone(row) || row.mobile.replace(/\D/g, "")}` : undefined} title={consent?.smsConsent === true ? "SMS consent recorded" : "SMS contact unavailable without consent"} data-testid={`link-sms-${row.clientKey}`}><MessageCircle size={12} />SMS</a>}
                   {row.mobile && <a aria-disabled={consent?.whatsappConsent !== true || !dialablePhone(row)} tabIndex={consent?.whatsappConsent === true && !!dialablePhone(row) ? 0 : -1} href={consent?.whatsappConsent === true && dialablePhone(row) ? `https://wa.me/${dialablePhone(row)}` : undefined} target="_blank" rel="noreferrer" title={consent?.whatsappConsent === true ? dialablePhone(row) ? "WhatsApp consent recorded" : "Country code is required for WhatsApp" : "WhatsApp contact unavailable without consent"} data-testid={`link-whatsapp-${row.clientKey}`}><MessageCircle size={12} />WA</a>}
                </div>
              </td>
              <td><span className="client-profile-value">{consent?.gender ?? "—"}</span><span className="client-profile-meta">{consent?.age != null ? `${consent.age} years` : "Age unknown"}{consent?.clubId ? ` · Club ${consent.clubId}` : ""}</span></td>
              <td>{row.deleted ? <span className="client-state-tag is-deleted">Deleted</span> : row.archived ? <span className="client-state-tag is-archived">Archived</span> : <span className="client-state-tag">Current</span>}</td>
              <td><div className="client-row-actions">
                <button title="Billing details" aria-label={`Billing for ${row.name}`} data-testid={`button-billing-${row.clientKey}`} onClick={() => setAction({ kind: "billing", row })}><CreditCard size={14} /></button>
                <button title="Service card" aria-label={`Service card for ${row.name}`} data-testid={`button-service-card-${row.clientKey}`} onClick={() => setAction({ kind: "service", row })}><ClipboardCheck size={14} /></button>
                <button title="Attendance ID and check-in" aria-label={`Attendance ID for ${row.name}`} data-testid={`button-attendance-${row.clientKey}`} onClick={() => setAction({ kind: "attendance", row })}><UserRound size={14} /></button>
                <button title="Call log" aria-label={`Call log for ${row.name}`} data-testid={`button-call-log-${row.clientKey}`} onClick={() => void openCalls(row)}><Phone size={14} /></button>
                <button title="Client info" aria-label={`Info for ${row.name}`} data-testid={`button-info-${row.clientKey}`} onClick={() => setAction({ kind: "info", row })}><Info size={14} /></button>
                {appointmentsHref ? <a title="Appointments" aria-label={`Appointments for ${row.name}`} href={appointmentsHref} data-testid={`link-appointment-${row.clientKey}`}><CalendarDays size={14} /></a> : <button title="Appointments are not available in this staff portal" aria-label={`Appointments unavailable for ${row.name}`} disabled data-testid={`button-appointment-unavailable-${row.clientKey}`}><CalendarDays size={14} /></button>}
                <a title="Training" aria-label={`Training for ${row.name}`} href={trainingHref} data-testid={`link-training-${row.clientKey}`}><Dumbbell size={14} /></a>
                {row.archived || row.deleted ? <button title="Restore client" aria-label={`Restore ${row.name}`} data-testid={`button-restore-${row.clientKey}`} onClick={() => void performState(row, { archived: false, deleted: false })}><RefreshCw size={14} /></button> : <button title="Archive client" aria-label={`Archive ${row.name}`} data-testid={`button-archive-${row.clientKey}`} onClick={() => window.confirm(`Archive ${row.name}? The source record and membership history will remain intact.`) && void performState(row, { archived: true, deleted: false })}><Archive size={14} /></button>}
                {!row.deleted && <button className="client-action-delete" title="Delete from this working view" aria-label={`Delete ${row.name}`} data-testid={`button-delete-${row.clientKey}`} onClick={() => window.confirm(`Move ${row.name} to deleted records? This will not erase the source record or membership history.`) && void performState(row, { archived: false, deleted: true })}><Trash2 size={14} /></button>}
              </div></td>
            </tr>;
          })}</tbody>
        </table>}
      </div>
      <div className="client-table-foot"><span data-testid="text-visible-client-count">Showing {filtered.length} of {rows.length} records</span><span>Contact actions require recorded consent.</span></div>
    </> : <section className="client-groups-panel" data-testid="panel-client-groups">
      <div className="client-groups-head"><div><h3>Groups & mailer lists</h3><p>Save a branch-scoped audience, then add selected clients from the directory.</p></div><button className="client-btn client-btn-dark" data-testid="button-create-client-group" onClick={() => setNewGroupOpen(true)}><Plus size={15} />New group</button></div>
      {groupQuery.isLoading ? <div className="client-skeleton"><div /><div /><div /></div> : groupQuery.isError ? <div className="client-empty"><AlertTriangle size={21} /><strong>Groups could not be loaded</strong><button className="client-btn client-btn-quiet" onClick={() => void groupQuery.refetch()} data-testid="button-retry-groups">Retry</button></div> : groups.length ? <div className="client-group-list">{groups.map((group) => <article className="client-group-row" key={group.id} data-testid={`row-client-group-${group.id}`}><span className="client-group-icon">{group.kind === "mailer" ? <MessageCircle size={17} /> : <Users size={17} />}</span><div><strong>{group.name}</strong><span>{group.kind === "mailer" ? "Mailer list" : "Custom group"} · Created {date(group.createdAt)}</span></div><span className="client-group-count" data-testid={`text-group-member-count-${group.id}`}>{group.memberCount}<small>clients</small></span><button className="client-btn client-btn-quiet" data-testid={`button-add-to-group-${group.id}`} onClick={() => { setTargetGroup(String(group.id)); setActiveTab("clients"); }}>Select members <ArrowDownToLine size={13} /></button></article>)}</div> : <div className="client-empty"><span className="client-empty-icon"><Users size={20} /></span><strong>No groups in this branch</strong><span>Create a custom group or a mailer list, then add clients from the directory.</span></div>}
    </section>}

    {newGroupOpen && <Modal title="Create a group" onClose={() => setNewGroupOpen(false)}><p className="client-modal-intro">Groups are saved to this branch and shared with teammates who have access.</p><Field label="Name"><input autoFocus value={newGroupName} onChange={(e) => setNewGroupName(e.target.value)} maxLength={100} placeholder="For example, March renewals" data-testid="input-client-group-name" /></Field><Field label="List type"><select value={newGroupKind} onChange={(e) => setNewGroupKind(e.target.value as "custom" | "mailer")} data-testid="select-client-group-kind"><option value="custom">Custom group</option><option value="mailer">Mailer list</option></select></Field><div className="client-modal-actions"><button className="client-btn client-btn-quiet" onClick={() => setNewGroupOpen(false)} data-testid="button-cancel-create-group">Cancel</button><button className="client-btn client-btn-dark" onClick={() => void saveGroup()} disabled={!newGroupName.trim() || createGroup.isPending} data-testid="button-save-client-group">{createGroup.isPending ? "Saving…" : "Create group"}</button></div></Modal>}

    {action && action.kind !== "calls" && <Modal title={action.kind === "billing" ? "Billing & membership history" : action.kind === "service" ? "Service card" : action.kind === "attendance" ? "Attendance identifiers" : "Client information"} onClose={() => setAction(null)} wide>
      <div className="client-detail-heading"><span className="client-avatar client-avatar-fallback">{avatarLetters(action.row.name)}</span><div><strong>{action.row.name}</strong><span>{action.row.mobile || "No mobile"} · {action.row.email || "No email"}</span></div><span className={`client-status ${membershipValid(action.row) ? "is-active" : "is-inactive"}`}>{membershipValid(action.row) ? "Active" : "Inactive"}</span></div>
      {action.kind === "billing" && <div className="client-detail-list">{action.row.memberships.length ? action.row.memberships.map((item, index) => <article key={`${item.billId}-${index}`} className="client-detail-card"><div><strong>{item.planName}</strong><span>{item.serviceName || "Service not specified"} · {item.branchName}</span></div><span className={`client-status ${item.status === "active" ? "is-active" : "is-inactive"}`}>{item.status}</span><dl><div><dt>Started</dt><dd>{date(item.startDate)}</dd></div><div><dt>Expires</dt><dd>{date(item.expiryDate)}</dd></div><div><dt>Amount</dt><dd>{item.amountInr == null ? "—" : `₹${item.amountInr.toLocaleString("en-IN")}`}</dd></div><div><dt>Sessions</dt><dd>{item.sessionsTotal == null ? "—" : `${item.sessionsUsed ?? 0} / ${item.sessionsTotal}`}</dd></div><div><dt>Bill ID</dt><dd>{item.billId || "—"}</dd></div><div><dt>Invoice date</dt><dd>{date(item.invoiceDate)}</dd></div></dl></article>) : <div className="client-empty"><CreditCard size={21} /><strong>No billing history in this directory record</strong></div>}</div>}
      {action.kind === "service" && <div className="client-detail-list">{action.row.profile?.serviceCard ? <article className="client-service-card"><span>SERVICE CARD</span><h3>{action.row.profile.serviceCard.packageName}</h3><p>{action.row.profile.serviceCard.serviceName}</p><dl><div><dt>Package ID</dt><dd>{action.row.profile.serviceCard.packageId}</dd></div><div><dt>Duration</dt><dd>{action.row.profile.serviceCard.duration}</dd></div><div><dt>Start date</dt><dd>{date(action.row.profile.serviceCard.startDate)}</dd></div><div><dt>Amount</dt><dd>₹{action.row.profile.serviceCard.amountInr.toLocaleString("en-IN")}</dd></div></dl></article> : <div className="client-empty"><ClipboardCheck size={21} /><strong>No service card on file</strong><span>This record does not include a Sales service card.</span></div>}</div>}
      {action.kind === "attendance" && <div className="client-id-grid"><div><span>Attendance ID</span><strong data-testid="text-client-attendance-id">{action.row.profile?.attendanceId || "Not recorded"}</strong></div><div><span>RFID card</span><strong>{action.row.profile?.rfIdCard || "Not recorded"}</strong></div><div><span>Club ID</span><strong>{action.row.profile?.clubId || "Not recorded"}</strong></div><p>Check-in is not performed here; use the branch attendance workflow.</p></div>}
      {action.kind === "info" && <div className="client-info-grid">{[["Client key", action.row.clientKey], ["Source", action.row.source === "sales_profile" ? "Sales profile" : "Member directory"], ["Branch", String(action.row.branchId)], ["Gender", action.row.profile?.gender || "Not recorded"], ["Age", action.row.profile?.age != null ? `${action.row.profile.age} years` : "Not recorded"], ["Date of birth", date(action.row.profile?.dateOfBirth)], ["State", action.row.deleted ? "Deleted" : action.row.archived ? "Archived" : "Current"]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>}
    </Modal>}

    {action?.kind === "calls" && <Modal title={`Call log · ${action.row.name}`} onClose={() => setAction(null)} wide>
      <div className="client-call-layout"><section className="client-call-form"><p className="client-modal-intro">Record the outcome of a real conversation. Notes are visible to this branch team.</p><Field label="Outcome"><select value={callOutcome} onChange={(e) => setCallOutcome(e.target.value as typeof callOutcome)} data-testid="select-call-outcome"><option value="connected">Connected</option><option value="no_answer">No answer</option><option value="callback">Callback requested</option><option value="voicemail">Voicemail</option><option value="other">Other</option></select></Field><Field label="Call note"><textarea value={callNote} onChange={(e) => setCallNote(e.target.value)} maxLength={2000} rows={4} placeholder="Add a concise note…" data-testid="input-call-note" /></Field><button className="client-btn client-btn-dark" onClick={() => void submitCall()} disabled={createCall.isPending} data-testid="button-save-call-log">{createCall.isPending ? "Saving…" : "Save call note"}</button></section><section className="client-call-history"><h3>Recent calls <span>{callLogs.length}</span></h3>{callQuery.isLoading ? <div className="client-skeleton"><div /><div /><div /></div> : callQuery.isError ? <div className="client-empty client-empty-small"><AlertTriangle size={18} /><strong>Call history unavailable</strong><button className="client-btn client-btn-quiet" onClick={() => void callQuery.refetch()} data-testid="button-retry-call-logs">Retry</button></div> : callLogs.length ? callLogs.map((log) => <article key={log.id} data-testid={`row-call-log-${log.id}`}><span className="client-call-outcome">{log.outcome.replaceAll("_", " ")}</span><p>{log.note || "No note added."}</p><small>{log.staffName} · {new Date(log.createdAt).toLocaleString()}</small></article>) : <div className="client-empty client-empty-small"><Phone size={18} /><strong>No call entries</strong><span>Saved call notes will appear here.</span></div>}</section></div>
    </Modal>}
  </div>;
}

function Consent({ label, value }: { label: string; value: boolean | null }) {
  return <span className={`client-consent ${value === true ? "yes" : value === false ? "no" : "unknown"}`} title={`${label} consent ${value === true ? "recorded" : value === false ? "denied" : "unknown"}`} data-testid={`consent-${label.toLowerCase()}`}>{label} {value === true ? "Yes" : value === false ? "No" : "—"}</span>;
}
