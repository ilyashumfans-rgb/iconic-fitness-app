import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Eye, FileSpreadsheet, Loader2, Mail, MessageCircle, Pencil, Printer, RefreshCw, Trash2, X } from "lucide-react";
import * as XLSX from "xlsx";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { MemberBillStep, type EmployeeDiscountInfo, type MemberBillInput } from "./MemberBillStep";
import type { StaffMembershipPackage } from "@/lib/staffApi";
import type {
  PackageBookingRow,
  PartnerIncentiveStaffOption,
  PtMembershipPaymentRow,
} from "@/lib/partnerApi";
import type { PartnerPackageBookingInvoiceDocumentLink } from "@workspace/api-client-react";
import { useDeliverPartnerOnlineInvoice } from "@workspace/api-client-react";
import { invoiceLogoUrl, memberBillInvoiceHtml, type MemberBillInvoiceData } from "@/lib/memberBillInvoiceHtml";

export type BillNoteStatus = "none" | "pending" | "approved" | "rejected";

export type MemberBillRow = {
  id: number;
  gymId: number;
  gymName: string | null;
  mobile: string;
  memberName: string;
  invoiceDate: string;
  salesRep: string;
  billType: string;
  services: string;
  payModes: string;
  createdBy: string;
  subtotalInr: number;
  taxInr: number | null;
  discountInr: number;
  totalInr: number;
  paidInr: number;
  pendingInr: number;
  customerNotes: string;
  customerNotesStatus: BillNoteStatus;
  employeeDiscountCode: string;
  createdAt: string;
  emailStatus?: "pending" | "sending" | "sent" | "failed" | "needs_setup" | "skipped";
  emailError?: string | null;
  whatsappStatus?: "pending" | "sending" | "sent" | "failed" | "needs_setup" | "skipped";
  whatsappError?: string | null;
  manualEmailStatus?: "pending" | "sending" | "sent" | "failed";
  manualWhatsappStatus?: "pending" | "sending" | "sent" | "failed";
  source?: "desk" | "membership" | "ptMembership";
  onlineBookingId?: number;
  trainerBookingId?: number;
  items?: Array<{ serviceName?: string; description?: string; totalInr?: number }>;
  paymentTimestamp?: string | null;
  incentiveStaffId?: number | null;
  incentiveStaffName?: string | null;
  invoiceStatus?: PackageBookingRow["invoiceStatus"];
  invoiceNumber?: string | null;
  paymentStatus?: PackageBookingRow["status"];
};

const money = (value: number) =>
  `₹ ${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dmy = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split("-").reverse().join("-") : iso);
const istDate = (date: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
const paidDate = (row: MemberBillRow) =>
  row.paidInr > 0
    ? dmy(istDate(new Date(row.paymentTimestamp ?? row.createdAt)))
    : "—";
const billTypeLabel = (type: string) =>
  type === "package" ? "Package" : type === "deal" ? "Deal" : "New Sales";

type Period = "today" | "yesterday" | "7d" | "month" | "lastMonth" | "all";
type MemberPendingSummary = {
  key: string;
  gymId: number;
  gymName: string | null;
  memberName: string;
  mobile: string;
  openBills: number;
  paidInr: number;
  pendingInr: number;
  totalInr: number;
  ptPaidInr: number;
  ptPendingInr: number;
  membershipPaidInr: number;
  membershipPendingInr: number;
  representativeRow: MemberBillRow;
};

const PERIODS: { id: Period; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "7d", label: "Last 7 days" },
  { id: "month", label: "This month" },
  { id: "lastMonth", label: "Last month" },
  { id: "all", label: "All" },
];

function rangeFor(period: Period): { from: string; to: string } {
  const today = istDate(new Date());
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  const shift = (days: number) => istDate(new Date(Date.UTC(y, m - 1, d + days, 6)));
  switch (period) {
    case "today":
      return { from: today, to: today };
    case "yesterday":
      return { from: shift(-1), to: shift(-1) };
    case "7d":
      return { from: shift(-6), to: today };
    case "month":
      return { from: `${today.slice(0, 8)}01`, to: today };
    case "lastMonth": {
      const first = new Date(Date.UTC(y, m - 2, 1, 6));
      const last = new Date(Date.UTC(y, m - 1, 0, 6));
      return { from: istDate(first), to: istDate(last) };
    }
    default:
      return { from: "", to: "" };
  }
}

function summarizePendingMembers(
  rows: MemberBillRow[],
  search: string,
  category: "all" | "ptMembership",
): MemberPendingSummary[] {
  const query = search.trim().toLowerCase();
  const rawQueryDigits = query.replace(/\D/g, "");
  const queryDigits =
    rawQueryDigits.length > 10 ? rawQueryDigits.slice(-10) : rawQueryDigits;
  const groups = new Map<string, MemberPendingSummary>();
  const paidPtByMember = new Map<string, number>();

  const keyFor = (row: MemberBillRow) => {
    const digits = row.mobile.replace(/\D/g, "");
    const identity = digits ? digits.slice(-10) : `bill-${row.source ?? "desk"}-${row.id}`;
    return `${row.gymId}:${identity}`;
  };
  for (const row of rows) {
    if (row.paymentStatus === "failed") continue;
    const ptPaid = roundMoney(row.paidInr * ptMembershipShare(row));
    if (ptPaid <= 0) continue;
    const key = keyFor(row);
    paidPtByMember.set(key, (paidPtByMember.get(key) ?? 0) + ptPaid);
  }

  for (const row of rows) {
    if (row.pendingInr <= 0 || row.paymentStatus === "failed") continue;
    const ptRatio = ptMembershipShare(row);
    const ptPaidInr = roundMoney(row.paidInr * ptRatio);
    const ptPendingInr = roundMoney(row.pendingInr * ptRatio);
    const membershipPaidInr = roundMoney(row.paidInr - ptPaidInr);
    const membershipPendingInr = roundMoney(row.pendingInr - ptPendingInr);
    const paidInr = category === "ptMembership" ? ptPaidInr : row.paidInr;
    const pendingInr = category === "ptMembership" ? ptPendingInr : row.pendingInr;
    const totalInr = category === "ptMembership"
      ? roundMoney(ptPaidInr + ptPendingInr)
      : row.totalInr;
    if (pendingInr <= 0) continue;

    const key = keyFor(row);
    const current = groups.get(key);
    if (current) {
      current.openBills += 1;
      current.paidInr += paidInr;
      current.pendingInr += pendingInr;
      current.totalInr += totalInr;
      current.ptPaidInr += ptPaidInr;
      current.ptPendingInr += ptPendingInr;
      current.membershipPaidInr += membershipPaidInr;
      current.membershipPendingInr += membershipPendingInr;
      if (
        Date.parse(row.createdAt) >
        Date.parse(current.representativeRow.createdAt)
      ) {
        current.representativeRow = row;
        current.memberName = row.memberName || current.memberName;
        current.mobile = row.mobile || current.mobile;
        current.gymName = row.gymName ?? current.gymName;
      }
      continue;
    }

    groups.set(key, {
      key,
      gymId: row.gymId,
      gymName: row.gymName,
      memberName: row.memberName,
      mobile: row.mobile,
      openBills: 1,
      paidInr,
      pendingInr,
      totalInr,
      ptPaidInr,
      ptPendingInr,
      membershipPaidInr,
      membershipPendingInr,
      representativeRow: row,
    });
  }

  return [...groups.values()]
    .map((member) => {
      member.ptPaidInr = paidPtByMember.get(member.key) ?? member.ptPaidInr;
      if (category === "ptMembership") {
        member.paidInr = member.ptPaidInr;
        member.totalInr = roundMoney(member.paidInr + member.pendingInr);
      }
      return member;
    })
    .filter((member) => {
      if (!query) return true;
      return (
        member.memberName.toLowerCase().includes(query) ||
        (queryDigits.length >= 3 &&
          member.mobile.replace(/\D/g, "").includes(queryDigits))
      );
    })
    .sort(
      (left, right) =>
        right.pendingInr - left.pendingInr ||
        left.memberName.localeCompare(right.memberName),
    );
}

function roundMoney(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function isPtLine(line: { serviceName?: string; description?: string }): boolean {
  const names = [line.serviceName, line.description].filter(
    (value): value is string => typeof value === "string" && value.trim().length > 0,
  );
  return names.some((value) => /\bpt\b|personal[\s_-]*train/i.test(value));
}

function ptMembershipShare(row: MemberBillRow): number {
  if (row.source === "ptMembership" || row.trainerBookingId !== undefined) return 1;
  if (row.source === "membership") return 0;
  const lines = Array.isArray(row.items) ? row.items : [];
  let pt = 0;
  let membership = 0;
  for (const line of lines) {
    const amount = Number(line.totalInr);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    if (isPtLine(line)) pt += amount;
    else membership += amount;
  }
  const total = pt + membership;
  if (total > 0) return pt / total;
  if (lines.length > 0 && lines.every(isPtLine)) return 1;
  return /\bpt\b|personal[\s_-]*train/i.test(row.services) ? 1 : 0;
}

export function NoteStatusBadge({ status }: { status: BillNoteStatus }) {
  if (status === "none") return <span className="text-zinc-400">—</span>;
  const styles: Record<Exclude<BillNoteStatus, "none">, string> = {
    pending: "border-amber-200 bg-amber-50 text-amber-700",
    approved: "border-emerald-200 bg-emerald-50 text-emerald-700",
    rejected: "border-red-200 bg-red-50 text-red-700",
  };
  const labels = { pending: "Unapproved", approved: "Approved", rejected: "Rejected" } as const;
  return (
    <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${styles[status]}`} data-testid={`badge-note-${status}`}>
      {labels[status]}
    </span>
  );
}

function deliveryStatusPresentation(status: MemberBillRow["emailStatus"]) {
  switch (status) {
    case "sent":
      return { label: "Sent", className: "text-emerald-600" };
    case "failed":
      return { label: "Failed", className: "text-red-600" };
    case "needs_setup":
      return { label: "Needs setup", className: "text-amber-600" };
    case "sending":
      return { label: "Sending", className: "text-amber-600" };
    case "skipped":
      return { label: "Skipped", className: "text-zinc-400" };
    case "pending":
      return { label: "Pending", className: "text-amber-600" };
    default:
      return { label: "Unavailable", className: "text-zinc-400" };
  }
}

const th = "border border-zinc-200 px-2 py-2 text-left align-bottom font-semibold";
const td = "border border-zinc-200 px-2 py-2 align-top";

export type MemberBillEditApi = {
  loadPackages: (gymId: number) => Promise<StaffMembershipPackage[]>;
  loadOptions: (gymId: number) => Promise<{
    team: string[];
    trainers: string[];
    branch: { name: string; address: string } | null;
  }>;
  save: (id: number, bill: MemberBillInput) => Promise<unknown>;
  lookupEmployeeDiscount: (code: string) => Promise<EmployeeDiscountInfo>;
};

type MemberBillEditorState = {
  id: number;
  bill: MemberBillInput;
  employeeDiscount: EmployeeDiscountInfo | null;
  packages: StaffMembershipPackage[];
  branch: { name: string; address: string } | null;
  salesRepOptions: string[];
};

type IncentiveEditorState = {
  bookingId: number;
  staffId: number | null;
  staffOptions: PartnerIncentiveStaffOption[];
};

function onlinePurchaseToBillRow(booking: PackageBookingRow): MemberBillRow | null {
  const paidAt = booking.status === "paid" ? booking.paidAt || booking.createdAt : booking.createdAt;
  const paymentDate = new Date(paidAt);
  if (Number.isNaN(paymentDate.getTime())) return null;
  const isPaid = booking.status === "paid";

  return {
    id: booking.id,
    gymId: booking.gymId,
    gymName: booking.gymName,
    mobile: booking.mobile,
    memberName: booking.memberName,
    invoiceDate: istDate(paymentDate),
    salesRep: booking.incentiveStaffName ?? "",
    billType: "package",
    services: [booking.serviceName, booking.packageName].filter(Boolean).join(" · "),
    payModes: isPaid ? "Online checkout" : `Online checkout · ${booking.status === "failed" ? "Failed" : "Pending"}`,
    createdBy: "Online checkout",
    subtotalInr: booking.amountInr,
    taxInr: null,
    discountInr: 0,
    totalInr: booking.amountInr,
    paidInr: isPaid ? booking.amountInr : 0,
    pendingInr: isPaid ? 0 : booking.amountInr,
    customerNotes: "",
    customerNotesStatus: "none",
    employeeDiscountCode: "",
    createdAt: booking.createdAt,
    source: "membership",
    paymentStatus: booking.status,
    onlineBookingId: booking.id,
    paymentTimestamp: paidAt,
    incentiveStaffId: booking.incentiveStaffId ?? null,
    incentiveStaffName: booking.incentiveStaffName ?? null,
    invoiceStatus: booking.invoiceStatus,
    invoiceNumber: booking.invoiceNumber,
    emailStatus: booking.emailStatus,
    whatsappStatus: booking.whatsappStatus,
    manualEmailStatus: booking.manualEmailStatus,
    manualWhatsappStatus: booking.manualWhatsappStatus,
  };
}

function onlinePtPurchaseToBillRow(booking: PtMembershipPaymentRow): MemberBillRow | null {
  const paymentTimestamp = booking.status === "paid"
    ? booking.paidAt || booking.createdAt
    : booking.createdAt;
  const date = new Date(paymentTimestamp);
  if (Number.isNaN(date.getTime())) return null;
  const isPaid = booking.status === "paid";
  const amountInr = Number(booking.amountInr) || 0;
  return {
    id: booking.memberBillId ?? -booking.id,
    gymId: booking.gymId,
    gymName: booking.gymName,
    mobile: booking.mobile,
    memberName: booking.memberName,
    invoiceDate: istDate(date),
    salesRep: "",
    billType: "package",
    services: [booking.serviceName || "Personal Training", booking.packageName]
      .filter(Boolean)
      .join(" · "),
    payModes: "Online checkout",
    createdBy: "Online checkout",
    subtotalInr: amountInr,
    taxInr: 0,
    discountInr: 0,
    totalInr: amountInr,
    paidInr: isPaid ? amountInr : 0,
    pendingInr: isPaid ? 0 : amountInr,
    customerNotes: "",
    customerNotesStatus: "none",
    employeeDiscountCode: "",
    createdAt: booking.createdAt,
    source: "ptMembership",
    trainerBookingId: booking.id,
    paymentTimestamp,
  };
}

/** Service Payments report combining desk bills and confirmed online package purchases. */
export function MemberBillsPanel({
  load,
  loadBill,
  showBranch = false,
  showDeliveryActions = false,
  showOnlineDeliveryActions,
  onOpenMember,
  editApi,
  loadMembershipPayments,
  loadPtMembershipPayments,
  loadOnlineInvoiceDocument,
  loadIncentiveStaff,
  assignIncentiveStaff,
  deliverInvoice,
  deletePendingBill,
}: {
  load: (range: { from: string; to: string }) => Promise<MemberBillRow[]>;
  loadBill: (id: number) => Promise<MemberBillInvoiceData>;
  showBranch?: boolean;
  showDeliveryActions?: boolean;
  showOnlineDeliveryActions?: boolean;
  onOpenMember?: (row: MemberBillRow) => Promise<void> | void;
  editApi?: MemberBillEditApi;
  loadMembershipPayments?: () => Promise<PackageBookingRow[]>;
  loadPtMembershipPayments?: () => Promise<PtMembershipPaymentRow[]>;
  loadOnlineInvoiceDocument?: (
    bookingId: number,
  ) => Promise<PartnerPackageBookingInvoiceDocumentLink>;
  loadIncentiveStaff?: (gymId: number) => Promise<PartnerIncentiveStaffOption[]>;
  assignIncentiveStaff?: (bookingId: number, staffId: number | null) => Promise<unknown>;
  deliverInvoice?: (id: number, channel: "email" | "whatsapp") => Promise<{
    status: string;
    error: string | null;
  }>;
  deletePendingBill?: (row: MemberBillRow) => Promise<unknown>;
}) {
  const onlineDelivery = useDeliverPartnerOnlineInvoice();
  const [deliveryNotice, setDeliveryNotice] = useState<string | null>(null);
  const [period, setPeriod] = useState<Period>("today");
  const [rows, setRows] = useState<MemberBillRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [modeFilter, setModeFilter] = useState("");
  const [invoice, setInvoice] = useState<{ id: number; html: string; print: boolean } | null>(null);
  const [openingId, setOpeningId] = useState<number | null>(null);
  const [openingMemberId, setOpeningMemberId] = useState<number | null>(null);
  const [editor, setEditor] = useState<MemberBillEditorState | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [incentiveEditor, setIncentiveEditor] = useState<IncentiveEditorState | null>(null);
  const [incentiveLoadingId, setIncentiveLoadingId] = useState<number | null>(null);
  const [incentiveSaving, setIncentiveSaving] = useState(false);
  const [incentiveError, setIncentiveError] = useState<string | null>(null);
  const [deliveryBusyKey, setDeliveryBusyKey] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<
    "paid" | "pending" | "membersPending"
  >("paid");
  const [pendingCategory, setPendingCategory] = useState<"all" | "ptMembership">("all");
  const loadedPeriodRef = useRef<Period | null>(null);
  const refreshRequestRef = useRef(0);
  const frameRef = useRef<HTMLIFrameElement>(null);

  const refresh = useCallback(async () => {
    const requestId = ++refreshRequestRef.current;
    setLoading(true);
    setError(null);
    try {
      const requestedPeriod: Period =
        activeView === "membersPending" ? "all" : period;
      const range = rangeFor(requestedPeriod);
      if (loadedPeriodRef.current !== requestedPeriod) setRows(null);
      const [deskResult, membershipResult, ptResult] = await Promise.allSettled([
        load(range),
        loadMembershipPayments?.() ?? Promise.resolve([]),
        loadPtMembershipPayments?.() ?? Promise.resolve([]),
      ]);
      if (deskResult.status === "rejected") throw deskResult.reason;
      if (requestId !== refreshRequestRef.current) return;
      const deskBills = deskResult.value;
      if (membershipResult.status === "rejected") {
        setRows(deskBills);
        loadedPeriodRef.current = requestedPeriod;
        setError("Online membership purchases could not load. Desk payments are shown.");
        return;
      }
      const membershipPayments = membershipResult.value;
      const onlineRows = membershipPayments
        .map(onlinePurchaseToBillRow)
        .filter((row): row is MemberBillRow => {
          if (!row) return false;
          return (!range.from || row.invoiceDate >= range.from) &&
            (!range.to || row.invoiceDate <= range.to);
        });
      if (requestId !== refreshRequestRef.current) return;
      const deskPtBookingIds = new Set(
        deskBills
          .map((row) => row.trainerBookingId)
          .filter((id): id is number => id !== undefined),
      );
      const ptOnlineRows = ptResult.status === "fulfilled"
        ? ptResult.value
            .map(onlinePtPurchaseToBillRow)
            .filter((row): row is MemberBillRow => {
              if (!row || row.trainerBookingId === undefined || deskPtBookingIds.has(row.trainerBookingId)) return false;
              return (!range.from || row.invoiceDate >= range.from) &&
                (!range.to || row.invoiceDate <= range.to);
            })
        : [];
      setRows([...deskBills, ...onlineRows, ...ptOnlineRows]);
      loadedPeriodRef.current = requestedPeriod;
      if (ptResult.status === "rejected") {
        setError("Online PT purchases could not load. Saved invoices and other payments are shown.");
      }
    } catch (loadError) {
      if (requestId === refreshRequestRef.current) {
        setError(loadError instanceof Error ? loadError.message : "Could not load payments.");
      }
    } finally {
      if (requestId === refreshRequestRef.current) setLoading(false);
    }
  }, [activeView, load, loadMembershipPayments, loadPtMembershipPayments, period]);
  useEffect(() => {
    void refresh();
    if (!loadMembershipPayments && !loadPtMembershipPayments) return;
    const timer = window.setInterval(() => void refresh(), 30_000);
    return () => window.clearInterval(timer);
  }, [refresh, loadMembershipPayments, loadPtMembershipPayments]);

  const openInvoice = async (id: number, print: boolean) => {
    setOpeningId(id);
    setError(null);
    try {
      const bill = await loadBill(id);
      setInvoice({ id, html: memberBillInvoiceHtml(bill, { logoUrl: invoiceLogoUrl() }), print });
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : "Could not open the invoice.");
    } finally {
      setOpeningId(null);
    }
  };

  const openOnlineInvoice = async (row: MemberBillRow, print: boolean) => {
    if (
      row.source !== "membership" ||
      row.onlineBookingId === undefined ||
      !loadOnlineInvoiceDocument
    ) {
      return;
    }
    const popup = window.open("about:blank", "_blank");
    if (!popup) {
      setError("Allow pop-ups to open or print this online invoice.");
      return;
    }
    popup.opener = null;
    setOpeningId(row.id);
    setError(null);
    try {
      const { url } = await loadOnlineInvoiceDocument(row.onlineBookingId);
      const documentUrl = new URL(url, window.location.origin);
      if (documentUrl.origin !== window.location.origin) {
        throw new Error("The invoice link did not match this site.");
      }
      popup.location.replace(documentUrl.href);
    } catch (openError) {
      popup.close();
      setError(
        openError instanceof Error
          ? openError.message
          : print
            ? "Could not open the invoice for printing."
            : "Could not open the invoice.",
      );
    } finally {
      setOpeningId(null);
    }
  };

  const sendInvoice = async (row: MemberBillRow, channel: "email" | "whatsapp") => {
    if (deliveryBusyKey !== null) return;
    if (row.source === "membership" &&
        ["sent", "sending"].includes((channel === "email" ? row.manualEmailStatus : row.manualWhatsappStatus) ?? "")) return;
    if (row.source !== "membership" && !deliverInvoice) return;
    if (row.source === "membership" && !window.confirm(`Send this invoice to the member by ${channel}?`)) return;
    const key = row.source === "membership"
      ? `membership:${row.id}:${channel}`
      : `${row.id}:${channel}`;
    setDeliveryBusyKey(key);
    setDeliveryNotice(null);
    setError(null);
    try {
      const result = row.source === "membership"
        ? await onlineDelivery.mutateAsync({ bookingId: row.onlineBookingId!, data: { channel } })
        : await deliverInvoice!(row.id, channel);
      await refresh();
      if (result.status !== "sent") {
        setError(result.error || `The invoice could not be sent by ${channel}.`);
      } else {
        setDeliveryNotice(`Invoice sent by ${channel}.`);
      }
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "Invoice delivery failed.");
    } finally {
      setDeliveryBusyKey(null);
    }
  };

  const openEditor = async (row: MemberBillRow) => {
    if (!editApi || row.source === "membership" || row.source === "ptMembership") return;
    setOpeningId(row.id);
    setError(null);
    setEditError(null);
    try {
      const [details, packages, options] = await Promise.all([
        loadBill(row.id),
        editApi.loadPackages(row.gymId),
        editApi.loadOptions(row.gymId),
      ]);
      if (!details.editData) throw new Error("This invoice cannot be edited because its original details are missing.");
      const { employeeDiscount, ...bill } = details.editData;
      setEditor({
        id: row.id,
        bill,
        employeeDiscount,
        packages,
        branch: options.branch ?? { name: details.branchName, address: details.branchAddress },
        salesRepOptions: options.team,
      });
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : "Could not open this invoice for editing.");
    } finally {
      setOpeningId(null);
    }
  };

  const saveEditedBill = async (bill: MemberBillInput) => {
    if (!editApi || !editor) return;
    setEditSaving(true);
    setEditError(null);
    try {
      await editApi.save(editor.id, bill);
      setEditor(null);
      await refresh();
    } catch (saveError) {
      setEditError(saveError instanceof Error ? saveError.message : "Could not save invoice changes.");
    } finally {
      setEditSaving(false);
    }
  };

  const openIncentiveEditor = async (row: MemberBillRow) => {
    if (
      row.source !== "membership" ||
      row.onlineBookingId === undefined ||
      !loadIncentiveStaff
    ) return;
    setIncentiveLoadingId(row.onlineBookingId);
    setIncentiveError(null);
    try {
      const staffOptions = (await loadIncentiveStaff(row.gymId)).filter(
        (staff) => staff.staffCategory === "sales_experts" && staff.isActive,
      );
      const currentStaff = row.incentiveStaffId
        ? {
            id: row.incentiveStaffId,
            name: row.incentiveStaffName || "Previously assigned Sales expert",
            staffCategory: "sales_experts",
            isActive: false,
          }
        : null;
      const options = currentStaff && !staffOptions.some((staff) => staff.id === currentStaff.id)
        ? [currentStaff, ...staffOptions]
        : staffOptions;
      setIncentiveEditor({
        bookingId: row.onlineBookingId,
        staffId: row.incentiveStaffId ?? null,
        staffOptions: options,
      });
    } catch (openError) {
      setError(
        openError instanceof Error
          ? openError.message
          : "Could not load this branch's Sales experts.",
      );
    } finally {
      setIncentiveLoadingId(null);
    }
  };

  const saveIncentiveAssignment = async () => {
    if (!incentiveEditor || !assignIncentiveStaff) return;
    setIncentiveSaving(true);
    setIncentiveError(null);
    try {
      await assignIncentiveStaff(incentiveEditor.bookingId, incentiveEditor.staffId);
      const selectedStaff = incentiveEditor.staffOptions.find(
        (staff) => staff.id === incentiveEditor.staffId,
      );
      setRows((current) =>
        current?.map((row) =>
          row.source === "membership" && row.onlineBookingId === incentiveEditor.bookingId
            ? {
                ...row,
                salesRep: selectedStaff?.name ?? "",
                incentiveStaffId: selectedStaff?.id ?? null,
                incentiveStaffName: selectedStaff?.name ?? null,
              }
            : row,
        ) ?? null,
      );
      setIncentiveEditor(null);
    } catch (saveError) {
      setIncentiveError(
        saveError instanceof Error ? saveError.message : "Could not save incentive credit.",
      );
    } finally {
      setIncentiveSaving(false);
    }
  };

  const openMember = async (row: MemberBillRow) => {
    if (!onOpenMember) return;
    setOpeningMemberId(row.id);
    setError(null);
    try {
      await onOpenMember(row);
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : "Could not open this member profile.");
    } finally {
      setOpeningMemberId(null);
    }
  };

  const modes = useMemo(
    () => [...new Set((rows ?? []).flatMap((row) => row.payModes.split(", ").filter(Boolean)))].sort(),
    [rows],
  );
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    return (rows ?? []).filter((row) => {
      if (modeFilter && !row.payModes.split(", ").includes(modeFilter)) return false;
      if (!q) return true;
      return (
        row.memberName.toLowerCase().includes(q) ||
        (digits.length >= 3 && row.mobile.includes(digits)) ||
        String(row.onlineBookingId ?? row.id) === q.replace(/^#/, "")
      );
    });
  }, [rows, search, modeFilter]);
  const paidRows = useMemo(
    () => filteredRows.filter((row) => row.pendingInr <= 0 && row.paidInr > 0),
    [filteredRows],
  );
  const pendingRows = useMemo(
    () => filteredRows.filter((row) => row.pendingInr > 0 || row.paidInr <= 0),
    [filteredRows],
  );
  const allPendingMemberRows = useMemo(
    () => summarizePendingMembers(rows ?? [], search, "all"),
    [rows, search],
  );
  const ptPendingMemberRows = useMemo(
    () => summarizePendingMembers(rows ?? [], search, "ptMembership"),
    [rows, search],
  );
  const memberPendingRows =
    pendingCategory === "ptMembership" ? ptPendingMemberRows : allPendingMemberRows;
  const shown =
    activeView === "paid"
      ? paidRows
      : activeView === "pending"
        ? pendingRows
        : [];

  const summary = useMemo(() => {
    if (activeView === "membersPending") {
      return {
        count: memberPendingRows.length,
        sales: memberPendingRows.reduce((total, row) => total + row.paidInr, 0),
        pending: memberPendingRows.reduce(
          (total, row) => total + row.pendingInr,
          0,
        ),
        total: memberPendingRows.reduce((total, row) => total + row.totalInr, 0),
        ptPaid: memberPendingRows.reduce((total, row) => total + row.ptPaidInr, 0),
        ptPending: memberPendingRows.reduce((total, row) => total + row.ptPendingInr, 0),
      };
    }
    const sum = (pick: (row: MemberBillRow) => number) => shown.reduce((total, row) => total + pick(row), 0);
    return {
      count: shown.length,
      sales: sum((row) => row.paidInr),
      pending: sum((row) => row.pendingInr),
      total: sum((row) => row.totalInr),
      ptPaid: 0,
      ptPending: 0,
    };
  }, [activeView, memberPendingRows, shown]);

  const removePendingBill = async (row: MemberBillRow) => {
    if (
      !deletePendingBill ||
      row.source === "ptMembership" ||
      (row.pendingInr <= 0 && row.paidInr > 0) ||
      deletingKey
    ) return;
    const key = row.source === "membership"
      ? `membership-${row.onlineBookingId ?? row.id}`
      : `bill-${row.id}`;
    const collectedNote = row.paidInr > 0
      ? ` This bill already has ${money(row.paidInr)} recorded as paid; deleting it will remove that payment history too.`
      : "";
    if (!window.confirm(`Delete this pending bill for ${row.memberName}? This cannot be undone.${collectedNote}`)) return;
    setDeletingKey(key);
    setError(null);
    try {
      await deletePendingBill(row);
      await refresh();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete this pending bill.");
    } finally {
      setDeletingKey(null);
    }
  };

  const exportExcel = () => {
    const sheet = XLSX.utils.json_to_sheet(
      activeView === "membersPending"
        ? memberPendingRows.map((member, index) => ({
            "S.No": index + 1,
            ...(showBranch ? { "Branch Location": member.gymName ?? "" } : {}),
            "Member Name": member.memberName,
            "Contact Number": member.mobile,
            "Open Bills": member.openBills,
            "Paid on Open Bills": member.paidInr,
            "Pending Balance": member.pendingInr,
            "PT Paid": member.ptPaidInr,
            "PT Pending Balance": member.ptPendingInr,
            "Membership Paid on Open Bills": member.membershipPaidInr,
            "Membership Pending Balance": member.membershipPendingInr,
            "Open Bill Total": member.totalInr,
          }))
        : shown.map((row, index) => ({
            "S.No": index + 1,
            "Bill / Purchase No": row.trainerBookingId !== undefined
              ? `PT Online #${row.trainerBookingId}`
              : row.onlineBookingId === undefined ? row.id : `Online #${row.onlineBookingId}`,
            "Paid Date": paidDate(row),
            "Purchase Date": dmy(row.invoiceDate),
            Type: billTypeLabel(row.billType),
            "Payment Source": row.source === "membership" || row.source === "ptMembership" ? "Online checkout" : "Branch / desk",
            ...(showBranch ? { "Branch Location": row.gymName ?? "" } : {}),
            "Member Name": row.memberName,
            "Contact Number": row.mobile,
            "Service Variation Name": row.services,
            "Sales Rep Name": row.salesRep,
            "Incentive Staff": row.incentiveStaffName ?? "",
            "Created By": row.createdBy,
            Amount: row.subtotalInr,
            "Tax Amount": row.taxInr ?? "",
            "Final Amount": row.totalInr,
            Paid: row.paidInr,
            Pending: row.pendingInr,
            "Pay Mode": row.payModes,
            "Customer Note": row.customerNotes,
            "Note Status": row.customerNotesStatus === "pending" ? "Unapproved" : row.customerNotesStatus,
          })),
    );
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Service Payments");
    XLSX.writeFile(
      book,
      `service-payments-${activeView === "membersPending" ? pendingCategory === "ptMembership" ? "pt-members-pending" : "members-pending" : activeView}-${activeView === "membersPending" ? "all" : period}.xlsx`,
    );
  };

  return (
    <div data-testid="panel-member-bills" className="text-[13px] text-zinc-800">
      <div className="grid gap-3 border-b border-zinc-200 pb-3 lg:grid-cols-[minmax(0,320px)_1fr] lg:items-center">
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(searchInput);
          }}
        >
          <input
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder={
              activeView === "membersPending"
                ? "Search by member name or mobile"
                : "Search by Name/ Mobile Number/ Bill or purchase number"
            }
            aria-label={
              activeView === "membersPending"
                ? "Search pending members by name or mobile"
                : "Search payments"
            }
            className="h-8 min-w-0 flex-1 rounded border border-zinc-300 px-2 text-[12px] outline-none focus:border-[#ff6933]"
            data-testid="input-search-bills"
          />
          <button type="submit" className="h-8 rounded bg-[#ff6933] px-3 text-[12px] font-semibold text-white hover:bg-[#e85a28]">Go</button>
        </form>
        <div className="text-center">
          <p className="mb-1 font-semibold">
            {activeView === "paid"
              ? "Paid Service Payments"
              : activeView === "pending"
                ? "Pending Service Payments"
                : pendingCategory === "ptMembership"
                  ? "Members With Outstanding PT Balance"
                  : "Members With Outstanding Balance"}
          </p>
          <p data-testid="text-bills-summary">
            {activeView === "membersPending" ? (
              <>
                Members : <b>{summary.count}</b>
                <span className="mx-3">
                {pendingCategory === "ptMembership" ? "PT paid" : "Paid on open bills"} :
                  {" "}<b>{money(summary.sales)}</b>
                </span>
                {pendingCategory === "all" && (
                  <span className="mr-3">PT paid : <b>{money(summary.ptPaid)}</b></span>
                )}
                {pendingCategory === "ptMembership" ? "PT pending balance" : "Pending balance"} :
                {" "}<b>{money(summary.pending)}</b>
                {pendingCategory === "all" && (
                  <span className="ml-3">PT pending : <b>{money(summary.ptPending)}</b></span>
                )}
                <span className="ml-3">
                  {pendingCategory === "ptMembership" ? "PT paid + pending" : "Open bill total"} :
                  {" "}<b>{money(summary.total)}</b>
                </span>
              </>
            ) : (
              <>
                Payments : <b>{summary.count}</b>
                <span className="mx-3">Collected : <b>{money(summary.sales)}</b></span>
                Pending : <b>{money(summary.pending)}</b>
                <span className="ml-3">Total : <b>{money(summary.total)}</b></span>
              </>
            )}
          </p>
          {activeView === "membersPending" && (
            <p className="mt-1 text-xs text-zinc-500">
              One row per member · includes unpaid and partially paid bills across all dates.
            </p>
          )}
        </div>
      </div>

      <div className="flex gap-2 border-b border-zinc-200 py-2" role="tablist" aria-label="Bill status">
        <button
          type="button"
          role="tab"
          aria-selected={activeView === "paid"}
          onClick={() => setActiveView("paid")}
          className={`rounded-full px-3 py-1.5 text-[12px] font-semibold ${activeView === "paid" ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200" : "text-zinc-600 hover:bg-zinc-100"}`}
          data-testid="tab-paid-bills"
        >
          Paid <span className="ml-1 rounded-full bg-white/70 px-1.5 py-0.5 text-[10px]">{paidRows.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeView === "pending"}
          onClick={() => setActiveView("pending")}
          className={`rounded-full px-3 py-1.5 text-[12px] font-semibold ${activeView === "pending" ? "bg-amber-50 text-amber-800 ring-1 ring-amber-200" : "text-zinc-600 hover:bg-zinc-100"}`}
          data-testid="tab-pending-bills"
        >
          Pending <span className="ml-1 rounded-full bg-white/70 px-1.5 py-0.5 text-[10px]">{pendingRows.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeView === "membersPending"}
          onClick={() => setActiveView("membersPending")}
          className={`rounded-full px-3 py-1.5 text-[12px] font-semibold ${activeView === "membersPending" ? "bg-orange-50 text-orange-800 ring-1 ring-orange-200" : "text-zinc-600 hover:bg-zinc-100"}`}
          data-testid="tab-members-pending-bills"
        >
          Members Pending <span className="ml-1 rounded-full bg-white/70 px-1.5 py-0.5 text-[10px]">{memberPendingRows.length}</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2 border-b border-zinc-200 py-3">
        {activeView === "membersPending" ? (
          <span className="text-xs text-zinc-500">Showing all dates</span>
        ) : (
          <>
            <select value={period} onChange={(event) => setPeriod(event.target.value as Period)} aria-label="Period" className="h-8 w-40 rounded border border-zinc-300 bg-white px-2 text-[12px]" data-testid="select-bills-period">
              {PERIODS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
            <select value={modeFilter} onChange={(event) => setModeFilter(event.target.value)} aria-label="Pay mode" className="h-8 w-36 rounded border border-zinc-300 bg-white px-2 text-[12px]">
              <option value="">All pay modes</option>
              {modes.map((mode) => <option key={mode} value={mode}>{mode}</option>)}
            </select>
          </>
        )}
        <button type="button" onClick={refresh} disabled={loading} className="inline-flex h-8 items-center gap-1 rounded bg-[#ff6933] px-3 text-[12px] font-semibold text-white hover:bg-[#e85a28] disabled:opacity-60">
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Go
        </button>
        <button type="button" onClick={exportExcel} disabled={activeView === "membersPending" ? !memberPendingRows.length : !shown.length} className="inline-flex h-8 items-center gap-1 rounded bg-[#ff6933] px-3 text-[12px] font-semibold text-white hover:bg-[#e85a28] disabled:opacity-60" data-testid="button-export-bills">
          <FileSpreadsheet className="h-3.5 w-3.5" /> Export Excel
        </button>
      </div>

      {activeView === "membersPending" && (
        <div className="flex flex-wrap items-center justify-center gap-2 border-b border-zinc-200 py-2" role="group" aria-label="Pending membership type">
          <button
            type="button"
            aria-pressed={pendingCategory === "all"}
            onClick={() => setPendingCategory("all")}
            className={`rounded-full px-3 py-1.5 text-[12px] font-semibold ${pendingCategory === "all" ? "bg-orange-50 text-orange-800 ring-1 ring-orange-200" : "text-zinc-600 hover:bg-zinc-100"}`}
            data-testid="button-pending-all-memberships"
          >
            All memberships <span className="ml-1 rounded-full bg-white/70 px-1.5 py-0.5 text-[10px]">{allPendingMemberRows.length}</span>
          </button>
          <button
            type="button"
            aria-pressed={pendingCategory === "ptMembership"}
            onClick={() => setPendingCategory("ptMembership")}
            className={`rounded-full px-3 py-1.5 text-[12px] font-semibold ${pendingCategory === "ptMembership" ? "bg-violet-50 text-violet-800 ring-1 ring-violet-200" : "text-zinc-600 hover:bg-zinc-100"}`}
            data-testid="button-pending-pt-memberships"
          >
            PT Membership <span className="ml-1 rounded-full bg-white/70 px-1.5 py-0.5 text-[10px]">{ptPendingMemberRows.length}</span>
          </button>
        </div>
      )}

      {error && <p role="alert" className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</p>}
      {deliveryNotice && <p role="status" data-testid="status-invoice-delivery" className="mt-3 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-700">{deliveryNotice}</p>}
      {!rows && !error && <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-zinc-400" />}
      {rows && activeView === "membersPending" && memberPendingRows.length === 0 && (
        <p className="py-6 text-center text-zinc-500">
          {pendingCategory === "ptMembership"
            ? "No members have an outstanding PT membership balance."
            : "No members have an outstanding balance."}
        </p>
      )}
      {rows && activeView !== "membersPending" && shown.length === 0 && (
        <p className="py-6 text-center text-zinc-500">No {activeView} bills for this period.</p>
      )}
      {activeView === "membersPending" && memberPendingRows.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[1060px] border-collapse text-[12px]">
            <thead className="bg-zinc-50">
              <tr>
                <th className={th}>S.No</th>
                {showBranch && <th className={th}>Branch Location</th>}
                <th className={th}>Member Name</th>
                <th className={th}>Contact Number</th>
                <th className={`${th} text-right`}>{pendingCategory === "ptMembership" ? "Open PT Bills" : "Open Bills"}</th>
                {pendingCategory === "all" ? (
                  <>
                    <th className={`${th} text-right`}>Paid on Open Bills</th>
                    <th className={`${th} text-right`}>Pending Balance</th>
                    <th className={`${th} text-right`}>Membership Paid</th>
                    <th className={`${th} text-right`}>Membership Pending</th>
                  </>
                ) : null}
                <th className={`${th} text-right`}>PT Paid</th>
                <th className={`${th} text-right`}>PT Pending</th>
                {onOpenMember && <th className={th}>Profile</th>}
              </tr>
            </thead>
            <tbody>
              {memberPendingRows.map((member, index) => (
                <tr
                  key={member.key}
                  className="hover:bg-zinc-50"
                  data-testid={`row-member-pending-${member.gymId}-${member.mobile.replace(/\D/g, "") || member.representativeRow.id}`}
                >
                  <td className={td}>{index + 1}</td>
                  {showBranch && <td className={td}>{member.gymName ?? "—"}</td>}
                  <td className={`${td} font-medium`}>{member.memberName}</td>
                  <td className={td}>{member.mobile}</td>
                  <td className={`${td} text-right`}>{member.openBills}</td>
                  {pendingCategory === "all" ? (
                    <>
                      <td className={`${td} whitespace-nowrap text-right text-emerald-600`}>{money(member.paidInr)}</td>
                      <td className={`${td} whitespace-nowrap text-right font-semibold text-red-600`}>{money(member.pendingInr)}</td>
                      <td className={`${td} whitespace-nowrap text-right text-emerald-600`}>{money(member.membershipPaidInr)}</td>
                      <td className={`${td} whitespace-nowrap text-right font-semibold text-red-600`}>{money(member.membershipPendingInr)}</td>
                    </>
                  ) : null}
                  <td className={`${td} whitespace-nowrap text-right text-emerald-600`}>{money(member.ptPaidInr)}</td>
                  <td className={`${td} whitespace-nowrap text-right font-semibold text-red-600`}>{money(member.ptPendingInr)}</td>
                  {onOpenMember && (
                    <td className={td}>
                      <button
                        type="button"
                        onClick={() => void openMember(member.representativeRow)}
                        disabled={openingMemberId !== null}
                        className="rounded-md border border-zinc-300 px-2.5 py-1 text-xs font-semibold hover:bg-zinc-50 disabled:cursor-wait disabled:opacity-60"
                        data-testid={`button-open-member-pending-profile-${member.gymId}-${member.mobile.replace(/\D/g, "") || member.representativeRow.id}`}
                      >
                        {openingMemberId === member.representativeRow.id ? "Opening…" : "View profile"}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {activeView !== "membersPending" && shown.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[1250px] border-collapse text-[12px]">
            <thead className="bg-zinc-50">
              <tr>
                <th className={th}>S.No</th>
                <th className={th}>Bill / Purchase No</th>
                <th className={th}>Paid Date</th>
                <th className={th}>Purchase Date</th>
                <th className={th}>Type</th>
                {showBranch && <th className={th}>Branch Location</th>}
                <th className={th}>Member Name</th>
                <th className={th}>Contact Number</th>
                <th className={th}>Service Variation Name</th>
                <th className={th}>Sales Rep Name</th>
                <th className={th}>Created By</th>
                <th className={th}>Amount</th>
                <th className={th}>Tax Amount</th>
                <th className={th}>Final Amount</th>
                <th className={th}>Paid</th>
                <th className={th}>Pending</th>
                <th className={th}>Pay Mode</th>
                <th className={th}>Customer Note</th>
                <th className={th}>Invoice Details</th>
                {deletePendingBill && <th className={th}>Action</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((row, index) => (
                <tr
                  key={row.source === "membership"
                    ? `membership-${row.onlineBookingId}`
                    : row.source === "ptMembership"
                      ? `pt-online-${row.trainerBookingId}`
                      : `bill-${row.id}`}
                  className="hover:bg-zinc-50"
                  data-testid={row.source === "membership"
                    ? `row-membership-payment-${row.onlineBookingId}`
                    : row.source === "ptMembership"
                      ? `row-pt-membership-payment-${row.trainerBookingId}`
                      : `row-member-bill-${row.id}`}
                >
                  <td className={td}>{index + 1}</td>
                  <td className={`${td} font-medium`}>
                    {row.trainerBookingId !== undefined
                      ? `PT Online #${row.trainerBookingId}`
                      : row.onlineBookingId === undefined ? row.id : `Online #${row.onlineBookingId}`}
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{paidDate(row)}</td>
                  <td className={`${td} whitespace-nowrap`}>{dmy(row.invoiceDate)}</td>
                  <td className={td}>{billTypeLabel(row.billType)}</td>
                  {showBranch && <td className={td}>{row.gymName ?? "—"}</td>}
                  <td className={`${td} text-sky-600`}>
                    {onOpenMember ? (
                      <button
                        type="button"
                        onClick={() => void openMember(row)}
                        disabled={openingMemberId !== null}
                        className="font-medium underline decoration-sky-300 underline-offset-2 hover:text-sky-800 disabled:cursor-wait disabled:opacity-60"
                        aria-label={`Open profile for ${row.memberName}`}
                        data-testid={`button-open-member-profile-${row.source === "membership"
                          ? `membership-${row.onlineBookingId}`
                          : row.source === "ptMembership" ? `pt-${row.trainerBookingId}` : row.id}`}
                      >
                        {openingMemberId === row.id ? "Opening…" : row.memberName}
                      </button>
                    ) : row.memberName}
                  </td>
                  <td className={td}>{row.mobile}</td>
                  <td className={`${td} min-w-[200px]`}>
                    {row.services || "—"}
                    {row.employeeDiscountCode && <div className="text-[11px] text-zinc-500">Employee {row.employeeDiscountCode}</div>}
                  </td>
                  <td className={td}>{row.salesRep || "—"}</td>
                  <td className={td}>{row.createdBy || "—"}</td>
                  <td className={`${td} whitespace-nowrap`}>{money(row.subtotalInr)}</td>
                  <td className={`${td} whitespace-nowrap`}>{row.taxInr === null ? "—" : money(row.taxInr)}</td>
                  <td className={`${td} whitespace-nowrap`}>{money(row.totalInr)}</td>
                  <td className={`${td} whitespace-nowrap text-emerald-600`}>{money(row.paidInr)}</td>
                  <td className={`${td} whitespace-nowrap ${row.pendingInr > 0 ? "text-red-600" : ""}`}>{money(row.pendingInr)}</td>
                  <td className={td}>{row.payModes || "—"}</td>
                  <td className={`${td} max-w-[200px] break-words`}>
                    {row.customerNotes ? (
                      <>
                        <div className="mb-1">{row.customerNotes}</div>
                        <NoteStatusBadge status={row.customerNotesStatus} />
                      </>
                    ) : (
                      <span className="text-zinc-400">—</span>
                    )}
                  </td>
                  <td className={td}>
                    {row.source === "membership" ? (
                      <div className="flex min-w-[150px] flex-col gap-1">
                        <div className="flex items-center gap-1.5">
                          {loadIncentiveStaff && assignIncentiveStaff && (
                            incentiveLoadingId === row.onlineBookingId ? (
                              <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />
                            ) : (
                              <button
                                type="button"
                                onClick={() => void openIncentiveEditor(row)}
                                aria-label={`Edit incentive staff for online purchase ${row.onlineBookingId}`}
                                title="Edit incentive staff"
                                className="rounded p-0.5 text-[#e5484d] hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
                                data-testid={`button-edit-incentive-staff-${row.onlineBookingId}`}
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                            )
                          )}
                          {openingId === row.id ? (
                            <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => void openOnlineInvoice(row, false)}
                                disabled={row.invoiceStatus !== "ready" || !row.invoiceNumber || !loadOnlineInvoiceDocument}
                                aria-label={`View invoice ${row.invoiceNumber || `for online purchase ${row.onlineBookingId}`}`}
                                title={row.invoiceStatus === "ready" ? "View invoice PDF" : "Invoice is not ready yet"}
                                className="rounded p-0.5 text-[#e5484d] hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
                                data-testid={`button-view-online-invoice-${row.onlineBookingId}`}
                              >
                                <Eye className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void openOnlineInvoice(row, true)}
                                disabled={row.invoiceStatus !== "ready" || !row.invoiceNumber || !loadOnlineInvoiceDocument}
                                aria-label={`Print invoice ${row.invoiceNumber || `for online purchase ${row.onlineBookingId}`}`}
                                title={row.invoiceStatus === "ready" ? "Open invoice PDF to print or save" : "Invoice is not ready yet"}
                                className="rounded p-0.5 text-[#e5484d] hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
                                data-testid={`button-print-online-invoice-${row.onlineBookingId}`}
                              >
                                <Printer className="h-4 w-4" />
                              </button>
                              {(showOnlineDeliveryActions ?? showDeliveryActions) && (
                                <>
                                  {(() => {
                                    const sent = row.manualEmailStatus === "sent";
                                    const sending = row.manualEmailStatus === "sending" || deliveryBusyKey === `membership:${row.id}:email`;
                                    const title = sent ? "Invoice resent by email" : `Resend invoice by email · Automatic delivery: ${deliveryStatusPresentation(row.emailStatus).label}`;
                                    return (
                                      <button
                                        type="button"
                                        onClick={() => void sendInvoice(row, "email")}
                                        disabled={deliveryBusyKey !== null || sent || sending}
                                        aria-label={title}
                                        title={title}
                                        className={`rounded p-0.5 disabled:cursor-not-allowed ${sent ? "text-emerald-600" : "text-[#e5484d] hover:bg-red-50"}`}
                                        data-testid={`status-email-online-invoice-${row.onlineBookingId}`}
                                      >
                                        {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
                                      </button>
                                    );
                                  })()}
                                  {(() => {
                                    const sent = row.manualWhatsappStatus === "sent";
                                    const sending = row.manualWhatsappStatus === "sending" || deliveryBusyKey === `membership:${row.id}:whatsapp`;
                                    const title = sent ? "Invoice resent by WhatsApp" : `Resend invoice by WhatsApp · Automatic delivery: ${deliveryStatusPresentation(row.whatsappStatus).label}`;
                                    return (
                                      <button
                                        type="button"
                                        onClick={() => void sendInvoice(row, "whatsapp")}
                                        disabled={deliveryBusyKey !== null || sent || sending}
                                        aria-label={title}
                                        title={title}
                                        className={`rounded p-0.5 disabled:cursor-not-allowed ${sent ? "text-emerald-600" : "text-[#e5484d] hover:bg-red-50"}`}
                                        data-testid={`status-whatsapp-online-invoice-${row.onlineBookingId}`}
                                      >
                                        {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageCircle className="h-4 w-4" />}
                                      </button>
                                    );
                                  })()}
                                </>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    ) : row.source === "ptMembership" && row.paidInr <= 0 ? (
                      <span className="text-[11px] text-zinc-500">Invoice available after payment</span>
                    ) : row.source === "ptMembership" && row.id < 0 ? (
                      <span className="text-[11px] text-zinc-500">Invoice is being prepared</span>
                    ) : openingId === row.id ? (
                      <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />
                    ) : (
                      <div className="flex items-center gap-1.5">
                        {editApi && row.source !== "ptMembership" && (
                          <button
                            type="button"
                            onClick={() => void openEditor(row)}
                            aria-label={`Edit invoice ${row.id}`}
                            title="Edit invoice"
                            className="rounded p-0.5 text-[#e5484d] hover:bg-red-50"
                            data-testid={`button-edit-invoice-${row.id}`}
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        )}
                        <button type="button" onClick={() => void openInvoice(row.id, false)} aria-label={`View invoice ${row.id}`} title="View invoice" className="rounded p-0.5 text-[#e5484d] hover:bg-red-50" data-testid={`button-view-invoice-${row.id}`}>
                          <Eye className="h-4 w-4" />
                        </button>
                        <button type="button" onClick={() => void openInvoice(row.id, true)} aria-label={`Print invoice ${row.id}`} title="Print invoice" className="rounded p-0.5 text-[#e5484d] hover:bg-red-50" data-testid={`button-print-invoice-${row.id}`}>
                          <Printer className="h-4 w-4" />
                        </button>
                        {showDeliveryActions && (
                          <>
                            <button
                              type="button"
                              disabled={!deliverInvoice || deliveryBusyKey === `${row.id}:email` || row.emailStatus === "sent"}
                              onClick={() => void sendInvoice(row, "email")}
                              aria-label={`Email invoice ${row.id}`}
                              title={row.emailError || (row.emailStatus === "sent" ? "Invoice sent by email" : "Send invoice PDF by email")}
                              className="rounded p-0.5 text-[#e5484d] hover:bg-red-50 disabled:cursor-not-allowed disabled:text-zinc-300"
                              data-testid={`button-email-invoice-${row.id}`}
                            >
                              {deliveryBusyKey === `${row.id}:email`
                                ? <Loader2 className="h-4 w-4 animate-spin" />
                                : <Mail className={`h-4 w-4 ${row.emailStatus === "sent" ? "text-emerald-600" : ""}`} />}
                            </button>
                            <button
                              type="button"
                              disabled={!deliverInvoice || deliveryBusyKey === `${row.id}:whatsapp` || row.whatsappStatus === "sent"}
                              onClick={() => void sendInvoice(row, "whatsapp")}
                              aria-label={`Send invoice ${row.id} by WhatsApp`}
                              title={row.whatsappError || (row.whatsappStatus === "sent" ? "Invoice PDF sent by WhatsApp" : "Send invoice PDF by WhatsApp")}
                              className="rounded p-0.5 text-[#e5484d] hover:bg-red-50 disabled:cursor-not-allowed disabled:text-zinc-300"
                              data-testid={`button-whatsapp-invoice-${row.id}`}
                            >
                              {deliveryBusyKey === `${row.id}:whatsapp`
                                ? <Loader2 className="h-4 w-4 animate-spin" />
                                : <MessageCircle className={`h-4 w-4 ${row.whatsappStatus === "sent" ? "text-emerald-600" : ""}`} />}
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </td>
                  {deletePendingBill && row.source !== "ptMembership" && (
                    <td className={td}>
                      {(row.pendingInr > 0 || row.paidInr <= 0) && (
                        deletingKey === (row.source === "membership" ? `membership-${row.onlineBookingId ?? row.id}` : `bill-${row.id}`) ? (
                          <Loader2 className="h-4 w-4 animate-spin text-zinc-400" aria-label="Deleting pending bill" />
                        ) : (
                          <button
                            type="button"
                            onClick={() => void removePendingBill(row)}
                            disabled={deletingKey !== null}
                            aria-label={`Delete pending bill for ${row.memberName}`}
                            title="Delete pending bill"
                            className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                            data-testid={`button-delete-pending-bill-${row.source === "membership" ? row.onlineBookingId : row.id}`}
                          >
                            <Trash2 className="h-3 w-3" /> Delete
                          </button>
                        )
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog
        open={editor !== null}
        onOpenChange={(open) => {
          if (!open && !editSaving) {
            setEditor(null);
            setEditError(null);
          }
        }}
      >
        <DialogContent className="h-[94vh] max-w-5xl overflow-hidden bg-white p-0 text-zinc-900 sm:max-w-5xl">
          <DialogTitle className="sr-only">Edit member invoice</DialogTitle>
          <DialogDescription className="sr-only">
            Edit invoice details and recorded payments, then save the changes.
          </DialogDescription>
          {editor && editApi && (
            <>
              <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
                Saving updates this invoice, including its recorded payment amounts and methods.
              </div>
              <MemberBillStep
                packages={editor.packages}
                branch={editor.branch}
                memberName={editor.bill.memberName}
                mobile={editor.bill.mobile}
                salesRep={editor.bill.salesRep}
                salesRepOptions={editor.salesRepOptions}
                defaultPackageId={editor.bill.items[0]?.packageId ?? null}
                defaultStartDate={editor.bill.items[0]?.startDate ?? editor.bill.invoiceDate}
                invoiceDate={editor.bill.invoiceDate}
                saving={editSaving}
                error={editError}
                initialBill={editor.bill}
                initialEmployeeDiscount={editor.employeeDiscount}
                saveLabel="Save Changes"
                cancelLabel="Cancel"
                onBack={() => setEditor(null)}
                onSave={(bill) => void saveEditedBill(bill)}
                lookupEmployeeDiscount={editApi.lookupEmployeeDiscount}
              />
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={incentiveEditor !== null}
        onOpenChange={(open) => {
          if (!open && !incentiveSaving) {
            setIncentiveEditor(null);
            setIncentiveError(null);
          }
        }}
      >
        <DialogContent className="max-w-md bg-white text-zinc-900">
          <DialogTitle>Edit incentive staff</DialogTitle>
          <DialogDescription>
            Assign this paid online purchase to an active Sales expert at its branch.
            Payment amount and status are not editable here.
          </DialogDescription>
          {incentiveEditor && (
            <div className="space-y-4">
              {incentiveError && (
                <p role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {incentiveError}
                </p>
              )}
              <label className="block space-y-1 text-sm font-medium">
                Sales expert
                <select
                  value={incentiveEditor.staffId ?? ""}
                  onChange={(event) =>
                    setIncentiveEditor((current) =>
                      current
                        ? {
                            ...current,
                            staffId: event.target.value ? Number(event.target.value) : null,
                          }
                        : current,
                    )
                  }
                  className="h-10 w-full rounded border border-zinc-300 bg-white px-3 font-normal"
                  data-testid="select-incentive-staff"
                >
                  <option value="">No staff assigned</option>
                  {incentiveEditor.staffOptions.map((staff) => (
                    <option key={staff.id} value={staff.id} disabled={!staff.isActive}>
                      {staff.name}{staff.isActive ? "" : " (inactive)"}
                    </option>
                  ))}
                </select>
              </label>
              {!incentiveEditor.staffOptions.some((staff) => staff.isActive) && (
                <p className="text-sm text-zinc-500">
                  No active Sales experts are assigned to this branch.
                </p>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIncentiveEditor(null)}
                  disabled={incentiveSaving}
                  className="rounded border px-3 py-2 text-sm disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void saveIncentiveAssignment()}
                  disabled={incentiveSaving}
                  className="rounded bg-[#ff6933] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
                  data-testid="button-save-incentive-staff"
                >
                  {incentiveSaving ? "Saving…" : "Save assignment"}
                </button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {invoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3" role="dialog" aria-modal="true" aria-label={`Invoice #${invoice.id}`} onClick={() => setInvoice(null)}>
          <div className="flex h-[92vh] w-full max-w-[900px] flex-col overflow-hidden rounded-lg bg-white shadow-xl" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-2">
              <p className="text-sm font-semibold">Invoice #{invoice.id}</p>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => frameRef.current?.contentWindow?.print()} className="rounded bg-[#ff6933] px-3 py-1.5 text-[13px] font-medium text-white hover:bg-[#e85a28]" data-testid="button-print-bill-invoice">Print / Save PDF</button>
                <button type="button" onClick={() => setInvoice(null)} aria-label="Close invoice" className="rounded p-1.5 text-zinc-500 hover:bg-zinc-100"><X className="h-4 w-4" /></button>
              </div>
            </div>
            <iframe
              ref={frameRef}
              title={`Invoice #${invoice.id}`}
              srcDoc={invoice.html}
              className="min-h-0 flex-1"
              onLoad={() => {
                if (!invoice.print) return;
                // Give the logo a moment to load before opening the print dialog.
                window.setTimeout(() => frameRef.current?.contentWindow?.print(), 300);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
