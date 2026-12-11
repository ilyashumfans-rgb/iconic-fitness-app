import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import * as XLSX from "xlsx";
import {
  createEnquiryCallTask,
  updateEnquiryCallTask,
  useCreateEnquiryCallTask,
  useGetEnquiryCallTasks,
  useUpdateEnquiryCallTask,
  getGetEnquiryCallTasksQueryKey,
} from "@workspace/api-client-react";
import type {
  EnquiryCallTask,
  EnquiryCallTaskInput,
  EnquiryCallTaskUpdate,
} from "@workspace/api-client-react";
import { adminApi } from "@/lib/adminApi";
import { hasStaffPermission, request, staffApi, type StaffMembershipPackage } from "@/lib/staffApi";
import { partnerApi } from "@/lib/partnerApi";
import {
  AlertTriangle,
  CalendarClock,
  Check,
  ChevronDown,
  Copy,
  FileSpreadsheet,
  Info,
  Loader2,
  Mail,
  MessageCircle,
  Phone,
  Plus,
  RotateCcw,
  Search,
  UserRound,
  X,
} from "lucide-react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { StaffLayout } from "@/components/staff/StaffLayout";
import { PartnerLayout } from "@/components/partner/PartnerLayout";
import { SalesAddMemberSheet, staffAddMemberApi } from "@/components/staff/SalesAddMemberSheet";
import { addMemberApi as partnerAddMemberApi } from "@/pages/partner/Members";
import type { StaffUser } from "@/lib/staffApi";
import type { Partner } from "@/lib/partnerApi";

type Portal = "admin" | "staff" | "partner";
type LeadChoice = { id: number; name: string; mobile: string; gymName: string; source: string; status: string };
type LeadRow = {
  id: number; name: string; phone: string; gymName?: string; source?: string; status?: string;
};
type CallForm = {
  leadId: string; scheduledAt: string; callType: string; assignedTo: string;
};
type PrefillContact = { name: string; mobile: string; email: string; gymId?: number | null };

const OUTCOMES = [
  ["connected", "Connected"],
  ["no_answer", "No answer"],
  ["callback_requested", "Callback requested"],
  ["not_interested", "Not interested"],
  ["converted", "Converted"],
] as const;
const UNASSIGNED_FILTER = "__unassigned__";
const CALL_TYPES = ["Welcome Call", "Upgrade Call", "Renewal Call", "Follow-up Call", "Appointment", "Other"];
const fieldClass = "w-full rounded border border-[#d9ddd5] bg-white px-3 py-2 text-[13px] text-[#30352f] outline-none focus:border-[#e86640] focus:ring-2 focus:ring-[#e86640]/15";
const buttonClass = "inline-flex items-center justify-center gap-1.5 rounded border border-[#d9ddd5] bg-white px-3 py-2 text-[12px] font-semibold text-[#555d51] transition hover:border-[#e86640] hover:bg-[#fff7f3] disabled:cursor-not-allowed disabled:opacity-50";

const datePartsInIst = (date: Date) => {
  const parts = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value])) as Record<string, string>;
};
const istDateTimeInput = (date: Date) => {
  const parts = datePartsInIst(date);
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
};
const istInputToIso = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return "";
  const [, year, month, day, hour, minute] = match;
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour) - 5, Number(minute) - 30)).toISOString();
};
const istDayInput = (date: Date) => {
  const parts = datePartsInIst(date);
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const istMonthBounds = (date: Date) => {
  const parts = datePartsInIst(date);
  const year = Number(parts.year);
  const month = Number(parts.month);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    from: `${parts.year}-${parts.month}-01`,
    to: `${parts.year}-${parts.month}-${String(lastDay).padStart(2, "0")}`,
  };
};
const istDayKey = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return istDayInput(date);
};
const formatGroupDate = (dayKey: string) => {
  const [y, m, d] = dayKey.split("-");
  return y && m && d ? `${d}-${m}-${y}` : dayKey;
};
const formatTime12 = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      }).toUpperCase();
};
const formatDateTime = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      });
};
const last10Digits = (value: string) => value.replace(/\D/g, "").slice(-10);
const toChoice = (lead: LeadRow): LeadChoice => ({
  id: lead.id, name: lead.name || "Unnamed enquiry", mobile: lead.phone || "",
  gymName: lead.gymName || "", source: lead.source || "Enquiry", status: lead.status || "new",
});
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Please try again.";

export default function EnquiryCallTaskboard({ portal, embedded = false }: { portal: Portal; embedded?: boolean }) {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const queryKey = getGetEnquiryCallTasksQueryKey(portal);
  const { data, isLoading, isError, error, refetch, isFetching } = useGetEnquiryCallTasks(portal);
  const createTask = useCreateEnquiryCallTask();
  const updateTask = useUpdateEnquiryCallTask();
  const [leadChoices, setLeadChoices] = useState<LeadChoice[]>([]);
  const [leadLoading, setLeadLoading] = useState(false);
  const [leadError, setLeadError] = useState("");
  const [search, setSearch] = useState("");

  const monthBounds = useMemo(() => istMonthBounds(new Date()), []);
  const initialQuery = new URLSearchParams(window.location.search);
  const initialAssignee = initialQuery.has("assignedTo")
    ? initialQuery.get("assignedTo") ?? ""
    : "all";
  const [assigneeFilter, setAssigneeFilter] = useState(initialAssignee);
  const [callTypeFilter, setCallTypeFilter] = useState("all");
  const initialStatus = ["due", "missed", "attempted", "upcoming"].includes(initialQuery.get("status") ?? "")
    ? initialQuery.get("status")!
    : "all";
  const initialFrom = initialQuery.get("from") || (initialStatus === "missed" ? "2000-01-01" : monthBounds.from);
  const initialTo = initialQuery.get("to") || monthBounds.to;
  const [callStatusFilter, setCallStatusFilter] = useState(initialStatus);
  const [fromDate, setFromDate] = useState(initialFrom);
  const [toDate, setToDate] = useState(initialTo);
  const [appliedDates, setAppliedDates] = useState(() => ({ from: initialFrom, to: initialTo }));
  const [activeTab, setActiveTab] = useState<"upcoming" | "attempted">("upcoming");

  // Modals & row actions
  const [modal, setModal] = useState<"schedule" | "update" | "payment-link" | null>(null);
  const [updateMode, setUpdateMode] = useState<"attempt" | "reschedule">("attempt");
  const [selected, setSelected] = useState<EnquiryCallTask | null>(null);
  const [details, setDetails] = useState<EnquiryCallTask | null>(null);
  const [form, setForm] = useState<CallForm>({
    leadId: "", scheduledAt: istDateTimeInput(new Date(Date.now() + 60 * 60 * 1000)),
    callType: CALL_TYPES[0], assignedTo: "",
  });
  const [outcome, setOutcome] = useState<EnquiryCallTaskUpdate["outcome"]>("connected");
  const [notes, setNotes] = useState("");
  const [scheduleNext, setScheduleNext] = useState(false);
  const [nextFollowUpAt, setNextFollowUpAt] = useState(() => istDateTimeInput(new Date(Date.now() + 24 * 60 * 60 * 1000)));
  const [nextCallType, setNextCallType] = useState("Follow-up Call");
  const [mutationError, setMutationError] = useState("");
  const [savingUpdate, setSavingUpdate] = useState(false);

  // Invoice / Renew sheet state (staff & partner portals)
  const [memberSheetOpen, setMemberSheetOpen] = useState(false);
  const [memberPrefill, setMemberPrefill] = useState<PrefillContact | null>(null);

  // Payment link modal state
  const [packages, setPackages] = useState<StaffMembershipPackage[]>([]);
  const [pkgLoading, setPkgLoading] = useState(false);
  const [selectedPackage, setSelectedPackage] = useState("");
  const [linkStartDate, setLinkStartDate] = useState(() => istDayInput(new Date()));
  const [paymentLink, setPaymentLink] = useState("");
  const [linkAmount, setLinkAmount] = useState<number | null>(null);
  const [linkNotice, setLinkNotice] = useState("");
  const [linkWorking, setLinkWorking] = useState(false);

  useEffect(() => {
    let active = true;
    setLeadLoading(true);
    setLeadError("");
    const loader = portal === "admin" ? adminApi.leads.list() : portal === "staff" ? staffApi.enquiryCallLeadOptions() : partnerApi.leads.list();
    loader.then((items) => {
      if (active) setLeadChoices((items as LeadRow[]).filter((lead) => ["new", "contacted", "qualified"].includes((lead.status || "").toLowerCase())).map(toChoice));
    }).catch((e) => {
      if (active) setLeadError(errorMessage(e));
    }).finally(() => {
      if (active) setLeadLoading(false);
    });
    return () => { active = false; };
  }, [portal]);

  useEffect(() => {
    if (modal !== "payment-link" || !selected?.gymId) return;
    let alive = true;
    setPkgLoading(true);
    setMutationError("");
    setLinkNotice("");
    setPaymentLink("");
    setLinkAmount(null);
    request<StaffMembershipPackage[]>(`/crm/membership-packages?gymId=${encodeURIComponent(selected.gymId)}`)
      .then((available) => {
        if (!alive) return;
        setPackages(available);
        setSelectedPackage(String(available[0]?.id ?? ""));
      })
      .catch((reason: unknown) => {
        if (!alive) return;
        setPackages([]);
        setMutationError(errorMessage(reason));
      })
      .finally(() => {
        if (alive) setPkgLoading(false);
      });
    return () => { alive = false; };
  }, [modal, selected?.gymId]);

  const rows = data?.rows ?? [];
  const assignableAssignees = data?.assignees ?? [];
  const assignees = [...new Set([
    ...assignableAssignees,
    ...rows.map((row) => row.assignedTo.trim()).filter(Boolean),
  ])].sort((a, b) => a.localeCompare(b));

  const allCallTypes = useMemo(
    () => [...new Set([...CALL_TYPES, ...rows.map((row) => row.callType).filter(Boolean)])],
    [rows],
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const todayKey = istDayInput(new Date());
    return rows.filter((row) => {
      const scheduledDay = istDayKey(row.scheduledAt);
      if (appliedDates.from && scheduledDay < appliedDates.from) return false;
      if (appliedDates.to && scheduledDay > appliedDates.to) return false;
      if (
        assigneeFilter === UNASSIGNED_FILTER
          ? Boolean(row.assignedTo.trim())
          : assigneeFilter !== "all" && row.assignedTo.trim() !== assigneeFilter
      ) return false;
      if (callTypeFilter !== "all" && row.callType !== callTypeFilter) return false;
      if (callStatusFilter === "due") {
        if (row.displayStatus !== "upcoming" || scheduledDay !== todayKey) return false;
      } else if (callStatusFilter !== "all" && row.displayStatus !== callStatusFilter) return false;
      return !q || `${row.memberName} ${row.mobile} ${row.gymName} ${row.source} ${row.assignedTo} ${row.callType}`.toLowerCase().includes(q);
    }).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  }, [rows, search, assigneeFilter, callTypeFilter, callStatusFilter, appliedDates]);

  const upcoming = filteredRows.filter((row) => row.displayStatus !== "attempted");
  const attempted = filteredRows.filter((row) => row.displayStatus === "attempted");
  const visibleRows = activeTab === "upcoming" ? upcoming : attempted;
  const busy = createTask.isPending || updateTask.isPending || savingUpdate;
  const invalidate = () => queryClient.invalidateQueries({ queryKey });

  const resetModal = () => {
    setModal(null);
    setSelected(null);
    setMutationError("");
    setNotes("");
    setScheduleNext(false);
    setPaymentLink("");
    setLinkNotice("");
  };

  const openSchedule = () => {
    setForm({
      leadId: "",
      scheduledAt: istDateTimeInput(new Date(Date.now() + 60 * 60 * 1000)),
      callType: CALL_TYPES[0],
      assignedTo: "",
    });
    setMutationError("");
    setNotes("");
    setModal("schedule");
  };

  const openUpdateCall = (task: EnquiryCallTask, initialMode: "attempt" | "reschedule" = "attempt") => {
    setSelected(task);
    setUpdateMode(initialMode);
    setOutcome("connected");
    setNotes(task.notes || "");
    setScheduleNext(false);
    setNextFollowUpAt(istDateTimeInput(new Date(Date.now() + 24 * 60 * 60 * 1000)));
    setNextCallType(task.callType || "Follow-up Call");
    setForm({
      leadId: String(task.leadId),
      scheduledAt: istDateTimeInput(new Date(task.scheduledAt)),
      callType: task.callType || "Follow-up Call",
      assignedTo: task.assignedTo || "",
    });
    setMutationError("");
    setModal("update");
  };

  const openProfileArea = (task: EnquiryCallTask, area: "Service Card" | "Payments" | "Profile") => {
    const mobile10 = last10Digits(task.mobile);
    if (portal === "admin" || !task.gymId || mobile10.length !== 10) {
      setDetails(task);
      if (!task.gymId || mobile10.length !== 10) {
        setMutationError("A branch and 10-digit mobile number are needed to open the member's profile.");
      }
      return;
    }
    const base = `/${portal}/clients/local-${task.gymId}/mobile-${mobile10}`;
    const target = area === "Profile" ? base : `${base}?area=${encodeURIComponent(area)}`;
    navigate(target);
  };

  const openInvoiceOrRenew = (task: EnquiryCallTask) => {
    if (portal === "admin") {
      setDetails(task);
      setMutationError("Open a branch staff or partner portal to create invoices or renewals.");
      return;
    }
    setMemberPrefill({
      name: task.memberName,
      mobile: last10Digits(task.mobile) || task.mobile,
      email: task.email ?? "",
      gymId: task.gymId,
    });
    setMemberSheetOpen(true);
  };

  const openPaymentLink = (task: EnquiryCallTask) => {
    if (portal === "admin") {
      setDetails(task);
      setMutationError("Open a branch staff or partner portal to generate payment links.");
      return;
    }
    if (!task.gymId) {
      setMutationError("This contact has no branch assigned, so a payment link cannot be generated.");
      return;
    }
    setSelected(task);
    setLinkStartDate(istDayInput(new Date()));
    setModal("payment-link");
  };

  const submitSchedule = (event: FormEvent) => {
    event.preventDefault();
    if (!form.leadId || !form.scheduledAt || !form.callType.trim()) return;
    if (form.callType === "Appointment" && !notes.trim()) {
      setMutationError("Add appointment details before saving.");
      return;
    }
    const payload: EnquiryCallTaskInput = {
      leadId: Number(form.leadId),
      scheduledAt: istInputToIso(form.scheduledAt),
      callType: form.callType.trim(),
      ...(form.assignedTo ? { assignedTo: form.assignedTo } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    };
    createTask.mutate({ portal, data: payload }, {
      onSuccess: () => { void invalidate(); resetModal(); },
      onError: (e) => setMutationError(errorMessage(e)),
    });
  };

  const submitUpdate = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    setMutationError("");
    setSavingUpdate(true);
    try {
      const isLeadRow = selected.id < 0 && selected.leadId > 0;
      const isRenewalRow = selected.taskKind === "renewal" || (selected.id < 0 && selected.leadId === 0);

      if (isRenewalRow) {
        if (portal === "admin") {
          throw new Error("Update renewal follow-ups from the branch staff or partner portal.");
        }
        const mobile10 = last10Digits(selected.mobile);
        const outcomeMap: Record<string, string> = {
          connected: "called_interested",
          no_answer: "no_response",
          callback_requested: "follow_up_required",
          not_interested: "called_not_interested",
          converted: "renewed",
        };
        const renewalOutcome = outcomeMap[outcome ?? "connected"] ?? "follow_up_required";
        const nextDay = updateMode === "reschedule"
          ? form.scheduledAt.slice(0, 10)
          : scheduleNext
            ? nextFollowUpAt.slice(0, 10)
            : "";
        await request(`/${portal}/client-renewals/followups`, {
          method: "POST",
          body: JSON.stringify({
            gymId: selected.gymId,
            clientKey: mobile10 || selected.memberName,
            outcome: renewalOutcome,
            note: notes.trim(),
            ...(nextDay ? { nextFollowUpAt: nextDay } : {}),
          }),
        });
      } else if (updateMode === "attempt") {
        let taskId = selected.id;
        if (isLeadRow) {
          const created = await createEnquiryCallTask(portal, {
            leadId: selected.leadId,
            scheduledAt: new Date().toISOString(),
            callType: selected.callType || "Follow-up Call",
            ...(selected.assignedTo ? { assignedTo: selected.assignedTo } : {}),
            ...(notes.trim() ? { notes: notes.trim() } : {}),
          });
          taskId = created.id;
        }
        await updateEnquiryCallTask(portal, taskId, {
          action: "attempt",
          outcome,
          notes: notes.trim(),
        });
        if (scheduleNext && nextFollowUpAt && selected.leadId > 0) {
          await createEnquiryCallTask(portal, {
            leadId: selected.leadId,
            scheduledAt: istInputToIso(nextFollowUpAt),
            callType: nextCallType.trim() || "Follow-up Call",
            ...(form.assignedTo ? { assignedTo: form.assignedTo } : {}),
            ...(notes.trim() ? { notes: notes.trim() } : {}),
          });
        }
      } else {
        // Reschedule
        if (isLeadRow) {
          await createEnquiryCallTask(portal, {
            leadId: selected.leadId,
            scheduledAt: istInputToIso(form.scheduledAt),
            callType: form.callType.trim() || "Follow-up Call",
            ...(form.assignedTo.trim() ? { assignedTo: form.assignedTo.trim() } : {}),
            ...(notes.trim() ? { notes: notes.trim() } : {}),
          });
        } else {
          await updateEnquiryCallTask(portal, selected.id, {
            action: "reschedule",
            scheduledAt: istInputToIso(form.scheduledAt),
            callType: form.callType.trim(),
            assignedTo: form.assignedTo.trim(),
            notes: notes.trim(),
          });
        }
      }
      await invalidate();
      resetModal();
    } catch (e) {
      setMutationError(errorMessage(e));
    } finally {
      setSavingUpdate(false);
    }
  };

  const cancelTask = (task: EnquiryCallTask) => {
    if (task.id < 0) return;
    if (!window.confirm(`Cancel the call scheduled for ${task.memberName}?`)) return;
    setMutationError("");
    updateTask.mutate({ portal, id: task.id, data: { action: "cancel" } }, {
      onSuccess: () => { void invalidate(); if (details?.id === task.id) setDetails(null); },
      onError: (e) => setMutationError(errorMessage(e)),
    });
  };

  const generatePaymentLink = async () => {
    if (!selected?.gymId || !selectedPackage) {
      setMutationError("Choose a membership package first.");
      return;
    }
    setLinkWorking(true);
    setMutationError("");
    setLinkNotice("");
    try {
      const mobile = last10Digits(selected.mobile) || selected.mobile;
      const checkout = portal === "staff"
        ? await staffApi.enrollments.createGymMembership({
            gymId: selected.gymId,
            packageId: Number(selectedPackage),
            name: selected.memberName,
            mobile,
            ...(selected.email ? { email: selected.email } : {}),
            startDate: linkStartDate,
          })
        : await partnerApi.createMemberEnrollment({
            gymId: selected.gymId,
            packageId: Number(selectedPackage),
            name: selected.memberName,
            mobile,
            ...(selected.email ? { email: selected.email } : {}),
            startDate: linkStartDate,
          });
      setPaymentLink(checkout.paymentUrl);
      setLinkAmount(checkout.amountInr);
      setLinkNotice("Payment link created. Share it via copy, WhatsApp or email.");
    } catch (e) {
      setMutationError(errorMessage(e));
    } finally {
      setLinkWorking(false);
    }
  };

  const exportExcel = () => {
    const exportRows = visibleRows.map((row, index) => ({
      "S.No": index + 1,
      Date: formatGroupDate(istDayKey(row.scheduledAt)),
      Time: formatTime12(row.scheduledAt),
      "Call Type": row.callType,
      "Member Name": row.memberName,
      "Member Mobile": row.mobile,
      "Call Status": statusLabel(row.displayStatus),
      "Staff Name": row.assignedTo || "Unassigned",
      Branch: row.gymName || "",
      Source: row.source || "",
      Outcome: row.outcome ? humanize(row.outcome) : "",
      Notes: row.notes || "",
    }));
    const sheet = XLSX.utils.json_to_sheet(exportRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, activeTab === "upcoming" ? "Upcoming" : "Attempted");
    XLSX.writeFile(workbook, `taskboard-${activeTab}-${appliedDates.from}-to-${appliedDates.to}.xlsx`);
  };

  const startCall = (mobile: string) => {
    if (mobile) window.location.href = `tel:${mobile}`;
  };

  const title = "Taskboard";
  return (
    <PortalShell portal={portal} title={title} embedded={embedded}>
      <section className="enquiry-board" aria-label="Taskboard">
        <div className="board-heading board-heading--centered">
          <div className="board-heading__spacer" aria-hidden="true" />
          <div className="board-heading__center">
            <h2>Taskboard</h2>
            <p>All enquiry follow-ups, staff leads, and renewal calls in one place.</p>
          </div>
          <div className="board-heading__actions">
            <button type="button" onClick={openSchedule} className="board-primary" data-testid="button-schedule-call">
              <Plus className="h-4 w-4" /> Schedule call
            </button>
          </div>
        </div>

        <section className="board-controls" aria-label="Taskboard filters">
          <div className="date-controls">
            <label>Date From <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} data-testid="input-date-from" /></label>
            <span>To</span>
            <label><input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} data-testid="input-date-to" /></label>
          </div>
          <div className="filter-controls">
            <select value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value)} aria-label="Filter by staff" data-testid="select-assignee-filter">
              <option value="all">All Staffs</option>
              <option value={UNASSIGNED_FILTER}>Unassigned</option>
              {assignees.map((person) => <option key={person} value={person}>{person}</option>)}
            </select>
            <select value={callTypeFilter} onChange={(e) => setCallTypeFilter(e.target.value)} aria-label="Filter by call type" data-testid="select-call-type-filter">
              <option value="all">All Calls Types</option>
              {allCallTypes.map((type) => <option key={type} value={type}>{type}</option>)}
            </select>
            <select value={callStatusFilter} onChange={(e) => setCallStatusFilter(e.target.value)} aria-label="Filter by call status" data-testid="select-call-status-filter">
              <option value="all">All Calls</option>
              <option value="due">Due Today</option>
              <option value="upcoming">Upcoming</option>
              <option value="missed">Missed</option>
              <option value="attempted">Attempted</option>
            </select>
            <label className="search-filter">
              <Search className="h-3.5 w-3.5" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, mobile, staff" aria-label="Search calls" data-testid="input-search-calls" />
            </label>
            <button type="button" onClick={() => setAppliedDates({ from: fromDate, to: toDate })} className="filter-apply" data-testid="button-apply-filters">Go</button>
            {portal !== "staff" && (
              <button type="button" onClick={exportExcel} disabled={visibleRows.length === 0} className="filter-export" data-testid="button-export-excel">
                <FileSpreadsheet className="h-3.5 w-3.5" /> Export Excel
              </button>
            )}
          </div>
        </section>

        {mutationError && !modal && (
          <div className="board-alert" role="alert">
            <AlertTriangle className="h-4 w-4" />
            {mutationError}
            <button onClick={() => setMutationError("")} aria-label="Dismiss error"><X className="h-4 w-4" /></button>
          </div>
        )}
        {isError && (
          <div className="board-alert" role="alert">
            <AlertTriangle className="h-4 w-4" />
            <span>Could not load call tasks: {errorMessage(error)}</span>
            <button className="retry-button" onClick={() => void refetch()}><RotateCcw className="h-3.5 w-3.5" /> Retry</button>
          </div>
        )}

        <section className="task-section">
          <div className="task-tabs" role="tablist" aria-label="Call task status">
            <button type="button" role="tab" aria-selected={activeTab === "upcoming"} aria-controls="task-tab-panel" id="tab-upcoming" onClick={() => setActiveTab("upcoming")} className={`task-tab ${activeTab === "upcoming" ? "active" : ""}`} data-testid="tab-upcoming">
              Upcoming <span className="section-count">{upcoming.length}</span>
            </button>
            <button type="button" role="tab" aria-selected={activeTab === "attempted"} aria-controls="task-tab-panel" id="tab-attempted" onClick={() => setActiveTab("attempted")} className={`task-tab ${activeTab === "attempted" ? "active" : ""}`} data-testid="tab-attempted">
              Attempted <span className="section-count">{attempted.length}</span>
            </button>
            <span className="section-rule" />
          </div>
          <div id="task-tab-panel" role="tabpanel" aria-labelledby={activeTab === "upcoming" ? "tab-upcoming" : "tab-attempted"}>
            <TaskTable
              rows={visibleRows}
              loading={isLoading}
              error={isError}
              onDetails={setDetails}
              onMemberClick={(row) => openProfileArea(row, "Profile")}
              onUpdateCall={(row) => openUpdateCall(row, "attempt")}
              onServiceCard={(row) => openProfileArea(row, "Service Card")}
              onPayments={(row) => openProfileArea(row, "Payments")}
              onNewInvoice={openInvoiceOrRenew}
              onRenew={openInvoiceOrRenew}
              onPaymentLink={openPaymentLink}
              onCall={startCall}
            />
          </div>
        </section>
        {isFetching && !isLoading && <p className="board-refresh-note"><RotateCcw className="h-3 w-3" /> Refreshing task list…</p>}
      </section>

      {modal === "schedule" && (
        <div className="board-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && resetModal()}>
          <section className="board-modal" role="dialog" aria-modal="true" aria-labelledby="task-modal-title">
            <header>
              <div>
                <span className="board-kicker">NEW FOLLOW-UP</span>
                <h2 id="task-modal-title">Schedule an enquiry call</h2>
              </div>
              <button type="button" onClick={resetModal} aria-label="Close dialog"><X className="h-5 w-5" /></button>
            </header>
            <form onSubmit={submitSchedule} className="board-form">
              <label>
                Enquiry
                <select className={fieldClass} required value={form.leadId} onChange={(e) => setForm({ ...form, leadId: e.target.value })}>
                  <option value="">Choose a lead</option>
                  {leadChoices.map((lead) => (
                    <option key={lead.id} value={lead.id}>
                      {lead.name} · {lead.mobile || "No mobile"}{lead.gymName ? ` · ${lead.gymName}` : ""}
                    </option>
                  ))}
                </select>
                {leadLoading && <small className="form-hint">Loading enquiries…</small>}
                {leadError && <small className="form-error">{leadError}</small>}
                {!leadLoading && !leadError && leadChoices.length === 0 && <small className="form-hint">No available enquiries to schedule.</small>}
              </label>
              <div className="form-grid">
                <label>Call date &amp; time<input className={fieldClass} required type="datetime-local" value={form.scheduledAt} onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} /></label>
                <label>Call type<select className={fieldClass} value={form.callType} onChange={(e) => setForm({ ...form, callType: e.target.value })}>{CALL_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
              </div>
              <label>
                Assign to
                <select className={fieldClass} value={form.assignedTo} onChange={(e) => setForm({ ...form, assignedTo: e.target.value })}>
                  <option value="">Unassigned</option>
                  {assignableAssignees.map((person) => <option key={person} value={person}>{person}</option>)}
                </select>
              </label>
              <label>
                {form.callType === "Appointment" ? "Appointment details" : "Follow-up notes"}
                {form.callType === "Appointment" && <span className="text-red-600"> *</span>}
                <textarea className={fieldClass} rows={3} maxLength={1000} required={form.callType === "Appointment"} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={form.callType === "Appointment" ? "Add appointment purpose or instructions" : "Optional context or next step"} />
              </label>
              <ModalError message={mutationError} />
              <ModalActions busy={busy} onCancel={resetModal} submitLabel="Schedule call" disabled={!form.leadId || leadLoading || leadChoices.length === 0} />
            </form>
          </section>
        </div>
      )}

      {modal === "update" && selected && (
        <div className="board-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && resetModal()}>
          <section className="board-modal" role="dialog" aria-modal="true" aria-labelledby="task-modal-title">
            <header>
              <div>
                <span className="board-kicker">UPDATE CALL</span>
                <h2 id="task-modal-title">{selected.memberName}</h2>
              </div>
              <button type="button" onClick={resetModal} aria-label="Close dialog"><X className="h-5 w-5" /></button>
            </header>
            <div className="update-mode-tabs">
              <button type="button" className={updateMode === "attempt" ? "active" : ""} onClick={() => setUpdateMode("attempt")}>Log Call Result</button>
              <button type="button" className={updateMode === "reschedule" ? "active" : ""} onClick={() => setUpdateMode("reschedule")}>Reschedule</button>
            </div>
            <form onSubmit={(e) => void submitUpdate(e)} className="board-form">
              {updateMode === "attempt" ? (
                <>
                  <label>
                    Call outcome
                    <select className={fieldClass} value={outcome} onChange={(e) => setOutcome(e.target.value as EnquiryCallTaskUpdate["outcome"])}>
                      {OUTCOMES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                  <label>
                    Call notes
                    <textarea className={fieldClass} rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What happened? Capture the next step." />
                  </label>
                  <label className="next-followup-toggle">
                    <input type="checkbox" checked={scheduleNext} onChange={(e) => setScheduleNext(e.target.checked)} />
                    <span>Schedule next follow-up call</span>
                  </label>
                  {scheduleNext && (
                    <div className="form-grid">
                      <label>Next date &amp; time<input className={fieldClass} required type="datetime-local" value={nextFollowUpAt} onChange={(e) => setNextFollowUpAt(e.target.value)} /></label>
                      <label>Call type<select className={fieldClass} value={nextCallType} onChange={(e) => setNextCallType(e.target.value)}>{CALL_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="form-grid">
                    <label>New date &amp; time<input className={fieldClass} required type="datetime-local" value={form.scheduledAt} onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} /></label>
                    <label>Call type<select className={fieldClass} value={form.callType} onChange={(e) => setForm({ ...form, callType: e.target.value })}>{CALL_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
                  </div>
                  <label>
                    Assign to
                    <select className={fieldClass} value={form.assignedTo} onChange={(e) => setForm({ ...form, assignedTo: e.target.value })}>
                      <option value="">Unassigned</option>
                      {assignableAssignees.map((person) => <option key={person} value={person}>{person}</option>)}
                    </select>
                  </label>
                  <label>
                    Notes
                    <textarea className={fieldClass} rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional context or next step" />
                  </label>
                </>
              )}
              <ModalError message={mutationError} />
              <footer className="modal-actions">
                {selected.id > 0 && selected.status === "scheduled" && (
                  <button type="button" className="cancel-inline-btn" onClick={() => { resetModal(); cancelTask(selected); }}>Cancel call</button>
                )}
                <button type="button" className={buttonClass} onClick={resetModal}>Close</button>
                <button type="submit" className="board-primary" disabled={busy}>
                  {busy ? <RotateCcw className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  {busy ? "Saving…" : updateMode === "attempt" ? "Save update" : "Save new time"}
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}

      {modal === "payment-link" && selected && (
        <div className="board-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && resetModal()}>
          <section className="board-modal" role="dialog" aria-modal="true" aria-labelledby="paylink-modal-title">
            <header>
              <div>
                <span className="board-kicker">PAYMENT LINK</span>
                <h2 id="paylink-modal-title">{selected.memberName}</h2>
              </div>
              <button type="button" onClick={resetModal} aria-label="Close dialog"><X className="h-5 w-5" /></button>
            </header>
            <div className="board-form">
              <p className="form-hint">{selected.mobile}{selected.gymName ? ` · ${selected.gymName}` : ""}</p>
              {pkgLoading ? (
                <div className="flex items-center gap-2 py-4 text-xs text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading branch packages…</div>
              ) : (
                <>
                  <label>
                    Membership / PT package
                    <select className={fieldClass} value={selectedPackage} onChange={(e) => setSelectedPackage(e.target.value)}>
                      <option value="">Choose a package</option>
                      {packages.map((pkg) => (
                        <option key={pkg.id} value={String(pkg.id)}>
                          {pkg.name} · ₹{pkg.amountInr.toLocaleString("en-IN")}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Start date
                    <input className={fieldClass} type="date" value={linkStartDate} onChange={(e) => setLinkStartDate(e.target.value)} />
                  </label>
                  {paymentLink && (
                    <div className="paylink-result">
                      <label>
                        Generated link {linkAmount != null ? `(₹${linkAmount.toLocaleString("en-IN")})` : ""}
                        <input className={fieldClass} readOnly value={paymentLink} onFocus={(e) => e.currentTarget.select()} />
                      </label>
                      <div className="paylink-share-row">
                        <button type="button" className={buttonClass} onClick={() => void navigator.clipboard.writeText(paymentLink).then(() => setLinkNotice("Link copied to clipboard."))}>
                          <Copy className="h-3.5 w-3.5" /> Copy
                        </button>
                        {last10Digits(selected.mobile).length === 10 && (
                          <button
                            type="button"
                            className={buttonClass}
                            onClick={() => {
                              const text = `Hello ${selected.memberName}, please complete your payment using this link: ${paymentLink}`;
                              window.open(`https://wa.me/91${last10Digits(selected.mobile)}?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
                            }}
                          >
                            <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                          </button>
                        )}
                        {selected.email && (
                          <button
                            type="button"
                            className={buttonClass}
                            onClick={() => {
                              const body = `Hello ${selected.memberName},\n\nUse this link to complete your payment: ${paymentLink}`;
                              window.location.href = `mailto:${encodeURIComponent(selected.email ?? "")}?subject=${encodeURIComponent("Iconic Fitness payment link")}&body=${encodeURIComponent(body)}`;
                            }}
                          >
                            <Mail className="h-3.5 w-3.5" /> Email
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  {linkNotice && <p className="text-xs font-medium text-emerald-700">{linkNotice}</p>}
                  <ModalError message={mutationError} />
                  <footer className="modal-actions">
                    <button type="button" className={buttonClass} onClick={resetModal}>Close</button>
                    <button type="button" className="board-primary" disabled={linkWorking || !selectedPackage} onClick={() => void generatePaymentLink()}>
                      {linkWorking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                      {linkWorking ? "Creating…" : paymentLink ? "Regenerate link" : "Generate link"}
                    </button>
                  </footer>
                </>
              )}
            </div>
          </section>
        </div>
      )}

      {details && (
        <div className="board-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setDetails(null)}>
          <aside className="board-detail" role="dialog" aria-modal="true" aria-label={`Call details for ${details.memberName}`}>
            <header>
              <div>
                <span className="board-kicker">
                  {details.taskKind === "lead"
                    ? `LEAD #${details.leadId}`
                    : details.taskKind === "renewal"
                      ? "RENEWAL FOLLOW-UP"
                      : `TASK #${details.id} · ENQUIRY #${details.leadId}`}
                </span>
                <h2>{details.memberName}</h2>
              </div>
              <button type="button" onClick={() => setDetails(null)} aria-label="Close details"><X className="h-5 w-5" /></button>
            </header>
            <div className="detail-content">
              <span className={`status-pill status-${details.displayStatus}`}>{statusLabel(details.displayStatus)}</span>
              <div className="detail-call-actions">
                <a href={`tel:${details.mobile}`} className="board-primary"><Phone className="h-4 w-4" />Call lead</a>
                {details.status === "scheduled" && (
                  <button className={buttonClass} onClick={() => { setDetails(null); openUpdateCall(details, "attempt"); }}>Update call</button>
                )}
              </div>
              <DetailField label="Scheduled" value={formatDateTime(details.scheduledAt)} />
              <DetailField label="Call type" value={details.callType} />
              <DetailField label="Assigned staff" value={details.assignedTo || "Unassigned"} />
              <DetailField label="Branch" value={details.gymName || "—"} />
              <DetailField label="Lead status" value={details.leadStatus || "—"} />
              <DetailField label="Source" value={details.source || "—"} />
              <DetailField label="Mobile" value={details.mobile || "—"} />
              <DetailField label="Email" value={details.email || "—"} />
              <DetailField label="Last attempt" value={details.attemptedAt ? formatDateTime(details.attemptedAt) : "Not attempted"} />
              <DetailField label="Outcome" value={details.outcome ? humanize(details.outcome) : "—"} />
              <div className="detail-notes"><b>Call notes</b><p>{details.notes || "No notes recorded yet."}</p></div>
            </div>
          </aside>
        </div>
      )}

      {portal !== "admin" && (
        <SalesAddMemberSheet
          open={memberSheetOpen}
          onOpenChange={setMemberSheetOpen}
          api={portal === "staff" ? staffAddMemberApi : partnerAddMemberApi}
          prefill={memberPrefill}
        />
      )}
    </PortalShell>
  );
}

function PortalShell({ portal, title, children, embedded = false }: { portal: Portal; title: string; children: ReactNode; embedded?: boolean }) {
  if (portal === "admin") return embedded ? <>{children}</> : <AdminLayout title="Taskboard">{children}</AdminLayout>;
  if (portal === "staff") return <StaffLayout title={title}>{children}</StaffLayout>;
  return <PartnerLayout title="Taskboard">{children}</PartnerLayout>;
}

function TaskTable({
  rows,
  loading,
  error,
  onDetails,
  onMemberClick,
  onUpdateCall,
  onServiceCard,
  onPayments,
  onNewInvoice,
  onRenew,
  onPaymentLink,
  onCall,
}: {
  rows: EnquiryCallTask[];
  loading: boolean;
  error: boolean;
  onDetails: (row: EnquiryCallTask) => void;
  onMemberClick: (row: EnquiryCallTask) => void;
  onUpdateCall: (row: EnquiryCallTask) => void;
  onServiceCard: (row: EnquiryCallTask) => void;
  onPayments: (row: EnquiryCallTask) => void;
  onNewInvoice: (row: EnquiryCallTask) => void;
  onRenew: (row: EnquiryCallTask) => void;
  onPaymentLink: (row: EnquiryCallTask) => void;
  onCall: (mobile: string) => void;
}) {
  const [openMenuId, setOpenMenuId] = useState<number | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (openMenuId === null) return;
    const onDown = (event: MouseEvent) => {
      if (tableRef.current && !tableRef.current.contains(event.target as Node)) {
        setOpenMenuId(null);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenuId(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openMenuId]);

  const grouped = useMemo(() => {
    const groups: { dayKey: string; label: string; items: { row: EnquiryCallTask; serial: number }[] }[] = [];
    const byDay = new Map<string, (typeof groups)[number]>();
    rows.forEach((row, index) => {
      const dayKey = istDayKey(row.scheduledAt) || "unknown";
      let group = byDay.get(dayKey);
      if (!group) {
        group = { dayKey, label: formatGroupDate(dayKey), items: [] };
        byDay.set(dayKey, group);
        groups.push(group);
      }
      group.items.push({ row, serial: index + 1 });
    });
    return groups;
  }, [rows]);

  if (loading) return <div className="table-skeleton">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton-row"><i /><i /><i /><i /><i /></div>)}</div>;
  if (error) return <div className="table-empty">Call list unavailable. Retry above to reload.</div>;
  if (!rows.length) return <div className="table-empty"><div className="empty-mark"><CalendarClock className="h-5 w-5" /></div><b>Nothing in this list</b><span>Adjust the date range or filters, or schedule a new call.</span></div>;

  const choose = (fn: () => void) => {
    setOpenMenuId(null);
    fn();
  };

  return (
    <div className="task-table-wrap" ref={tableRef}>
      <table className="task-table">
        <thead>
          <tr>
            <th>S.No</th>
            <th>Time</th>
            <th>Call Type</th>
            <th>Member Name</th>
            <th>Member Mobile</th>
            <th>Call Status</th>
            <th>Staff Name</th>
            <th>Info</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {grouped.map((group) => (
            <Fragment key={group.dayKey}>
              <tr className="date-group-row">
                <td colSpan={9}>{group.label}</td>
              </tr>
              {group.items.map(({ row, serial }) => {
                const isOpen = openMenuId === row.id;
                return (
                  <tr key={row.id} data-testid={`row-call-task-${row.id}`}>
                    <td className="row-number">{serial}</td>
                    <td className="task-time">{formatTime12(row.scheduledAt)}</td>
                    <td>{row.callType}</td>
                    <td className="member-cell">
                      <button type="button" className="member-name-link" onClick={() => onMemberClick(row)}>
                        {row.memberName}
                      </button>
                    </td>
                    <td>
                      <button type="button" className="mobile-link" onClick={() => onCall(row.mobile)} title={`Call ${row.memberName}`}>
                        {row.mobile || "—"}
                      </button>
                    </td>
                    <td>
                      <span className={`status-pill status-${row.displayStatus}`}>{statusLabel(row.displayStatus)}</span>
                      {row.outcome && <small className="outcome-label">{humanize(row.outcome)}</small>}
                    </td>
                    <td className="assignee-cell">
                      {row.assignedTo ? (
                        <><UserRound className="h-3 w-3" />{row.assignedTo}</>
                      ) : (
                        <span className="unassigned">Unassigned</span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="info-circle-btn"
                        title="View call information"
                        aria-label={`Info for ${row.memberName}`}
                        onClick={() => onDetails(row)}
                        data-testid={`button-info-task-${row.id}`}
                      >
                        <Info className="h-4 w-4" />
                      </button>
                    </td>
                    <td>
                      <div className={`select-action-menu${isOpen ? " is-open" : ""}`}>
                        <button
                          type="button"
                          className="select-action-trigger"
                          aria-expanded={isOpen}
                          aria-haspopup="menu"
                          data-testid={`button-select-task-${row.id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenMenuId(isOpen ? null : row.id);
                          }}
                        >
                          <span>Select</span>
                          <ChevronDown className="h-3.5 w-3.5" />
                        </button>
                        {isOpen && (
                          <div className="select-action-dropdown" role="menu">
                            <button type="button" role="menuitem" onClick={() => choose(() => onUpdateCall(row))} data-testid={`action-update-call-${row.id}`}>Update Call</button>
                            <button type="button" role="menuitem" onClick={() => choose(() => onServiceCard(row))} data-testid={`action-service-card-${row.id}`}>Service Card</button>
                            <button type="button" role="menuitem" onClick={() => choose(() => onPayments(row))} data-testid={`action-payments-${row.id}`}>Payments</button>
                            <button type="button" role="menuitem" onClick={() => choose(() => onNewInvoice(row))} data-testid={`action-new-invoice-${row.id}`}>New Invoice</button>
                            <button type="button" role="menuitem" onClick={() => choose(() => onRenew(row))} data-testid={`action-renew-${row.id}`}>Renew</button>
                            <button type="button" role="menuitem" onClick={() => choose(() => onPaymentLink(row))} data-testid={`action-payment-link-${row.id}`}>Payment Link</button>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ModalError({ message }: { message: string }) { return message ? <div className="modal-error" role="alert"><AlertTriangle className="h-4 w-4" />{message}</div> : null; }
function ModalActions({ busy, onCancel, submitLabel, disabled = false }: { busy: boolean; onCancel: () => void; submitLabel: string; disabled?: boolean }) { return <footer className="modal-actions"><button type="button" className={buttonClass} onClick={onCancel}>Cancel</button><button type="submit" className="board-primary" disabled={busy || disabled}>{busy ? <RotateCcw className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}{busy ? "Saving…" : submitLabel}</button></footer>; }
function DetailField({ label, value }: { label: string; value: string }) { return <div className="detail-field"><span>{label}</span><b>{value}</b></div>; }
function statusLabel(status: string) { return status === "missed" ? "Missed" : status === "attempted" ? "Attempted" : "Upcoming"; }
function humanize(value: string) { return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()); }

export function AdminEnquiryCallTaskboard({ embedded = false }: { embedded?: boolean } = {}) {
  return <EnquiryCallTaskboard portal="admin" embedded={embedded} />;
}
export function StaffEnquiryCallTaskboard({ staff }: { staff: StaffUser }) {
  const allowed = hasStaffPermission(staff.permissions, "enquiry_calls.manage");
  if (!allowed) return <StaffLayout title="Taskboard"><div className="board-access"><AlertTriangle className="h-5 w-5" /><b>Access restricted</b><span>Turn on the Enquiry call tasks switch in Staff Management to use this page.</span><Link href="/staff" className="board-access-link">Return to staff home</Link></div></StaffLayout>;
  return <EnquiryCallTaskboard portal="staff" />;
}
export function PartnerEnquiryCallTaskboard({ partner }: { partner: Partner }) {
  const allowed = !partner.isStaff || (partner.permissions ?? []).includes("bookings");
  if (!allowed) return <PartnerLayout title="Taskboard"><div className="board-access"><AlertTriangle className="h-5 w-5" /><b>Access restricted</b><span>Bookings permission is required to access enquiry call tasks.</span><Link href="/partner" className="board-access-link">Return to partner home</Link></div></PartnerLayout>;
  return <EnquiryCallTaskboard portal="partner" />;
}
