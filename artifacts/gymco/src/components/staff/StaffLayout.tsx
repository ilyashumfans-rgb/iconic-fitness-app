import { useEffect, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import {
  BadgeCheck,
  Trophy,
  LayoutDashboard,
  UserPlus,
  Users as UsersIcon,
  KeyRound,
  FileText,
  LogOut,
  Building2,
  LifeBuoy,
  Inbox,
  BookOpen,
  Dumbbell,
  RefreshCw,
  CalendarClock,
  HeartHandshake,
  UserRoundCog,
  ScanLine,
} from "lucide-react";
import { hasStaffPermission, isSalesWorkspaceStaff, staffApi, type StaffUser } from "@/lib/staffApi";
import { NotificationBell } from "@/components/NotificationBell";
import {
  UnifiedDashboardShell,
  type UnifiedDashboardNavItem,
} from "@/components/UnifiedDashboardShell";
import { staffNotificationsApi } from "@/lib/staffNotifications";
import { StaffQuickActions } from "./StaffQuickActions";
import { BRANCH_NAVIGATION } from "@/components/branchNavigation";
import { StaffHeaderSearch } from "./StaffHeaderSearch";

type NavItem = {
  label: string;
  href: string;
  icon: ReactNode;
  perm?: string;
  anyPerms?: string[];
  salesCategory?: boolean;
  alwaysForStaff?: boolean;
};

// One line per item; every item names its Staff Management switch (checked by
// the API test suite against the server access catalog).
const NAV: NavItem[] = [
  { label: "Trainer workspace", href: "/staff/general", icon: <LayoutDashboard className="h-4 w-4" />, perm: "trainer.dashboard" },
  { label: "Member Journey", href: "/staff/member-journey", icon: <UsersIcon className="h-4 w-4" />, anyPerms: ["journey.view", "journey.manage"] },
  { label: "Partner Onboarding", href: "/staff/partner-onboarding", icon: <UserPlus className="h-4 w-4" />, perm: "partner.onboard" },
  { label: "Branch", href: "/staff/partners", icon: <UsersIcon className="h-4 w-4" />, perm: "partner.view" },
  { label: "Partner Documents", href: "/staff/partner-documents", icon: <FileText className="h-4 w-4" />, perm: "partner.document_upload" },
  { label: "Reset Partner Password", href: "/staff/reset-partner-password", icon: <KeyRound className="h-4 w-4" />, perm: "partner.assign_login" },
  { label: "Gym Management", href: "/staff/gym-management", icon: <Building2 className="h-4 w-4" />, perm: "gym.manage" },
  { label: "Enquiries", href: "/staff/leads", icon: <Inbox className="h-4 w-4" />, perm: "enquiry.manage" },
  { label: "Enquiry call taskboard", href: "/staff/enquiries", icon: <CalendarClock className="h-4 w-4" />, perm: "enquiry_calls.manage", salesCategory: true },
  { label: "Blog Management", href: "/staff/blogs", icon: <BookOpen className="h-4 w-4" />, perm: "blog.manage" },
  { label: "PT Training", href: "/staff/pt", icon: <Dumbbell className="h-4 w-4" />, perm: "pt.manage" },
  { label: "Sales Target & Incentive", href: "/staff/sales-target", icon: <Trophy className="h-4 w-4" />, perm: "sales.target", salesCategory: true },
  { label: "Finance approvals", href: "/staff/finance-approvals", icon: <BadgeCheck className="h-4 w-4" />, perm: "finance.approvals" },
  { label: "Tickets", href: "/staff/tickets", icon: <LifeBuoy className="h-4 w-4" />, perm: "tickets.manage" },
  { label: "Kiosk attendance", href: "/staff/kiosk-attendance", icon: <ScanLine className="h-4 w-4" />, perm: "kiosk.dashboard" },
  { label: "Kiosk face enrolment", href: "/staff/kiosk-face", icon: <ScanLine className="h-4 w-4" />, perm: "kiosk.face_enrol" },
  { label: "Client Renewals", href: "/staff/client-renewals", icon: <CalendarClock className="h-4 w-4" />, perm: "client_renewals.manage", salesCategory: true },
  { label: "Iconic People", href: "/staff/hrms", icon: <HeartHandshake className="h-4 w-4" />, perm: "hr.dashboard" },
  { label: "My HR profile", href: "/staff/my-hr", icon: <UserRoundCog className="h-4 w-4" />, alwaysForStaff: true },
];

export function StaffCard({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`bg-white border border-slate-200 rounded-md ${className}`}
    >
      {children}
    </div>
  );
}

export function StaffLayout({
  children,
  title,
  actions,
  headerSearch,
  layoutVariant = "standard",
  branchLabel,
  onAddMember,
}: {
  children: ReactNode;
  title?: string;
  actions?: ReactNode;
  headerSearch?: ReactNode;
  layoutVariant?: "standard" | "branch";
  branchLabel?: string;
  onAddMember?: () => void;
}) {
  const [, navigate] = useLocation();
  const [me, setMe] = useState<StaffUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    staffApi
      .me()
      .then((u) => {
        setMe(u);
        setLoading(false);
      })
      .catch(() => navigate("/staff/login"));
  }, [navigate]);

  const logout = async () => {
    try {
      await staffApi.logout();
    } finally {
      navigate("/staff/login");
    }
  };

  if (loading) {
    return (
      <div className="branch-console min-h-[100dvh] bg-[#f4f4f1] text-slate-500 lg:flex">
        <div className="hidden h-[100dvh] w-[200px] border-r border-[#e7e7e2] bg-[#fbfbfa] lg:block" />
        <div className="flex-1 space-y-4 p-4 lg:p-6" role="status" aria-label="Loading staff workspace">
          <div className="h-12 animate-pulse rounded border border-[#e7e7e2] bg-white" />
          <div className="h-36 animate-pulse rounded border border-[#e7e7e2] bg-white" />
          <div className="h-64 animate-pulse rounded border border-[#e7e7e2] bg-white" />
        </div>
      </div>
    );
  }
  if (!me) return null;

  const branchLayout = layoutVariant === "branch";
  if (branchLayout && !isSalesWorkspaceStaff(me)) {
    return (
      <main className="grid min-h-[100dvh] place-items-center bg-[#f4f4f1] p-6 text-[#30332f]">
        <section role="alert" className="max-w-md rounded-xl border border-[#e7e7e2] bg-white p-6 shadow-sm">
          <h1 className="text-lg font-bold">Sales workspace only</h1>
          <p className="mt-2 text-sm text-slate-600">
            This workspace and paid member enrollment are available only to Sales staff.
          </p>
          <button
            type="button"
            onClick={() => navigate("/staff")}
            className="mt-4 rounded-lg bg-[#ff6933] px-4 py-2 text-sm font-semibold text-white"
          >
            Go to my staff page
          </button>
        </section>
      </main>
    );
  }
  const hasPermission = (item: { perm?: string; anyPerms?: string[]; salesCategory?: boolean; alwaysForStaff?: boolean }) => {
    if (item.alwaysForStaff) return true;
    if (item.salesCategory && !isSalesWorkspaceStaff(me)) return false;
    if (item.anyPerms) return item.anyPerms.some((permission) => hasStaffPermission(me.permissions, permission));
    // No switch named = hidden; every page must have its own switch.
    return Boolean(item.perm && hasStaffPermission(me.permissions, item.perm));
  };
  const allowedNav = NAV.filter(hasPermission);

  const branchNav: UnifiedDashboardNavItem[] = BRANCH_NAVIGATION.flatMap((item) => {
    const mapping = item.staff;
    if (!mapping || (mapping.salesOnly && !isSalesWorkspaceStaff(me))) return [];
    const isSalesHome =
      isSalesWorkspaceStaff(me) &&
      mapping.href === "/staff" &&
      hasStaffPermission(me.permissions, "sales.dashboard");
    const allowed = isSalesHome ||
      (Boolean(mapping.perm) && hasStaffPermission(me.permissions, mapping.perm)) ||
      (mapping.perm === "journey.view" && hasStaffPermission(me.permissions, "journey.manage"));
    if (!allowed) return [];
    const label = isSalesHome
      ? "Sales 360"
      : item.label;
    return [{ label, icon: item.icon, href: isSalesHome ? "/staff/sales" : mapping.href }];
  });
  const sharedStaffPaths = new Set(BRANCH_NAVIGATION.flatMap((item) => item.staff ? [item.staff.href.split("?")[0]] : []));
  const extraNav = allowedNav.filter((item) => !sharedStaffPaths.has(item.href));
  // Sales Target & Incentive sits right under the Sales 360 / Dashboard entry.
  const targetNav = extraNav.filter((item) => item.href === "/staff/sales-target");
  const navItems: UnifiedDashboardNavItem[] = [
    ...branchNav.slice(0, 1),
    ...targetNav,
    ...branchNav.slice(1),
    // Preserve staff-specific functions not present in the branch menu.
    ...extraNav.filter((item) => item.href !== "/staff/sales-target"),
  ];

  const headerActions = (
    <>
      {actions}
      <StaffQuickActions staff={me} onAddMember={onAddMember} />
      <NotificationBell api={staffNotificationsApi} />
      <button
        type="button"
        onClick={() => window.location.reload()}
        title="Refresh"
        aria-label="Refresh"
        data-testid="button-header-refresh"
        className="grid h-8 w-8 place-items-center rounded-full text-zinc-600 hover:bg-zinc-100 hover:text-[#ff6933]"
      >
        <RefreshCw className="h-3.5 w-3.5" />
      </button>
    </>
  );

  return (
    <UnifiedDashboardShell
      title={title ?? "Dashboard"}
      homeHref={branchLayout ? "/staff/sales" : "/staff"}
      organization={me.gymName || "Staff Portal"}
      identity={me.name || me.email}
      navItems={navItems}
      search={
        branchLayout && headerSearch ? headerSearch : (
          <StaffHeaderSearch
            canMembers={hasStaffPermission(me.permissions, "clients.manage")}
            navItems={navItems}
          />
        )
      }
      actions={headerActions}
      contextLabel={
        (branchLayout && branchLabel) || me.gymName
          ? `Assigned branch · ${(branchLayout && branchLabel) || me.gymName}`
          : "No branch assigned"
      }
      onLogout={() => void logout()}
    >
      {children}
    </UnifiedDashboardShell>
  );
}

export function PermissionGate({
  perm,
  anyPerms,
  staffCategory,
  anyCategory,
  children,
}: {
  perm?: string;
  anyPerms?: string[];
  staffCategory?: string;
  anyCategory?: readonly string[];
  children: ReactNode;
}) {
  const [, navigate] = useLocation();
  const [me, setMe] = useState<StaffUser | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    staffApi
      .me()
      .then((u) => {
        setMe(u);
        setLoading(false);
      })
      .catch(() => navigate("/staff/login"));
  }, [navigate]);
  if (loading) return null;
  if (!me) return null;
  const hasPermission = anyPerms
    ? anyPerms.some((permission) => hasStaffPermission(me.permissions, permission))
    : Boolean(perm && hasStaffPermission(me.permissions, perm));
  const hasAccess = hasPermission && (!staffCategory || me.staffCategory === staffCategory) &&
    (!anyCategory || (!!me.staffCategory && anyCategory.includes(me.staffCategory)));
  if (!hasAccess) {
    const required = [
      anyPerms?.join(" or ") ?? perm ?? null,
      staffCategory ? `${staffCategory.replaceAll("_", " ")} category` : null,
    ].filter(Boolean).join(" + ") || "a staff permission";
    return (
      <StaffLayout title="Access denied">
        <StaffCard className="p-8 max-w-xl">
          <h2 className="text-lg font-bold text-slate-900 mb-2">
            Permission required
          </h2>
          <p className="text-sm text-slate-500">
            You don't have access to this feature. Ask an admin to review the{" "}
            <code className="text-lime-700">{required}</code> access on your
            account.
          </p>
        </StaffCard>
      </StaffLayout>
    );
  }
  return <>{children}</>;
}
