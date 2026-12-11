import type { Ticket, TicketDetail, NewTicketInput } from "./tickets";
import type {
  ManualInvoice,
  ManualInvoiceCustomer,
  ManualInvoiceCustomerInviteInput,
  ManualInvoiceCustomerInviteResponse,
  ManualInvoiceDeliveryInput,
  ManualInvoiceInput,
  ManualInvoicePaymentInput,
  AdminStaffSalesSettingsResponse,
  StaffSalesSettingsUpdate,
} from "@workspace/api-client-react";

const BASE = "/api";

export type AdminUser = {
  id: number;
  email: string;
  name: string;
  role: string;
};

export type AccessFeature = {
  key: string;
  label: string;
  help: string;
  group: string;
  accounts: string[];
  partnerTeamAssignable?: boolean;
};

export type HomeSlide = {
  id: number;
  kind: "hero" | "image" | "gif" | "youtube" | "shortcut";
  mediaUrl: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  ctaUrl: string;
  audience: "all" | "members" | "customers";
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
};

export type YoactivBranchOption = {
  branchId: number;
  gymId: number | null;
  branchName: string | null;
  gymLabel: string | null;
  ptBranchId: number | null;
};

export type YoactivAdminPackage = {
  id: number;
  serviceName: string;
  name: string;
  amountInr: number;
  sessions: number | null;
  duration: string;
  pt: boolean;
  hidden: boolean;
  displayName: string;
  description: string;
  imageUrl: string;
};

export type YoactivStaffTrainer = {
  id: string;
  name: string;
  mobile: string;
  photoUrl: string | null;
  sourceBranchId?: number;
};

export type YoactivMemberRow = {
  memberId: number;
  name: string;
  mobile: string;
  email: string;
  status: string;
  photoUrl: string | null;
  sourceBranchId?: number;
};

export type YoactivMemberDetail = {
  memberId: number | null;
  name: string;
  memberships: YoactivMembershipRow[];
};

export type YoactivMembershipRow = {
  branchId: number;
  branchName: string;
  planName: string;
  serviceName: string;
  status: string;
  startDate: string | null;
  expiryDate: string | null;
  sessionsTotal: number | null;
  sessionsUsed: number | null;
  billId: string;
  invoiceDate: string | null;
  amountInr: number | null;
  discountInr: number | null;
};

export type YoactivMemberWorkbook = {
  members: Array<YoactivMemberRow & { branchId: number }>;
  memberships: (YoactivMembershipRow & { memberId: number })[];
};

export type PackageCategoryRow = {
  id: number;
  name: string;
  sortOrder: number;
  isActive: boolean;
  imageUrl: string;
};

export type ReferralSettings = {
  rewardType: "fixed" | "percent";
  rewardValue: number;
  isActive: boolean;
};

export type AdminAssessmentRow = {
  id: number;
  userId: number;
  memberName: string;
  memberPhone: string;
  gymName: string;
  slotDate: string;
  slotTime: string;
  status: "booked" | "completed" | "cancelled";
  isToday: boolean;
  recordedBy: string;
  bmi: {
    id: number;
    heightCm: number | null;
    weightKg: number | null;
    bmi: number | null;
  } | null;
};

export type CommunityStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "unpublished"
  | "withdrawn";

export type CommunityAdminPost = {
  id: number;
  caption: string;
  trainerName: string | null;
  authorName: string;
  authorAvatarUrl: string | null;
  beforeImageUrl: string | null;
  afterImageUrl: string | null;
  submittedAt: string;
  status: CommunityStatus;
  rejectionReason: string | null;
  publicSharingConsent: boolean;
  reviewedAt: string | null;
};

export type CommunityAdminPage = {
  items: CommunityAdminPost[];
  nextBeforeId: number | null;
};

export type CommunityReviewAction = "approve" | "reject" | "unpublish";

export type AgencyAccount = {
  id: number;
  username: string;
  name: string;
  gymIds: number[];
  createdAt: string;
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

export const adminApi = {
  login: (email: string, password: string) =>
    request<AdminUser>("/admin/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  googleLogin: () =>
    request<AdminUser>("/admin/google-login", { method: "POST" }),
  logout: () => request<{ ok: true }>("/admin/logout", { method: "POST" }),
  me: () => request<AdminUser>("/admin/me"),
  stats: () =>
    request<{
      totalPartners: number;
      totalGyms: number;
      activeMemberships: number;
      totalActivities: number;
      activeMembers: number;
      monthlyRevenue: number;
      activitySeries: { day: string; bookings: number }[];
      membershipTypes: { name: string; value: number }[];
    }>("/admin/stats"),
  partners: {
    list: () => request<any[]>("/admin/partners"),
    create: (body: Record<string, unknown>) =>
      request<any>("/admin/partners", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/admin/partners/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    resetPassword: (id: number, password: string) =>
      request<{ ok: true }>(`/admin/partners/${id}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ password }),
      }),
    impersonate: (id: number, gymId?: number) =>
      request<{ ok: true; redirectTo: string }>(
        `/admin/partners/${id}/impersonate`,
        { method: "POST", ...(gymId !== undefined ? { body: JSON.stringify({ gymId }) } : {}) },
      ),
    qrLogin: (id: number) =>
      request<{
        token: string;
        expiresAt: string;
        partnerName: string;
        partnerEmail: string;
      }>(`/admin/partners/${id}/qr-login`, { method: "POST" }),
    remove: (id: number) =>
      request<{ ok: true }>(`/admin/partners/${id}`, { method: "DELETE" }),
    documents: (id: number) =>
      request<{
        partner: { id: number; name: string };
        documents: Array<{
          id: number;
          partnerId: number;
          name: string;
          url: string;
          notes: string;
          uploadedByKind: string;
          uploadedByEmail: string;
          uploadedAt: string;
        }>;
      }>(`/admin/partners/${id}/documents`),
  },
  accessCatalog: () =>
    request<{ rights: AccessFeature[]; partnerRights: AccessFeature[] }>(
      "/admin/staff-categories",
    ),
  products: {
    list: () => request<any[]>("/admin/products"),
    create: (body: Record<string, unknown>) =>
      request<any>("/admin/products", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/admin/products/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/admin/products/${id}`, { method: "DELETE" }),
  },
  categories: {
    list: () =>
      request<
        {
          id: number;
          name: string;
          slug: string;
          sortOrder: number;
          isActive: boolean;
          createdAt: string;
        }[]
      >("/admin/categories"),
    create: (body: {
      name: string;
      slug?: string;
      sortOrder?: number;
      isActive?: boolean;
    }) =>
      request<any>("/admin/categories", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/admin/categories/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/admin/categories/${id}`, { method: "DELETE" }),
  },
  storeShipping: {
    get: () => request<{ shippingInr: number }>("/admin/store/shipping"),
    set: (shippingInr: number) =>
      request<{ shippingInr: number }>("/admin/store/shipping", {
        method: "PUT",
        body: JSON.stringify({ shippingInr }),
      }),
  },
  orders: {
    list: () => request<any[]>("/admin/orders"),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/admin/orders/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
  },
  manualInvoices: {
    searchCustomers: (q?: string) =>
      request<ManualInvoiceCustomer[]>(
        `/admin/manual-invoices/customers${q ? `?q=${encodeURIComponent(q)}` : ""}`,
      ),
    inviteCustomer: (body: ManualInvoiceCustomerInviteInput) =>
      request<ManualInvoiceCustomerInviteResponse>(
        "/admin/manual-invoices/customers/invite",
        {
          method: "POST",
          body: JSON.stringify(body),
        },
      ),
    list: () => request<ManualInvoice[]>("/admin/manual-invoices"),
    create: (body: ManualInvoiceInput) =>
      request<ManualInvoice>("/admin/manual-invoices", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    deliver: (id: number, body: ManualInvoiceDeliveryInput) =>
      request<ManualInvoice>(`/admin/manual-invoices/${id}/deliver`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    markPaid: (id: number, body: ManualInvoicePaymentInput) =>
      request<ManualInvoice>(`/admin/manual-invoices/${id}/payment`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
  },
  gyms: {
    list: () => request<any[]>("/admin/gyms"),
    create: (body: Record<string, unknown>) =>
      request<any>("/admin/gyms", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/admin/gyms/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/admin/gyms/${id}`, { method: "DELETE" }),
  },
  memberships: {
    list: () => request<any[]>("/admin/memberships"),
    create: (body: Record<string, unknown>) =>
      request<any>("/admin/memberships", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/admin/memberships/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/admin/memberships/${id}`, { method: "DELETE" }),
  },
  packageCategories: {
    list: () => request<PackageCategoryRow[]>("/admin/package-categories"),
    create: (body: Record<string, unknown>) =>
      request<PackageCategoryRow>("/admin/package-categories", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Record<string, unknown>) =>
      request<PackageCategoryRow>(`/admin/package-categories/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/admin/package-categories/${id}`, {
        method: "DELETE",
      }),
  },
  users: {
    list: () => request<any[]>("/admin/users"),
    resetPassword: (
      id: number,
      login: { username: string; mobile: string },
      password: string,
    ) =>
      request<{
        ok: true;
        username: string | null;
        email: string;
        mobile: string;
      }>(
        `/admin/users/${id}/reset-password`,
        {
        method: "POST",
          body: JSON.stringify({ ...login, password }),
        },
      ),
  },
  referrals: {
    settings: () => request<ReferralSettings>("/admin/referral-settings"),
    saveSettings: (body: ReferralSettings) =>
      request<ReferralSettings>("/admin/referral-settings", {
        method: "PUT",
        body: JSON.stringify(body),
      }),
  },
  signupBonus: {
    get: () => request<{ points: number }>("/admin/signup-bonus"),
    set: (points: number) =>
      request<{ points: number }>("/admin/signup-bonus", {
        method: "PUT",
        body: JSON.stringify({ points }),
      }),
  },
  staff: {
    list: () => request<any[]>("/admin/staff"),
    rosterDownloads: () =>
      request<
        {
          id: number;
          staffId: number;
          staffName: string;
          staffEmail: string;
          gymId: number;
          gymName: string;
          downloadedAt: string;
        }[]
      >("/admin/staff/roster-downloads"),
    branches: () =>
      request<
        {
          gymId: number;
          gymName: string;
          gymArea: string;
          yoactivBranchId: number | null;
          label: string;
        }[]
      >("/admin/staff/branches"),
    permissions: () =>
      request<{ permissions: string[] }>("/admin/staff/permissions"),
    create: (body: Record<string, unknown>) =>
      request<any>("/admin/staff", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/admin/staff/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    resetPassword: (id: number, password: string) =>
      request<{ ok: true }>(`/admin/staff/${id}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ password }),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/admin/staff/${id}`, { method: "DELETE" }),
  },
  amenities: {
    list: () => request<any[]>("/admin/amenities"),
    create: (body: Record<string, unknown>) =>
      request<any>("/admin/amenities", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/admin/amenities/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/admin/amenities/${id}`, { method: "DELETE" }),
  },
  workouts: {
    list: () => request<any[]>("/admin/workouts"),
    create: (body: Record<string, unknown>) =>
      request<any>("/admin/workouts", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/admin/workouts/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/admin/workouts/${id}`, { method: "DELETE" }),
  },
  complaints: {
    list: () => request<any[]>("/admin/complaints"),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/admin/complaints/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
  },
  community: {
    list: (
      status: CommunityStatus,
      params?: { limit?: number; beforeId?: number },
    ) => {
      const query = new URLSearchParams({ status });
      if (params?.limit !== undefined) query.set("limit", String(params.limit));
      if (params?.beforeId !== undefined) {
        query.set("beforeId", String(params.beforeId));
      }
      return request<CommunityAdminPage>(`/admin/community?${query.toString()}`);
    },
    review: (
      id: number,
      action: CommunityReviewAction,
      reason?: string,
    ) =>
      request<{
        id: number;
        status: CommunityStatus;
        rejectionReason: string;
      }>(`/admin/community/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ action, ...(reason ? { reason } : {}) }),
      }),
  },
  leads: {
    list: (status?: string) =>
      request<any[]>(
        `/admin/leads${status ? `?status=${encodeURIComponent(status)}` : ""}`,
      ),
    stats: () =>
      request<{ total: number; byStatus: { status: string; count: number }[] }>(
        "/admin/leads/stats",
      ),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/admin/leads/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    assignmentHistory: (id: number) =>
      request<{
        id: number;
        eventType: string;
        fromAssigneeType: string | null;
        fromAssigneeId: number | null;
        fromAssigneeName: string | null;
        toAssigneeType: string | null;
        toAssigneeId: number | null;
        toAssigneeName: string | null;
        actorType: string;
        actorId: number | null;
        actorName: string;
        occurredAt: string;
      }[]>(`/admin/leads/${id}/assignment-history`),
    remove: (id: number) =>
      request<{ ok: true }>(`/admin/leads/${id}`, { method: "DELETE" }),
    import: (rows: Record<string, unknown>[]) =>
      request<{
        inserted: number;
        failed: number;
        errors: { row: number; error: string }[];
      }>("/admin/leads/import", {
        method: "POST",
        body: JSON.stringify({ rows }),
      }),
  },
  messaging: {
    getConfig: () =>
      request<{
        twilioAccountSid: string;
        twilioAuthToken: string;
        smsFrom: string;
        whatsappFrom: string;
        smsEnabled: boolean;
        whatsappEnabled: boolean;
        billingEmailFrom: string;
        billingWhatsappContentSid: string;
        w4uInvoiceTemplateName: string;
        leadWelcomeTemplate: string;
        memberWelcomeTemplate: string;
        nudgeEnabled: boolean;
        nudgeDelayHours: number;
        leadNudgeTemplate: string;
      }>("/admin/messaging-config"),
    saveConfig: (body: Record<string, unknown>) =>
      request<{ ok: true }>("/admin/messaging-config", {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    getLeadMessages: (leadId: number) =>
      request<
        {
          id: number;
          leadId: number | null;
          userId: number | null;
          toNumber: string;
          body: string;
          channel: string;
          status: string;
          twilioSid: string | null;
          errorMessage: string | null;
          createdAt: string;
        }[]
      >(`/admin/lead-messages?leadId=${leadId}`),
    sendToLead: (leadId: number) =>
      request<{
        ok: boolean;
        error: string | null;
        messages: {
          id: number;
          leadId: number | null;
          userId: number | null;
          toNumber: string;
          body: string;
          channel: string;
          status: string;
          twilioSid: string | null;
          errorMessage: string | null;
          createdAt: string;
        }[];
      }>(`/admin/lead-messages/${leadId}/send`, { method: "POST" }),
  },
  blogs: {
    list: () => request<any[]>("/admin/blogs"),
    create: (body: Record<string, unknown>) =>
      request<any>("/admin/blogs", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/admin/blogs/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/admin/blogs/${id}`, { method: "DELETE" }),
  },
  faqs: {
    list: () => request<any[]>("/admin/faqs"),
    create: (body: Record<string, unknown>) =>
      request<any>("/admin/faqs", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/admin/faqs/${id}`, {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/admin/faqs/${id}`, { method: "DELETE" }),
  },
  memberBillNotes: {
    list: (status: "pending" | "approved" | "rejected" | "all") =>
      request<import("@/components/staff/MemberBillsPanel").MemberBillRow[]>(
        `/admin/member-bills/notes?status=${status}`,
      ),
    review: (id: number, status: "approved" | "rejected") =>
      request<{ ok: true }>(`/admin/member-bills/${id}/note-status`, {
        method: "PUT",
        body: JSON.stringify({ status }),
      }),
  },
  employeeDiscounts: {
    list: () => request<EmployeeDiscountRecord[]>("/admin/employee-discounts"),
    create: (body: EmployeeDiscountBody) =>
      request<EmployeeDiscountRecord>("/admin/employee-discounts", { method: "POST", body: JSON.stringify(body) }),
    update: (id: number, body: EmployeeDiscountBody) =>
      request<EmployeeDiscountRecord>(`/admin/employee-discounts/${id}`, { method: "PUT", body: JSON.stringify(body) }),
    remove: (id: number) => request<{ ok: true }>(`/admin/employee-discounts/${id}`, { method: "DELETE" }),
  },
  coupons: {
    list: () => request<any[]>("/admin/coupons"),
    create: (body: Record<string, unknown>) =>
      request<any>("/admin/coupons", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Record<string, unknown>) =>
      request<any>(`/admin/coupons/${id}`, {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/admin/coupons/${id}`, { method: "DELETE" }),
    redemptions: (id: number) =>
      request<any[]>(`/admin/coupons/${id}/redemptions`),
  },
  settings: {
    notificationSounds: () =>
      request<{ members: string | null; trainers: string | null }>(
        "/settings/notification-sounds",
      ),
    setNotificationSound: (audience: "members" | "trainers", url: string | null) =>
      request<{ members: string | null; trainers: string | null }>(
        "/admin/settings/notification-sounds",
        { method: "PUT", body: JSON.stringify({ audience, url }) },
      ),
  },
  notifications: {
    send: (body: {
      recipientType: "user" | "prospect" | "partner" | "vendor" | "admin";
      recipientId: number | null;
      title: string;
      body: string;
      link?: string;
    }) =>
      request<{
        ok: true;
        batchId: string;
        recipientType: string;
        broadcast: boolean;
        delivered: number;
      }>("/admin/notifications", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    listSent: () =>
      request<
        {
          batchId: string;
          recipientType: string;
          title: string;
          body: string;
          link: string;
          createdByAdminId: number | null;
          createdAt: string;
          delivered: number;
          read: number;
        }[]
      >("/admin/notifications"),
    recipients: (type: "user" | "prospect" | "partner" | "vendor" | "admin") =>
      request<{ id: number; name: string; email: string }[]>(
        `/admin/notifications/recipients?type=${type}`,
      ),
    myInbox: () =>
      request<
        {
          id: number;
          title: string;
          body: string;
          link: string;
          createdAt: string;
          readAt: string | null;
        }[]
      >("/admin/me/notifications"),
    markRead: (id: number) =>
      request<{ ok: true }>(`/admin/me/notifications/${id}/read`, {
        method: "POST",
      }),
    markAllRead: () =>
      request<{ ok: true }>("/admin/me/notifications/read-all", {
        method: "POST",
      }),
  },
  trainerBookings: {
    list: () =>
      request<import("./partnerApi").TrainerBookingRow[]>(
        "/admin/trainer-bookings",
      ),
    assign: (id: number, body: { trainerId?: string; trainerName: string }) =>
      request<{ ok: true }>(`/admin/trainer-bookings/${id}/assign`, {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    cancel: (id: number) =>
      request<{ ok: true }>(`/admin/trainer-bookings/${id}/cancel`, {
        method: "PUT",
      }),
    sessions: (id: number) =>
      request<import("./partnerApi").PtSessionRow[]>(
        `/admin/trainer-bookings/${id}/sessions`,
      ),
    addSession: (id: number, body: { date: string; time: string }) =>
      request<import("./partnerApi").PtSessionRow>(
        `/admin/trainer-bookings/${id}/sessions`,
        { method: "POST", body: JSON.stringify(body) },
      ),
    setSessionStatus: (id: number, sessionId: number, status: string) =>
      request<{ ok: true }>(
        `/admin/trainer-bookings/${id}/sessions/${sessionId}`,
        { method: "PATCH", body: JSON.stringify({ status }) },
      ),
    deleteSession: (id: number, sessionId: number) =>
      request<{ ok: true }>(
        `/admin/trainer-bookings/${id}/sessions/${sessionId}`,
        { method: "DELETE" },
      ),
  },
  packageBookings: {
    list: () =>
      request<import("./partnerApi").PackageBookingRow[]>(
        "/admin/package-bookings",
      ),
  },
  yoactiv: {
    branches: () =>
      request<YoactivBranchOption[]>("/admin/yoactiv/branches"),
    members: (branchId: number) =>
      request<YoactivMemberRow[]>(`/admin/yoactiv/members?branchId=${branchId}`),
    refreshMembers: (branchId: number) =>
      request<{ memberCount: number; detailsRefreshed: number; detailsFailed: number }>(
        "/admin/yoactiv/members/refresh",
        { method: "POST", body: JSON.stringify({ branchId }) },
      ),
    exportMembers: (branchId: number) =>
      request<YoactivMemberWorkbook>(`/admin/yoactiv/members/export?branchId=${branchId}`),
    importMembers: (branchId: number, members: unknown[], memberships: unknown[]) =>
      request<{ ok: true; importedMembers: number; importedMemberships: number }>(
        "/admin/yoactiv/members/import",
        { method: "POST", body: JSON.stringify({ branchId, members, memberships }) },
      ),
    memberDetail: (mobile: string, branchId?: number, memberId?: number) =>
      request<YoactivMemberDetail>(
        `/admin/yoactiv/members/detail?${new URLSearchParams({
          ...(mobile ? { mobile } : {}),
          ...(branchId !== undefined ? { branchId: String(branchId) } : {}),
          ...(memberId !== undefined ? { memberId: String(memberId) } : {}),
        })}`,
      ),
    trainers: (branchId: number) =>
      request<YoactivStaffTrainer[]>(
        `/admin/yoactiv/trainers?branchId=${branchId}`,
      ),
    syncTrainerDirectory: () =>
      request<{
        branchCount: number;
        branchesSucceeded: number;
        branchesFailed: number;
        trainersSaved: number;
      }>("/admin/yoactiv/trainers/sync", { method: "POST" }),
    staff: (branchId: number) =>
      request<
        (YoactivStaffTrainer & {
          role: "trainer" | "staff";
          memberEmail: string | null;
        })[]
      >(`/admin/yoactiv/staff?branchId=${branchId}`),
    packages: (branchId: number) =>
      request<YoactivAdminPackage[]>(
        `/admin/yoactiv/packages?branchId=${branchId}`,
      ),
    setPackageVisibility: (packageId: number, branchId: number, hidden: boolean) =>
      request<{ ok: boolean }>(
        `/admin/yoactiv/packages/${packageId}/visibility`,
        { method: "PUT", body: JSON.stringify({ branchId, hidden }) },
      ),
    setPackageContent: (
      packageId: number,
      branchId: number,
      content: { displayName: string; description: string; imageUrl: string },
    ) =>
      request<{ ok: boolean }>(
        `/admin/yoactiv/packages/${packageId}/content`,
        { method: "PUT", body: JSON.stringify({ branchId, ...content }) },
      ),
    setTrainerPhoto: (trainerId: string, imageUrl: string, _branchId: number) =>
      request<{ ok: boolean }>(
        `/admin/yoactiv/trainers/${encodeURIComponent(trainerId)}/photo`,
        { method: "PUT", body: JSON.stringify({ imageUrl }) },
      ),
    removeTrainerPhoto: (trainerId: string, _branchId: number) =>
      request<{ ok: boolean }>(
        `/admin/yoactiv/trainers/${encodeURIComponent(trainerId)}/photo`,
        { method: "DELETE" },
      ),
  },
  agencies: {
    list: () =>
      request<AgencyAccount[]>("/admin/agencies"),
    create: (body: {
      username: string;
      password: string;
      name: string;
      gymIds: number[];
    }) =>
      request<AgencyAccount>("/admin/agencies", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (
      id: number,
      body: Partial<{ username: string; name: string; gymIds: number[] }>,
    ) =>
      request<AgencyAccount>(`/admin/agencies/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    resetPassword: (id: number, password: string) =>
      request<{ ok: true }>(`/admin/agencies/${id}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ password }),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/admin/agencies/${id}`, { method: "DELETE" }),
  },
  admins: {
    list: () =>
      request<
        {
          id: number;
          email: string;
          name: string;
          role: string;
          createdAt: string;
        }[]
      >("/admin/admins"),
    create: (body: {
      name: string;
      email: string;
      password: string;
      role: "admin" | "superadmin";
    }) =>
      request<{
        id: number;
        email: string;
        name: string;
        role: string;
        createdAt: string;
      }>("/admin/admins", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    updateRole: (id: number, role: "admin" | "superadmin") =>
      request<{ id: number; role: string }>(`/admin/admins/${id}/role`, {
        method: "PATCH",
        body: JSON.stringify({ role }),
      }),
    resetPassword: (id: number, password: string) =>
      request<{ ok: true }>(`/admin/admins/${id}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ password }),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/admin/admins/${id}`, { method: "DELETE" }),
  },
  userMemberships: {
    list: () => request<any[]>("/admin/user-memberships"),
    updateStatus: (id: number, status: string) =>
      request<any>(`/admin/user-memberships/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
  },
  tickets: {
    list: (params?: {
      status?: string;
      priority?: string;
      assignee?: string;
    }) => {
      const q = new URLSearchParams();
      if (params?.status) q.set("status", params.status);
      if (params?.priority) q.set("priority", params.priority);
      if (params?.assignee) q.set("assignee", params.assignee);
      const qs = q.toString();
      return request<Ticket[]>(`/admin/tickets${qs ? `?${qs}` : ""}`);
    },
    get: (id: number) => request<TicketDetail>(`/admin/tickets/${id}`),
    create: (body: NewTicketInput) =>
      request<Ticket>("/admin/tickets", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    comment: (id: number, text: string) =>
      request<{ id: number }>(`/admin/tickets/${id}/comments`, {
        method: "POST",
        body: JSON.stringify({ body: text }),
      }),
    setStatus: (id: number, status: string) =>
      request<{ ok: true }>(`/admin/tickets/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
    setPriority: (id: number, priority: string) =>
      request<{ ok: true }>(`/admin/tickets/${id}/priority`, {
        method: "PATCH",
        body: JSON.stringify({ priority }),
      }),
    assign: (
      id: number,
      assignee: { assigneeRole: string | null; assigneeId: number | null },
    ) =>
      request<{ ok: true }>(`/admin/tickets/${id}/assign`, {
        method: "PATCH",
        body: JSON.stringify(assignee),
      }),
    assignees: () =>
      request<{
        staff: { id: number; name: string; email: string }[];
        partners: { id: number; name: string; email: string }[];
        admins: { id: number; name: string; email: string }[];
      }>("/admin/tickets/assignees"),
  },
  homeSlides: {
    list: () => request<HomeSlide[]>("/admin/home-slides"),
    create: (body: Partial<HomeSlide>) =>
      request<HomeSlide>("/admin/home-slides", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Partial<HomeSlide>) =>
      request<HomeSlide>(`/admin/home-slides/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    remove: (id: number) =>
      request<{ ok: true }>(`/admin/home-slides/${id}`, { method: "DELETE" }),
  },
  pt: {
    overview: (month?: string) =>
      request<any>(
        `/admin/pt/overview${month ? `?month=${encodeURIComponent(month)}` : ""}`,
      ),
    targets: (month?: string) =>
      request<{ month: string; targets: any[] }>(
        `/admin/pt/targets${month ? `?month=${encodeURIComponent(month)}` : ""}`,
      ),
    saveTarget: (body: { staffId: number; month: string; targetInr: number }) =>
      request<{ ok: true }>("/admin/pt/targets", {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    saveIncentive: (body: {
      staffId: number;
      month: string;
      adjustmentsInr: number;
      approvalStatus: "pending" | "approved";
      note: string;
    }) =>
      request<{ ok: true }>("/admin/pt/incentives", {
        method: "PUT",
        body: JSON.stringify(body),
      }),
  },
  branchSalesTargets: {
    list: (month?: string) =>
      request<{
        month: string;
        branches: {
          gymId: number;
          gymName: string;
          ownerPartnerId: number | null;
          targetInr: number | null;
          incentiveRatePct: number | null;
        }[];
      }>(
        `/admin/branch-sales-targets${month ? `?month=${encodeURIComponent(month)}` : ""}`,
      ),
    save: (body: {
      gymId: number;
      month: string;
      targetInr: number;
      incentiveRatePct: number;
    }) =>
      request<{ ok: true }>("/admin/branch-sales-targets", {
        method: "PUT",
        body: JSON.stringify(body),
      }),
  },
  staffSalesSettings: {
    list: (month?: string) =>
      request<AdminStaffSalesSettingsResponse>(
        `/admin/staff-sales-settings${month ? `?month=${encodeURIComponent(month)}` : ""}`,
      ),
    save: (staffId: number, body: StaffSalesSettingsUpdate) =>
      request<{ ok: boolean }>(`/admin/staff-sales-settings/${staffId}`, {
        method: "PUT",
        body: JSON.stringify(body),
      }),
  },
  engagement: {
    overview: () =>
      request<
        {
          id: number;
          userId: number;
          memberName: string;
          memberPhone: string;
          level: "beginner" | "intermediate" | "advanced";
          dayNumber: number;
          totalDays: number;
          gymName: string;
          status: string;
          score: number;
          scoreBand: "green" | "yellow" | "red";
          hasPaidPt: boolean;
        }[]
      >("/admin/engagement/overview"),
    assign: (phone: string, level: string) =>
      request<any>("/admin/engagement/assign", {
        method: "POST",
        body: JSON.stringify({ phone, level }),
      }),
  },
  assessments: {
    roster: () =>
      request<{
        upcoming: AdminAssessmentRow[];
        recent: AdminAssessmentRow[];
      }>("/admin/assessments"),
    record: (
      id: number,
      body: { heightCm: number; weightKg: number; note: string },
    ) =>
      request<{ booking: AdminAssessmentRow }>(
        `/admin/assessments/${id}/record`,
        { method: "POST", body: JSON.stringify(body) },
      ),
  },
  syncPackageCatalog: () =>
    request<{
      ok: true;
      categoriesAdded: string[];
      categoriesSkipped: string[];
      imagesAdded: number;
      imagesMissing?: string[];
    }>("/admin/sync-package-catalog", { method: "POST" }),
  reseedFromSnapshot: () =>
    request<{ ok: true; inserted: Record<string, number> }>(
      "/admin/reseed-from-snapshot",
      { method: "POST" },
    ),
};

export type EmployeeDiscountBody = {
  employeeName: string;
  mobile: string;
  code: string;
  discountType: "percent" | "flat";
  discountValue: number;
  isActive: boolean;
};
export type EmployeeDiscountRecord = EmployeeDiscountBody & { id: number; createdAt: string };
