import { useMemo, useState, type ReactNode } from "react";
import "./_group.css";
import {
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  BriefcaseBusiness,
  CalendarClock,
  ChevronRight,
  CircleDollarSign,
  ClipboardList,
  Contact,
  Dumbbell,
  Inbox,
  IndianRupee,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  MessageCircle,
  Menu,
  Plus,
  Phone,
  RefreshCw,
  Search,
  Settings,
  Target,
  UsersRound,
  Wallet,
  X,
} from "lucide-react";

function StaffCard({ children, className = "", id }: { children: ReactNode; className?: string; id?: string }) {
  return <div id={id} className={`scroll-mt-24 rounded-md border border-[#e3e3df] bg-white ${className}`}>{children}</div>;
}

const navItems: Array<{ label: string; id?: string; icon: ReactNode; disabled?: boolean; badge?: string; chevron?: boolean }> = [
  { label: "Dashboard", id: "branch-top", icon: <LayoutDashboard className="h-4 w-4" /> },
  { label: "Enquiries", id: "enquiries", icon: <MessageCircle className="h-4 w-4" /> },
  { label: "Marketing", disabled: true, icon: <Megaphone className="h-4 w-4" />, chevron: true },
  { label: "Automation", disabled: true, badge: "AI", icon: <RefreshCw className="h-4 w-4" /> },
  { label: "Clients", id: "collections", icon: <UsersRound className="h-4 w-4" />, chevron: true },
  { label: "Training", disabled: true, icon: <Dumbbell className="h-4 w-4" />, chevron: true },
  { label: "Staff", disabled: true, icon: <UsersRound className="h-4 w-4" /> },
  { label: "Reports", disabled: true, icon: <ClipboardList className="h-4 w-4" />, chevron: true },
  { label: "Setup", disabled: true, icon: <Settings className="h-4 w-4" />, chevron: true },
  { label: "Digital Profile", disabled: true, icon: <Contact className="h-4 w-4" /> },
  { label: "Corporates", disabled: true, icon: <BriefcaseBusiness className="h-4 w-4" /> },
];

function StaffLayout({ children, title, search, onSearchChange, onSearch, onQuickAction }: { children: ReactNode; title?: string; search: string; onSearchChange: (value: string) => void; onSearch: () => void; onQuickAction: (action: "ticket" | "leads") => void }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const goTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    setMobileOpen(false);
  };
  return (
    <div className="min-h-[100dvh] bg-[#f5f5f3] text-[#292b29] lg:flex">
      {mobileOpen && <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden" onClick={() => setMobileOpen(false)} aria-hidden />}
      <aside className={`fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] shrink-0 transform flex-col border-r border-[#e6e6e2] bg-[#fbfbfa] transition-transform duration-300 ease-out lg:sticky lg:top-0 lg:h-[100dvh] lg:w-[144px] lg:translate-x-0 ${mobileOpen ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="flex items-start justify-between border-b border-[#ecece8] px-3 py-3 lg:justify-center lg:px-1">
          <div className="text-center">
            <div className="mx-auto grid h-9 w-9 place-items-center rounded-sm bg-[#252824] text-[12px] font-black tracking-tight text-white">IF</div>
            <div className="mt-1 text-[9px] font-extrabold uppercase tracking-[.13em] text-[#343a32] lg:text-[8px]">Iconic</div>
            <div className="text-[9px] leading-none text-[#777b75] lg:text-[8px]">Koramangala</div>
          </div>
          <button onClick={() => setMobileOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-lg text-[#777b75] hover:bg-[#f0f0ed] lg:hidden" aria-label="Close menu"><X className="h-5 w-5" /></button>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto px-2 py-3">
          {navItems.map((item, index) => (
            <button
              key={item.label}
              disabled={item.disabled}
              title={item.disabled ? `${item.label} is not available for Sales Experts yet` : item.label}
              onClick={() => item.id && goTo(item.id)}
              className={`group relative flex w-full flex-col items-center justify-center gap-1 rounded-md px-1 py-2.5 text-xs font-medium transition-colors lg:px-0 ${index === 0 ? "bg-[#fff1eb] text-[#e75b32]" : item.disabled ? "cursor-not-allowed text-[#646963]" : "text-[#646963] hover:bg-[#f0f0ed] hover:text-[#e75b32]"}`}
            >
              {item.icon}<span className="leading-tight">{item.label}</span>
              {item.badge && <span className="absolute right-0 top-0 rounded-sm bg-[#753b91] px-1 py-0.5 text-[8px] font-bold text-white">{item.badge}</span>}
              {item.chevron && <ChevronRight className="absolute right-0 top-2 h-3 w-3 text-zinc-400" />}
            </button>
          ))}
        </nav>
        <div className="border-t border-[#ecece8] px-2 py-3">
          <div className="hidden px-2 py-2 text-center text-[9px] text-[#777b75] lg:block">
            Sales Expert
            <div className="mx-auto mt-2 grid h-7 w-7 place-items-center rounded-full bg-[#f1e7dc] text-[10px] font-bold text-[#765946]">AM</div>
          </div>
          <button onClick={() => onQuickAction("ticket")} title="Support request" className="flex w-full items-center justify-center gap-2 rounded-md px-2 py-2 text-[10px] text-[#656a63] hover:bg-[#f0f0ed] hover:text-[#e75b32]">
            <LifeBuoy className="h-4 w-4" /><span className="lg:hidden">Support</span>
          </button>
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        <div className="sticky top-0 z-30 flex min-h-[58px] flex-wrap items-center gap-x-3 gap-y-2 border-b border-[#e8e8e4] bg-white px-3 py-2 lg:px-6">
          <button onClick={() => setMobileOpen(true)} className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-[#d9d9d5] text-[#555b54] lg:hidden" aria-label="Open menu"><Menu className="h-4 w-4" /></button>
          <form onSubmit={(event) => { event.preventDefault(); onSearch(); }} className="order-last flex basis-full items-stretch gap-1.5 sm:order-none sm:basis-auto sm:flex-1 sm:pl-3 lg:max-w-[560px]">
            <label className="sr-only" htmlFor="branch-search">Search dashboard records</label>
            <span className="hidden shrink-0 items-center rounded border border-[#d9d9d5] bg-white px-2 text-[10px] text-[#555b54] sm:flex">My records</span>
            <div className="relative min-w-0 flex-1">
              <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#969a94]" />
              <input id="branch-search" type="search" value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder="Search" className="h-8 w-full rounded border border-[#d9d9d5] bg-white pl-8 pr-2 text-center text-[12px] outline-none transition focus:border-[#e75b32]" />
            </div>
            <button type="submit" className="h-8 shrink-0 rounded bg-[#f2643a] px-3 text-[11px] font-bold text-white transition hover:bg-[#df512c]">Go</button>
          </form>
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <button onClick={() => document.getElementById("branch-search")?.focus()} title="Search" aria-label="Focus search" className="grid h-8 w-8 place-items-center rounded-full text-[#767b74] hover:bg-[#f4f4f1]"><Search className="h-3.5 w-3.5" /></button>
            <div className="relative">
              <button onClick={() => setQuickOpen((open) => !open)} title="Quick actions" aria-label="Quick actions" aria-expanded={quickOpen} className="grid h-8 w-8 place-items-center rounded-full border border-[#deded9] text-[#686d66] hover:border-[#f2643a] hover:text-[#e75b32]"><Plus className="h-4 w-4" /></button>
              {quickOpen && <div className="absolute right-0 top-10 z-50 w-72 rounded-sm border border-[#d7d7d2] bg-white p-1 shadow-lg">
                <button onClick={() => { onQuickAction("leads"); setQuickOpen(false); }} className="flex w-full rounded px-3 py-2 text-left text-[14px] text-[#292b29] hover:bg-[#fff3ee] hover:text-[#d94f2a]">Enquiry</button>
                <button onClick={() => { goTo("collections"); setQuickOpen(false); }} className="flex w-full rounded px-3 py-2 text-left text-[14px] text-[#292b29] hover:bg-[#fff3ee] hover:text-[#d94f2a]">Member</button>
                {["Staff", "Inventory", "Expense", "Estimate", "Invoice"].map((item) => (
                  <button key={item} disabled title={`${item} is not available for Sales Experts yet`} className="flex w-full cursor-not-allowed rounded px-3 py-2 text-left text-[14px] text-[#777b75] opacity-60">{item}</button>
                ))}
                <button onClick={() => { onQuickAction("ticket"); setQuickOpen(false); }} className="flex w-full rounded px-3 py-2 text-left text-[14px] text-[#292b29] hover:bg-[#fff3ee] hover:text-[#d94f2a]">Support request</button>
              </div>}
            </div>
            <button aria-label="Notifications" className="relative grid h-8 w-8 place-items-center rounded-full text-[#767b74] hover:bg-[#f4f4f1]"><Bell className="h-3.5 w-3.5" /><span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[#f2643a]" /></button>
            <span className="grid h-7 w-7 place-items-center rounded-full bg-[#f2643a] text-[10px] font-bold text-white" title="Sales Expert">AM</span>
          </div>
        </div>
        <div className="border-b border-[#e8e8e4] bg-white px-4 py-2.5 lg:px-7">
          <div className="flex items-center gap-2 text-[11px]"><span className="text-[#4a4d49]">Home</span><ChevronRight className="h-3 w-3 text-[#a4a7a1]" /><span className="font-medium text-[#e75b32]">{title ?? "Dashboard"}</span><span className="ml-auto hidden text-[10px] text-[#8a8e87] sm:block">Assigned branch · Koramangala</span></div>
        </div>
        <div className="p-3 lg:p-5">{children}</div>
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
    green: "bg-[#fff1eb] text-[#df6138]",
    orange: "bg-[#fff1eb] text-[#df6138]",
    ink: "bg-[#f1f1ee] text-[#62665f]",
  };
  return <StaffCard className="min-w-0 p-4 transition duration-200 hover:border-[#e7a18c]">
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="text-[10px] font-bold uppercase tracking-[.11em] text-[#777b75]">{label}</p>
        <p data-testid={`metric-${label.toLowerCase().replaceAll(" ", "-")}`} className="mt-2 truncate text-[23px] font-bold leading-none tracking-tight text-[#292b29]">{value}</p>
      </div>
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${tones[accent]}`}><Icon className="h-[18px] w-[18px]" /></span>
    </div>
    <p className="mt-3 min-h-4 text-[11px] text-[#74796f]">{detail}</p>
  </StaffCard>;
}

function SectionHeading({ eyebrow, title, count }: { eyebrow: string; title: string; count?: number }) {
  return <div className="flex items-center justify-between border-b border-[#e9e9e5] px-4 py-3">
    <div><p className="text-[9px] font-bold uppercase tracking-[.13em] text-[#858982]">{eyebrow}</p><h2 className="mt-0.5 text-sm font-bold tracking-tight text-[#30332f]">{title}</h2></div>
    {count !== undefined && <span className="rounded-sm bg-[#f4f4f1] px-2 py-1 text-[10px] font-semibold tabular-nums text-[#70746d]">{count}</span>}
  </div>;
}

const data = {
  branchName: "Iconic Fitness · Koramangala",
  month: "November 2026",
  summary: {
    collectionsInr: 222000,
    paidMemberships: 17,
    targetInr: null,
    pendingPaymentsInr: 0,
    pendingPayments: 0,
    enquiries: 2,
    followUpsDue: 3,
    renewalsDue: null,
  },
  recentCollections: [
    { id: "sc-01", memberName: "Rhea Desai", packageName: "Annual fitness plan", paidAt: "2026-11-18T10:30:00+05:30", amountInr: 22000 },
    { id: "sc-02", memberName: "Kabir Nair", packageName: "Quarterly strength plan", paidAt: "2026-11-17T15:15:00+05:30", amountInr: 14500 },
    { id: "sc-03", memberName: "Tara Mehta", packageName: "Monthly training plan", paidAt: "2026-11-16T09:00:00+05:30", amountInr: 9000 },
  ],
  followUps: [
    { id: "sf-01", memberName: "Aarav Shah", mobile: "+91 90000 00021", callTag: "hot", status: "Assessment booked", followUpAt: "2026-11-19" },
    { id: "sf-02", memberName: "Diya Rao", mobile: "+91 90000 00032", callTag: "warm", status: "Trial visit completed", followUpAt: "2026-11-19" },
    { id: "sf-03", memberName: "Nikhil Iyer", mobile: "+91 90000 00043", callTag: "warm", status: "Pricing shared", followUpAt: "2026-11-20" },
  ],
  recentEnquiries: [
    { id: "se-01", memberName: "Mira Kulkarni", mobile: "+91 90000 00054", createdAt: "2026-11-18", status: "new" },
    { id: "se-02", memberName: "Dev Malhotra", mobile: "+91 90000 00065", createdAt: "2026-11-17", status: "contacted" },
  ],
};

export function BranchStyle() {
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [notice, setNotice] = useState("");
  const query = appliedSearch.trim().toLowerCase();
  const matches = (values: string[]) => !query || values.join(" ").toLowerCase().includes(query);
  const collections = useMemo(() => data.recentCollections.filter((row) => matches([row.memberName, row.packageName, money(row.amountInr), dateTime(row.paidAt)])), [query]);
  const followUps = useMemo(() => data.followUps.filter((item) => matches([item.memberName, item.mobile, item.status, item.callTag ?? "", item.followUpAt])), [query]);
  const enquiries = useMemo(() => data.recentEnquiries.filter((item) => matches([item.memberName, item.mobile, item.status, item.createdAt])), [query]);
  const quickAction = (action: "ticket" | "leads") => {
    if (action === "leads") {
      document.getElementById("enquiries")?.scrollIntoView({ behavior: "smooth", block: "start" });
      setNotice("Showing recent enquiries from your assigned branch.");
      return;
    }
    setNotice("Support requests open in the staff workspace at /staff/tickets?new=1.");
  };
  const summary = data.summary;
  return <StaffLayout title="Dashboard" search={search} onSearchChange={setSearch} onSearch={() => setAppliedSearch(search)} onQuickAction={quickAction}>
    <div className="mx-auto max-w-[1500px] space-y-5">
      {notice && <div role="status" className="flex items-center justify-between gap-3 rounded border border-[#f2d6ca] bg-[#fff4ef] px-3 py-2 text-[11px] text-[#8e4a31]"><span>{notice}</span><button onClick={() => setNotice("")} className="font-bold text-[#aa5a3c] hover:text-[#733a28]">Dismiss</button></div>}
      <header id="branch-top" className="rounded-md border border-[#e3e3df] bg-white px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="mb-1.5 flex items-center gap-2 text-[9px] font-bold uppercase tracking-[.13em] text-[#888d86]"><span className="h-1.5 w-1.5 rounded-full bg-[#75a65a]" /> Branch workspace</div>
            <h2 className="text-[22px] font-bold leading-tight tracking-[-.03em] text-[#30332f] sm:text-[26px]">Your sales, at a glance</h2>
            <p className="mt-1 text-[12px] text-[#777b75]">Collections, enquiries and next conversations.</p>
          </div>
          <div data-testid="text-sales-branch" className="rounded border border-[#ecece8] bg-[#fafaf8] px-3 py-2">
            <p className="text-[9px] font-bold uppercase tracking-[.12em] text-[#888d86]">Assigned branch</p>
            <p className="mt-1 flex items-center gap-2 text-[12px] font-semibold text-[#424740]">{data.branchName}</p>
          </div>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Metric label="Collections" value={money(summary.collectionsInr)} detail={`${summary.paidMemberships} paid memberships · ${data.month}`} icon={IndianRupee} accent="green" />
        <Metric label="Sales target" value={summary.targetInr === null ? "Not configured" : money(summary.targetInr)} detail={summary.targetInr === null ? "Target data is unavailable" : "Configured target"} icon={Target} accent="orange" />
        <Metric label="Pending payments" value={money(summary.pendingPaymentsInr)} detail={`${summary.pendingPayments} payments awaiting completion`} icon={Wallet} accent="ink" />
        <Metric label="New enquiries" value={String(summary.enquiries)} detail="Current-branch enquiries" icon={UsersRound} accent="orange" />
        <Metric label="Follow-ups due" value={String(summary.followUpsDue)} detail="Saved follow-up dates" icon={CalendarClock} accent="green" />
        <Metric label="Renewals due" value={summary.renewalsDue === null ? "Untracked" : String(summary.renewalsDue)} detail={summary.renewalsDue === null ? "Renewal data is not currently tracked" : "Standard memberships"} icon={RefreshCw} accent="ink" />
        <Metric label="Paid memberships" value={String(summary.paidMemberships)} detail="Collections owned by you" icon={ClipboardList} accent="green" />
        <StaffCard className="flex items-center gap-3 bg-[#fbfaf7] p-4">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded bg-[#f3e9e0] text-[#9d684d]"><CircleDollarSign className="h-[18px] w-[18px]" /></span>
          <div><p className="text-[10px] font-bold uppercase tracking-[.13em] text-[#777b75]">Focus</p><p className="mt-1 text-xs font-bold text-[#3b4036]">Member conversations first</p><p className="mt-1 text-[10px] text-[#777b75]">Only records for this branch.</p></div>
        </StaffCard>
      </div>

      <div className="grid gap-3 xl:grid-cols-[1.15fr_.85fr]">
        <StaffCard id="collections" className="overflow-hidden">
          <SectionHeading eyebrow="Latest activity" title="Recent payment collections" count={collections.length} />
          {collections.length ? <div className="overflow-x-auto"><table className="w-full min-w-[510px] text-left text-xs">
            <thead className="bg-[#f8f8f6] text-[9px] font-bold uppercase tracking-[.12em] text-[#858982]"><tr><th className="px-4 py-2.5">Member</th><th className="px-3 py-2.5">Package</th><th className="px-3 py-2.5">Paid</th><th className="px-4 py-2.5 text-right">Amount</th></tr></thead>
            <tbody className="divide-y divide-[#efefeb]">{collections.map((row) => <tr key={row.id} data-testid={`row-collection-${row.id}`} className="transition-colors hover:bg-[#fafaf8]">
              <td className="px-4 py-3 font-semibold text-[#30332f]">{row.memberName}</td><td className="px-3 py-3 text-[#72766f]">{row.packageName}</td><td className="whitespace-nowrap px-3 py-3 text-[#72766f]">{dateTime(row.paidAt)}</td><td className="px-4 py-3 text-right font-bold tabular-nums text-[#548341]">{money(row.amountInr)}</td>
            </tr>)}</tbody>
          </table></div> : <div className="px-5 py-10 text-center"><div className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-[#f3f3ef] text-[#7a8077]"><IndianRupee className="h-5 w-5" /></div><p className="mt-3 text-sm font-bold text-[#394033]">{query ? "No matching collections" : "No collections recorded yet"}</p><p className="mt-1 text-xs text-[#81877b]">Your paid memberships will appear here.</p></div>}
        </StaffCard>

        <StaffCard id="followups" className="overflow-hidden">
          <SectionHeading eyebrow="Work queue" title="Follow-ups" count={followUps.length} />
          {followUps.length ? <ul className="divide-y divide-[#efefeb]">
            {followUps.map((item) => {
              const digits = mobileDigits(item.mobile);
              return <li key={item.id} data-testid={`row-followup-${item.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-[#fafaf8]">
                <span className={`h-2 w-2 shrink-0 rounded-full ${item.callTag === "hot" ? "bg-[#d46b3e]" : item.callTag === "warm" ? "bg-[#d5a747]" : "bg-[#96a08b]"}`} />
                <div className="min-w-0 flex-1"><p className="truncate text-xs font-bold text-[#30332f]">{item.memberName}</p><p className="mt-1 text-[10px] text-[#81877b]">{item.callTag ? `${item.callTag} · ` : ""}{item.status} · {dateOnly(item.followUpAt)}</p></div>
                {item.mobile && <div className="flex gap-1.5"><a data-testid={`link-call-followup-${item.id}`} aria-label={`Call ${item.memberName}`} href={`tel:${item.mobile}`} className="grid h-8 w-8 place-items-center rounded-lg border border-[#e6eae1] text-[#5b6654] transition hover:border-[#9bb885] hover:bg-[#f3f7ef]"><Phone className="h-3.5 w-3.5" /></a>{digits.length === 10 && <a data-testid={`link-whatsapp-followup-${item.id}`} aria-label={`Message ${item.memberName} on WhatsApp`} href={`https://wa.me/91${digits}`} target="_blank" rel="noreferrer" className="grid h-8 w-8 place-items-center rounded-lg border border-[#e6eae1] text-[#5b6654] transition hover:border-[#9bb885] hover:bg-[#f3f7ef]"><ArrowUpRight className="h-3.5 w-3.5" /></a>}</div>}
              </li>;
            })}
          </ul> : <div className="px-5 py-10 text-center"><div className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-[#f3f3ef] text-[#7a8077]"><CalendarClock className="h-5 w-5" /></div><p className="mt-3 text-sm font-bold text-[#394033]">{query ? "No matching follow-ups" : "Nothing due in your queue"}</p><p className="mt-1 text-xs text-[#81877b]">Saved branch follow-ups will show here.</p></div>}
        </StaffCard>
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        <StaffCard id="enquiries" className="overflow-hidden">
          <SectionHeading eyebrow="Member pipeline" title="Recent enquiries" count={enquiries.length} />
          {enquiries.length ? <div className="divide-y divide-[#efefeb]">
            {enquiries.map((item) => <div key={item.id} data-testid={`row-enquiry-${item.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-[#fafaf8]">
              <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#edf2e8] text-[10px] font-extrabold text-[#60813f]">{item.memberName.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase()}</div>
              <div className="min-w-0 flex-1"><p className="truncate text-xs font-bold text-[#30362d]">{item.memberName}</p><p className="mt-0.5 text-[10px] text-[#81877b]">{item.mobile} · {dateOnly(item.createdAt)}</p></div>
              <span className="rounded-full border border-[#e5e9df] bg-[#f7f8f5] px-2 py-1 text-[9px] font-bold capitalize text-[#687061]">{item.status}</span>
              {item.mobile && <a data-testid={`link-call-enquiry-${item.id}`} href={`tel:${item.mobile}`} aria-label={`Call ${item.memberName}`} className="grid h-8 w-8 place-items-center rounded-lg text-[#67735e] hover:bg-[#eef4e9]"><Phone className="h-3.5 w-3.5" /></a>}
            </div>)}
          </div> : <div className="px-5 py-9 text-center"><Search className="mx-auto h-5 w-5 text-[#99a28f]" /><p className="mt-2 text-sm font-bold text-[#394033]">{query ? "No matching enquiries" : "No enquiries recorded yet"}</p><p className="mt-1 text-xs text-[#81877b]">New branch enquiries will appear here.</p></div>}
        </StaffCard>
        <StaffCard className="flex items-start gap-3 bg-[#fbfaf7] p-5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#eee9dc] text-[#887749]"><ArrowDownRight className="h-[18px] w-[18px]" /></span>
          <div><p className="text-[9px] font-extrabold uppercase tracking-[.15em] text-[#887749]">Data note</p><h3 className="mt-1 text-sm font-extrabold text-[#34382f]">Only verified workspace data</h3><p className="mt-1 max-w-lg text-xs leading-relaxed text-[#77796f]">Figures above reflect staff-owned paid membership collections and current-branch leads. Renewal tracking and sales targets are shown as unavailable until reliable data is configured.</p></div>
        </StaffCard>
      </div>
    </div>
  </StaffLayout>;
}
