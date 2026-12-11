import type { Ticket, TicketDetail, NewTicketInput } from "./tickets";
import type { EnquiryMessage } from "./partnerApi";
import { listStaffPtOnlineMemberPayments } from "@workspace/api-client-react";
import type { EnquiryMatchResponse, StaffEnquiryContact, StaffEnquiryDuplicate, StaffEnquiryInput, StaffEnquiryOptions, StaffEnquirySaved } from "@workspace/api-client-react";
import type { PartnerMemberLookupResponse } from "@workspace/api-client-react";
import type { YoactivBranchOption, YoactivMemberDetail, YoactivMemberRow, YoactivMemberWorkbook, YoactivStaffTrainer } from "./adminApi";
import type { StaffLocalMember } from "@workspace/api-client-react";
import type {
  PartnerMemberProfileActions,
  PartnerMemberProfileAdvancePaymentInput,
  PartnerMemberProfileAppointmentInput,
  PartnerMemberProfileCallInput,
} from "@workspace/api-client-react";

const BASE = "/api";

export type StaffUser = {
  id: number;
  email: string;
  name: string;
  permissions: string[];
  gymId: number | null;
  gymName?: string | null;
  staffCategory:
    | "club_manager"
    | "assistant_club_manager"
    | "sales_experts"
    | "fitness_manager"
    | "member_coordinator"
    | "maintenance"
    | "technicians"
    | "pt_trainer"
    | "general_trainer"
    | "self_experts"
    | "finance"
    | "hr"
    | "dietician"
    | "physiotherapist"
    | null;
};

export type StaffEnrollment = {
  id: number;
  kind: "gym" | "pt";
  memberName: string;
  mobile: string;
  gymId: number;
  gymName: string;
  packageName: string;
  amountInr: number;
  paymentStatus: "pending" | "paid" | "failed";
  startDate: string;
  endDate: string | null;
  createdAt: string;
};

export type StaffEnrollmentCheckout = {
  id: number;
  status: "pending" | "paid" | "failed";
  amountInr: number;
  paymentUrl: string;
  token?: string;
};

export type StaffMembershipPackage = {
  id: number;
  serviceName: string;
  name: string;
  amountInr: number;
  sessions: number | null;
  duration: string;
  pt: boolean;
  description?: string;
  imageUrl?: string;
  minPriceInr?: number | null;
  maxPriceInr?: number | null;
};

export type SalesMemberProfile = {
  name: string;
  membershipNumber?: string;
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

export type SalesMemberServiceCard = {
  packageId: number;
  packageName: string;
  serviceName: string;
  amountInr: number;
  duration: string;
  startDate: string;
};

export type SavedSalesMemberProfile = SalesMemberProfile & {
  serviceCard?: SalesMemberServiceCard;
};

export type StaffPartner = {
  id: number;
  name: string;
  email: string;
  phone: string;
  status: string;
  city: string;
  kind: string;
  notes?: string;
  createdAt: string;
};

export type StaffGym = {
  id: number;
  name: string;
  slug: string;
  city: string;
  area: string;
  address: string;
  heroImage: string;
  logoUrl: string | null;
  priceFrom: number;
  payoutPerVisitInr: number;
  payoutTaxPct: number;
  openNow: boolean;
  rating: number;
  lat: number | null;
  lng: number | null;
  isVerified: boolean;
  ownerPartnerId: number | null;
  partnerName: string | null;
};

export type PartnerDocument = {
  id: number;
  partnerId: number;
  name: string;
  url: string;
  notes: string;
  uploadedByKind: string;
  uploadedByEmail: string;
  uploadedAt: string;
};

type TargetMetrics = {
  targetInr: number | null;
  achievementPct: number | null;
  remainingTargetInr: number | null;
  incentiveRatePct: number | null;
  incentiveEarningsInr: number | null;
};
export type StaffBranchDashboard = {
  gymId: number;
  gymName: string;
  month: string;
  activeTeam: number;
  pt: { paid: { amountInr: number; at: string }[]; pendingInr: number; pendingCount: number; leads: number } | null;
  target: {
    mine: TargetMetrics & { paidSalesInr: number };
    /** Slab incentive statement (null when no target is set). */
    breakdown: import("@/lib/incentiveSlabs").IncentiveBreakdown | null;
    structure: import("@/lib/incentiveSlabs").IncentiveStructure | null;
  } | null;
};

export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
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

export type StaffRangeCollections = {
  from: string;
  to: string;
  collections: { id: number; memberName: string; packageName: string; amountInr: number; paidAt: string }[];
  deskBills: { id: number; memberName: string; item: string; amountInr: number; paidAt: string; paymentModes: unknown }[];
};

export type MemberCheckinMatch = { mobile: string; name: string; checkedInAt: string | null };
export type MemberCheckin = { id: number; mobile: string; memberName: string; checkedInAt: string; checkedInBy?: string };

export type BranchPulse = {
  checkinsToday: number;
  ongoingPtTrials: { count: number; rows: Array<{ id: number; name: string; mobile: string; gymName: string; preferredDate: string; status: string; createdAt: string }> };
  expiringSoon: { count: number; rows: Array<{ name: string; mobile: string; gymName: string; planName: string; expiryDate: string | null; daysRemaining: number | null }> };
  irregular: { count: number; days: number; rows: Array<{ name: string; mobile: string; gymName: string; lastCheckinAt: string | null }> };
};

export const staffApi = {
  branchPulse: () => request<BranchPulse>("/staff/branch-pulse"),
  memberCheckins: {
    search: (q: string) => request<MemberCheckinMatch[]>(`/staff/member-checkins/search?q=${encodeURIComponent(q)}`),
    today: () => request<MemberCheckin[]>("/staff/member-checkins/today"),
    create: (mobile: string) => request<MemberCheckin>("/staff/member-checkins", { method: "POST", body: JSON.stringify({ mobile }) }),
  },
  /** Live month-to-date branch targets vs achieved, grouped by role (Sales 360). */
  teamTargets: () => request<StaffTeamTargets>("/staff/dashboard/sales/team-targets"),
  /** Own paid memberships + desk bills for a custom IST date range (Sales 360 "Custom"). */
  salesCollections: (from: string, to: string, staffId?: number | null) =>
    request<StaffRangeCollections>(
      `/staff/dashboard/sales/collections?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${staffId ? `&staffId=${encodeURIComponent(staffId)}` : ""}`,
    ),
  login: (email: string, password: string) =>
    request<StaffUser>("/staff/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  whatsappOtp: {
    request: (mobile: string) =>
      request<{
        challengeId: string;
        expiresInSeconds: number;
        resendAfterSeconds: number;
        message: string;
      }>("/staff/whatsapp/request", {
        method: "POST",
        body: JSON.stringify({ mobile }),
      }),
    verify: (challengeId: string, code: string) =>
      request<StaffUser>("/staff/whatsapp/verify", {
        method: "POST",
        body: JSON.stringify({ challengeId, code }),
      }),
  },
  logout: () => request<{ ok: true }>("/staff/logout", { method: "POST" }),
  me: () => request<StaffUser>("/staff/me"),
  membershipPackages: (gymId: number) =>
    request<StaffMembershipPackage[]>(
      `/crm/membership-packages?gymId=${encodeURIComponent(gymId)}`,
    ),
  memberProfiles: {
    options: () =>
      request<{ team: string[]; trainers: string[]; branch: { name: string; address: string } | null }>(
        "/staff/member-profile-options",
      ),
    employeeDiscount: (code: string) =>
      request<import("@/components/staff/MemberBillStep").EmployeeDiscountInfo>(
        `/staff/employee-discounts/${encodeURIComponent(code)}`,
      ),
    bills: (range: { from: string; to: string }) =>
      request<import("@/components/staff/MemberBillsPanel").MemberBillRow[]>(
        `/staff/member-bills?from=${range.from}&to=${range.to}`,
      ),
    ptOnlinePayments: () => listStaffPtOnlineMemberPayments(),
    bill: (id: number) =>
      request<import("@/lib/memberBillInvoiceHtml").MemberBillInvoiceData>(`/staff/member-bills/${id}`),
    deliverInvoice: (id: number, channel: "email" | "whatsapp") =>
      request<{ status: string; error: string | null }>(
        `/staff/member-bills/${id}/deliver/${channel}`,
        { method: "POST" },
      ),
    updateBill: (id: number, bill: import("@/components/staff/MemberBillStep").MemberBillInput) =>
      request<{ id: number; totalInr: number; paidInr: number; pendingInr: number }>(
        `/staff/member-bills/${id}`,
        { method: "PUT", body: JSON.stringify(bill) },
      ),
    saveBill: (bill: unknown) =>
      request<import("@/components/staff/MemberBillStep").MemberBillResult>("/staff/member-bills", {
        method: "POST",
        body: JSON.stringify(bill),
      }),
    get: (mobile: string) =>
      request<{ profile: SavedSalesMemberProfile | null }>(
        `/staff/member-profiles/${encodeURIComponent(mobile)}`,
      ),
    enquiryMatch: (mobile: string) =>
      request<EnquiryMatchResponse>("/staff/enquiry-match", {
        method: "POST",
        body: JSON.stringify({ mobile }),
      }),
    lookupMobile: (mobile: string) =>
      request<PartnerMemberLookupResponse>("/staff/member-lookup", {
        method: "POST",
        body: JSON.stringify({ mobile }),
      }),
    save: (mobile: string, profile: SavedSalesMemberProfile & {
      serviceCard: SalesMemberServiceCard;
    }) =>
      request<{ ok: true; savedIn: "gymco" }>("/staff/member-profiles", {
        method: "PUT",
        body: JSON.stringify({ mobile, profile }),
      }),
  },
  memberProfileActions: {
    list: (mobile: string) =>
      request<PartnerMemberProfileActions>(
        `/staff/member-profile-actions?mobile=${encodeURIComponent(mobile)}`,
      ),
    createCall: (body: PartnerMemberProfileCallInput) =>
      request<PartnerMemberProfileActions["calls"][number]>("/staff/member-profile-actions/calls", {
        method: "POST", body: JSON.stringify(body),
      }),
    createAppointment: (body: PartnerMemberProfileAppointmentInput) =>
      request<PartnerMemberProfileActions["appointments"][number]>("/staff/member-profile-actions/appointments", {
        method: "POST", body: JSON.stringify(body),
      }),
    createAdvancePayment: (body: PartnerMemberProfileAdvancePaymentInput) =>
      request<PartnerMemberProfileActions["advancePayments"][number]>("/staff/member-profile-actions/advance-payments", {
        method: "POST", body: JSON.stringify(body),
      }),
  },
  memberDirectory: {
    list: () => request<StaffLocalMember[]>("/staff/member-directory"),
  },

  amenities: () => request<any[]>("/staff/amenities"),

  gyms: {
    list: (partnerId?: number) =>
      request<StaffGym[]>(
        partnerId ? `/staff/gyms?partnerId=${partnerId}` : "/staff/gyms",
      ),
    create: (body: Record<string, unknown>) =>
      request<StaffGym>("/staff/gyms", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Partial<StaffGym>) =>
      request<StaffGym>(`/staff/gyms/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
  },

  partners: {
    list: () => request<StaffPartner[]>("/staff/partners"),
    listForGymAssignment: () =>
      request<StaffPartner[]>("/staff/gym-partners"),
    create: (body: Record<string, unknown>) =>
      request<StaffPartner>("/staff/partners", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (
      id: number,
      body: { name?: string; phone?: string; city?: string; status?: string },
    ) =>
      request<StaffPartner>(`/staff/partners/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    impersonate: (id: number) =>
      request<{ ok: true; redirectTo: string }>(
        `/staff/partners/${id}/impersonate`,
        { method: "POST" },
      ),
    remove: (id: number) =>
      request<{ ok: true }>(`/staff/partners/${id}`, { method: "DELETE" }),
    resetPassword: (id: number, password: string) =>
      request<{ ok: true }>(`/staff/partners/${id}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ password }),
      }),
    listDocuments: (id: number) =>
      request<{ partner: { id: number; name: string }; documents: PartnerDocument[] }>(
        `/staff/partners/${id}/documents`,
      ),
    addDocument: (
      id: number,
      body: { name: string; url: string; notes?: string },
    ) =>
      request<PartnerDocument>(`/staff/partners/${id}/documents`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    removeDocument: (id: number, docId: number) =>
      request<{ ok: true }>(`/staff/partners/${id}/documents/${docId}`, {
        method: "DELETE",
      }),
  },
  dashboardBranch: () => request<StaffBranchDashboard>("/staff/dashboard/branch"),
  enquiryCallLeadOptions: () =>
    request<{ id: number; name: string; phone: string; gymName?: string; source?: string; status?: string }[]>(
      "/enquiry-call-tasks/staff/lead-options",
    ),
  leads: {
    options: () => request<StaffEnquiryOptions>("/staff/leads/options"),
    duplicates: (body: StaffEnquiryContact) =>
      request<StaffEnquiryDuplicate[]>("/staff/leads/duplicates", { method: "POST", body: JSON.stringify(body) }),
    create: (body: StaffEnquiryInput) =>
      request<StaffEnquirySaved>("/staff/leads", { method: "POST", body: JSON.stringify(body) }),
    assignees: () =>
      request<{ id: number; name: string; email: string; isActive: boolean }[]>(
        "/staff/leads/assignees",
      ),
    list: (status?: string, leadId?: number) => {
      const params = new URLSearchParams();
      if (status) params.set("status", status);
      if (leadId !== undefined) params.set("leadId", String(leadId));
      const query = params.toString();
      return request<any[]>(`/staff/leads${query ? `?${query}` : ""}`);
    },
    messages: (id: number) =>
      request<EnquiryMessage[]>(`/staff/leads/${id}/messages`),
    sendMessage: (id: number, channel: "whatsapp" | "sms" | "email", body: string) =>
      request<EnquiryMessage[]>(`/staff/leads/${id}/messages`, {
        method: "POST",
        body: JSON.stringify({ channel, body }),
      }),
    importRows: (_gymId: number, rows: Record<string, string>[]) =>
      request<{ inserted: number; failed: number; errors: { row: number; error: string }[] }>(
        "/staff/leads/import",
        { method: "POST", body: JSON.stringify({ rows }) },
      ),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/staff/leads/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/staff/leads/${id}`, { method: "DELETE" }),
  },
  blogs: {
    list: () => request<any[]>("/staff/blogs"),
    create: (body: Record<string, unknown>) =>
      request<any>("/staff/blogs", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/staff/blogs/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/staff/blogs/${id}`, { method: "DELETE" }),
  },
  pt: {
    summary: (month?: string) =>
      request<any>(
        `/staff/pt/summary${month ? `?month=${encodeURIComponent(month)}` : ""}`,
      ),
    members: (filter?: "active" | "expired") =>
      request<{ rows: any[] }>(
        `/staff/pt/members${filter ? `?filter=${filter}` : ""}`,
      ),
    createMember: (body: Record<string, unknown>) =>
      request<any>("/staff/pt/members", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    updateMember: (id: number, body: Record<string, unknown>) =>
      request<any>(`/staff/pt/members/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    markAttendance: (id: number) =>
      request<{ ok: true; date: string }>(
        `/staff/pt/members/${id}/attendance`,
        { method: "POST" },
      ),
    renewMember: (id: number, body: Record<string, unknown>) =>
      request<any>(`/staff/pt/members/${id}/renew`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
  },
  enrollments: {
    list: () => request<StaffEnrollment[]>("/staff/enrollments"),
    recordDownload: () =>
      request<{ ok: true }>("/staff/enrollments/download", {
        method: "POST",
      }),
    createGymMembership: (body: {
      gymId: number;
      packageId: number;
      name: string;
      mobile: string;
      email?: string;
      startDate: string;
    }) =>
      request<StaffEnrollmentCheckout>("/package-bookings", {
        method: "POST",
        body: JSON.stringify({ ...body, staffEnrollment: true }),
      }),
  },
  packageBookings: {
    list: () =>
      request<import("@workspace/api-client-react").PartnerPackageBooking[]>(
        "/staff/package-bookings",
      ),
  },
  yoactiv: {
    branches: () => request<YoactivBranchOption[]>("/staff/yoactiv/branches"),
    members: (branchId: number) =>
      request<YoactivMemberRow[]>(`/staff/yoactiv/members?branchId=${encodeURIComponent(branchId)}`),
    memberDetail: (mobile: string, branchId?: number, memberId?: number) =>
      request<YoactivMemberDetail>(
        `/staff/yoactiv/members/detail?${new URLSearchParams({
          ...(mobile ? { mobile } : {}),
          ...(branchId !== undefined ? { branchId: String(branchId) } : {}),
          ...(memberId !== undefined ? { memberId: String(memberId) } : {}),
        })}`,
      ),
    refreshMembers: (branchId: number) =>
      request<{ memberCount: number; detailsRefreshed: number; detailsFailed: number }>(
        "/staff/yoactiv/members/refresh",
        { method: "POST", body: JSON.stringify({ branchId }) },
      ),
    exportMembers: (branchId: number) =>
      request<YoactivMemberWorkbook>(`/staff/yoactiv/members/export?branchId=${encodeURIComponent(branchId)}`),
    importMembers: (branchId: number, members: unknown[], memberships: unknown[]) =>
      request<{ ok: true; importedMembers: number; importedMemberships: number }>(
        "/staff/yoactiv/members/import",
        { method: "POST", body: JSON.stringify({ branchId, members, memberships }) },
      ),
    trainers: (branchId: number) =>
      request<YoactivStaffTrainer[]>(`/staff/yoactiv/trainers?branchId=${encodeURIComponent(branchId)}`),
    setTrainerPhoto: (trainerId: string, imageUrl: string, branchId: number) =>
      request<{ ok: boolean }>(`/staff/yoactiv/trainers/${encodeURIComponent(trainerId)}/photo`, {
        method: "PUT",
        body: JSON.stringify({ imageUrl, branchId }),
      }),
    removeTrainerPhoto: (trainerId: string, branchId: number) =>
      request<{ ok: boolean }>(
        `/staff/yoactiv/trainers/${encodeURIComponent(trainerId)}/photo?branchId=${encodeURIComponent(branchId)}`,
        { method: "DELETE" },
      ),
  },
  tickets: {
    mine: () => request<Ticket[]>("/staff/tickets/mine"),
    assigned: () => request<Ticket[]>("/staff/tickets/assigned"),
    get: (id: number) => request<TicketDetail>(`/staff/tickets/${id}`),
    create: (body: NewTicketInput) =>
      request<Ticket>("/staff/tickets", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    comment: (id: number, text: string) =>
      request<{ id: number }>(`/staff/tickets/${id}/comments`, {
        method: "POST",
        body: JSON.stringify({ body: text }),
      }),
    setStatus: (id: number, status: string) =>
      request<{ ok: true }>(`/staff/tickets/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
  },
};

export const PERMISSION_LABELS: Record<string, string> = {
  "partner.onboard": "Partner Onboarding",
  "partner.view": "View Partners",
  "partner.document_upload": "Partner Documents",
  "partner.assign_login": "Reset Partner Password",
  "gym.manage": "Gym Management",
  "blog.manage": "Blog Management",
  "lead.manage": "Full CRM access (legacy)",
  "crm.billing": "CRM Billing",
  "enquiry.manage": "Enquiries",
  "clients.manage": "Clients and Members",
  "client_renewals.manage": "Client Renewals",
  "pt.manage": "PT Training (mobile trainer workspace)",
  "finance.approvals": "Finance payment approvals",
  "online_coach.manage": "Online coach",
  "journey.view": "View member journeys",
  "journey.manage": "Manage member journeys",
};

const LEGACY_CRM_PERMISSIONS = new Set([
  "crm.billing",
  "enquiry.manage",
  "enquiry_calls.manage",
  "clients.manage",
  "client_renewals.manage",
  "new_joiners.manage",
]);

/** Every staff member may use the Sales workspace; each page/action is gated only by its own
 *  Admin permission switch (owner decision, 2026-12-10). Mirrors the server helper. */
export const isSalesWorkspaceStaff = (staff: Pick<StaffUser, "staffCategory"> | null | undefined) => !!staff;

export function hasStaffPermission(
  permissions: readonly string[],
  permission: string,
): boolean {
  return permissions.includes(permission) ||
    (permissions.includes("lead.manage") && LEGACY_CRM_PERMISSIONS.has(permission));
}

export type StaffTeamTargetRow = {
  key: string;
  label: string;
  staffCount: number;
  targetsSet: number;
  targetInr: number | null;
  achievedInr: number;
  progressPct: number | null;
};
export type StaffTeamTargets = {
  month: string;
  updatedAt: string;
  roles: StaffTeamTargetRow[];
  total: { staffCount: number; targetInr: number | null; achievedInr: number; progressPct: number | null };
};
