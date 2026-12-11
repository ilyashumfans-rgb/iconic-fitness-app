import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import {
  getGetEnquiryCallTasksQueryKey,
  useCreateEnquiryCallTask,
  useGetEnquiryCallTasks,
} from "@workspace/api-client-react";
import type { EnquiryCallTask } from "@workspace/api-client-react";
import { PartnerLayout } from "@/components/partner/PartnerLayout";
import { AddEnquirySheet } from "@/components/partner/enquiries/AddEnquirySheet";
import { enquiryDayKey, fmtDayKey, fmtIstDateTime, istLocalToIso } from "@/components/partner/enquiries/ist";
import { EnquiryRegisterHeader, EnquirySummaryPanels, exportEnquiryRows } from "@/components/enquiries/EnquiryRegisterChrome";
import { ImportEnquiriesDialog } from "@/components/enquiries/ImportEnquiriesDialog";
import { AppointmentDialog, CallLogDialog, MessageDialog } from "@/components/enquiries/EnquiryActionDialogs";
import { SalesAddMemberSheet, staffAddMemberApi } from "@/components/staff/SalesAddMemberSheet";
import { addMemberApi as partnerAddMemberApi } from "@/pages/partner/Members";
import { partnerApi } from "@/lib/partnerApi";
import { staffApi } from "@/lib/staffApi";
import { PermissionGate, StaffLayout } from "@/components/staff/StaffLayout";
import {
  DATE_RANGE_LABELS,
  type DateRange,
  clampPage,
  kolkataDayKey,
  shiftDayKey,
  pageCount,
} from "@/lib/enquiryFilters";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CheckCircle2,
  Inbox,
  Plus,
  X,
  Mail,
  Phone,
  RotateCcw,
  Search,
  Download,
  Pencil,
  Trash2,
  Upload,
  Archive,
  MessageCircle,
} from "lucide-react";

type PartnerLead = Awaited<ReturnType<typeof partnerApi.leads.list>>[number] & { assignedStaffId?: number | null };
type PartnerLeadOptions = Awaited<ReturnType<typeof partnerApi.leads.options>>;

const STATUS_OPTIONS = ["new", "contacted", "qualified", "converted", "lost"] as const;
const OPEN = new Set(["new", "contacted", "qualified"]);
const FOLLOW_UP_TYPES = ["Follow-up Call", "Trial Appointment", "Appointment"] as const;
const isTrialTask = (task: EnquiryCallTask) => /trial/i.test(task.callType);
const isOtherAppointment = (task: EnquiryCallTask) => !isTrialTask(task) && /appointment/i.test(task.callType);

function lastCallStatus(tasks: EnquiryCallTask[] | undefined): string {
  if (!tasks || tasks.length === 0) return "";
  const calls = tasks.filter((task) => !isTrialTask(task) && !isOtherAppointment(task));
  const attempted = calls.filter((task) => task.status === "attempted")
    .sort((a, b) => (b.attemptedAt ?? b.scheduledAt).localeCompare(a.attemptedAt ?? a.scheduledAt))[0];
  if (attempted) return (attempted.outcome || "attempted").replaceAll("_", " ");
  const latest = calls[calls.length - 1];
  return latest ? latest.displayStatus.replaceAll("_", " ") : "";
}

function paymentLinkFor(gymName: string): string {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return /electronic\s*city/i.test(gymName) ? `${origin}/beamember` : `${origin}/memberships`;
}

function whatsappNumber(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 10 ? `91${digits}` : digits;
}
const API_CAP = 5000;
const PAGE_SIZE = 25;
const COLS = 20;

const STATUS_STYLES: Record<string, string> = {
  new: "bg-lime-100 text-lime-800 border-lime-300",
  contacted: "bg-amber-50 text-amber-800 border-amber-300",
  qualified: "bg-orange-100 text-orange-800 border-orange-300",
  converted: "bg-emerald-100 text-emerald-800 border-emerald-300",
  lost: "bg-slate-100 text-slate-600 border-slate-300",
};

const NA = <span className="text-slate-400 italic">Not available</span>;

function fmtDate(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" }).replace(/\//g, "-");
}

function inRange(key: string | null, range: DateRange, now: Date): boolean {
  if (range === "all") return true;
  const today = kolkataDayKey(now);
  if (!key || !today || key > today) return false;
  if (range === "today") return key === today;
  return key >= shiftDayKey(today, range === "last7" ? -6 : -29);
}

function Meta({ label, value, id }: { label: string; value: React.ReactNode; id: string }) {
  return (
    <div>
      <div className="text-[11px] font-semibold text-slate-500">{label}</div>
      <div className="text-[13px] text-slate-800" data-testid={`text-meta-${id}`}>{value || "—"}</div>
    </div>
  );
}

const TRIAL_LABEL: Record<string, string> = { none: "No trial", appointment: "Trial appointment (request)", class: "Trial class (request)", session: "Trial session (request)" };

const employeeEnquiries = {
  ...staffApi.leads,
  setStatus: (id: number, status: string) => staffApi.leads.update(id, { status }),
  setAssignee: (id: number, assignee: string) =>
    staffApi.leads.update(id, { assignedStaffId: Number(assignee.slice(6)) }),
};

export function StaffBranchLeads() {
  return <PermissionGate perm="enquiry.manage"><PartnerLeads portal="staff" /></PermissionGate>;
}

export default function PartnerLeads({ newOnly = false, portal = "partner" }: { newOnly?: boolean; portal?: "partner" | "staff" }) {
  const api = portal === "staff" ? employeeEnquiries : partnerApi.leads;
  const PageLayout = portal === "staff" ? StaffLayout : PartnerLayout;
  const [location, navigate] = useLocation();
  const search = useSearch();
  const [rows, setRows] = useState<PartnerLead[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [assigneeOptions, setAssigneeOptions] = useState<PartnerLeadOptions["staff"]>([]);
  const [assigneeOptionsErr, setAssigneeOptionsErr] = useState<string | null>(null);
  const [rowErr, setRowErr] = useState<Record<number, string>>({});
  const [pending, setPending] = useState<Set<number>>(new Set());
  const [followUpAt, setFollowUpAt] = useState("");
  const [followUpType, setFollowUpType] = useState("Follow-up Call");
  const [followUpAssignee, setFollowUpAssignee] = useState("");
  const [followUpNotes, setFollowUpNotes] = useState("");
  const [followUpError, setFollowUpError] = useState("");
  const queryClient = useQueryClient();
  const callTasksQuery = useGetEnquiryCallTasks(portal);
  const createCallTask = useCreateEnquiryCallTask();

  const [rangeDraft, setRangeDraft] = useState<DateRange>("all");
  const [range, setRange] = useState<DateRange>("all");
  const [q, setQ] = useState("");
  const [branch, setBranch] = useState("all");
  const [status, setStatus] = useState(newOnly ? "new" : "all");
  const [lostOnly, setLostOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [pageDraft, setPageDraft] = useState("1");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [savedId, setSavedId] = useState<number | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [branchOptions, setBranchOptions] = useState<{ id: number; name: string }[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);
  const [invoiceLead, setInvoiceLead] = useState<PartnerLead | null>(null);
  const [dialog, setDialog] = useState<
    | { type: "call" | "trial" | "other"; lead: PartnerLead }
    | { type: "message"; lead: PartnerLead; template: string }
    | null
  >(null);

  useEffect(() => {
    setStatus(newOnly ? "new" : "all");
    setLostOnly(false);
  }, [newOnly]);

  // Consume ?new=1 once, then strip it from the URL.
  useEffect(() => {
    if (portal === "partner" && new URLSearchParams(search).get("new") === "1") {
      setAddOpen(true);
      navigate(location, { replace: true });
    }
  }, [search, location, navigate, portal]);

  const load = useCallback(() => {
    setLoading(true);
    setLoadErr(null);
    api
      .list()
      .then((r) => setRows(r))
      .catch((e) => setLoadErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [api]);

  useEffect(load, [load]);
  useEffect(() => {
    window.addEventListener("staff-enquiry-saved", load);
    return () => window.removeEventListener("staff-enquiry-saved", load);
  }, [load]);
  useEffect(() => {
    const leadId = Number(new URLSearchParams(search).get("leadId"));
    if (Number.isSafeInteger(leadId) && leadId > 0) {
      if (new URLSearchParams(search).get("saved") === "1") setSavedId(leadId);
      setExpanded(leadId);
      setRange("all"); setRangeDraft("all"); setStatus("all"); setQ(""); setLostOnly(false);
      const index = rows.findIndex((row) => row.id === leadId);
      if (index >= 0) setPage(Math.floor(index / PAGE_SIZE) + 1);
    }
  }, [search, rows]);

  useEffect(() => {
    api
      .options()
      .then((options) => {
        setAssigneeOptions(options.staff);
        setBranchOptions(options.branches);
      })
      .catch((error) =>
        setAssigneeOptionsErr(error instanceof Error ? error.message : String(error)),
      );
  }, [api]);

  const onSaved = (id: number) => {
    setRangeDraft("all"); setRange("all"); setQ(""); setBranch("all"); setStatus("all"); setLostOnly(false); setPage(1);
    setSavedId(id);
    setExpanded(id);
    void queryClient.invalidateQueries({ queryKey: getGetEnquiryCallTasksQueryKey(portal) });
    load();
  };

  const openExisting = (id: number) => {
    setAddOpen(false);
    setRangeDraft("all");
    setRange("all");
    setQ("");
    setBranch("all");
    setStatus("all");
    setLostOnly(false);
    setPage(1);
    setExpanded(id);
    setLoadErr(null);
    api.list()
      .then((nextRows) => {
        setRows(nextRows);
        const index = nextRows.findIndex((row) => row.id === id);
        if (index < 0) {
          setLoadErr("That enquiry is no longer available in your branch list.");
          setExpanded(null);
          return;
        }
        const targetPage = Math.floor(index / PAGE_SIZE) + 1;
        setPage(targetPage);
        setPageDraft(String(targetPage));
      })
      .catch((e) => setLoadErr(e instanceof Error ? e.message : String(e)));
  };

  const changeStatus = (id: number, next: string) => {
    if (pending.has(id)) return;
    setPending((p) => new Set(p).add(id));
    setRowErr(({ [id]: _drop, ...rest }) => rest);
    api
      .setStatus(id, next)
      .then((res) => {
        if (res.id !== id || !STATUS_OPTIONS.includes(res.status as (typeof STATUS_OPTIONS)[number])) {
          throw new Error("The server did not confirm the enquiry update. Refresh to check its status.");
        }
        // Apply only the server-confirmed status to this one row.
        setRows((rs) => rs.map((r) => (r.id === id ? { ...r, status: res.status } : r)));
      })
      .catch((e) => setRowErr((m) => ({ ...m, [id]: e instanceof Error ? e.message : String(e) })))
      .finally(() =>
        setPending((p) => {
          const n = new Set(p);
          n.delete(id);
          return n;
        }),
      );
  };

  const assigneeValue = (row: PartnerLead) => {
    if (portal === "staff" && row.assignedStaffId) return `staff:${row.assignedStaffId}`;
    const saved = row.partnerEnquiry?.assignee;
    if (saved && assigneeOptions.some((option) => option.value === saved)) return saved;
    const name = row.assignedTo.trim().toLocaleLowerCase();
    return assigneeOptions.find(
      (option) => option.name.trim().toLocaleLowerCase() === name,
    )?.value ?? "";
  };

  const tasksByLead = useMemo(() => {
    const grouped = new Map<number, EnquiryCallTask[]>();
    for (const task of callTasksQuery.data?.rows ?? []) {
      const tasks = grouped.get(task.leadId) ?? [];
      tasks.push(task);
      grouped.set(task.leadId, tasks);
    }
    for (const tasks of grouped.values()) {
      tasks.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
    }
    return grouped;
  }, [callTasksQuery.data?.rows]);

  const toggleDetails = (row: PartnerLead, open: boolean) => {
    setExpanded(open ? null : row.id);
    if (!open) {
      const currentAssignee = assigneeValue(row);
      setFollowUpAt("");
      setFollowUpType("Follow-up Call");
      setFollowUpAssignee(currentAssignee);
      setFollowUpNotes("");
      setFollowUpError("");
    }
  };

  const applyLeadStatus = (leadId: number, next: string) => {
    const row = rows.find((r) => r.id === leadId);
    if (row && row.status !== next) changeStatus(leadId, next);
  };

  const archiveLead = (row: PartnerLead) => {
    if (!window.confirm(`Archive enquiry #${row.id}${row.name ? ` (${row.name})` : ""}? It moves to Enquiry Archive as Lost.`)) return;
    changeStatus(row.id, "lost");
  };

  const scheduleFollowUp = (event: React.FormEvent, row: PartnerLead) => {
    event.preventDefault();
    const scheduledAt = istLocalToIso(followUpAt);
    const assignee = assigneeOptions.find((option) => option.value === followUpAssignee);
    if (!scheduledAt) {
      setFollowUpError("Choose a valid follow-up date and time.");
      return;
    }
    if (!assignee) {
      setFollowUpError("Choose a staff member for this follow-up.");
      return;
    }
    if (followUpType !== "Follow-up Call" && !followUpNotes.trim()) {
      setFollowUpError("Add the appointment purpose or instructions.");
      return;
    }
    setFollowUpError("");
    createCallTask.mutate(
      {
        portal,
        data: {
          leadId: row.id,
          scheduledAt,
          callType: followUpType,
          assignedTo: assignee.name,
          notes: followUpNotes.trim(),
        },
      },
      {
        onSuccess: () => {
          setFollowUpAt("");
          setFollowUpNotes("");
          setFollowUpError("");
          void queryClient.invalidateQueries({
            queryKey: getGetEnquiryCallTasksQueryKey(portal),
          });
        },
        onError: (error) =>
          setFollowUpError(error instanceof Error ? error.message : "Could not save the follow-up."),
      },
    );
  };

  const changeAssignee = (id: number, assignee: string) => {
    if (!assignee || pending.has(id)) return;
    setPending((current) => new Set(current).add(id));
    setRowErr(({ [id]: _drop, ...rest }) => rest);
    api
      .setAssignee(id, assignee)
      .then((updated) => {
        if (updated.id !== id || !updated.assignedTo) {
          throw new Error("The server did not confirm the new owner. Refresh to check the enquiry.");
        }
        setRows((current) =>
          current.map((row) => (row.id === id ? { ...row, ...updated } : row)),
        );
      })
      .catch((error) =>
        setRowErr((current) => ({
          ...current,
          [id]: error instanceof Error ? error.message : String(error),
        })),
      )
      .finally(() =>
        setPending((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        }),
      );
  };

  const branches = useMemo(() => {
    const m = new Map<number, string>();
    for (const r of rows) if (r.gymId != null) m.set(r.gymId, r.gymName || `Branch ${r.gymId}`);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows]);

  // Base scope: date + branch + search. Summary reflects this scope.
  const scoped = useMemo(() => {
    const ql = q.toLowerCase().trim();
    const now = new Date();
    return rows.filter((r) => {
      if (!inRange(enquiryDayKey(r), range, now)) return false;
      if (branch !== "all" && String(r.gymId) !== branch) return false;
      if (newOnly && r.status !== "new") return false;
      if (!ql) return true;
      return [r.name, r.phone, r.email, r.city, r.partnerEnquiry?.locality, String(r.id)].some((v) => (v ?? "").toLowerCase().includes(ql));
    });
  }, [rows, q, branch, range, newOnly]);

  const summary = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of scoped) c[r.status] = (c[r.status] ?? 0) + 1;
    return {
      total: scoped.length,
      open: scoped.filter((r) => OPEN.has(r.status)).length,
      converted: c.converted ?? 0,
      lost: c.lost ?? 0,
      new: c.new ?? 0,
      contacted: c.contacted ?? 0,
      qualified: c.qualified ?? 0,
    };
  }, [scoped]);

  const trialSummary = useMemo(() => {
    const scopedIds = new Set(scoped.map((r) => r.id));
    const statusById = new Map(scoped.map((r) => [r.id, r.status]));
    const trialLeads = new Set<number>();
    let scheduled = 0;
    let completed = 0;
    for (const task of callTasksQuery.data?.rows ?? []) {
      if (!scopedIds.has(task.leadId) || !isTrialTask(task)) continue;
      trialLeads.add(task.leadId);
      if (task.status === "scheduled") scheduled += 1;
      else if (task.status === "attempted") completed += 1;
    }
    let converted = 0;
    for (const id of trialLeads) if (statusById.get(id) === "converted") converted += 1;
    return { scheduled, completed, converted };
  }, [scoped, callTasksQuery.data?.rows]);

  const visible = useMemo(
    () =>
      scoped.filter((r) => {
        if (lostOnly) return r.status === "lost";
        return status === "all" || r.status === status;
      }),
    [scoped, status, lostOnly],
  );

  const totalPages = pageCount(visible.length, PAGE_SIZE);
  const curPage = clampPage(page, visible.length, PAGE_SIZE);
  const pageRows = visible.slice((curPage - 1) * PAGE_SIZE, curPage * PAGE_SIZE);

  useEffect(() => {
    setPage(1);
    setSelected(new Set());
  }, [q, branch, status, lostOnly, range]);
  useEffect(() => {
    setPageDraft(String(curPage));
  }, [curPage]);

  const goPage = (p: number) => setPage(clampPage(p, visible.length, PAGE_SIZE));
  const capped = rows.length >= API_CAP;
  const ready = !loading && !loadErr;
  const v = (n: number) => (ready ? n : null);
  const exportVisible = () =>
    exportEnquiryRows(selected.size > 0 ? visible.filter((r) => selected.has(r.id)) : visible, "iconic-fitness-enquiries.xlsx");
  const selectedRows = visible.filter((r) => selected.has(r.id));
  const pageAllSelected = pageRows.length > 0 && pageRows.every((r) => selected.has(r.id));
  const toggleSelected = (id: number) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  const togglePage = () =>
    setSelected((current) => {
      const next = new Set(current);
      for (const r of pageRows) {
        if (pageAllSelected) next.delete(r.id); else next.add(r.id);
      }
      return next;
    });

  const runBulkAction = async (nextStatus: string) => {
    if (!nextStatus || selectedRows.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    setBulkMessage(null);
    let done = 0;
    const failed: number[] = [];
    for (const row of selectedRows) {
      if (row.status === nextStatus) { done += 1; continue; }
      try {
        const res = await api.setStatus(row.id, nextStatus);
        if (res.id !== row.id) throw new Error("Not confirmed");
        setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, status: res.status } : r)));
        done += 1;
      } catch {
        failed.push(row.id);
      }
    }
    setBulkBusy(false);
    setBulkMessage(failed.length
      ? `${done} updated. Could not update: ${failed.map((id) => `#${id}`).join(", ")}.`
      : `${done} enquir${done === 1 ? "y" : "ies"} moved to ${nextStatus === "lost" ? "Archive (Lost)" : nextStatus}.`);
    setSelected(new Set());
  };

  const runCommunicate = async (channel: string) => {
    if (!channel || selectedRows.length === 0) return;
    setBulkMessage(null);
    if (channel === "email") {
      const emails = [...new Set(selectedRows.map((r) => r.email.trim()).filter(Boolean))];
      if (emails.length === 0) { setBulkMessage("None of the selected enquiries has an email address."); return; }
      window.location.href = `mailto:?bcc=${encodeURIComponent(emails.join(","))}`;
      return;
    }
    if (channel === "whatsapp") {
      const first = selectedRows.find((r) => r.phone);
      if (!first) { setBulkMessage("None of the selected enquiries has a phone number."); return; }
      window.open(`https://wa.me/${whatsappNumber(first.phone)}`, "_blank", "noopener");
      if (selectedRows.length > 1) setBulkMessage("WhatsApp opens one chat at a time; opened the first selected enquiry.");
      return;
    }
    if (channel === "copy") {
      const phones = [...new Set(selectedRows.map((r) => r.phone.trim()).filter(Boolean))];
      try {
        await navigator.clipboard.writeText(phones.join("\n"));
        setBulkMessage(`Copied ${phones.length} phone number${phones.length === 1 ? "" : "s"}.`);
      } catch {
        setBulkMessage("Could not copy to the clipboard.");
      }
    }
  };

  const sel = "h-8 px-2 rounded border border-slate-300 bg-white text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-400";
  const btnOrange = "h-8 px-3 rounded bg-orange-700 hover:bg-orange-800 text-white text-sm font-semibold disabled:opacity-50";
  const plusBtn = "p-0.5 rounded text-orange-600 hover:bg-orange-100 disabled:opacity-30 disabled:hover:bg-transparent";
  const arrow = "p-1 rounded text-slate-500 hover:text-orange-600 disabled:opacity-30 disabled:hover:text-slate-500";

  return (
    <PageLayout title={newOnly ? "New Enquiry" : "Enquiries"}>
      <div className="space-y-3 bg-slate-100 -m-1 p-1 rounded-lg">
        {newOnly && (
          <div className="border border-orange-200 bg-orange-50 px-3 py-2 text-sm text-orange-900">
            Call each new enquiry from its phone number, then assign it to a Sales rep in the Staff column.
          </div>
        )}
        <EnquiryRegisterHeader
          rangeDraft={rangeDraft}
          onRangeDraftChange={setRangeDraft}
          onApplyRange={() => setRange(rangeDraft)}
          rangeApplied={range !== rangeDraft}
          actions={<>
            <button data-testid="button-import-enquiries" onClick={() => setImportOpen(true)} className="h-8 px-3 rounded border border-slate-300 bg-white text-sm font-medium text-slate-800 hover:border-orange-400">
              <Upload className="mr-1 inline h-3.5 w-3.5" />Import Enquiry
            </button>
            <button
            data-testid="button-toggle-lost"
            onClick={() => setLostOnly((x) => !x)}
            aria-pressed={lostOnly}
            className={`h-8 px-3 rounded border text-sm font-medium ${lostOnly ? "bg-orange-50 border-orange-400 text-orange-700" : "bg-white border-slate-300 text-slate-800 hover:border-orange-400"}`}
            >
              <Archive className="mr-1 inline h-3.5 w-3.5" />{lostOnly ? "Show all enquiries" : "Enquiry Archive"}
            </button>
            <button data-testid="button-add-enquiry" onClick={() => setAddOpen(true)} className={`${btnOrange} inline-flex items-center gap-1`}>
              <Plus className="h-3.5 w-3.5" /> Add Enquiry
            </button>
          </>}
        />
        {savedId != null && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm px-3 py-2 flex items-center gap-2" role="status" data-testid="status-enquiry-saved">
            <CheckCircle2 className="h-4 w-4" />
            <span className="flex-1">Enquiry #{savedId} saved. {portal === "staff" ? "Only enquiries assigned to you appear in this list." : "Filters were reset so it is visible below."}</span>
            <button aria-label="Dismiss" data-testid="button-dismiss-saved" onClick={() => setSavedId(null)} className="text-emerald-700 hover:text-emerald-900"><X className="h-4 w-4" /></button>
        </div>
        )}

        <div className="bg-white p-3">
          {loadErr ? (
            <div className="flex items-center gap-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3" data-testid="status-load-error">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span className="flex-1">Could not load enquiries: {loadErr}. Summary unavailable.</span>
              <button data-testid="button-retry" onClick={load} className={`${btnOrange} inline-flex items-center gap-1`}>
                <RotateCcw className="h-3.5 w-3.5" /> Retry
              </button>
            </div>
          ) : (
            <>
              <EnquirySummaryPanels
                total={v(summary.total)}
                open={v(summary.open)}
                converted={v(summary.converted)}
                lost={v(summary.lost)}
                fresh={v(summary.new)}
                contacted={v(summary.contacted)}
                qualified={v(summary.qualified)}
                trialMessage="Not tracked for enquiries"
                openLabels={["Enquiry", "Contacted", "Sales Stage"]}
                trial={{ scheduled: v(trialSummary.scheduled), completed: v(trialSummary.completed), converted: v(trialSummary.converted) }}
              />
              <p className="mt-2 text-[11px] text-slate-500">
                Counts reflect the applied date ({DATE_RANGE_LABELS[range]}, IST), branch and search.
                {capped && ` Based on the latest ${API_CAP.toLocaleString()} enquiries loaded — not a live full total.`}
              </p>
            </>
          )}
        </div>

        <div className="bg-white px-3 py-3 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input aria-label="Search enquiries" data-testid="input-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, phone, email, city or ID" className={`${sel} w-full pl-8`} />
          </div>
          {branches.length > 1 && (
            <select aria-label="Enquiry branch" data-testid="select-branch" value={branch} onChange={(e) => setBranch(e.target.value)} className={sel}>
              <option value="all">All branches</option>
              {branches.map(([id, name]) => <option key={id} value={String(id)}>{name}</option>)}
            </select>
          )}
          {!newOnly && (
            <label className="text-sm text-slate-700 flex items-center gap-2">
              Stage
              <select data-testid="select-status-filter" value={lostOnly ? "lost" : status} disabled={lostOnly} onChange={(e) => setStatus(e.target.value)} className={`${sel} capitalize disabled:opacity-60`}>
                <option value="all">All stages</option>
                {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          )}
        </div>

        <div className="bg-white px-3 py-3 flex flex-wrap items-center gap-3" data-testid="enquiry-bulk-bar">
          <span className="text-xs text-slate-600" data-testid="text-selected-count">{selected.size} selected</span>
          <label className="text-sm text-slate-700 flex items-center gap-2">
            Action
            <select data-testid="select-bulk-action" value="" disabled={bulkBusy || selected.size === 0} onChange={(e) => void runBulkAction(e.target.value)} className={`${sel} disabled:opacity-50`}>
              <option value="">Select</option>
              <option value="contacted">Move to Contacted</option>
              <option value="qualified">Move to Sales Stage (Qualified)</option>
              <option value="converted">Mark Converted</option>
              <option value="new">Reopen as Enquiry</option>
              <option value="lost">Archive (Lost)</option>
            </select>
          </label>
          <label className="text-sm text-slate-700 flex items-center gap-2">
            Communicate
            <select data-testid="select-communicate" value="" disabled={selected.size === 0} onChange={(e) => void runCommunicate(e.target.value)} className={`${sel} disabled:opacity-50`}>
              <option value="">Select</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="email">Email</option>
              <option value="copy">Copy phone numbers</option>
            </select>
          </label>
          {bulkBusy && <span className="text-xs text-slate-500">Updating…</span>}
          {bulkMessage && <span className="text-xs text-slate-700" role="status" data-testid="text-bulk-message">{bulkMessage}</span>}
          <button data-testid="button-export-enquiries" onClick={exportVisible} disabled={!ready || visible.length === 0} className="ml-auto h-8 px-3 rounded border border-slate-300 bg-white text-sm font-medium text-slate-800 hover:border-orange-400 disabled:opacity-50">
            <Download className="mr-1 inline h-3.5 w-3.5" />Export Enquiries
          </button>
        </div>

        <div className="bg-white">
          <div className="flex flex-wrap items-center gap-3 px-3 py-2 border-b border-slate-200">
            <div className="flex items-center gap-1 mx-auto sm:mx-0 sm:flex-1 sm:justify-center">
              <button aria-label="First page" data-testid="button-page-first" className={arrow} disabled={curPage <= 1} onClick={() => goPage(1)}><ChevronsLeft className="h-4 w-4" /></button>
              <button aria-label="Previous page" data-testid="button-page-prev" className={arrow} disabled={curPage <= 1} onClick={() => goPage(curPage - 1)}><ChevronLeft className="h-4 w-4" /></button>
              <span className="px-3 text-sm font-semibold text-slate-800" data-testid="text-page">Page {curPage} of {totalPages}</span>
              <button aria-label="Next page" data-testid="button-page-next" className={arrow} disabled={curPage >= totalPages} onClick={() => goPage(curPage + 1)}><ChevronRight className="h-4 w-4" /></button>
              <button aria-label="Last page" data-testid="button-page-last" className={arrow} disabled={curPage >= totalPages} onClick={() => goPage(totalPages)}><ChevronsRight className="h-4 w-4" /></button>
            </div>
            <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); goPage(Number(pageDraft)); }}>
              <input aria-label="Page number" data-testid="input-page" type="number" min={1} max={totalPages} value={pageDraft} onChange={(e) => setPageDraft(e.target.value)} className={`${sel} w-16 text-center`} />
              <button data-testid="button-page-go" type="submit" className={btnOrange}>Go</button>
            </form>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] text-[13px]">
              <thead className="text-slate-800">
                <tr className="border-b border-slate-200">
                  <th className="px-2.5 py-2">
                    <input type="checkbox" aria-label="Select all on this page" data-testid="checkbox-select-page" checked={pageAllSelected} onChange={togglePage} disabled={pageRows.length === 0} />
                  </th>
                  {["S.No", "Enquiry ID", "Date", "Name", "Service", "Lead Source", "Enquiry Stage", "Last Call Status", "Call Tag", "Call Log", "Convert to Member", "Trial Appointment", "Trials", "Other Appointment", "Message", "Staff", "Branch", "Action", "Payment Link"].map((h) => (
                    <th key={h} className="text-left px-2.5 py-2 font-semibold whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  Array.from({ length: 6 }).map((_, i) => (
                    <tr key={i} className="border-b border-slate-100">
                      {Array.from({ length: COLS }).map((__, j) => (
                        <td key={j} className="px-2.5 py-3"><div className="h-3 rounded bg-slate-200 animate-pulse" /></td>
                      ))}
                    </tr>
                  ))
                ) : loadErr ? (
                  <tr><td colSpan={COLS} className="p-8 text-center text-slate-500">Enquiries could not be loaded.</td></tr>
                ) : pageRows.length === 0 ? (
                  <tr>
                    <td colSpan={COLS} className="p-10 text-center text-slate-500" data-testid="status-empty">
                      <Inbox className="h-6 w-6 mx-auto mb-2 text-orange-300" />
                      {rows.length === 0 ? "No enquiries for your branches yet." : "No enquiries match these filters."}
                    </td>
                  </tr>
                ) : (
                  pageRows.map((r, i) => {
                    const busy = pending.has(r.id);
                    const open = expanded === r.id;
                    const leadTasks = tasksByLead.get(r.id) ?? [];
                    const callStatus = lastCallStatus(leadTasks);
                    const trialCount = leadTasks.filter(isTrialTask).length;
                    const otherCount = leadTasks.filter(isOtherAppointment).length;
                    const callCount = leadTasks.length - trialCount - otherCount;
                    return (
                      <Fragment key={r.id}>
                        <tr className={`border-b border-slate-100 ${savedId === r.id ? "bg-emerald-50" : selected.has(r.id) ? "bg-orange-50/60" : "bg-slate-50/60"} hover:bg-orange-50/40 align-top`} data-testid={`row-enquiry-${r.id}`}>
                          <td className="px-2.5 py-2">
                            <input type="checkbox" aria-label={`Select enquiry ${r.id}`} data-testid={`checkbox-enquiry-${r.id}`} checked={selected.has(r.id)} onChange={() => toggleSelected(r.id)} />
                          </td>
                          <td className="px-2.5 py-2 text-slate-500">{(curPage - 1) * PAGE_SIZE + i + 1}</td>
                          <td className="px-2.5 py-2 font-mono text-slate-700">{r.id}</td>
                          <td className="px-2.5 py-2 whitespace-nowrap text-slate-700">{r.partnerEnquiry?.enquiryDate ? fmtDayKey(r.partnerEnquiry.enquiryDate) : fmtDate(r.createdAt)}</td>
                          <td className="px-2.5 py-2 min-w-[140px]">
                            <button type="button" data-testid={`button-detail-${r.id}`} onClick={() => toggleDetails(r, open)} aria-expanded={open} className="text-left text-orange-600 font-medium hover:underline">{r.name || "Not available"}</button>
                            {r.phone && (
                              <a href={`tel:${r.phone}`} className="flex items-center gap-1 text-[11px] text-slate-600 hover:text-orange-600" data-testid={`link-phone-${r.id}`}><Phone className="h-3 w-3" />{r.phone}</a>
                            )}
                            {r.email && (
                              <a href={`mailto:${r.email}`} className="flex items-center gap-1 text-[11px] text-slate-500 hover:text-orange-600" data-testid={`link-email-${r.id}`}><Mail className="h-3 w-3" />{r.email}</a>
                            )}
                          </td>
                          <td className="px-2.5 py-2 capitalize text-slate-700">{r.partnerEnquiry?.serviceName || r.kind || NA}</td>
                          <td className="px-2.5 py-2 text-slate-700">{r.source || NA}</td>
                          <td className="px-2.5 py-2">
                            <select
                              aria-label={`Enquiry stage for ${r.name || r.id}`}
                              data-testid={`select-status-${r.id}`}
                              value={r.status}
                              disabled={busy}
                              onChange={(e) => changeStatus(r.id, e.target.value)}
                              className={`h-7 rounded border px-1.5 text-xs font-semibold capitalize disabled:opacity-50 ${STATUS_STYLES[r.status] ?? STATUS_STYLES.lost}`}
                            >
                              {!STATUS_OPTIONS.includes(r.status as (typeof STATUS_OPTIONS)[number]) && <option value={r.status}>{r.status}</option>}
                              {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                            </select>
                            {busy && <div className="text-[10px] text-slate-500 mt-0.5">Saving…</div>}
                            {rowErr[r.id] && <div className="text-[10px] text-red-600 mt-0.5 max-w-[140px]" data-testid={`error-row-${r.id}`}>{rowErr[r.id]}</div>}
                          </td>
                          <td className="px-2.5 py-2 capitalize text-slate-700 whitespace-nowrap" data-testid={`text-last-call-${r.id}`}>{callStatus || "-"}</td>
                          <td className="px-2.5 py-2 capitalize text-slate-700" data-testid={`text-call-tag-${r.id}`}>{r.partnerEnquiry?.callTag || "-"}</td>
                          <td className="px-2.5 py-2 whitespace-nowrap">
                            <button type="button" title="Add follow-up call" aria-label={`Add follow-up call for ${r.name || r.id}`} data-testid={`button-call-log-${r.id}`} onClick={() => setDialog({ type: "call", lead: r })} className={plusBtn}><Plus className="h-4 w-4" /></button>
                            {callCount > 0 && <button type="button" onClick={() => setDialog({ type: "call", lead: r })} className="ml-1 rounded-full border border-sky-300 px-1.5 text-[10px] font-semibold text-sky-700" title="View call log">{callCount}</button>}
                          </td>
                          <td className="px-2.5 py-2">
                            <button type="button" data-testid={`button-invoice-${r.id}`} disabled={r.status === "converted"} onClick={() => setInvoiceLead(r)} className="rounded-full border border-orange-500 px-2.5 py-0.5 text-xs font-semibold text-orange-600 hover:bg-orange-50 disabled:opacity-40">Invoice</button>
                          </td>
                          <td className="px-2.5 py-2">
                            <button type="button" title="Schedule trial appointment" aria-label={`Schedule trial for ${r.name || r.id}`} data-testid={`button-trial-${r.id}`} onClick={() => setDialog({ type: "trial", lead: r })} className={plusBtn}><Plus className="h-4 w-4" /></button>
                          </td>
                          <td className="px-2.5 py-2 text-slate-700" data-testid={`text-trials-${r.id}`}>
                            {trialCount > 0 ? <button type="button" onClick={() => setDialog({ type: "trial", lead: r })} className="font-semibold text-sky-700 hover:underline" title="View trials">{trialCount}</button> : "-"}
                          </td>
                          <td className="px-2.5 py-2 whitespace-nowrap">
                            <button type="button" title="Schedule other appointment" aria-label={`Schedule appointment for ${r.name || r.id}`} data-testid={`button-appointment-${r.id}`} onClick={() => setDialog({ type: "other", lead: r })} className={plusBtn}><Plus className="h-4 w-4" /></button>
                            {otherCount > 0 && <button type="button" onClick={() => setDialog({ type: "other", lead: r })} className="ml-1 rounded-full border border-sky-300 px-1.5 text-[10px] font-semibold text-sky-700" title="View appointments">{otherCount}</button>}
                          </td>
                          <td className="px-2.5 py-2">
                            <button type="button" title="Send a message" aria-label={`Message ${r.name || r.id}`} data-testid={`button-message-${r.id}`} disabled={!r.phone && !r.email} onClick={() => setDialog({ type: "message", lead: r, template: "welcome" })} className="inline-flex items-center gap-1 rounded border border-emerald-500 px-2 py-0.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-40">
                              <MessageCircle className="h-3.5 w-3.5" />Message
                            </button>
                          </td>
                          <td className="px-2.5 py-2">
                            <span className="text-xs text-orange-700 whitespace-nowrap" data-testid={`text-assignee-${r.id}`}>
                              {r.assignedTo || "Unassigned"}
                            </span>
                          </td>
                          <td className="px-2.5 py-2 text-slate-700 whitespace-nowrap">{r.gymName || NA}</td>
                          <td className="px-2.5 py-2 whitespace-nowrap">
                            <button type="button" title="Edit / view details" aria-label={`Edit enquiry ${r.id}`} data-testid={`button-edit-${r.id}`} onClick={() => toggleDetails(r, open)} className="p-1 text-sky-700 hover:text-sky-900"><Pencil className="h-3.5 w-3.5" /></button>
                            {portal === "partner" && <button type="button" title="Archive enquiry" aria-label={`Archive enquiry ${r.id}`} data-testid={`button-archive-${r.id}`} disabled={busy || r.status === "lost"} onClick={() => archiveLead(r)} className="p-1 text-red-600 hover:text-red-800 disabled:opacity-30"><Trash2 className="h-3.5 w-3.5" /></button>}
                          </td>
                          <td className="px-2.5 py-2">
                            <button type="button" data-testid={`button-payment-link-${r.id}`} disabled={!r.phone} onClick={() => setDialog({ type: "message", lead: r, template: "payment" })} className="rounded bg-orange-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-40">Send</button>
                          </td>
                        </tr>
                        {open && (
                          <tr className="border-b border-slate-200 bg-white">
                            <td colSpan={COLS} className="px-4 py-3 text-sm text-slate-700">
                              <div className="text-xs font-semibold text-slate-500 mb-1">Message</div>
                              <p className="whitespace-pre-wrap" data-testid={`text-message-${r.id}`}>{r.message || "No message provided."}</p>
                              {r.partnerEnquiry && (() => {
                                const m = r.partnerEnquiry;
                                return (
                                  <div className="mt-3 grid gap-3 grid-cols-2 sm:grid-cols-4 border-t border-slate-100 pt-3" data-testid={`detail-enquiry-${r.id}`}>
                                    <Meta id="gender" label="Gender" value={<span className="capitalize">{m.gender}</span>} />
                                    <Meta id="country" label="Country code" value={m.countryCode} />
                                    <Meta id="locality" label="Locality" value={m.locality} />
                                    <Meta id="date" label="Enquiry date" value={fmtDayKey(m.enquiryDate)} />
                                    <Meta id="service" label="Service" value={m.serviceName} />
                                    <Meta id="type" label="Enquiry type" value={m.enquiryType} />
                                    <Meta id="trial" label="Trial" value={TRIAL_LABEL[m.trialType] ?? m.trialType} />
                                    <Meta id="followup" label="Follow-up (IST)" value={m.followUpAt ? fmtIstDateTime(m.followUpAt) : ""} />
                                    <Meta id="assignee" label="Assigned staff" value={r.assignedTo || m.assignee} />
                                    <Meta id="calltag" label="Call tag" value={<span className="capitalize">{m.callTag}</span>} />
                                  </div>
                                );
                              })()}
                              <section className="mt-4 grid gap-4 border-t border-slate-100 pt-3 lg:grid-cols-[1fr_1fr]" aria-label={`Follow-ups for ${r.name || r.id}`}>
                                <div>
                                  <h3 className="text-sm font-semibold text-slate-800">Follow-up dates and notes</h3>
                                  {callTasksQuery.isLoading ? (
                                    <p className="mt-2 text-xs text-slate-500">Loading follow-ups…</p>
                                  ) : callTasksQuery.isError ? (
                                    <div className="mt-2 flex items-center gap-2 text-xs text-red-700">
                                      <span>Could not load follow-up history.</span>
                                      <button type="button" className="underline" onClick={() => void callTasksQuery.refetch()}>Retry</button>
                                    </div>
                                  ) : (tasksByLead.get(r.id) ?? []).length === 0 ? (
                                    <p className="mt-2 text-xs text-slate-500">No follow-ups scheduled yet. Staff can add multiple dates below.</p>
                                  ) : (
                                    <ol className="mt-2 space-y-2">
                                      {(tasksByLead.get(r.id) ?? []).map((task) => (
                                        <li key={task.id} className="rounded border border-slate-200 bg-slate-50 p-2.5" data-testid={`follow-up-task-${task.id}`}>
                                          <div className="flex flex-wrap items-center justify-between gap-2">
                                            <strong className="text-xs text-slate-800">{task.callType} · {fmtIstDateTime(task.scheduledAt)}</strong>
                                            <span className="rounded bg-white px-2 py-0.5 text-[10px] capitalize text-slate-600">{task.displayStatus.replaceAll("_", " ")}</span>
                                          </div>
                                          <p className="mt-1 text-[11px] text-slate-600">Assigned to {task.assignedTo || "Unassigned"}{task.outcome ? ` · ${task.outcome.replaceAll("_", " ")}` : ""}</p>
                                          <p className="mt-1 whitespace-pre-wrap text-xs text-slate-700">{task.notes || "No notes recorded."}</p>
                                        </li>
                                      ))}
                                    </ol>
                                  )}
                                </div>
                                <form className="space-y-2 rounded border border-orange-100 bg-orange-50/50 p-3" onSubmit={(event) => scheduleFollowUp(event, r)}>
                                  <h3 className="text-sm font-semibold text-slate-800">Add follow-up or appointment</h3>
                                  {!OPEN.has(r.status) && <p className="text-xs text-slate-500">Follow-ups can only be added to open enquiries.</p>}
                                  <div className="grid gap-2 sm:grid-cols-2">
                                    <label className="text-xs font-medium text-slate-700">
                                      Date &amp; time (IST)
                                      <input
                                        type="datetime-local"
                                        required
                                        value={followUpAt}
                                        onChange={(event) => setFollowUpAt(event.target.value)}
                                        disabled={!OPEN.has(r.status)}
                                        className={`${sel} mt-1 w-full`}
                                        data-testid={`input-followup-date-${r.id}`}
                                      />
                                    </label>
                                    <label className="text-xs font-medium text-slate-700">
                                      Follow-up type
                                      <select value={followUpType} onChange={(event) => setFollowUpType(event.target.value)} disabled={!OPEN.has(r.status)} className={`${sel} mt-1 w-full`}>
                                        {FOLLOW_UP_TYPES.map((type) => <option key={type}>{type}</option>)}
                                      </select>
                                    </label>
                                    <label className="text-xs font-medium text-slate-700 sm:col-span-2">
                                      Assign to staff
                                      <select required value={followUpAssignee} onChange={(event) => setFollowUpAssignee(event.target.value)} disabled={!OPEN.has(r.status)} className={`${sel} mt-1 w-full`}>
                                        <option value="">Choose staff</option>
                                        {assigneeOptions.map((option) => (
                                          <option key={option.value} value={option.value}>{option.name}</option>
                                        ))}
                                      </select>
                                    </label>
                                  </div>
                                  <label className="block text-xs font-medium text-slate-700">
                                    {followUpType !== "Follow-up Call" ? "Appointment purpose / instructions" : "Follow-up notes"}
                                    {followUpType !== "Follow-up Call" && <span className="text-red-600"> *</span>}
                                    <textarea
                                      rows={3}
                                      maxLength={1000}
                                      required={followUpType !== "Follow-up Call"}
                                      value={followUpNotes}
                                      onChange={(event) => setFollowUpNotes(event.target.value)}
                                      disabled={!OPEN.has(r.status)}
                                      placeholder={followUpType !== "Follow-up Call" ? "Add what the appointment is for and any instructions" : "Add call context or the next step"}
                                      className={`${sel} mt-1 h-auto w-full py-1.5`}
                                    />
                                  </label>
                                  {followUpError && <p role="alert" className="text-xs text-red-700">{followUpError}</p>}
                                  <button type="submit" disabled={!OPEN.has(r.status) || createCallTask.isPending || assigneeOptions.length === 0 || !!assigneeOptionsErr} className={`${btnOrange} h-9`}>
                                    {createCallTask.isPending ? "Saving…" : followUpType !== "Follow-up Call" ? `Save ${followUpType.toLowerCase()}` : "Add follow-up"}
                                  </button>
                                </form>
                              </section>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {ready && (
            <div className="px-3 py-2 text-xs text-slate-500 border-t border-slate-200" data-testid="text-showing">
              Showing {pageRows.length} of {visible.length} enquiries
            </div>
          )}
        </div>
      </div>
      <AddEnquirySheet api={api} open={addOpen} onOpenChange={setAddOpen} onSaved={onSaved} onOpenExisting={openExisting} />
      <CallLogDialog
        lead={dialog?.type === "call" ? dialog.lead : null}
        portal={portal}
        tasks={dialog ? tasksByLead.get(dialog.lead.id) ?? [] : []}
        assigneeOptions={assigneeOptions}
        defaultAssignee={dialog ? assigneeValue(dialog.lead) : ""}
        onClose={() => setDialog(null)}
        onLeadStatus={applyLeadStatus}
      />
      <AppointmentDialog
        lead={dialog?.type === "trial" || dialog?.type === "other" ? dialog.lead : null}
        kind={dialog?.type === "other" ? "other" : "trial"}
        portal={portal}
        tasks={dialog ? tasksByLead.get(dialog.lead.id) ?? [] : []}
        assigneeOptions={assigneeOptions}
        defaultAssignee={dialog ? assigneeValue(dialog.lead) : ""}
        onClose={() => setDialog(null)}
        onLeadStatus={applyLeadStatus}
      />
      <MessageDialog
        lead={dialog?.type === "message" ? dialog.lead : null}
        initialTemplate={dialog?.type === "message" ? dialog.template : "welcome"}
        paymentLink={dialog ? paymentLinkFor(dialog.lead.gymName) : ""}
        loadMessages={api.messages}
        sendMessage={api.sendMessage}
        onClose={() => setDialog(null)}
      />
      <ImportEnquiriesDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        branches={branchOptions}
        importRows={api.importRows}
        onImported={load}
      />
      <SalesAddMemberSheet
        open={invoiceLead !== null}
        onOpenChange={(next) => { if (!next) { setInvoiceLead(null); load(); } }}
        api={portal === "staff" ? staffAddMemberApi : partnerAddMemberApi}
        prefill={invoiceLead ? { name: invoiceLead.name, mobile: invoiceLead.phone, email: invoiceLead.email, gymId: invoiceLead.gymId } : null}
      />
    </PageLayout>
  );
}
