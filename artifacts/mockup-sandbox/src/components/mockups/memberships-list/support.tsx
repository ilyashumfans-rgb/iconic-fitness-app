import type { ReactNode } from "react";
import { Bell, Menu, RefreshCcw, Sun } from "lucide-react";

const plans: Record<string, any>[] = [
  {
    id: 1,
    name: "Transfer Fee",
    tagline: "Transfer Fee",
    billingPeriod: "monthly",
    packageType: "one_time_fee",
    catalogCategory: "Miscellaneous",
    serviceName: "Transfer Fee",
    durationLabel: "One-time",
    sessionCount: null,
    priceInr: 3000,
    originalPriceInr: 3000,
    gymsIncluded: 0,
    classesPerMonth: 0,
    perks: [],
    badge: "",
    popular: false,
    showOnline: true,
    crmGymIds: [1, 2],
  },
  {
    id: 2,
    name: "Single Club – Gym Workout – 1 Month",
    tagline: "Train at your home club",
    billingPeriod: "monthly",
    packageType: "membership",
    catalogCategory: "Single Club",
    serviceName: "Gym Workout",
    durationLabel: "1 Month",
    sessionCount: null,
    priceInr: 3540,
    originalPriceInr: 3540,
    gymsIncluded: 1,
    classesPerMonth: 12,
    perks: ["Gym access", "Group classes"],
    badge: "",
    popular: true,
    showOnline: true,
    crmGymIds: [1, 2],
  },
  {
    id: 3,
    name: "Multiclub 1 Month",
    tagline: "Train across the network",
    billingPeriod: "monthly",
    packageType: "membership",
    catalogCategory: "Multiclub",
    serviceName: "Gym Workout",
    durationLabel: "1 Month",
    sessionCount: null,
    priceInr: 3540,
    originalPriceInr: 4000,
    gymsIncluded: 50,
    classesPerMonth: 12,
    perks: ["Access to participating clubs", "Group classes"],
    badge: "Best value",
    popular: false,
    showOnline: true,
    crmGymIds: [1, 2, 3],
  },
  {
    id: 4,
    name: "Multiclub – Gym Workout – 1 Month",
    tagline: "Flexible access across clubs",
    billingPeriod: "monthly",
    packageType: "membership",
    catalogCategory: "Multiclub",
    serviceName: "Gym Workout",
    durationLabel: "1 Month",
    sessionCount: null,
    priceInr: 3540,
    originalPriceInr: 3540,
    gymsIncluded: 50,
    classesPerMonth: 12,
    perks: ["Multi-club access", "Group classes"],
    badge: "",
    popular: false,
    showOnline: true,
    crmGymIds: [1, 2, 3],
  },
  {
    id: 5,
    name: "Personal Training – 8 Sessions",
    tagline: "Focused one-to-one coaching",
    billingPeriod: "monthly",
    packageType: "personal_training",
    catalogCategory: "Personal Training",
    serviceName: "Personal Training",
    durationLabel: "8 sessions",
    sessionCount: 8,
    priceInr: 8000,
    originalPriceInr: 9600,
    gymsIncluded: 1,
    classesPerMonth: 0,
    perks: ["Assigned trainer", "Progress review"],
    badge: "",
    popular: false,
    showOnline: true,
    crmGymIds: [1],
  },
];

export const adminApi = {
  memberships: {
    list: async (): Promise<any[]> => plans.map((plan) => ({ ...plan, perks: [...plan.perks], crmGymIds: [...plan.crmGymIds] })),
    create: async (body: Record<string, unknown>) => {
      plans.unshift({ ...body, id: Date.now() });
    },
    update: async (id: number, body: Record<string, unknown>) => {
      const plan = plans.find((item) => item.id === id);
      if (plan) Object.assign(plan, body);
    },
    remove: async (id: number) => {
      const index = plans.findIndex((item) => item.id === id);
      if (index >= 0) plans.splice(index, 1);
    },
  },
  gyms: {
    list: async () => [
      { id: 1, name: "Indiranagar", area: "East Bengaluru" },
      { id: 2, name: "Koramangala", area: "South Bengaluru" },
      { id: 3, name: "Whitefield", area: "East Bengaluru" },
    ],
  },
};

export function AdminLayout({
  title,
  actions,
  children,
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-border bg-background px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" aria-label="Open menu" className="flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground">
            <Menu className="h-4 w-4" />
          </button>
          <h1 className="truncate text-base font-semibold text-foreground">{title ?? "Dashboard"}</h1>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          <button type="button" aria-label="Notifications" className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground">
            <Bell className="h-4 w-4" />
            <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-bold text-primary-foreground">9</span>
          </button>
          <button type="button" aria-label="Theme" className="hidden h-9 w-9 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground sm:flex">
            <Sun className="h-4 w-4" />
          </button>
          <button type="button" aria-label="Refresh" className="hidden h-9 w-9 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground sm:flex">
            <RefreshCcw className="h-4 w-4" />
          </button>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1440px] p-4 sm:p-6 lg:p-8">{children}</main>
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
  return <div className={`rounded-2xl border border-border bg-card text-card-foreground shadow-sm ${className}`}>{children}</div>;
}
