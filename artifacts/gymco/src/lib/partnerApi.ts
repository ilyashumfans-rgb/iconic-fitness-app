import type { SavedSalesMemberProfile } from "./staffApi";
import type { Ticket, TicketDetail, NewTicketInput } from "./tickets";
import { listPartnerPtOnlineMemberPayments } from "@workspace/api-client-react";
import type {
  EnquiryMatchResponse,
  PartnerMemberLookupResponse,
  PartnerMemberProfileActions,
  PartnerMemberProfileCallInput,
  PartnerMemberProfileAppointmentInput,
  PartnerMemberProfileAdvancePaymentInput,
  PartnerPackageBooking,
  PartnerPackageBookingInvoiceDocumentLink,
  PtMembershipPayment,
} from "@workspace/api-client-react";

const BASE = "/api";

export type PartnerEnquiryDetails = {
  requestId: string;
  countryCode: string;
  gender: "male" | "female";
  locality: string;
  enquiryDate: string;
  serviceName: "Membership" | "Personal Training" | "Group Classes" | "Other";
  enquiryType: "Walk-in" | "Phone" | "Online" | "Referral";
  trialType: "none" | "appointment" | "class" | "session";
  assignee: string | null;
  followUpAt: string | null;
  callTag: "cold" | "warm" | "hot" | null;
};
export type PartnerEnquiryInput = PartnerEnquiryDetails & {
  gymId: number;
  name: string;
  phone: string;
  email: string;
  source: string;
  message: string;
  duplicateConfirmed?: boolean;
};

export type PartnerComplaintRow = {
  id: number;
  userId: number;
  memberName: string;
  mobile: string;
  gymId: number | null;
  gymName: string;
  subject: string;
  message: string;
  status: string;
  response: string;
  followUps: Array<{ message: string; reopened: boolean; at: string }> | null;
  createdAt: string;
  updatedAt: string;
};

export type Partner = {
  id: number;
  email: string;
  name: string;
  phone: string;
  city: string;
  status: string;
  avatarUrl?: string;
  kind?: "gym" | "vendor" | "both";
  notes?: string;
  createdAt?: string;
  // Present when the signed-in account is a partner-created team member.
  isStaff?: boolean;
  // Areas this session is allowed to access. For the owner this is the full
  // set; for a team member it is whatever the owner granted.
  permissions?: string[];
};

export type PartnerStaff = {
  id: number;
  name: string;
  email: string;
  permissions: string[];
  allowedPermissions: string[];
  isActive: boolean;
  createdAt: string;
};

export type PartnerStaffPermissionFeature = {
  key: string;
  label: string;
  help: string;
  group: string;
};

export type PartnerBranchWorkforceCategory = {
  key: string;
  label: string;
  baseCategory: string | null;
};

export type PartnerStats = {
  totalGyms: number;
  totalClasses: number;
  totalBookings: number;
  revenueInr: number;
  activitySeries: { day: string; bookings: number }[];
};

export type PartnerGym = {
  id: number;
  name: string;
  slug: string;
  city: string;
  area: string;
  address: string;
  heroImage: string;
  videoUrl?: string | null;
  rating: number;
  reviewsCount: number;
  priceFrom: number;
  categories: string[];
  amenities: string[];
  about: string;
  hours: string;
  openNow: boolean;
  featured: boolean;
  ownerPartnerId: number | null;
  gallery: string[];
  logoUrl?: string;
  lat?: number;
  lng?: number;
};

export type PartnerMembershipPackage = {
  id: number;
  serviceName: string;
  name: string;
  amountInr: number;
  sessions: number | null;
  duration: string;
  pt: boolean;
  description?: string;
  imageUrl?: string;
};

export type PartnerMemberEnrollmentCheckout = {
  id: number;
  status: "pending" | "paid" | "failed";
  amountInr: number;
  paymentUrl: string;
  token?: string;
};

export type PartnerMemberProfileActionData = PartnerMemberProfileActions;

export type PartnerTrainer = {
  id: number;
  name: string;
  specialty: string;
  gymId: number | null;
  bio?: string;
  photoUrl?: string;
};

export type PartnerTrainerInput = {
  name: string;
  specialty: string;
  gymId: number;
  bio?: string;
  photoUrl?: string;
};

export type PartnerScheduleSlot = {
  id: number;
  gymId: number;
  dayOfWeek: number; // 1 = Mon … 7 = Sun
  startTime: string; // "07:00"
  endTime: string; // "08:00"
  className: string;
  sortOrder: number;
};

export type PartnerScheduleInput = {
  gymId: number;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  className: string;
  sortOrder?: number;
};

export type PartnerClassInput = {
  title: string;
  category: string;
  gymId: number;
  trainerId: number;
  startsAt: string; // ISO
  durationMin: number;
  capacity: number;
  intensity: "low" | "medium" | "high";
  coverImage?: string;
  description?: string;
  calorieEstimate?: number;
};

export type PartnerBooking = {
  id: number;
  status: string;
  createdAt: string;
  classTitle: string;
  startsAt: string;
  gymId: number;
  gymName: string;
  userName: string;
  userEmail: string;
};

export type PartnerGxBooking = {
  id: number;
  gymId: number | null;
  gymName: string;
  className: string;
  name: string;
  phone: string;
  email: string;
  preferredDate: string; // "YYYY-MM-DD"
  preferredTime: string; // "07:00"
  status: string;
  source: string;
  createdAt: string;
};

export type PackageBookingRow = PartnerPackageBooking;

export type PartnerIncentiveStaffOption = {
  id: number;
  name: string;
  staffCategory: string | null;
  isActive: boolean;
};

export type PartnerDeskBillCollection = {
  id: number;
  gymId: number;
  gymName: string;
  memberName: string;
  mobile: string;
  billType: string;
  item: string;
  amount: number;
  createdAt: string;
  paymentModes: { mode: string; amountInr: number }[];
};

export type PtMembershipPaymentRow = PtMembershipPayment;

export type PartnerBranchSalesTarget = {
  gymId: number;
  gymName: string;
  salesInr: number;
  targetInr: number | null;
  achievementPct: number | null;
  remainingTargetInr: number | null;
  incentiveRatePct: number | null;
  incentiveEarningsInr: number | null;
};

export type PartnerTeamPerformanceRow = {
  id: number;
  name: string;
  gymId: number;
  gymName: string;
  targetInr: number | null;
  salesInr: number;
  achievementPct: number | null;
};

export type TrainerBookingRow = {
  id: number;
  gymId: number;
  gymName: string;
  branchId: number; // YoActiv branch id (0 = unmapped)
  trainerName: string;
  assignedTrainerName: string; // "" until staff assigns a trainer
  memberName: string;
  mobile: string;
  packageName: string;
  serviceName: string;
  amountInr: number;
  preferredDate: string; // "YYYY-MM-DD"
  status: "pending" | "paid" | "failed" | "enquiry" | "cancelled";
  createdAt: string;
};

export type PtSessionRow = {
  id: number;
  date: string; // "YYYY-MM-DD"
  time: string; // "HH:MM"
  status: string; // scheduled | completed | cancelled
};

export type PartnerEarnings = {
  today: { visits: number; payoutInr: number };
  week: { visits: number; payoutInr: number };
  month: { visits: number; payoutInr: number };
};

export type PartnerClass = {
  id: number;
  title: string;
  category: string;
  startsAt: string;
  durationMin: number;
  capacity: number;
  intensity: string;
  gymId: number;
  gymName: string;
  trainerId: number;
  trainerName: string | null;
  coverImage: string;
  description: string;
  calorieEstimate: number;
  bookedCount: number;
  completedCount: number;
  totalBookings: number;
};

export type PartnerAttendee = {
  id: number;
  status: "confirmed" | "completed" | "cancelled" | string;
  createdAt: string;
  userId: number;
  userName: string;
  userEmail: string;
  userPhone: string;
  userAvatar: string;
};

export async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const j = await res.json();
      if (j?.error) msg = j.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const partnerApi = {
  branchPulse: () => request<import("./staffApi").BranchPulse>("/partner/branch-pulse"),
  login: (email: string, password: string) =>
    request<Partner>("/partner/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  qrLogin: (token: string) =>
    request<Partner>("/partner/qr-login", {
      method: "POST",
      body: JSON.stringify({ token }),
    }),
  logout: () => request<{ ok: true }>("/partner/logout", { method: "POST" }),
  me: () => request<Partner>("/partner/me"),
  updateMe: (
    body: Partial<Pick<Partner, "name" | "phone" | "city" | "avatarUrl">>,
  ) =>
    request<Partner>("/partner/me", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: true }>("/partner/change-password", {
      method: "POST",
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  branchWorkforce: {
    categories: () =>
      request<PartnerBranchWorkforceCategory[]>("/partner/branch-workforce/categories"),
  },
  staff: {
    permissionOptions: () =>
      request<{ features: PartnerStaffPermissionFeature[] }>("/partner/staff/permission-options"),
    list: () => request<PartnerStaff[]>("/partner/staff"),
    create: (body: {
      name: string;
      email: string;
      password: string;
      permissions: string[];
    }) =>
      request<PartnerStaff>("/partner/staff", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (
      id: number,
      body: Partial<{ name: string; permissions: string[]; isActive: boolean }>,
    ) =>
      request<PartnerStaff>(`/partner/staff/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    resetPassword: (id: number, newPassword: string) =>
      request<{ ok: true }>(`/partner/staff/${id}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ newPassword }),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/partner/staff/${id}`, { method: "DELETE" }),
  },
  stats: () => request<PartnerStats>("/partner/stats"),
  earnings: () => request<PartnerEarnings>("/partner/earnings"),
  gyms: {
    list: () => request<PartnerGym[]>("/partner/gyms"),
    attendanceQr: (id: number) =>
      request<{
        gymId: number;
        gymName: string;
        address: string;
        code: string;
      }>(`/partner/gyms/${id}/attendance-qr`),
    update: (id: number, body: Partial<PartnerGym>) =>
      request<PartnerGym>(`/partner/gyms/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
  },
  membershipPackages: (gymId: number) =>
    request<PartnerMembershipPackage[]>(
      `/membership-packages?gymId=${encodeURIComponent(gymId)}`,
    ),
  memberProfiles: {
    options: (gymId: number) =>
      request<{ team: string[]; trainers: string[]; branch: { name: string; address: string } | null }>(
        `/partner/member-profile-options/${encodeURIComponent(gymId)}`,
      ),
    employeeDiscount: (code: string) =>
      request<import("@/components/staff/MemberBillStep").EmployeeDiscountInfo>(
        `/partner/employee-discounts/${encodeURIComponent(code)}`,
      ),
    bills: (range: { from: string; to: string }) =>
      request<import("@/components/staff/MemberBillsPanel").MemberBillRow[]>(
        `/partner/member-bills?from=${range.from}&to=${range.to}`,
      ),
    ptOnlinePayments: () => listPartnerPtOnlineMemberPayments(),
    deletePendingBill: (id: number) =>
      request<{ ok: true }>(`/partner/member-bills/${id}`, { method: "DELETE" }),
    bill: (id: number) =>
      request<import("@/lib/memberBillInvoiceHtml").MemberBillInvoiceData>(`/partner/member-bills/${id}`),
    deliverInvoice: (id: number, channel: "email" | "whatsapp") =>
      request<{ status: string; error: string | null }>(
        `/partner/member-bills/${id}/deliver/${channel}`,
        { method: "POST" },
      ),
    updateBill: (id: number, bill: import("@/components/staff/MemberBillStep").MemberBillInput) =>
      request<{ id: number; totalInr: number; paidInr: number; pendingInr: number }>(`/partner/member-bills/${id}`, {
        method: "PUT",
        body: JSON.stringify(bill),
      }),
    saveBill: (gymId: number, bill: object) =>
      request<import("@/components/staff/MemberBillStep").MemberBillResult>("/partner/member-bills", {
        method: "POST",
        body: JSON.stringify({ ...bill, gymId }),
      }),
    get: (gymId: number, mobile: string) =>
      request<{ profile: SavedSalesMemberProfile | null }>(
        `/partner/member-profiles/${encodeURIComponent(gymId)}/${encodeURIComponent(mobile)}`,
      ),
    enquiryMatch: (mobile: string) =>
      request<EnquiryMatchResponse>("/partner/enquiry-match", {
        method: "POST",
        body: JSON.stringify({ mobile }),
      }),
    lookupAcrossBranches: (mobile: string) =>
      request<PartnerMemberLookupResponse>("/partner/member-lookup", {
        method: "POST",
        body: JSON.stringify({ mobile }),
      }),
    save: (gymId: number, mobile: string, profile: SavedSalesMemberProfile) =>
      request<{ ok: true; savedIn: "gymco" }>("/partner/member-profiles", {
        method: "PUT",
        body: JSON.stringify({ gymId, mobile, profile }),
      }),
    update: (gymId: number, mobile: string, profile: Partial<SavedSalesMemberProfile>) =>
      request<{ ok: true; savedIn: "gymco" }>("/partner/member-profiles", {
        method: "PATCH",
        body: JSON.stringify({ gymId, mobile, profile }),
      }),
  },
  memberProfileActions: {
    list: (gymId: number, mobile: string) =>
      request<PartnerMemberProfileActionData>(
        `/partner/member-profile-actions/${encodeURIComponent(gymId)}?mobile=${encodeURIComponent(mobile)}`,
      ),
    createCall: (body: PartnerMemberProfileCallInput) =>
      request<PartnerMemberProfileActionData["calls"][number]>("/partner/member-profile-actions/calls", {
        method: "POST", body: JSON.stringify(body),
      }),
    createAppointment: (body: PartnerMemberProfileAppointmentInput) =>
      request<PartnerMemberProfileActionData["appointments"][number]>("/partner/member-profile-actions/appointments", {
        method: "POST", body: JSON.stringify(body),
      }),
    createAdvancePayment: (body: PartnerMemberProfileAdvancePaymentInput) =>
      request<PartnerMemberProfileActionData["advancePayments"][number]>("/partner/member-profile-actions/advance-payments", {
        method: "POST", body: JSON.stringify(body),
      }),
  },
  createMemberEnrollment: (body: {
    gymId: number;
    packageId: number;
    name: string;
    mobile: string;
    email?: string;
    startDate: string;
    whatsappOptIn?: boolean;
  }) =>
    request<PartnerMemberEnrollmentCheckout>("/partner/member-enrollments", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  bookings: () => request<PartnerBooking[]>("/partner/bookings"),
  trainers: {
    list: () => request<PartnerTrainer[]>("/partner/trainers"),
    create: (body: PartnerTrainerInput) =>
      request<PartnerTrainer>("/partner/trainers", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Partial<PartnerTrainerInput>) =>
      request<PartnerTrainer>(`/partner/trainers/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/partner/trainers/${id}`, { method: "DELETE" }),
  },
  schedule: {
    list: (gymId?: number) =>
      request<PartnerScheduleSlot[]>(
        gymId ? `/partner/schedule?gymId=${gymId}` : "/partner/schedule",
      ),
    create: (body: PartnerScheduleInput) =>
      request<PartnerScheduleSlot>("/partner/schedule", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Partial<PartnerScheduleInput>) =>
      request<PartnerScheduleSlot>(`/partner/schedule/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/partner/schedule/${id}`, { method: "DELETE" }),
    reset: (gymId: number) =>
      request<PartnerScheduleSlot[]>(`/partner/schedule/reset?gymId=${gymId}`, {
        method: "POST",
      }),
  },
  gxBookings: {
    list: () => request<PartnerGxBooking[]>("/partner/gx-bookings"),
  },
  complaints: {
    list: () => request<PartnerComplaintRow[]>("/partner/complaints"),
    update: (id: number, body: { status?: string; response?: string }) =>
      request<PartnerComplaintRow>(`/partner/complaints/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
  },
  leads: {
    options: () => request<{
      branches: { id: number; name: string }[];
      staff: { value: string; name: string }[];
    }>("/partner/leads/options"),
    duplicates: (body: Pick<PartnerEnquiryInput, "gymId" | "countryCode" | "phone" | "email">) =>
      request<{
        id: number;
        name: string;
        phone: string;
        email: string;
        gymId: number | null;
        gymName: string;
        status: string;
        createdAt: string;
      }[]>("/partner/leads/duplicates", {
        method: "POST", body: JSON.stringify(body),
      }),
    create: (body: PartnerEnquiryInput) =>
      request<{ id: number }>("/partner/leads", {
        method: "POST", body: JSON.stringify(body),
      }),
    list: () =>
      request<
        {
          id: number;
          kind: string;
          gymId: number | null;
          gymName: string;
          name: string;
          phone: string;
          email: string;
          city: string;
          message: string;
          status: string;
          source: string;
          assignedTo: string;
          createdAt: string;
          partnerEnquiry: PartnerEnquiryDetails | null;
        }[]
      >("/partner/leads"),
    setAssignee: (id: number, assignee: string) =>
      request<{
        id: number;
        assignedTo: string;
        partnerEnquiry: PartnerEnquiryDetails | null;
      }>(`/partner/leads/${id}/assignee`, {
        method: "PUT",
        body: JSON.stringify({ assignee }),
      }),
    messages: (id: number) =>
      request<EnquiryMessage[]>(`/partner/leads/${id}/messages`),
    sendMessage: (id: number, channel: "whatsapp" | "sms" | "email", body: string) =>
      request<EnquiryMessage[]>(`/partner/leads/${id}/messages`, {
        method: "POST",
        body: JSON.stringify({ channel, body }),
      }),
    importRows: (gymId: number, rows: Record<string, string>[]) =>
      request<{ inserted: number; failed: number; errors: { row: number; error: string }[] }>(
        "/partner/leads/import",
        { method: "POST", body: JSON.stringify({ gymId, rows }) },
      ),
    setStatus: (id: number, status: string) =>
      request<{ id: number; status: string }>(`/partner/leads/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
  },
  trainerBookings: {
    list: () => request<TrainerBookingRow[]>("/partner/trainer-bookings"),
    assign: (id: number, body: { trainerId?: string; trainerName: string }) =>
      request<{ ok: true }>(`/partner/trainer-bookings/${id}/assign`, {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    sessions: (id: number) =>
      request<PtSessionRow[]>(`/partner/trainer-bookings/${id}/sessions`),
    addSession: (id: number, body: { date: string; time: string }) =>
      request<PtSessionRow>(`/partner/trainer-bookings/${id}/sessions`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    setSessionStatus: (id: number, sessionId: number, status: string) =>
      request<{ ok: true }>(
        `/partner/trainer-bookings/${id}/sessions/${sessionId}`,
        { method: "PATCH", body: JSON.stringify({ status }) },
      ),
    deleteSession: (id: number, sessionId: number) =>
      request<{ ok: true }>(
        `/partner/trainer-bookings/${id}/sessions/${sessionId}`,
        { method: "DELETE" },
      ),
  },
  packageBookings: {
    list: () => request<PackageBookingRow[]>("/partner/package-bookings"),
    deletePending: (bookingId: number) =>
      request<{ ok: true }>(`/partner/package-bookings/${bookingId}`, { method: "DELETE" }),
    invoiceDocument: (bookingId: number) =>
      request<PartnerPackageBookingInvoiceDocumentLink>(
        `/partner/package-bookings/${bookingId}/invoice-document`,
      ),
    assignIncentiveStaff: (bookingId: number, staffId: number | null) =>
      request<{ ok: true; incentiveStaffId: number | null }>(
        `/partner/package-bookings/${bookingId}/incentive-staff`,
        { method: "PUT", body: JSON.stringify({ staffId }) },
      ),
    staffOptions: (gymId: number) =>
      request<PartnerIncentiveStaffOption[]>(
        `/partner/branch-workforce?gymId=${encodeURIComponent(gymId)}`,
      ),
  },
  dashboard: {
    teamPerformance: () =>
      request<{ month: string; staff: PartnerTeamPerformanceRow[] }>(
        "/partner/dashboard/team-performance",
      ),
    salesTargets: (month?: string) =>
      request<{ month: string; branches: PartnerBranchSalesTarget[]; structure?: import("@/lib/incentiveSlabs").IncentiveStructure }>(
        `/partner/dashboard/sales-target${month ? `?month=${encodeURIComponent(month)}` : ""}`,
      ),
    deskBillCollections: (from: string, to: string) =>
      request<PartnerDeskBillCollection[]>(
        `/partner/dashboard/desk-bill-collections?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      ),
  },
  yoactiv: {
    branches: () =>
      request<import("./adminApi").YoactivBranchOption[]>(
        "/partner/yoactiv/branches",
      ),
    members: (branchId: number) =>
      request<import("./adminApi").YoactivMemberRow[]>(
        `/partner/yoactiv/members?branchId=${branchId}`,
      ),
    refreshMembers: (branchId: number) =>
      request<{ memberCount: number; detailsRefreshed: number; detailsFailed: number }>(
        "/partner/yoactiv/members/refresh",
        { method: "POST", body: JSON.stringify({ branchId }) },
      ),
    exportMembers: (branchId: number) =>
      request<import("./adminApi").YoactivMemberWorkbook>(
        `/partner/yoactiv/members/export?branchId=${branchId}`,
      ),
    importMembers: (branchId: number, members: unknown[], memberships: unknown[]) =>
      request<{ ok: true; importedMembers: number; importedMemberships: number }>(
        "/partner/yoactiv/members/import",
        { method: "POST", body: JSON.stringify({ branchId, members, memberships }) },
      ),
    memberDetail: (mobile: string, branchId?: number, memberId?: number) =>
      request<import("./adminApi").YoactivMemberDetail>(
        `/partner/yoactiv/members/detail?${new URLSearchParams({
          ...(mobile ? { mobile } : {}),
          ...(branchId !== undefined ? { branchId: String(branchId) } : {}),
          ...(memberId !== undefined ? { memberId: String(memberId) } : {}),
        })}`,
      ),
    trainers: (branchId: number) =>
      request<import("./adminApi").YoactivStaffTrainer[]>(
        `/partner/yoactiv/trainers?branchId=${branchId}`,
      ),
    setTrainerPhoto: (trainerId: string, imageUrl: string, branchId: number) =>
      request<{ ok: boolean }>(
        `/partner/yoactiv/trainers/${encodeURIComponent(trainerId)}/photo`,
        { method: "PUT", body: JSON.stringify({ imageUrl, branchId }) },
      ),
    removeTrainerPhoto: (trainerId: string, branchId: number) =>
      request<{ ok: boolean }>(
        `/partner/yoactiv/trainers/${encodeURIComponent(trainerId)}/photo?branchId=${branchId}`,
        { method: "DELETE" },
      ),
  },
  classes: {
    list: () => request<PartnerClass[]>("/partner/classes"),
    create: (body: PartnerClassInput) =>
      request<any>("/partner/classes", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Partial<PartnerClassInput>) =>
      request<any>(`/partner/classes/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/partner/classes/${id}`, { method: "DELETE" }),
    attendees: (id: number) =>
      request<PartnerAttendee[]>(`/partner/classes/${id}/attendees`),
  },
  updateBookingStatus: (
    id: number,
    status: "confirmed" | "completed" | "cancelled",
  ) =>
    request<any>(`/partner/bookings/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
  products: {
    list: () => request<any[]>("/partner/products"),
    create: (body: Record<string, unknown>) =>
      request<any>("/partner/products", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/partner/products/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/partner/products/${id}`, { method: "DELETE" }),
  },
  orders: () => request<any[]>("/partner/orders"),
  documents: {
    list: () =>
      request<{
        id: number;
        name: string;
        url: string;
        notes: string;
        uploadedAt: string;
        uploadedByKind: string;
      }[]>("/partner/documents"),
    create: (body: { name: string; url: string; notes?: string }) =>
      request<{ id: number }>("/partner/documents", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/partner/documents/${id}`, { method: "DELETE" }),
  },
  amenityCatalog: () => request<any[]>("/partner/amenities/catalog"),
  getGymAmenities: (gymId: number) =>
    request<{
      catalogIds: number[];
      custom: { id: number; name: string; description: string; icon: string }[];
    }>(`/partner/gyms/${gymId}/amenities`),
  saveGymAmenities: (
    gymId: number,
    body: {
      catalogIds: number[];
      custom: { name: string; description?: string; icon?: string }[];
    },
  ) =>
    request<{ ok: true }>(`/partner/gyms/${gymId}/amenities`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  getGymHours: (gymId: number) =>
    request<
      {
        dayOfWeek: number;
        isClosed: boolean;
        openMinute: number;
        closeMinute: number;
      }[]
    >(`/partner/gyms/${gymId}/hours`),
  workoutCatalog: () =>
    request<
      {
        id: number;
        name: string;
        slug: string;
        description: string;
        icon: string;
        color: string;
        imageUrl: string;
      }[]
    >("/partner/workouts/catalog"),
  getGymWorkouts: (gymId: number) =>
    request<{ workoutIds: number[] }>(`/partner/gyms/${gymId}/workouts`),
  saveGymWorkouts: (gymId: number, workoutIds: number[]) =>
    request<{ ok: true }>(`/partner/gyms/${gymId}/workouts`, {
      method: "PUT",
      body: JSON.stringify({ workoutIds }),
    }),
  getGymWorkoutSessions: (gymId: number) =>
    request<
      {
        id: number;
        gymId: number;
        workoutId: number;
        dayOfWeek: number;
        startMinute: number;
        endMinute: number;
        instructor: string;
      }[]
    >(`/partner/gyms/${gymId}/workouts/sessions`),
  saveGymWorkoutSessions: (
    gymId: number,
    sessions: {
      workoutId: number;
      dayOfWeek: number;
      startMinute: number;
      endMinute: number;
      instructor?: string;
    }[],
  ) =>
    request<{ ok: true }>(`/partner/gyms/${gymId}/workouts/sessions`, {
      method: "PUT",
      body: JSON.stringify({ sessions }),
    }),
  saveGymHours: (
    gymId: number,
    hours: {
      dayOfWeek: number;
      isClosed: boolean;
      openMinute: number;
      closeMinute: number;
    }[],
  ) =>
    request<{ ok: true }>(`/partner/gyms/${gymId}/hours`, {
      method: "PUT",
      body: JSON.stringify({ hours }),
    }),
  notifications: {
    list: () =>
      request<
        {
          id: number;
          title: string;
          body: string;
          link: string;
          createdAt: string;
          readAt: string | null;
        }[]
      >("/partner/notifications"),
    markRead: (id: number) =>
      request<{ ok: true }>(`/partner/notifications/${id}/read`, {
        method: "POST",
      }),
    markAllRead: () =>
      request<{ ok: true }>("/partner/notifications/read-all", {
        method: "POST",
      }),
  },
  tickets: {
    mine: () => request<Ticket[]>("/partner/tickets/mine"),
    assigned: () => request<Ticket[]>("/partner/tickets/assigned"),
    get: (id: number) => request<TicketDetail>(`/partner/tickets/${id}`),
    create: (body: NewTicketInput) =>
      request<Ticket>("/partner/tickets", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    comment: (id: number, text: string) =>
      request<{ id: number }>(`/partner/tickets/${id}/comments`, {
        method: "POST",
        body: JSON.stringify({ body: text }),
      }),
    setStatus: (id: number, status: string) =>
      request<{ ok: true }>(`/partner/tickets/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
  },
};

export type EnquiryMessage = {
  id: number;
  channel: string;
  messageType: string;
  status: string;
  body: string;
  to: string;
  note: string;
  createdAt: string;
};
