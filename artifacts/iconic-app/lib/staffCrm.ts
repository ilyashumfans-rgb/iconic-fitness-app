import { staffFetch } from "@/lib/staffSession";

/**
 * Native studio CRM API — the same staff endpoints the web staff portal uses,
 * called with the studio cookie session. Errors surface the server message.
 */

export class StaffApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export async function staffJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await staffFetch(path, init);
  const body = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok) {
    const msg = (body && (body.error || body.message)) || `Request failed (${res.status})`;
    throw new StaffApiError(String(msg), res.status);
  }
  return body as T;
}

const post = (body: unknown, method = "POST"): RequestInit => ({ method, body: JSON.stringify(body) });

/* ───────────────────────── Enquiries (leads) ───────────────────────── */

export type CrmLead = {
  id: number;
  kind: string;
  name: string;
  phone: string;
  email: string;
  city: string;
  className: string;
  gymId: number | null;
  gymName: string;
  planName: string;
  preferredDate: string;
  preferredTime: string;
  message: string;
  source: string;
  status: string;
  assignedTo: string;
  assignedStaffId?: number | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
  partnerEnquiry?: {
    gender?: string;
    locality?: string;
    enquiryDate?: string;
    serviceName?: string;
    enquiryType?: string;
    trialType?: string;
    callTag?: string | null;
    assignee?: string | null;
  } | null;
};

export type EnquiryOptions = { branches: { id: number; name: string }[]; staff: { value: string; name: string }[] };
export type EnquiryDuplicate = { id: number; name: string; phone: string; email: string; gymName: string; status: string; createdAt: string };
export type EnquiryInput = {
  requestId: string;
  duplicateConfirmed?: boolean;
  gymId: number;
  countryCode: string;
  phone: string;
  email: string;
  name: string;
  gender: "male" | "female";
  locality: string;
  enquiryDate: string;
  serviceName: string;
  source: string;
  enquiryType: string;
  trialType: "none" | "appointment" | "class" | "session";
  assignee: string | null;
  followUpAt: string | null;
  callTag: "cold" | "warm" | "hot" | null;
  message: string;
};

export const enquiriesApi = {
  list: () => staffJson<CrmLead[]>("/staff/leads"),
  options: () => staffJson<EnquiryOptions>("/staff/leads/options"),
  duplicates: (b: { gymId: number; countryCode: string; phone: string; email: string }) =>
    staffJson<EnquiryDuplicate[]>("/staff/leads/duplicates", post(b)),
  create: (b: EnquiryInput) => staffJson<{ id: number }>("/staff/leads", post(b)),
  update: (id: number, b: Record<string, unknown>) => staffJson<CrmLead>(`/staff/leads/${id}`, post(b, "PATCH")),
};

/* ───────────────────────── Call tasks ───────────────────────── */

export type CallTask = {
  id: number;
  leadId: number;
  scheduledAt: string;
  callType: string;
  status: "scheduled" | "attempted" | "cancelled";
  displayStatus: "upcoming" | "missed" | "attempted" | "cancelled";
  assignedTo: string;
  outcome: string;
  notes: string;
  createdAt: string;
  attemptedAt: string | null;
  memberName: string;
  mobile: string;
  leadStatus: string;
  source: string;
  gymId: number | null;
  gymName: string;
};
export type CallOutcome = "no_answer" | "connected" | "callback_requested" | "not_interested" | "converted";

export const callTasksApi = {
  list: () => staffJson<{ rows: CallTask[]; assignees: string[] }>("/enquiry-call-tasks/staff"),
  create: (b: { leadId: number; scheduledAt: string; callType: string; assignedTo?: string; notes?: string }) =>
    staffJson<CallTask>("/enquiry-call-tasks/staff", post(b)),
  update: (
    id: number,
    b: { action: "attempt" | "reschedule" | "cancel"; scheduledAt?: string; outcome?: CallOutcome; notes?: string; assignedTo?: string; callType?: string },
  ) => staffJson<CallTask>(`/enquiry-call-tasks/staff/${id}`, post(b, "PATCH")),
};

/* ───────────────────────── Client renewals ───────────────────────── */

export type RenewalBucket =
  | "all" | "active" | "expiring_today" | "expiring_1_7" | "expiring_8_15" | "expiring_16_30" | "expired" | "renewed" | "missing_expiry";
export type RenewalOutcome =
  | "called_interested" | "called_not_interested" | "will_renew_later" | "payment_pending"
  | "follow_up_required" | "no_response" | "renewed" | "not_renewing";

export type RenewalRow = {
  clientKey: string;
  gymId: number;
  gymName: string;
  name: string;
  mobile: string;
  email: string;
  membership: {
    sourceBillId: string;
    planName: string;
    serviceName: string;
    status: string;
    startDate: string | null;
    expiryDate: string | null;
    amountInr: number | null;
  };
  daysRemaining: number | null;
  renewalStatus: string;
  assignedEmployee: string | null;
  lastFollowupAt: string | null;
  nextFollowupAt: string | null;
  lastFollowupOutcome: RenewalOutcome | null;
  paymentStatus: string;
  overdueFollowup: boolean;
};
export type RenewalSummary = {
  totalClients: number;
  activeMemberships: number;
  dueToday: number;
  due7Days: number;
  due15Days: number;
  due30Days: number;
  expiredMemberships: number;
  renewedClients: number;
  pendingRenewalAmountInr: number;
  overdueFollowups: number;
};
export type RenewalsResponse = { rows: RenewalRow[]; total: number; page: number; pageSize: number; summary: RenewalSummary };

export const renewalsApi = {
  list: (p: { status: RenewalBucket; view: "current" | "history"; search?: string; page: number }) => {
    const q = new URLSearchParams({ status: p.status, view: p.view, page: String(p.page), pageSize: "25" });
    if (p.search) q.set("search", p.search);
    return staffJson<RenewalsResponse>(`/staff/client-renewals?${q.toString()}`);
  },
  followup: (row: RenewalRow, b: { outcome: RenewalOutcome; note: string; nextFollowupAt: string | null }) =>
    staffJson<unknown>(
      `/staff/client-renewals/${row.gymId}/${encodeURIComponent(row.clientKey)}/follow-ups?sourceBillId=${encodeURIComponent(row.membership.sourceBillId)}`,
      post(b),
    ),
};

/* ───────────────────────── Members, bills, packages ───────────────────────── */

export type LocalMember = { gymId: number; name: string; mobile: string; email: string; photoUrl: string | null; lastActivityAt: string | null };
export type MemberBill = {
  id: number;
  gymId: number;
  mobile: string;
  memberName: string;
  invoiceDate: string;
  salesRep: string;
  services: string;
  payModes: string;
  totalInr: number;
  paidInr: number;
  pendingInr: number;
  createdAt: string;
  emailStatus?: string;
  whatsappStatus?: string;
};
export type StaffEnrollment = {
  id: number;
  kind: "gym" | "pt";
  memberName: string;
  mobile: string;
  gymName: string;
  packageName: string;
  amountInr: number;
  paymentStatus: "pending" | "paid" | "failed";
  startDate: string;
  createdAt: string;
};
export type MembershipPackage = {
  id: number;
  serviceName: string;
  name: string;
  amountInr: number;
  sessions: number | null;
  duration: string;
  pt: boolean;
  minPriceInr?: number | null;
  maxPriceInr?: number | null;
};

export const PAYMENT_MODES = ["Cash", "Credit Card", "Debit Card", "UPI", "Bank Transfer", "Cheque", "Online", "Wallet"] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export type BillItem = {
  packageId: number;
  description: string;
  serviceName: string;
  duration: string;
  startDate: string;
  expiryDate: string;
  sessions: number | null;
  quantity: number;
  feeInr: number;
  discountValue: number;
  discountType: "percent" | "flat";
  taxRate: number;
};
export type BillInput = {
  billType: "service" | "package" | "deal";
  invoiceDate: string;
  salesRep: string;
  memberName: string;
  mobile: string;
  taxInclusive: boolean;
  items: BillItem[];
  payments: { mode: PaymentMode; amountInr: number }[];
  discountReason: string;
  customerNotes: string;
  internalNotes: string;
  employeeDiscountCode: string;
};
export type BillResult = {
  id: number;
  totalInr: number;
  paidInr: number;
  pendingInr: number;
  discountInr: number;
  taxInr: number;
  customerNotesStatus: "none" | "pending" | "approved" | "rejected";
};
export type EmployeeDiscount = { code: string; employeeName: string; discountType: "percent" | "flat"; discountValue: number };

/** Mirrors the web Add Member profile (all fields saved as-is). */
export type MemberProfile = {
  name: string;
  countryCode: string;
  mobile: string;
  email: string;
  gender: string;
  dateOfBirth: string;
  age: string;
  address: string;
  locality: string;
  emergencyName: string;
  emergencyCountryCode: string;
  emergencyNumber: string;
  emergencyRelationship: string;
  leadSource: string;
  salesRep: string;
  memberManager: string;
  generalTrainer: string;
  personalTrainer: string;
  attendanceId: string;
  rfIdCard: string;
  clubId: string;
  gstNo: string;
  country: string;
  state: string;
  occupation: string;
  employer: string;
  industry: string;
  designation: string;
  workEmail: string;
  workPhone: string;
  workAddress: string;
  heightCm: string;
  weightKg: string;
  fitnessGoal: string;
  experienceLevel: string;
  activityLevel: string;
  medicalConditions: string;
  movementLimitations: string;
  fitnessNotes: string;
  sms: boolean;
  mail: boolean;
  pushNotification: boolean;
  whatsapp: boolean;
  photoUrl: string;
  mailerList: string;
  injuries: string[];
};
export type ServiceCard = { packageId: number; packageName: string; serviceName: string; amountInr: number; duration: string; startDate: string };
export type EnquiryMatch = {
  match: { name: string; email: string; gender: string; countryCode: string; locality: string; salesRep: string } | null;
};

export const membersApi = {
  directory: () => staffJson<LocalMember[]>("/staff/member-directory"),
  bills: (range: { from: string; to: string }) =>
    staffJson<MemberBill[]>(`/staff/member-bills?from=${range.from}&to=${range.to}`),
  deliverInvoice: (id: number, channel: "email" | "whatsapp") =>
    staffJson<{ status: string; error: string | null }>(`/staff/member-bills/${id}/deliver/${channel}`, { method: "POST" }),
  enrollments: () => staffJson<StaffEnrollment[]>("/staff/enrollments"),
  packages: (gymId: number) => staffJson<MembershipPackage[]>(`/crm/membership-packages?gymId=${gymId}`),
  options: () =>
    staffJson<{ team: string[]; trainers: string[]; branch: { name: string; address: string } | null }>("/staff/member-profile-options"),
  employeeDiscount: (code: string) => staffJson<EmployeeDiscount>(`/staff/employee-discounts/${encodeURIComponent(code)}`),
  getProfile: (mobile: string) =>
    staffJson<{ profile: (Partial<MemberProfile> & { serviceCard?: ServiceCard }) | null }>(`/staff/member-profiles/${encodeURIComponent(mobile)}`),
  enquiryMatch: (mobile: string) => staffJson<EnquiryMatch>("/staff/enquiry-match", post({ mobile })),
  saveProfile: (mobile: string, profile: MemberProfile & { serviceCard: ServiceCard }) =>
    staffJson<{ ok: true }>("/staff/member-profiles", post({ mobile, profile }, "PUT")),
  saveBill: (bill: BillInput) => staffJson<BillResult>("/staff/member-bills", post(bill)),
};

/* ───────────────────────── Date helpers (IST) ───────────────────────── */

export function istDay(d = new Date()): string {
  return new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}
export function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}
export function istDayOf(iso: string | null | undefined): string | null {
  if (!iso) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? null : istDay(t);
}
/** "YYYY-MM-DD HH:MM" in IST → ISO, or null if invalid. */
export function istLocalToIso(v: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number) as number[];
  if (mo! < 1 || mo! > 12 || d! < 1 || d! > 31 || h! > 23 || mi! > 59) return null;
  return new Date(Date.UTC(y!, mo! - 1, d!, h! - 5, mi! - 30)).toISOString();
}
export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return iso;
  const ist = new Date(t.getTime() + 330 * 60_000);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const hh = String(ist.getUTCHours()).padStart(2, "0");
  const mm = String(ist.getUTCMinutes()).padStart(2, "0");
  return `${String(ist.getUTCDate()).padStart(2, "0")} ${months[ist.getUTCMonth()]} ${ist.getUTCFullYear()}, ${hh}:${mm}`;
}
export function fmtDay(day: string | null | undefined): string {
  if (!day) return "—";
  const d = new Date(`${day.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${String(d.getUTCDate()).padStart(2, "0")} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Expiry from a catalog duration like "450 Days" / "12 Months" / "1 Year" (same rule as web). */
export function expiryFor(startDate: string, duration: string): string {
  const match = /^\s*(\d+)\s*(day|month|year)/i.exec(duration);
  if (!match || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return "";
  const amount = Number(match[1]);
  const unit = match[2]!.toLowerCase();
  const [y, m, d] = startDate.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  if (unit === "day") date.setUTCDate(date.getUTCDate() + amount - 1);
  else {
    date.setUTCMonth(date.getUTCMonth() + (unit === "year" ? amount * 12 : amount));
    date.setUTCDate(date.getUTCDate() - 1);
  }
  return date.toISOString().slice(0, 10);
}

/** RFC 4122 v4 UUID (server validates the format; no native crypto needed). */
export function randomId(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export type StaffMe = {
  id: number;
  name: string;
  gymId: number | null;
  gymName: string | null;
  staffCategory: string | null;
  permissions: string[];
};
export const fetchStaffMe = () => staffJson<StaffMe>("/staff/me");
