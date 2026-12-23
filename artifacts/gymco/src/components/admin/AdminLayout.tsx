import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import {
  Wrench,
  LayoutDashboard,
  UserPlus,
  Users as UsersIcon,
  KeyRound,
  Dumbbell,
  Star,
  ShieldCheck,
  UserCog,
  CreditCard,
  Settings2,
  Package,
  ShoppingBag,
  Store,
  Tags,
  LogOut,
  RefreshCcw,
  Sparkles,
  Activity,
  Headset,
  Building2,
  MapPin,
  Inbox,
  BookOpen,
  Megaphone,
  LifeBuoy,
  GalleryHorizontalEnd,
  CalendarClock,
  Gift as GiftIcon,
  MessageSquare,
  Menu,
  HelpCircle,
  TicketPercent,
  X,
  Images,
  LayoutGrid,
  Video,
  Search,
  Fingerprint,
  ScanLine,
  HeartHandshake,
  Calculator,
  ChartNoAxesCombined,
  BrainCircuit,
  Target,
  Sun,
  Moon,
} from "lucide-react";
import { adminApi, type AdminUser } from "@/lib/adminApi";
import { NotificationBell } from "@/components/NotificationBell";
import { useTheme } from "@/lib/theme";

type Item = {
  label: string;
  href: string;
  icon: ReactNode;
};
type Section = { title: string; items: Item[] };

const SECTIONS: Section[] = [
  {
    title: "Core Management",
    items: [
      {
        label: "Dashboard",
        href: "/admin",
        icon: <LayoutDashboard className="h-4 w-4" />,
      },
      {
        label: "Sales 360",
        href: "/admin/central-panel",
        icon: <ChartNoAxesCombined className="h-4 w-4" />,
      },
      {
        label: "Iconic AI Brain",
        href: "/admin/ai-brain",
        icon: <BrainCircuit className="h-4 w-4" />,
      },
      {
        label: "AI Head (ChatGPT / MCP)",
        href: "/admin/ai-head",
        icon: <BrainCircuit className="h-4 w-4" />,
      },
      {
        label: "Incentives Lab",
        href: "/admin/incentives-lab",
        icon: <Calculator className="h-4 w-4" />,
      },
    ],
  },
  {
    title: "People Operations",
    items: [
      {
        label: "Iconic People HRMS",
        href: "/admin/hrms",
        icon: <HeartHandshake className="h-4 w-4" />,
      },
    ],
  },
  {
    title: "Branch Management",
    items: [
      {
        label: "Branch Onboarding",
        href: "/admin/partner-onboarding",
        icon: <UserPlus className="h-4 w-4" />,
      },
      {
        label: "Branch",
        href: "/admin/partners",
        icon: <UsersIcon className="h-4 w-4" />,
      },
      {
        label: "Branch Sales Targets",
        href: "/admin/sales-targets",
        icon: <Target className="h-4 w-4" />,
      },
      {
        label: "Reset Branch Password",
        href: "/admin/reset-partner-password",
        icon: <KeyRound className="h-4 w-4" />,
      },
    ],
  },
  {
    title: "Gym Management",
    items: [
      {
        label: "Gym Management",
        href: "/admin/gyms",
        icon: <Dumbbell className="h-4 w-4" />,
      },
      {
        label: "Featured Gyms",
        href: "/admin/featured-gyms",
        icon: <Star className="h-4 w-4 text-[#FABB05]" />,
      },
      {
        label: "Gym Verification",
        href: "/admin/gym-verification",
        icon: <ShieldCheck className="h-4 w-4" />,
      },
      {
        label: "Amenities Catalog",
        href: "/admin/amenities",
        icon: <Sparkles className="h-4 w-4" />,
      },
      {
        label: "Cities & Areas",
        href: "/admin/locations",
        icon: <MapPin className="h-4 w-4" />,
      },
      {
        label: "Workouts Catalog",
        href: "/admin/workouts",
        icon: <Activity className="h-4 w-4" />,
      },
      {
        label: "Biometric devices",
        href: "/admin/biometric",
        icon: <Fingerprint className="h-4 w-4" />,
      },
      {
        label: "Kiosk attendance",
        href: "/admin/kiosk",
        icon: <ScanLine className="h-4 w-4" />,
      },
    ],
  },
  {
    title: "User Management",
    items: [
      {
        label: "Users",
        href: "/admin/users",
        icon: <UsersIcon className="h-4 w-4" />,
      },
      {
        label: "User Management",
        href: "/admin/user-management",
        icon: <UserCog className="h-4 w-4" />,
      },
    ],
  },
  {
    title: "Membership Management",
    items: [
      {
        label: "Memberships",
        href: "/admin/memberships",
        icon: <CreditCard className="h-4 w-4" />,
      },
      {
        label: "Packages",
        href: "/admin/annual-plans",
        icon: <CalendarClock className="h-4 w-4" />,
      },
      {
        label: "Membership Management",
        href: "/admin/membership-management",
        icon: <Settings2 className="h-4 w-4" />,
      },
      {
        label: "Clients",
        href: "/admin/clients",
        icon: <UserCog className="h-4 w-4" />,
      },
      {
        label: "Client Renewals",
        href: "/admin/client-renewals",
        icon: <CalendarClock className="h-4 w-4" />,
      },
      {
        label: "YoActiv member browser",
        href: "/admin/yoactiv-members",
        icon: <UsersIcon className="h-4 w-4" />,
      },
      {
        label: "YoActiv Plans",
        href: "/admin/yoactiv-plans",
        icon: <CreditCard className="h-4 w-4" />,
      },
    ],
  },
  {
    title: "Admin Team",
    items: [
      {
        label: "Admin Users",
        href: "/admin/admins",
        icon: <ShieldCheck className="h-4 w-4" />,
      },
      {
        label: "Staff Management",
        href: "/admin/staff",
        icon: <Headset className="h-4 w-4" />,
      },
      {
        label: "Franchisees",
        href: "/admin/franchisees",
        icon: <Store className="h-4 w-4" />,
      },
      {
        label: "Agency Accounts",
        href: "/admin/agencies",
        icon: <Building2 className="h-4 w-4" />,
      },
      {
        label: "Maintenance",
        href: "/admin/maintenance",
        icon: <Wrench className="h-4 w-4" />,
      },
    ],
  },
  {
    title: "Leads & CRM",
    items: [
      {
        label: "Enquiries",
        href: "/admin/leads",
        icon: <Inbox className="h-4 w-4" />,
      },
      {
        label: "Enquiry call taskboard",
        href: "/admin/enquiries",
        icon: <CalendarClock className="h-4 w-4" />,
      },
      {
        label: "Tickets",
        href: "/admin/tickets",
        icon: <LifeBuoy className="h-4 w-4" />,
      },
      {
        label: "Complaints",
        href: "/admin/complaints",
        icon: <LifeBuoy className="h-4 w-4" />,
      },
      {
        label: "PT Manager",
        href: "/admin/pt",
        icon: <Dumbbell className="h-4 w-4" />,
      },
      {
        label: "Member Engagement",
        href: "/admin/member-engagement",
        icon: <Dumbbell className="h-4 w-4" />,
      },
      {
        label: "PT Bookings",
        href: "/admin/trainer-bookings",
        icon: <CalendarClock className="h-4 w-4" />,
      },
      {
        label: "Package Purchases",
        href: "/admin/package-bookings",
        icon: <CalendarClock className="h-4 w-4" />,
      },
      {
        label: "Refer & Earn",
        href: "/admin/referrals",
        icon: <GiftIcon className="h-4 w-4" />,
      },
      {
        label: "Messaging (WhatsApp/SMS)",
        href: "/admin/messaging",
        icon: <MessageSquare className="h-4 w-4" />,
      },
    ],
  },
  {
    title: "Content",
    items: [
      {
        label: "Home Slider",
        href: "/admin/home-slider",
        icon: <GalleryHorizontalEnd className="h-4 w-4" />,
      },
      {
        label: "Blog Posts",
        href: "/admin/blogs",
        icon: <BookOpen className="h-4 w-4" />,
      },
      {
        label: "FAQs & AI Knowledge",
        href: "/admin/faqs",
        icon: <HelpCircle className="h-4 w-4" />,
      },
      {
        label: "Reviews",
        href: "/admin/reviews",
        icon: <Star className="h-4 w-4 text-[#FABB05]" />,
      },
      {
        label: "Trainer Profiles",
        href: "/admin/trainer-profiles",
        icon: <UserCog className="h-4 w-4" />,
      },
      {
        label: "Coach Categories",
        href: "/admin/coach-categories",
        icon: <LayoutGrid className="h-4 w-4" />,
      },
      {
        label: "Network Coach (Online)",
        href: "/admin/network-coach",
        icon: <Video className="h-4 w-4" />,
      },
      {
        label: "Billing · Online coaching",
        href: "/admin/online-billing",
        icon: <CreditCard className="h-4 w-4" />,
      },
      {
        label: "Coupons",
        href: "/admin/coupons",
        icon: <TicketPercent className="h-4 w-4" />,
      },
      {
        label: "Employee Discounts",
        href: "/admin/employee-discounts",
        icon: <TicketPercent className="h-4 w-4" />,
      },
      {
        label: "Bill Note Approvals",
        href: "/admin/bill-notes",
        icon: <Megaphone className="h-4 w-4" />,
      },
      {
        label: "Notifications",
        href: "/admin/notifications",
        icon: <Megaphone className="h-4 w-4" />,
      },
      {
        label: "Community",
        href: "/admin/community",
        icon: <Images className="h-4 w-4" />,
      },
    ],
  },
  {
    title: "Store Management",
    items: [
      {
        label: "Vendors",
        href: "/admin/vendors",
        icon: <Store className="h-4 w-4" />,
      },
      {
        label: "Products",
        href: "/admin/products",
        icon: <Package className="h-4 w-4" />,
      },
      {
        label: "Categories",
        href: "/admin/categories",
        icon: <Tags className="h-4 w-4" />,
      },
      {
        label: "Orders",
        href: "/admin/orders",
        icon: <ShoppingBag className="h-4 w-4" />,
      },
    ],
  },
  {
    title: "App Settings",
    items: [
      {
        label: "App branding",
        href: "/admin/app-branding",
        icon: <Settings2 className="h-4 w-4" />,
      },
    ],
  },
];

export function AdminLayout({
  children,
  title,
  actions,
}: {
  children: ReactNode;
  title?: string;
  actions?: ReactNode;
}) {
  const [location, navigate] = useLocation();
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuSearch, setMenuSearch] = useState("");
  const { theme, toggleTheme } = useTheme();
  const searchTerms = menuSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const visibleSections = SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) =>
      ((item.href !== "/admin/central-panel" && item.href !== "/admin/ai-brain" && item.href !== "/admin/ai-head") || admin?.role === "admin" || admin?.role === "superadmin") &&
      searchTerms.every((term) =>
        `${section.title} ${item.label}`.toLowerCase().includes(term),
      ),
    ),
  })).filter((section) => section.items.length > 0);

  useEffect(() => {
    adminApi
      .me()
      .then((u) => setAdmin(u))
      .catch(() => navigate("/admin/login"))
      .finally(() => setLoading(false));
  }, [navigate]);

  useEffect(() => {
    if (
      !loading &&
      (location.startsWith("/admin/central-panel") || location.startsWith("/admin/ai-brain") || location.startsWith("/admin/ai-head")) &&
      admin?.role !== "admin" &&
      admin?.role !== "superadmin"
    ) {
      navigate("/admin");
    }
  }, [admin, loading, location, navigate]);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => {
    setMobileOpen(false);
    setMenuSearch("");
  }, [location]);

  // Escape to close + lock body scroll while the mobile drawer is open.
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [mobileOpen]);

  const handleLogout = async () => {
    try {
      await adminApi.logout();
    } catch {
      // ignore
    }
    navigate("/admin/login");
  };

  if (loading) {
    return (
      <div className="theme-portal min-h-screen bg-background flex items-center justify-center text-muted-foreground">
        Loading admin portal...
      </div>
    );
  }

  // The login redirect and this state update can land in separate renders.
  // Never mount protected page children during that gap: their API requests
  // would fail with an unhandled 401 and replace the page with an error overlay.
  if (!admin) {
    return (
      <div className="theme-portal min-h-screen bg-background flex items-center justify-center text-muted-foreground">
        Returning to admin login...
      </div>
    );
  }

  return (
    <div className="theme-portal min-h-screen bg-background text-foreground lg:flex">
      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-50 w-72 max-w-[85vw] lg:w-64 shrink-0 bg-card border-r border-border flex flex-col transform transition-transform duration-300 ease-out lg:transform-none ${
          mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        }`}
      >
        <div className="p-5 border-b border-border relative">
          <button
            onClick={() => setMobileOpen(false)}
            className="lg:hidden absolute top-3 right-3 h-8 w-8 flex items-center justify-center rounded-lg text-slate-500 hover:bg-lime-50 hover:text-lime-600"
            aria-label="Close menu"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={`${import.meta.env.BASE_URL}media/admin-sidebar-logo.jpg`}
            alt="Iconic Fitness — The Fitness Company"
            className="mx-auto block w-36 max-w-full rounded-xl"
          />
        </div>

        <div className="px-3 pt-4">
          <div className="relative">
            <Search aria-hidden="true" className="absolute left-3 top-3 h-4 w-4 text-slate-400 pointer-events-none" />
            <input
              type="search"
              aria-label="Search admin menu"
              placeholder="Search admin menu..."
              value={menuSearch}
              onChange={(event) => setMenuSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && menuSearch) {
                  event.stopPropagation();
                  setMenuSearch("");
                }
              }}
              className="w-full rounded-lg border border-input bg-background py-2 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>
        </div>
        <nav aria-label="Admin menu" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {visibleSections.length === 0 && (
            <div role="status" className="px-2 text-sm text-slate-500">
              No matching pages.
              <button
                type="button"
                onClick={() => setMenuSearch("")}
                className="block mt-2 text-lime-700 font-medium hover:underline"
              >
                Clear search
              </button>
            </div>
          )}
          {visibleSections.map((sec) => (
            <div key={sec.title}>
              <div className="px-2 mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
                {sec.title}
              </div>
              <div className="space-y-1">
                {sec.items.map((item) => {
                  const active =
                    item.href === "/admin/referrals" &&
                    location.startsWith("/admin/iconic-rewards")
                      ? true
                      : item.href === "/admin"
                      ? location === "/admin"
                      : location === item.href ||
                        location.startsWith(item.href + "/");
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                        active
                          ? "bg-gradient-to-r from-lime-500 to-lime-600 text-white shadow-md shadow-lime-500/30"
                          : "text-slate-600 hover:bg-lime-50 hover:text-lime-600"
                      }`}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-4 border-t border-border space-y-3">
          <div className="rounded-lg bg-muted border border-border p-3">
            <div className="text-[10px] uppercase tracking-[0.2em] text-slate-400 mb-2 font-bold">
              Logged In As
            </div>
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-full bg-gradient-to-br from-lime-500 to-green-500 flex items-center justify-center text-white text-sm font-bold">
                {admin?.name?.[0]?.toUpperCase() ?? "A"}
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 truncate">
                  {admin?.name ?? "Admin"}
                </div>
                <div className="text-[11px] text-slate-500 truncate">
                  {admin?.email}
                </div>
              </div>
            </div>
          </div>
          <button
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-secondary hover:bg-accent text-secondary-foreground text-sm font-semibold border border-border transition-colors"
          >
            <LogOut className="h-4 w-4" />
            Logout
          </button>
        </div>
      </aside>

      {/* Main */}
      <main className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-4 lg:px-8 flex items-center justify-between border-b border-border bg-background/85 backdrop-blur sticky top-0 z-30">
          <div className="flex items-center gap-2 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden h-9 w-9 flex items-center justify-center rounded-lg border border-lime-200 text-lime-600 hover:bg-lime-50 shrink-0"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="text-base lg:text-xl font-bold text-slate-900 truncate">
              {title ?? "Dashboard"}
            </h1>
          </div>
          <div className="flex items-center gap-2 lg:gap-3 shrink-0">
            {actions}
            <NotificationBell
              api={{
                list: () => adminApi.notifications.myInbox(),
                markRead: (id) => adminApi.notifications.markRead(id),
                markAllRead: () => adminApi.notifications.markAllRead(),
              }}
              theme="portal"
            />
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              aria-pressed={theme === "dark"}
              title={theme === "dark" ? "Light mode" : "Dark mode"}
              className="relative h-9 w-9 inline-flex items-center justify-center rounded-lg border border-border bg-card text-foreground hover:border-primary/40 hover:text-primary transition-colors"
            >
              <Sun className={`h-4 w-4 absolute transition-all duration-300 ${theme === "dark" ? "opacity-0 rotate-90 scale-50" : "opacity-100 rotate-0 scale-100"}`} />
              <Moon className={`h-4 w-4 absolute transition-all duration-300 ${theme === "dark" ? "opacity-100 rotate-0 scale-100" : "opacity-0 -rotate-90 scale-50"}`} />
            </button>
            <button
              onClick={() => window.location.reload()}
              className="flex items-center gap-2 px-2.5 lg:px-3 py-1.5 rounded-lg border border-border hover:border-primary text-muted-foreground hover:text-primary text-sm transition-colors bg-card"
            >
              <RefreshCcw className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Refresh Data</span>
            </button>
          </div>
        </header>
        <div className="flex-1 overflow-y-auto p-4 lg:p-8">{children}</div>
      </main>
    </div>
  );
}

export function AdminCard({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-2xl bg-card text-card-foreground border border-border shadow-sm ${className}`}
    >
      {children}
    </div>
  );
}
