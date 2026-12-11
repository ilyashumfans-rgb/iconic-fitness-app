import type { ReactNode } from "react";
import {
  LayoutDashboard, Building2, Calendar, Dumbbell, UserCog, Package, Settings,
  Users, LifeBuoy, CalendarClock, ClipboardList, Inbox, QrCode, PhoneCall, Receipt, ScanLine,
} from "lucide-react";

export type BranchNavigationItem = {
  label: string;
  href: string;
  icon: ReactNode;
  perm?: string;
  permsAny?: string[];
  ownerOnly?: boolean;
  staff?: { href: string; perm: string; salesOnly?: boolean };
};

// One navigation order and set of labels for the branch and employee portals.
// No employee mapping means there is no staff-authorized equivalent: hide it.
export const BRANCH_NAVIGATION: BranchNavigationItem[] = [
  { label: "Dashboard", href: "/partner", icon: <LayoutDashboard className="h-4 w-4" />, perm: "dashboard.view", staff: { href: "/staff", perm: "staff.dashboard" } },
  { label: "New Enquiry", href: "/partner/new-enquiries", icon: <PhoneCall className="h-4 w-4" />, perm: "bookings" },
  { label: "Enquiries", href: "/partner/leads", icon: <Inbox className="h-4 w-4" />, perm: "bookings", staff: { href: "/staff/leads", perm: "enquiry.manage" } },
  { label: "Members", href: "/partner/members", icon: <Users className="h-4 w-4" />, perm: "members.view", staff: { href: "/staff/clients", perm: "clients.manage", salesOnly: true } },
  { label: "Enquiry call tasks", href: "/partner/enquiries", icon: <CalendarClock className="h-4 w-4" />, perm: "bookings", staff: { href: "/staff/enquiries", perm: "enquiry_calls.manage" } },
  { label: "Member Journey", href: "/partner/member-journey", icon: <Users className="h-4 w-4" />, perm: "journey.view", staff: { href: "/staff/member-journey", perm: "journey.view" } },
  { label: "Branches", href: "/partner/gyms", icon: <Building2 className="h-4 w-4" />, perm: "gyms", staff: { href: "/staff/gym-management", perm: "gym.manage" } },
  { label: "Bookings", href: "/partner/bookings", icon: <Calendar className="h-4 w-4" />, perm: "bookings" },
  { label: "Client Renewals", href: "/partner/client-renewals", icon: <CalendarClock className="h-4 w-4" />, perm: "bookings", staff: { href: "/staff/client-renewals", perm: "client_renewals.manage", salesOnly: true } },
  { label: "Attendance QR", href: "/partner/attendance-qr", icon: <QrCode className="h-4 w-4" />, perm: "checkins" },
  { label: "Kiosk attendance", href: "/partner/kiosk-attendance", icon: <ScanLine className="h-4 w-4" />, perm: "checkins", staff: { href: "/staff/kiosk-attendance", perm: "kiosk.dashboard" } },
  { label: "Classes", href: "/partner/classes", icon: <Dumbbell className="h-4 w-4" />, perm: "classes" },
  { label: "Trainers", href: "/partner/trainers", icon: <UserCog className="h-4 w-4" />, perm: "classes" },
  { label: "Timetable", href: "/partner/schedule", icon: <CalendarClock className="h-4 w-4" />, perm: "classes" },
  { label: "GX Bookings", href: "/partner/gx-bookings", icon: <ClipboardList className="h-4 w-4" />, perm: "classes" },
  { label: "PT Bookings", href: "/partner/trainer-bookings", icon: <UserCog className="h-4 w-4" />, perm: "classes" },
  { label: "Package Purchases", href: "/partner/package-bookings", icon: <ClipboardList className="h-4 w-4" />, perm: "bookings" },
  { label: "Billing · Online coaching", href: "/partner/online-billing", icon: <Receipt className="h-4 w-4" />, perm: "bookings" },
  { label: "Products", href: "/partner/products", icon: <Package className="h-4 w-4" />, perm: "products" },
  { label: "Tickets", href: "/partner/tickets", icon: <LifeBuoy className="h-4 w-4" />, perm: "tickets", staff: { href: "/staff/tickets", perm: "tickets.manage" } },
  { label: "Complaints", href: "/partner/complaints", icon: <Inbox className="h-4 w-4" />, perm: "bookings" },
  { label: "Staff Management", href: "/partner/staff", icon: <Users className="h-4 w-4" />, permsAny: ["partner.team.manage", "partner.workforce.manage"] },
  { label: "Profile & Settings", href: "/partner/settings", icon: <Settings className="h-4 w-4" />, perm: "partner.account.manage", ownerOnly: true },
];
