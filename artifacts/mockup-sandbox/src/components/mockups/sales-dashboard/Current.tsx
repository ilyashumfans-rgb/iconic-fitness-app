import { useState, type ReactNode } from "react";
import "./_group.css";
import {
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  BookOpen,
  Building2,
  CalendarClock,
  CircleDollarSign,
  ClipboardList,
  Dumbbell,
  FileText,
  Inbox,
  IndianRupee,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Menu,
  Phone,
  RefreshCw,
  Search,
  Target,
  UserPlus,
  Users as UsersIcon,
  UsersRound,
  Wallet,
  X,
} from "lucide-react";

type NavItem = { label: string; href: string; icon: ReactNode };

const NAV: NavItem[] = [
  { label: "Member Journey", href: "/staff/member-journey", icon: <UsersIcon className="h-4 w-4" /> },
  { label: "Partner Onboarding", href: "/staff/partner-onboarding", icon: <UserPlus className="h-4 w-4" /> },
  { label: "Partners", href: "/staff/partners", icon: <UsersIcon className="h-4 w-4" /> },
  { label: "Partner Documents", href: "/staff/partner-documents", icon: <FileText className="h-4 w-4" /> },
  { label: "Reset Partner Password", href: "/staff/reset-partner-password", icon: <KeyRound className="h-4 w-4" /> },
  { label: "Gym Management", href: "/staff/gym-management", icon: <Building2 className="h-4 w-4" /> },
  { label: "Leads (CRM)", href: "/staff/leads", icon: <Inbox className="h-4 w-4" /> },
  { label: "Blog Management", href: "/staff/blogs", icon: <BookOpen className="h-4 w-4" /> },
  { label: "PT Training", href: "/staff/pt", icon: <Dumbbell className="h-4 w-4" /> },
  { label: "Tickets", href: "/staff/tickets", icon: <LifeBuoy className="h-4 w-4" /> },
];

function StaffCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-slate-200 bg-white ${className}`}>{children}</div>;
}

function StaffLayout({ children, title }: { children: ReactNode; title?: string }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  return (
    <div className="min-h-screen bg-lime-50/40 text-slate-900 lg:flex">
      {mobileOpen && <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden" onClick={() => setMobileOpen(false)} aria-hidden />}
      <aside className={`fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] shrink-0 transform flex-col border-r border-slate-200 bg-white transition-transform duration-300 ease-out lg:static lg:w-64 lg:translate-x-0 ${mobileOpen ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-5">
          <div>
            <div className="text-xs font-bold uppercase tracking-[0.2em] text-lime-600">Iconic Fitness</div>
            <div className="mt-0.5 text-sm font-semibold text-slate-900">Staff Portal</div>
          </div>
          <button onClick={() => setMobileOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-white lg:hidden" aria-label="Close menu"><X className="h-5 w-5" /></button>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          <a href="#" onClick={(event) => event.preventDefault()} className="flex items-center gap-3 rounded-lg border border-lime-200 bg-lime-100 px-3 py-2 text-sm text-lime-700">
            <LayoutDashboard className="h-4 w-4" /> Dashboard
          </a>
          {NAV.map((item) => (
            <a key={item.href} href="#" onClick={(event) => event.preventDefault()} className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-600 transition-colors hover:bg-lime-100">
              {item.icon}{item.label}
            </a>
          ))}
        </nav>
        <div className="border-t border-slate-200 px-3 py-4">
          <div className="px-3 py-2 text-xs text-slate-500">
            Signed in as
            <div className="truncate text-sm font-medium text-slate-900">Avery Morgan</div>
            <div className="truncate">avery.morgan@example.test</div>
          </div>
          <button className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 hover:border-lime-500/40">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        <div className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 bg-white/90 px-4 py-4 backdrop-blur lg:px-8 lg:py-5">
          <button onClick={() => setMobileOpen(true)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 text-lime-700 hover:bg-white lg:hidden" aria-label="Open menu"><Menu className="h-5 w-5" /></button>
          <h1 className="truncate text-lg font-bold text-slate-900 lg:text-xl">{title ?? ""}</h1>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <button aria-label="Notifications" className="relative grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"><Bell className="h-4 w-4" /><span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-lime-500" /></button>
          </div>
        </div>
        <div className="p-4 lg:p-8">{children}</div>
      </main>
    </div>
  );
}

const money = (value: number) => `₹${Math.round(value || 0).toLocaleString("en-IN")}`;
const dateTime = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
};
const dateOnly = (value: string) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00Z`) : new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
};
const mobileDigits = (mobile: string) => mobile.replace(/\D/g, "").slice(-10);

function Metric({ label, value, detail, icon: Icon, accent = "green" }: { label: string; value: string; detail: string; icon: typeof Wallet; accent?: "green" | "orange" | "ink" }) {
  const tones = {
    green: "bg-[#edf5e7] text-[#578b2d]",
    orange: "bg-[#fff0e4] text-[#dc6a20]",
    ink: "bg-[#eef0eb] text-[#525b4d]",
  };
  return <StaffCard className="min-w-0 p-4 transition duration-200 hover:-translate-y-0.5 hover:border-[#a8c48f]">
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="text-[10px] font-bold uppercase tracking-[.13em] text-[#777d72]">{label}</p>
        <p data-testid={`metric-${label.toLowerCase().replaceAll(" ", "-")}`} className="mt-2 truncate text-[25px] font-extrabold leading-none tracking-tight text-[#242a22]">{value}</p>
      </div>
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${tones[accent]}`}><Icon className="h-[18px] w-[18px]" /></span>
    </div>
    <p className="mt-3 min-h-4 text-[11px] text-[#74796f]">{detail}</p>
  </StaffCard>;
}

function SectionHeading({ eyebrow, title, count }: { eyebrow: string; title: string; count?: number }) {
  return <div className="flex items-center justify-between border-b border-[#e8ebe3] px-4 py-3.5">
    <div><p className="text-[9px] font-extrabold uppercase tracking-[.16em] text-[#7b8275]">{eyebrow}</p><h2 className="mt-0.5 text-sm font-extrabold tracking-tight text-[#252b23]">{title}</h2></div>
    {count !== undefined && <span className="rounded-full bg-[#f2f4ef] px-2.5 py-1 text-[10px] font-bold tabular-nums text-[#61695b]">{count} records</span>}
  </div>;
}

const data = {
  branchName: "Northstar Fitness · Indiranagar",
  month: "June 2025",
  summary: {
    collectionsInr: 184500,
    paidMemberships: 18,
    targetInr: 250000,
    pendingPaymentsInr: 18750,
    pendingPayments: 3,
    enquiries: 12,
    followUpsDue: 4,
    renewalsDue: 6,
  },
  recentCollections: [
    { id: "sc-01", memberName: "Maya Bennett", packageName: "12 Month Unlimited", paidAt: "2025-06-18T10:30:00+05:30", amountInr: 24000 },
    { id: "sc-02", memberName: "Ethan Cole", packageName: "6 Month Strength", paidAt: "2025-06-17T15:15:00+05:30", amountInr: 14500 },
    { id: "sc-03", memberName: "Sofia Turner", packageName: "3 Month Fitness", paidAt: "2025-06-16T09:00:00+05:30", amountInr: 9000 },
  ],
  followUps: [
    { id: "sf-01", memberName: "Noah Parker", mobile: "+91 98765 01024", callTag: "hot", status: "Assessment booked", followUpAt: "2025-06-19" },
    { id: "sf-02", memberName: "Amara Reed", mobile: "+91 98765 01038", callTag: "warm", status: "Trial visit completed", followUpAt: "2025-06-19" },
    { id: "sf-03", memberName: "Leo Hayes", mobile: "+91 98765 01051", callTag: "warm", status: "Pricing shared", followUpAt: "2025-06-20" },
    { id: "sf-04", memberName: "Ivy Brooks", mobile: "+91 98765 01067", callTag: null, status: "New enquiry", followUpAt: "2025-06-21" },
  ],
  recentEnquiries: [
    { id: "se-01", memberName: "Liam Foster", mobile: "+91 98765 01112", createdAt: "2025-06-18", status: "new" },
    { id: "se-02", memberName: "Zara Ellis", mobile: "+91 98765 01129", createdAt: "2025-06-17", status: "contacted" },
    { id: "se-03", memberName: "Owen Price", mobile: "+91 98765 01143", createdAt: "2025-06-16", status: "trial booked" },
  ],
};

export function Current() {
  const summary = data.summary;
  return <StaffLayout title="Sales workspace">
    <div className="mx-auto max-w-[1500px] space-y-5">
      <header className="relative overflow-hidden rounded-[20px] bg-[#222a20] px-5 py-6 text-white sm:px-7">
        <div className="absolute -right-6 -top-16 h-56 w-56 rounded-full border-[28px] border-white/[.035]" />
        <div className="absolute right-20 top-8 h-24 w-24 rounded-full border border-[#8cb85e]/30" />
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[.06] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[.14em] text-[#c4d9ae]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#a6d477]" /> Branch view · assigned access
            </div>
            <h2 className="text-[28px] font-extrabold leading-tight tracking-[-.04em] sm:text-[34px]">Sales <span className="text-[#a7d76f]">360</span></h2>
            <p className="mt-1 text-sm text-white/60">Your branch collections, enquiries and next conversations.</p>
          </div>
          <div data-testid="text-sales-branch" className="relative rounded-xl border border-white/10 bg-white/[.06] px-4 py-2.5">
            <p className="text-[9px] font-bold uppercase tracking-[.14em] text-white/45">Assigned branch</p>
            <p className="mt-1 flex items-center gap-2 text-sm font-bold">{data.branchName}</p>
          </div>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Collections" value={money(summary.collectionsInr)} detail={`${summary.paidMemberships} paid memberships · ${data.month}`} icon={IndianRupee} accent="green" />
        <Metric label="Sales target" value={summary.targetInr === null ? "Not configured" : money(summary.targetInr)} detail={summary.targetInr === null ? "Target data is unavailable" : "Configured target"} icon={Target} accent="orange" />
        <Metric label="Pending payments" value={money(summary.pendingPaymentsInr)} detail={`${summary.pendingPayments} payments awaiting completion`} icon={Wallet} accent="ink" />
        <Metric label="New enquiries" value={String(summary.enquiries)} detail="Current-branch enquiries" icon={UsersRound} accent="orange" />
        <Metric label="Follow-ups due" value={String(summary.followUpsDue)} detail="Saved follow-up dates" icon={CalendarClock} accent="green" />
        <Metric label="Renewals due" value={summary.renewalsDue === null ? "Untracked" : String(summary.renewalsDue)} detail={summary.renewalsDue === null ? "Renewal data is not currently tracked" : "Standard memberships"} icon={RefreshCw} accent="ink" />
        <Metric label="Paid memberships" value={String(summary.paidMemberships)} detail="Collections owned by you" icon={ClipboardList} accent="green" />
        <StaffCard className="flex items-center gap-3 border-[#e9e4d9] bg-[#f7f5ef] p-4">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#eee9dc] text-[#887749]"><CircleDollarSign className="h-[18px] w-[18px]" /></span>
          <div><p className="text-[10px] font-bold uppercase tracking-[.13em] text-[#777d72]">Focus</p><p className="mt-1 text-xs font-bold text-[#3b4036]">Member conversations first</p><p className="mt-1 text-[10px] text-[#777d72]">Only records for this branch.</p></div>
        </StaffCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.15fr_.85fr]">
        <StaffCard className="overflow-hidden">
          <SectionHeading eyebrow="Latest activity" title="Recent payment collections" count={data.recentCollections.length} />
          {data.recentCollections.length ? <div className="overflow-x-auto"><table className="w-full min-w-[510px] text-left text-xs">
            <thead className="bg-[#f7f8f5] text-[9px] font-bold uppercase tracking-[.12em] text-[#858b80]"><tr><th className="px-4 py-2.5">Member</th><th className="px-3 py-2.5">Package</th><th className="px-3 py-2.5">Paid</th><th className="px-4 py-2.5 text-right">Amount</th></tr></thead>
            <tbody className="divide-y divide-[#edf0e9]">{data.recentCollections.map((row) => <tr key={row.id} data-testid={`row-collection-${row.id}`} className="transition-colors hover:bg-[#f8faf6]">
              <td className="px-4 py-3 font-bold text-[#30362d]">{row.memberName}</td><td className="px-3 py-3 text-[#72796d]">{row.packageName}</td><td className="whitespace-nowrap px-3 py-3 text-[#72796d]">{dateTime(row.paidAt)}</td><td className="px-4 py-3 text-right font-extrabold tabular-nums text-[#4f812d]">{money(row.amountInr)}</td>
            </tr>)}</tbody>
          </table></div> : <div className="px-5 py-10 text-center"><div className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-[#f2f5ee] text-[#6b8d4c]"><IndianRupee className="h-5 w-5" /></div><p className="mt-3 text-sm font-bold text-[#394033]">No collections recorded yet</p><p className="mt-1 text-xs text-[#81877b]">Your paid memberships will appear here.</p></div>}
        </StaffCard>

        <StaffCard className="overflow-hidden">
          <SectionHeading eyebrow="Work queue" title="Follow-ups" count={data.followUps.length} />
          {data.followUps.length ? <ul className="divide-y divide-[#edf0e9]">
            {data.followUps.map((item) => {
              const digits = mobileDigits(item.mobile);
              return <li key={item.id} data-testid={`row-followup-${item.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-[#f8faf6]">
                <span className={`h-2 w-2 shrink-0 rounded-full ${item.callTag === "hot" ? "bg-[#d46b3e]" : item.callTag === "warm" ? "bg-[#d5a747]" : "bg-[#96a08b]"}`} />
                <div className="min-w-0 flex-1"><p className="truncate text-xs font-bold text-[#30362d]">{item.memberName}</p><p className="mt-1 text-[10px] text-[#81877b]">{item.callTag ? `${item.callTag} · ` : ""}{item.status} · {dateOnly(item.followUpAt)}</p></div>
                {item.mobile && <div className="flex gap-1.5"><a data-testid={`link-call-followup-${item.id}`} aria-label={`Call ${item.memberName}`} href={`tel:${item.mobile}`} className="grid h-8 w-8 place-items-center rounded-lg border border-[#e6eae1] text-[#5b6654] transition hover:border-[#9bb885] hover:bg-[#f3f7ef]"><Phone className="h-3.5 w-3.5" /></a>{digits.length === 10 && <a data-testid={`link-whatsapp-followup-${item.id}`} aria-label={`Message ${item.memberName} on WhatsApp`} href={`https://wa.me/91${digits}`} target="_blank" rel="noreferrer" className="grid h-8 w-8 place-items-center rounded-lg border border-[#e6eae1] text-[#5b6654] transition hover:border-[#9bb885] hover:bg-[#f3f7ef]"><ArrowUpRight className="h-3.5 w-3.5" /></a>}</div>}
              </li>;
            })}
          </ul> : <div className="px-5 py-10 text-center"><div className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-[#fff4e9] text-[#d48646]"><CalendarClock className="h-5 w-5" /></div><p className="mt-3 text-sm font-bold text-[#394033]">Nothing due in your queue</p><p className="mt-1 text-xs text-[#81877b]">Saved branch follow-ups will show here.</p></div>}
        </StaffCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <StaffCard className="overflow-hidden">
          <SectionHeading eyebrow="Member pipeline" title="Recent enquiries" count={data.recentEnquiries.length} />
          {data.recentEnquiries.length ? <div className="divide-y divide-[#edf0e9]">
            {data.recentEnquiries.map((item) => <div key={item.id} data-testid={`row-enquiry-${item.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-[#f8faf6]">
              <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#edf2e8] text-[10px] font-extrabold text-[#60813f]">{item.memberName.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase()}</div>
              <div className="min-w-0 flex-1"><p className="truncate text-xs font-bold text-[#30362d]">{item.memberName}</p><p className="mt-0.5 text-[10px] text-[#81877b]">{item.mobile} · {dateOnly(item.createdAt)}</p></div>
              <span className="rounded-full border border-[#e5e9df] bg-[#f7f8f5] px-2 py-1 text-[9px] font-bold capitalize text-[#687061]">{item.status}</span>
              {item.mobile && <a data-testid={`link-call-enquiry-${item.id}`} href={`tel:${item.mobile}`} aria-label={`Call ${item.memberName}`} className="grid h-8 w-8 place-items-center rounded-lg text-[#67735e] hover:bg-[#eef4e9]"><Phone className="h-3.5 w-3.5" /></a>}
            </div>)}
          </div> : <div className="px-5 py-9 text-center"><Search className="mx-auto h-5 w-5 text-[#99a28f]" /><p className="mt-2 text-sm font-bold text-[#394033]">No enquiries recorded yet</p><p className="mt-1 text-xs text-[#81877b]">New branch enquiries will appear here.</p></div>}
        </StaffCard>
        <StaffCard className="flex items-start gap-3 border-[#e9e4d9] bg-[#f7f5ef] p-5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#eee9dc] text-[#887749]"><ArrowDownRight className="h-[18px] w-[18px]" /></span>
          <div><p className="text-[9px] font-extrabold uppercase tracking-[.15em] text-[#887749]">Data note</p><h3 className="mt-1 text-sm font-extrabold text-[#34382f]">Only verified workspace data</h3><p className="mt-1 max-w-lg text-xs leading-relaxed text-[#77796f]">Figures above reflect staff-owned paid membership collections and current-branch leads. Renewal tracking and sales targets are shown as unavailable until reliable data is configured.</p></div>
        </StaffCard>
      </div>
    </div>
  </StaffLayout>;
}
