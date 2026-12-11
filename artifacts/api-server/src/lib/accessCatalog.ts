export type AccessAccount = "staff" | "partnerOwner" | "partnerTeam";

export type AccessFeature = {
  key: string;
  label: string;
  help: string;
  group: string;
  accounts: readonly AccessAccount[];
  /** Partner owners may delegate this feature only when Admin has granted it. */
  partnerTeamAssignable?: boolean;
  /** Staff-portal page opened by this switch, when it has one. */
  page?: string;
};

export const STAFF_ACCESS_GROUPS = {
  administration: "Access Administration",
  memberServices: "Member Services",
  hrms: "Iconic People HRMS",
} as const;

const ADMIN = STAFF_ACCESS_GROUPS.administration;
const MEMBER = STAFF_ACCESS_GROUPS.memberServices;
const HRMS = STAFF_ACCESS_GROUPS.hrms;

export const HRMS_ACCESS_FEATURES: readonly AccessFeature[] = [
  { key: "hr.dashboard", label: "Iconic People dashboard", help: "Open the HR workspace available to this staff account.", group: HRMS, accounts: ["staff"], page: "/staff/hrms" },
  { key: "hr.employees.view", label: "View employee master", help: "View HR profiles linked to existing staff accounts in the assigned branch.", group: HRMS, accounts: ["staff"] },
  { key: "hr.employees.manage", label: "Manage employee profiles", help: "Update supplemental HR details without changing staff login, employee code, or branch.", group: HRMS, accounts: ["staff"] },
  { key: "hr.recruitment.view", label: "View recruitment", help: "View candidates and hiring-stage decisions within the assigned branch.", group: HRMS, accounts: ["staff"] },
  { key: "hr.recruitment.manage", label: "Manage candidates", help: "Add candidates to the hiring pipeline for the assigned branch.", group: HRMS, accounts: ["staff"] },
  { key: "hr.recruitment.screen", label: "HR candidate screening", help: "Record the required first-stage HR screening decision.", group: HRMS, accounts: ["staff"] },
  { key: "hr.recruitment.department", label: "Department Head evaluation", help: "Record the Department Head interview and evaluation.", group: HRMS, accounts: ["staff"] },
  { key: "hr.recruitment.coo", label: "COO evaluation", help: "Record the COO interview and management evaluation.", group: HRMS, accounts: ["staff"] },
  { key: "hr.recruitment.md", label: "MD final selection", help: "Record the mandatory MD final interview and selection decision.", group: HRMS, accounts: ["staff"] },
  { key: "hr.recruitment.budget", label: "CFO salary-budget approval", help: "Review the proposed salary and record the CFO budget decision.", group: HRMS, accounts: ["staff"] },
  { key: "hr.offers.manage", label: "Release candidate offers", help: "Prepare and release offers after MD selection and CFO budget approval.", group: HRMS, accounts: ["staff"] },
  { key: "hr.onboarding.view", label: "View onboarding", help: "View employee onboarding records.", group: HRMS, accounts: ["staff"] },
  { key: "hr.onboarding.manage", label: "Manage onboarding", help: "Start and update onboarding for existing staff accounts.", group: HRMS, accounts: ["staff"] },
  { key: "hr.attendance.view", label: "View biometric attendance", help: "Review existing biometric staff punches for the assigned branch.", group: HRMS, accounts: ["staff"] },
  { key: "hr.shifts.view", label: "View shifts", help: "View shift assignments for employees in the assigned branch.", group: HRMS, accounts: ["staff"] },
  { key: "hr.shifts.manage", label: "Manage shifts", help: "Create and update branch-scoped shift assignments.", group: HRMS, accounts: ["staff"] },
  { key: "hr.leave.manage", label: "Review staff leave", help: "Review existing staff leave requests within the assigned branch.", group: HRMS, accounts: ["staff"] },
  { key: "hr.payroll.view", label: "View payroll records", help: "View payroll records; salary amounts remain hidden without salary access.", group: HRMS, accounts: ["staff"] },
  { key: "hr.payroll.manage", label: "Manage payroll records", help: "Create and update payroll records for scoped employees.", group: HRMS, accounts: ["staff"] },
  { key: "hr.salary.view", label: "View salary and incentives", help: "Separately grant access to salary and incentive amounts.", group: HRMS, accounts: ["staff"] },
  { key: "hr.salary.manage", label: "Manage salary and incentives", help: "Create and update salary and incentive amounts.", group: HRMS, accounts: ["staff"] },
  { key: "hr.performance.view", label: "View performance and KPIs", help: "View performance and KPI records for scoped employees.", group: HRMS, accounts: ["staff"] },
  { key: "hr.performance.manage", label: "Manage performance and KPIs", help: "Create and update performance and KPI records.", group: HRMS, accounts: ["staff"] },
  { key: "hr.probation.view", label: "View probation", help: "View probation milestones and review records.", group: HRMS, accounts: ["staff"] },
  { key: "hr.probation.manage", label: "Manage probation", help: "Create and update probation reviews and decisions.", group: HRMS, accounts: ["staff"] },
  { key: "hr.training.view", label: "View training", help: "View training plans and completion records.", group: HRMS, accounts: ["staff"] },
  { key: "hr.training.manage", label: "Manage training", help: "Create and update employee training records.", group: HRMS, accounts: ["staff"] },
  { key: "hr.self_service.view", label: "Review employee requests", help: "View employee self-service requests for the assigned branch.", group: HRMS, accounts: ["staff"] },
  { key: "hr.self_service.manage", label: "Manage employee requests", help: "Update the status of employee self-service requests.", group: HRMS, accounts: ["staff"] },
  { key: "hr.grievance.view", label: "View grievances", help: "View employee grievances for the assigned branch.", group: HRMS, accounts: ["staff"] },
  { key: "hr.grievance.manage", label: "Manage grievances", help: "Create and update grievance records for scoped employees.", group: HRMS, accounts: ["staff"] },
  { key: "hr.exit.view", label: "View resignation and exit", help: "View resignation and exit records for scoped employees.", group: HRMS, accounts: ["staff"] },
  { key: "hr.corporate.scope", label: "Company-wide HR scope", help: "Extend the employee master, attendance, and performance areas (scorecards, targets, appraisals, incentives, CEO overview) to every branch and corporate employees, not only the assigned branch.", group: HRMS, accounts: ["staff"] },
  { key: "hr.scorecards.view", label: "View role scorecards", help: "View the configured scorecard measures for each role.", group: HRMS, accounts: ["staff"] },
  { key: "hr.scorecards.manage", label: "Configure role scorecards", help: "Configure scorecard measures and targets and assign employees to a scorecard role.", group: HRMS, accounts: ["staff"] },
  { key: "hr.daily_reports.review", label: "Review daily task reports", help: "Review and approve or return employees' daily task reports.", group: HRMS, accounts: ["staff"] },
  { key: "hr.targets.manage", label: "Allocate monthly targets", help: "Allocate monthly targets to employees; branch allocation also needs company-wide scope.", group: HRMS, accounts: ["staff"] },
  { key: "hr.appraisals.view", label: "View appraisals", help: "View monthly appraisals with targets, achievements and review history.", group: HRMS, accounts: ["staff"] },
  { key: "hr.appraisals.manage", label: "Manage appraisals", help: "Record achievements, comments and finalise monthly appraisals.", group: HRMS, accounts: ["staff"] },
  { key: "hr.incentives.view", label: "View incentive approvals", help: "View the incentive approval queue; amounts also need salary access.", group: HRMS, accounts: ["staff"] },
  { key: "hr.incentives.approve", label: "Approve incentives", help: "Approve or reject calculated incentives. Payment is handled separately.", group: HRMS, accounts: ["staff"] },
  { key: "hr.executive.view", label: "CEO performance dashboard", help: "Open the people-performance overview across the branches in scope.", group: HRMS, accounts: ["staff"] },
  { key: "hr.exit.manage", label: "Manage resignation and exit", help: "Create and update resignation, clearance, and exit records.", group: HRMS, accounts: ["staff"] },
];

export const HRMS_PERMISSION_KEYS = HRMS_ACCESS_FEATURES.map((feature) => feature.key);

/**
 * Every staff-portal page and feature has exactly one switch here. Staff
 * Management renders this list directly, so a new entry appears there
 * automatically and starts switched off for every existing staff account.
 * `page` is the staff-portal page the switch opens (if it has its own page).
 */
export const STAFF_ACCESS_FEATURES: readonly AccessFeature[] = [
  { key: "staff.dashboard", label: "Dashboard", help: "Open the staff dashboard home page with branch summaries.", group: ADMIN, accounts: ["staff"], page: "/staff" },
  { key: "partner.onboard", label: "Onboard branches", help: "Add a branch to the Iconic Fitness network.", group: ADMIN, accounts: ["staff"], page: "/staff/partner-onboarding" },
  { key: "partner.view", label: "View branches", help: "See branch listings and operational details.", group: ADMIN, accounts: ["staff"], page: "/staff/partners" },
  { key: "partner.document_upload", label: "Manage branch documents", help: "Upload agreements and supporting documents for a branch.", group: ADMIN, accounts: ["staff"], page: "/staff/partner-documents" },
  { key: "partner.assign_login", label: "Reset branch login", help: "Set or reset a branch owner's sign-in password.", group: ADMIN, accounts: ["staff"], page: "/staff/reset-partner-password" },
  { key: "gym.manage", label: "Manage gym details", help: "Update gym information, photos, and opening hours.", group: ADMIN, accounts: ["staff"], page: "/staff/gym-management" },
  { key: "blog.manage", label: "Manage blog posts", help: "Draft, edit, and publish articles.", group: ADMIN, accounts: ["staff"], page: "/staff/blogs" },
  { key: "tickets.manage", label: "Support tickets", help: "Raise support tickets and work on tickets assigned to this account.", group: ADMIN, accounts: ["staff"], page: "/staff/tickets" },
  { key: "sales.dashboard", label: "Sales 360 dashboard", help: "Open the Sales 360 page with this account's collections, pending payments and new memberships.", group: MEMBER, accounts: ["staff"], page: "/staff/sales" },
  { key: "sales.staff_overview", label: "Staff overview filter (Sales 360)", help: "Filter Sales 360 to view any individual branch staff member's collections, targets, enquiries and call tasks.", group: MEMBER, accounts: ["staff"] },
  { key: "finance.approvals", label: "Finance payment approvals", help: "Approve or return to pending the paid collections of the assigned branch.", group: MEMBER, accounts: ["staff"], page: "/staff/finance-approvals" },
  { key: "sales.target", label: "Sales target & incentive", help: "See this account's monthly sales target, achievement and incentive.", group: MEMBER, accounts: ["staff"], page: "/staff/sales-target" },
  { key: "enquiry.manage", label: "Enquiries", help: "View, add and follow up prospective member enquiries.", group: MEMBER, accounts: ["staff"], page: "/staff/leads" },
  { key: "enquiry_calls.manage", label: "Enquiry call tasks", help: "Use the enquiry call taskboard to schedule and complete calls.", group: MEMBER, accounts: ["staff"], page: "/staff/enquiries" },
  { key: "clients.manage", label: "Members", help: "View and update member records for the assigned branch.", group: MEMBER, accounts: ["staff"], page: "/staff/clients" },
  { key: "client_renewals.manage", label: "Client renewals", help: "Review renewals, record follow-ups, and start renewal checkouts for the assigned branch.", group: MEMBER, accounts: ["staff"], page: "/staff/client-renewals" },
  { key: "crm.billing", label: "Billing & new memberships", help: "Create member bills, memberships, and billing records for the assigned branch.", group: MEMBER, accounts: ["staff"] },
  { key: "new_joiners.manage", label: "New member joining & GT/PT assignment", help: "See new joiners and assign or approve their general trainer and personal trainer.", group: MEMBER, accounts: ["staff"] },
  { key: "member.personal_info.edit", label: "Edit member Personal Information", help: "Change a saved member's contact and personal details. This does not grant member viewing or enrollment access.", group: MEMBER, accounts: ["staff", "partnerOwner", "partnerTeam"], partnerTeamAssignable: true },
  { key: "journey.view", label: "View member journeys", help: "Review member journey information within assigned branches.", group: MEMBER, accounts: ["staff", "partnerOwner", "partnerTeam"], partnerTeamAssignable: true, page: "/staff/member-journey" },
  { key: "journey.manage", label: "Manage member journeys", help: "Update member journey records and progress within assigned branches.", group: MEMBER, accounts: ["staff", "partnerOwner", "partnerTeam"], partnerTeamAssignable: true },
  { key: "pt.manage", label: "Personal training", help: "Use the trainer workspace for assigned members and sessions.", group: MEMBER, accounts: ["staff"], page: "/staff/pt" },
  { key: "kiosk.dashboard", label: "Kiosk attendance", help: "See who is inside the assigned branch, staff present, late arrivals, missing check-outs and kiosk health.", group: MEMBER, accounts: ["staff"], page: "/staff/kiosk-attendance" },
  { key: "kiosk.face_enrol", label: "Kiosk face enrolment", help: "Record consent and enrol, re-enrol or remove face recognition for members and staff of the assigned branch.", group: MEMBER, accounts: ["staff"], page: "/staff/kiosk-face" },
  { key: "trainer.dashboard", label: "Trainer workspace", help: "Open the general trainer page with assigned members and enrollments.", group: MEMBER, accounts: ["staff"], page: "/staff/general" },
  { key: "online_coach.manage", label: "Online coaching", help: "Coach members through the online coaching workspace.", group: MEMBER, accounts: ["staff"] },
  ...HRMS_ACCESS_FEATURES,
];

export const PARTNER_ACCESS_FEATURES: readonly AccessFeature[] = [
  { key: "dashboard.view", label: "Dashboard", help: "View branch dashboard summaries and notifications.", group: "Partner workspace", accounts: ["partnerOwner", "partnerTeam"], partnerTeamAssignable: true },
  { key: "gyms", label: "Branches", help: "View and manage the partner's own branches.", group: "Partner workspace", accounts: ["partnerOwner", "partnerTeam"], partnerTeamAssignable: true },
  { key: "bookings", label: "Bookings and enquiries", help: "Manage branch bookings, enquiries, clients, and renewals.", group: "Partner workspace", accounts: ["partnerOwner", "partnerTeam"], partnerTeamAssignable: true },
  { key: "checkins", label: "Attendance QR", help: "View branch attendance QR tools.", group: "Partner workspace", accounts: ["partnerOwner", "partnerTeam"], partnerTeamAssignable: true },
  { key: "classes", label: "Classes and trainers", help: "Manage classes, trainers, timetables, and training bookings.", group: "Partner workspace", accounts: ["partnerOwner", "partnerTeam"], partnerTeamAssignable: true },
  { key: "products", label: "Products and orders", help: "Manage the partner's products, orders, and store summaries.", group: "Partner workspace", accounts: ["partnerOwner", "partnerTeam"], partnerTeamAssignable: true },
  { key: "tickets", label: "Support tickets", help: "Create and manage support tickets assigned to this account.", group: "Partner workspace", accounts: ["partnerOwner", "partnerTeam"], partnerTeamAssignable: true },
  { key: "members.view", label: "View member profiles", help: "Open saved member profiles for this partner's branches.", group: "Member services", accounts: ["partnerOwner", "partnerTeam"], partnerTeamAssignable: true },
  { key: "member.profile.edit", label: "Edit member profiles", help: "Edit professional and fitness details on saved member profiles.", group: "Member services", accounts: ["partnerOwner", "partnerTeam"], partnerTeamAssignable: true },
  { key: "member.personal_info.edit", label: "Edit member Personal Information", help: "Change a saved member's contact and personal details. This is separate from viewing profiles.", group: "Member services", accounts: ["partnerOwner", "partnerTeam"], partnerTeamAssignable: true },
  { key: "member.profile_actions", label: "Manage member follow-ups", help: "Record calls, appointments, and advance payments on member profiles.", group: "Member services", accounts: ["partnerOwner"] },
  { key: "journey.view", label: "View member journeys", help: "Review member journey information for owned branches.", group: "Member journeys", accounts: ["partnerOwner", "partnerTeam"], partnerTeamAssignable: true },
  { key: "journey.manage", label: "Manage member journeys", help: "Update member journey records and progress for owned branches.", group: "Member journeys", accounts: ["partnerOwner", "partnerTeam"], partnerTeamAssignable: true },
  { key: "member.billing", label: "Manage member billing", help: "Create, update, and deliver member bills and invoices.", group: "Member services", accounts: ["partnerOwner"] },
  { key: "member.enrollment", label: "Enroll members", help: "Start paid member enrollments for owned branches.", group: "Member services", accounts: ["partnerOwner"] },
  { key: "partner.team.manage", label: "Manage partner team logins", help: "Create, update, and disable partner portal team accounts.", group: "Account administration", accounts: ["partnerOwner"] },
  { key: "partner.workforce.manage", label: "Manage branch staff", help: "Manage staff records attached to the partner's own branches.", group: "Account administration", accounts: ["partnerOwner"] },
  { key: "partner.account.manage", label: "Manage partner account", help: "Edit partner account details and change its password.", group: "Account administration", accounts: ["partnerOwner"] },
  { key: "partner.documents.manage", label: "Manage partner documents", help: "Upload, view, and delete partner documents.", group: "Account administration", accounts: ["partnerOwner"] },
];

/** Existing partner owners previously had all working portal features. */
export const EXISTING_PARTNER_OWNER_DEFAULTS = [
  "dashboard.view",
  "gyms",
  "bookings",
  "checkins",
  "classes",
  "products",
  "tickets",
  "members.view",
  "member.profile.edit",
  "member.personal_info.edit",
  "member.profile_actions",
  "journey.view",
  "journey.manage",
  "member.billing",
  "member.enrollment",
  "partner.team.manage",
  "partner.workforce.manage",
  "partner.account.manage",
  "partner.documents.manage",
] as const;

export const ACCESS_CATALOG = {
  staff: STAFF_ACCESS_FEATURES,
  partnerOwner: PARTNER_ACCESS_FEATURES,
  partnerTeam: PARTNER_ACCESS_FEATURES.filter((feature) => feature.partnerTeamAssignable),
} as const;

type PartnerRouteAccess = {
  pattern: string;
  permission: string;
  anyPermissions?: readonly string[];
  methods?: readonly string[];
  ownerOnly?: boolean;
};

/** Every partner API path must map here; unmatched paths fail closed. */
export const PARTNER_ROUTE_ACCESS: readonly PartnerRouteAccess[] = [
  { pattern: "/partner/me", permission: "partner.account.manage", methods: ["PATCH"], ownerOnly: true },
  { pattern: "/partner/change-password", permission: "partner.account.manage", ownerOnly: true },
  { pattern: "/partner/stats", permission: "dashboard.view" },
  { pattern: "/partner/earnings", permission: "dashboard.view" },
  { pattern: "/partner/notifications", permission: "dashboard.view" },
  { pattern: "/partner/notifications/*", permission: "dashboard.view" },
  { pattern: "/partner/tickets", permission: "tickets" },
  { pattern: "/partner/tickets/*", permission: "tickets" },
  { pattern: "/partner/gyms/:gymId/attendance-qr", permission: "checkins" },
  { pattern: "/partner/kiosk/dashboard", permission: "checkins" },
  { pattern: "/partner/gyms", permission: "gyms" },
  { pattern: "/partner/gyms/*", permission: "gyms" },
  { pattern: "/partner/amenities/*", permission: "gyms" },
  { pattern: "/partner/workouts/*", permission: "gyms" },
  { pattern: "/partner/bookings", permission: "bookings" },
  { pattern: "/partner/bookings/*", permission: "bookings" },
  { pattern: "/partner/leads", permission: "bookings" },
  { pattern: "/partner/leads/*", permission: "bookings" },
  { pattern: "/partner/complaints", permission: "bookings" },
  { pattern: "/partner/complaints/*", permission: "bookings" },
  { pattern: "/partner/enquiries", permission: "bookings" },
  { pattern: "/partner/enquiries/*", permission: "bookings" },
  { pattern: "/partner/enquiry-call-tasks", permission: "bookings" },
  { pattern: "/partner/enquiry-call-tasks/*", permission: "bookings" },
  { pattern: "/partner/enquiry-match", permission: "bookings" },
  { pattern: "/partner/member-lookup", permission: "members.view" },
  { pattern: "/partner/clients/*", permission: "bookings" },
  { pattern: "/partner/client-renewals/*", permission: "bookings" },
  { pattern: "/partner/online-billing", permission: "bookings" },
  { pattern: "/partner/dashboard/sales-target", permission: "bookings" },
  { pattern: "/partner/dashboard/team-performance", permission: "dashboard.view", ownerOnly: true },
  { pattern: "/partner/gx-bookings", permission: "classes" },
  { pattern: "/partner/gx-bookings/*", permission: "classes" },
  { pattern: "/partner/trainer-bookings", permission: "classes" },
  { pattern: "/partner/trainer-bookings/*", permission: "classes" },
  { pattern: "/partner/branch-trainer-roster", permission: "classes" },
  { pattern: "/partner/branch-workforce/branches", permission: "partner.workforce.manage", ownerOnly: true },
  { pattern: "/partner/classes", permission: "classes" },
  { pattern: "/partner/classes/*", permission: "classes" },
  { pattern: "/partner/trainers", permission: "classes" },
  { pattern: "/partner/trainers/*", permission: "classes" },
  { pattern: "/partner/schedule", permission: "classes" },
  { pattern: "/partner/schedule/*", permission: "classes" },
  { pattern: "/partner/yoactiv/branches", permission: "members.view", methods: ["GET"] },
  { pattern: "/partner/yoactiv/members", permission: "members.view", methods: ["GET"] },
  { pattern: "/partner/yoactiv/members/export", permission: "members.view", methods: ["GET"] },
  { pattern: "/partner/yoactiv/members/detail", permission: "members.view", methods: ["GET"] },
  { pattern: "/partner/yoactiv/members/refresh", permission: "bookings", methods: ["POST"] },
  { pattern: "/partner/yoactiv/members/import", permission: "bookings", methods: ["POST"] },
  { pattern: "/partner/yoactiv/trainers", permission: "classes", methods: ["GET"] },
  { pattern: "/partner/yoactiv/trainers/:trainerId/photo", permission: "classes", methods: ["PUT", "DELETE"] },
  { pattern: "/partner/package-bookings/*/invoice-document", permission: "member.billing", ownerOnly: true },
  { pattern: "/partner/package-bookings/*/incentive-staff", permission: "member.billing", ownerOnly: true },
  { pattern: "/partner/package-bookings", permission: "bookings" },
  { pattern: "/partner/package-bookings/*", permission: "bookings" },
  { pattern: "/partner/products", permission: "products" },
  { pattern: "/partner/products/*", permission: "products" },
  { pattern: "/partner/orders", permission: "products" },
  { pattern: "/partner/orders/*", permission: "products" },
  { pattern: "/partner/store-stats", permission: "products" },
  { pattern: "/partner/documents", permission: "partner.documents.manage", ownerOnly: true },
  { pattern: "/partner/documents/*", permission: "partner.documents.manage", ownerOnly: true },
  { pattern: "/partner/staff/permission-options", permission: "partner.team.manage", ownerOnly: true },
  { pattern: "/partner/staff", permission: "partner.team.manage", ownerOnly: true },
  { pattern: "/partner/staff/*", permission: "partner.team.manage", ownerOnly: true },
  { pattern: "/partner/branch-workforce/categories", permission: "partner.workforce.manage", ownerOnly: true },
  { pattern: "/partner/branch-workforce", permission: "partner.workforce.manage", ownerOnly: true },
  { pattern: "/partner/branch-workforce/*", permission: "partner.workforce.manage", ownerOnly: true },
  { pattern: "/partner/clients", permission: "bookings" },
  { pattern: "/partner/clients/*", permission: "bookings" },
  { pattern: "/partner/client-renewals", permission: "bookings" },
  { pattern: "/partner/client-renewals/*", permission: "bookings" },
  { pattern: "/partner/branch-pulse", permission: "bookings" },
  { pattern: "/partner/member-profile-options/:gymId", permission: "members.view" },
  { pattern: "/partner/member-profiles/:gymId/:mobile", permission: "members.view", methods: ["GET"] },
  { pattern: "/partner/member-profiles", permission: "members.view", methods: ["GET"] },
  { pattern: "/partner/member-profiles", permission: "member.profile.edit", methods: ["PUT"] },
  { pattern: "/partner/member-profiles", permission: "member.profile.edit", anyPermissions: ["member.personal_info.edit"], methods: ["PATCH"] },
  { pattern: "/partner/member-profile-actions/*", permission: "member.profile_actions", ownerOnly: true },
  { pattern: "/partner/member-profile-actions/:gymId", permission: "member.profile_actions", ownerOnly: true },
  { pattern: "/partner/member-enrollments", permission: "member.enrollment", ownerOnly: true },
  { pattern: "/partner/member-bills", permission: "member.billing", ownerOnly: true },
  { pattern: "/partner/member-bills/*", permission: "member.billing", ownerOnly: true },
  { pattern: "/partner/employee-discounts/*", permission: "member.billing", ownerOnly: true },
  { pattern: "/partner/dashboard/desk-bill-collections", permission: "member.billing", ownerOnly: true },
  { pattern: "/partner/dashboard/pending-bill-balances", permission: "member.billing", ownerOnly: true },
  { pattern: "/partner/new-joiners", permission: "member.enrollment", ownerOnly: true },
  { pattern: "/partner/new-joiners/*", permission: "member.enrollment", ownerOnly: true },
  { pattern: "/partner/member-journey", permission: "journey.view", methods: ["GET"] },
  { pattern: "/partner/member-journey/*", permission: "journey.view", methods: ["GET"] },
  { pattern: "/partner/member-journey/*", permission: "journey.manage", methods: ["POST", "PUT", "PATCH", "DELETE"] },
];

function patternMatches(pattern: string, path: string): boolean {
  const segments = pattern.split("/");
  const expression = segments.map((segment) => {
    if (segment === "*") return ".+";
    if (segment.startsWith(":")) return "[^/]+";
    return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }).join("/");
  return new RegExp(`^${expression}/?$`).test(path);
}

type StaffRouteAccess = {
  pattern: string;
  /** null = available to every signed-in (or signing-in) staff account. */
  permission: string | null;
  anyPermissions?: readonly string[];
  methods?: readonly string[];
};

/** Every /staff API path must map here; unmatched paths fail closed. */
export const STAFF_ROUTE_ACCESS: readonly StaffRouteAccess[] = [
  { pattern: "/staff/login", permission: null },
  { pattern: "/staff/logout", permission: null },
  { pattern: "/staff/sso-login", permission: null },
  { pattern: "/staff/google-login", permission: null },
  { pattern: "/staff/whatsapp/*", permission: null },
  { pattern: "/staff/me", permission: null },
  { pattern: "/staff/permissions", permission: null },
  { pattern: "/staff/access-catalog", permission: null },
  { pattern: "/staff/notifications", permission: null },
  { pattern: "/staff/self/*", permission: null },
  { pattern: "/staff/gt/*", permission: null },
  { pattern: "/staff/fm/*", permission: null },
  { pattern: "/staff/team-tasks/*", permission: null },
  { pattern: "/staff/notifications/*", permission: null },
  { pattern: "/staff/leaves", permission: null },
  { pattern: "/staff/attendance-qr", permission: null },
  { pattern: "/staff/attendance-qr/rotate", permission: null },
  { pattern: "/staff/kiosk/dashboard", permission: "kiosk.dashboard" },
  { pattern: "/staff/kiosk/face/*", permission: "kiosk.face_enrol" },
  { pattern: "/staff/leaves/*", permission: null },
  { pattern: "/staff/partners", permission: "partner.view", methods: ["GET"] },
  { pattern: "/staff/partners", permission: "partner.onboard", methods: ["POST"] },
  { pattern: "/staff/partners/:id", permission: "partner.onboard" },
  { pattern: "/staff/amenities", permission: "partner.onboard" },
  { pattern: "/staff/partners/:id/reset-password", permission: "partner.assign_login" },
  { pattern: "/staff/partners/:id/impersonate", permission: "partner.assign_login" },
  { pattern: "/staff/partners/:id/documents", permission: "partner.document_upload" },
  { pattern: "/staff/partners/:id/documents/*", permission: "partner.document_upload" },
  { pattern: "/staff/gyms", permission: "gym.manage" },
  { pattern: "/staff/gyms/*", permission: "gym.manage" },
  { pattern: "/staff/gym-partners", permission: "gym.manage" },
  { pattern: "/staff/blogs", permission: "blog.manage" },
  { pattern: "/staff/blogs/*", permission: "blog.manage" },
  { pattern: "/staff/tickets", permission: "tickets.manage" },
  { pattern: "/staff/tickets/*", permission: "tickets.manage" },
  { pattern: "/staff/dashboard/branch", permission: "staff.dashboard" },
  { pattern: "/staff/dashboard/sales", permission: "sales.dashboard" },
  { pattern: "/staff/dashboard/sales/*", permission: "sales.dashboard" },
  { pattern: "/staff/dashboard/trainer", permission: "trainer.dashboard" },
  { pattern: "/staff/sales-target", permission: "sales.target", methods: ["GET"] },
  { pattern: "/staff/enrollments", permission: "staff.dashboard", anyPermissions: ["sales.dashboard", "trainer.dashboard", "clients.manage", "crm.billing"] },
  { pattern: "/staff/enrollments/*", permission: "staff.dashboard", anyPermissions: ["sales.dashboard", "trainer.dashboard", "clients.manage", "crm.billing"] },
  { pattern: "/staff/leads", permission: "enquiry.manage" },
  { pattern: "/staff/leads/*", permission: "enquiry.manage" },
  { pattern: "/staff/enquiry-match", permission: "enquiry.manage" },
  { pattern: "/staff/member-lookup", permission: "clients.manage" },
  { pattern: "/staff/member-directory", permission: "clients.manage" },
  { pattern: "/staff/clients", permission: "clients.manage" },
  { pattern: "/staff/clients/*", permission: "clients.manage" },
  { pattern: "/staff/member-checkins", permission: "clients.manage" },
  { pattern: "/staff/member-checkins/*", permission: "clients.manage" },
  { pattern: "/staff/branch-pulse", permission: "sales.dashboard" },
  { pattern: "/staff/yoactiv/*", permission: "clients.manage" },
  { pattern: "/staff/client-renewals", permission: "client_renewals.manage" },
  { pattern: "/staff/client-renewals/*", permission: "client_renewals.manage" },
  { pattern: "/staff/member-bills", permission: "crm.billing" },
  { pattern: "/staff/member-bills/*", permission: "crm.billing" },
  { pattern: "/staff/package-bookings", permission: "crm.billing" },
  { pattern: "/staff/employee-discounts/*", permission: "crm.billing" },
  { pattern: "/staff/member-profile-options", permission: "crm.billing" },
  { pattern: "/staff/member-profiles", permission: "crm.billing" },
  { pattern: "/staff/member-profiles/*", permission: "crm.billing", anyPermissions: ["clients.manage"], methods: ["GET"] },
  { pattern: "/staff/member-profiles/*", permission: "crm.billing" },
  { pattern: "/staff/member-profile-actions", permission: "clients.manage", methods: ["GET"] },
  { pattern: "/staff/member-profile-actions/calls", permission: "clients.manage", methods: ["POST"] },
  { pattern: "/staff/member-profile-actions/appointments", permission: "clients.manage", methods: ["POST"] },
  { pattern: "/staff/member-profile-actions/advance-payments", permission: "crm.billing", methods: ["POST"] },
  { pattern: "/staff/new-joiners", permission: "new_joiners.manage", anyPermissions: ["trainer.dashboard"], methods: ["GET"] },
  { pattern: "/staff/new-joiners/assign", permission: "new_joiners.manage", anyPermissions: ["trainer.dashboard"], methods: ["POST"] },
  { pattern: "/staff/new-joiners/approve", permission: "new_joiners.manage", methods: ["POST"] },
  { pattern: "/staff/new-joiners/services", permission: "new_joiners.manage" },
  { pattern: "/staff/new-joiners/services/*", permission: "new_joiners.manage", methods: ["POST"] },
  { pattern: "/staff/new-joiners/availability/*", permission: "new_joiners.manage", methods: ["PUT"] },
  { pattern: "/staff/new-joiners/pt-conversions", permission: "new_joiners.manage" },
  { pattern: "/staff/new-joiners/pt-conversions/*/cancel", permission: "new_joiners.manage", methods: ["POST"] },
  { pattern: "/staff/finance/collections", permission: "finance.approvals", methods: ["GET"] },
  { pattern: "/staff/finance/collections/*", permission: "finance.approvals", methods: ["POST"] },
  { pattern: "/staff/my-appointments", permission: null, methods: ["GET"] },
  { pattern: "/staff/my-appointments/*", permission: null, methods: ["POST"] },
  { pattern: "/staff/member-journey", permission: "journey.view", anyPermissions: ["journey.manage"] },
  { pattern: "/staff/member-journey/*", permission: "journey.view", anyPermissions: ["journey.manage"] },
  { pattern: "/staff/pt/*", permission: "pt.manage" },
  { pattern: "/staff/assessments", permission: "pt.manage" },
  { pattern: "/staff/assessments/*", permission: "pt.manage" },
  { pattern: "/staff/engagement/*", permission: "pt.manage" },
  { pattern: "/staff/network-coach/*", permission: "pt.manage" },
  { pattern: "/staff/coach-profile", permission: "online_coach.manage" },
];

/**
 * Express routes match case-insensitively and ignore a trailing slash, so the
 * gate must classify paths the same way or /STAFF/... would skip it.
 */
function normalizeStaffPath(path: string): string {
  return path.toLowerCase().replace(/\/+$/, "") || "/";
}

export function isStaffApiPath(path: string): boolean {
  const normalized = normalizeStaffPath(path);
  return normalized === "/staff" || normalized.startsWith("/staff/");
}

export function staffRouteAccess(rawPath: string, method: string) {
  const path = normalizeStaffPath(rawPath);
  return [...STAFF_ROUTE_ACCESS]
    .sort((a, b) => b.pattern.length - a.pattern.length)
    .find((rule) =>
      (!rule.methods || rule.methods.includes(method.toUpperCase())) &&
      patternMatches(rule.pattern, path),
    );
}

export function partnerRouteAccess(path: string, method: string) {
  return [...PARTNER_ROUTE_ACCESS]
    .sort((a, b) => b.pattern.length - a.pattern.length)
    .find((rule) =>
      (!rule.methods || rule.methods.includes(method.toUpperCase())) &&
      patternMatches(rule.pattern, path),
    );
}

export function isKnownPartnerPermission(permission: string): boolean {
  return PARTNER_ACCESS_FEATURES.some((feature) => feature.key === permission);
}

export function cleanPartnerPermissions(input: unknown, features: readonly AccessFeature[] = PARTNER_ACCESS_FEATURES): string[] {
  if (!Array.isArray(input)) return [];
  const allowed = new Set(features.map((feature) => feature.key));
  return [...new Set(input.filter((permission): permission is string =>
    typeof permission === "string" && allowed.has(permission),
  ))];
}

export function accessCatalogForAdmin() {
  return {
    staff: STAFF_ACCESS_FEATURES,
    partnerOwner: PARTNER_ACCESS_FEATURES,
    partnerTeam: ACCESS_CATALOG.partnerTeam,
  };
}
