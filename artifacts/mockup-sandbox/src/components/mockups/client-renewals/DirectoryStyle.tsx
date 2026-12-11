import { Fragment, useMemo, useState, type FormEvent } from "react";
import {
  ArrowRight, CalendarDays, Check, ChevronDown, ChevronRight, CircleDollarSign,
  Download, FileSpreadsheet, History, MessageSquareText, Phone, Search, ShieldCheck,
  X,
} from "lucide-react";
import "./_group.css";
import "./DirectoryStyle.css";

type RenewalStatus = "active" | "expiring_today" | "expiring_1_7" | "expiring_8_15" | "expiring_16_30" | "expired" | "renewed" | "overdue_followup";
type RenewalRow = {
  clientKey: string; name: string; memberId: number; mobile: string; email: string; gymName: string;
  renewalStatus: RenewalStatus; paymentStatus: "unpaid" | "pending" | "paid"; paymentReference?: string;
  membershipCount: number; daysRemaining: number; overdueFollowup: boolean; nextFollowupAt?: string;
  previousMembershipAmount: number; assignedEmployee: string; lastOutcome: string; lastNote: string;
  membership: { planName: string; serviceName: string; status: string; startDate: string; expiryDate: string; amountInr: number; sourceBillId: string };
};

const day = (offset: number) => { const value = new Date(); value.setDate(value.getDate() + offset); return value.toISOString().slice(0, 10); };
const rows: RenewalRow[] = [
  { clientKey: "cli-1042", name: "Ananya Mehta", memberId: 1042, mobile: "+91 98210 44561", email: "ananya.mehta@gmail.com", gymName: "Iconic Fitness · Andheri West", renewalStatus: "expiring_1_7", paymentStatus: "unpaid", membershipCount: 2, daysRemaining: 4, overdueFollowup: false, nextFollowupAt: day(1), previousMembershipAmount: 17999, assignedEmployee: "Riya Shah", lastOutcome: "Interested", lastNote: "Asked to call after work around 6 pm.", membership: { planName: "Annual Unlimited", serviceName: "Gym membership", status: "active", startDate: day(-361), expiryDate: day(4), amountInr: 19999, sourceBillId: "INV-2401-1082" } },
  { clientKey: "cli-1187", name: "Rahul Nair", memberId: 1187, mobile: "+91 98920 73210", email: "rahul.nair@outlook.com", gymName: "Iconic Fitness · Bandra", renewalStatus: "expiring_today", paymentStatus: "pending", paymentReference: "PAY-88214", membershipCount: 3, daysRemaining: 0, overdueFollowup: true, nextFollowupAt: day(-1), previousMembershipAmount: 14999, assignedEmployee: "Kabir Sethi", lastOutcome: "Payment pending", lastNote: "Payment link shared on WhatsApp; check in this afternoon.", membership: { planName: "12 Month Strength", serviceName: "Gym membership", status: "active", startDate: day(-365), expiryDate: day(0), amountInr: 16999, sourceBillId: "INV-2403-1429" } },
  { clientKey: "cli-1235", name: "Priya Iyer", memberId: 1235, mobile: "+91 98198 62054", email: "priya.iyer@gmail.com", gymName: "Iconic Fitness · Powai", renewalStatus: "expiring_8_15", paymentStatus: "unpaid", membershipCount: 1, daysRemaining: 12, overdueFollowup: false, nextFollowupAt: day(3), previousMembershipAmount: 0, assignedEmployee: "Devika Menon", lastOutcome: "Follow-up required", lastNote: "Interested in comparing the annual and six-month plans.", membership: { planName: "6 Month Fitness", serviceName: "Gym membership", status: "active", startDate: day(-171), expiryDate: day(12), amountInr: 9999, sourceBillId: "INV-2409-2057" } },
  { clientKey: "cli-0914", name: "Vikram Desai", memberId: 914, mobile: "+91 98205 18145", email: "vikram.desai@gmail.com", gymName: "Iconic Fitness · Juhu", renewalStatus: "expired", paymentStatus: "unpaid", membershipCount: 2, daysRemaining: -8, overdueFollowup: true, nextFollowupAt: day(-2), previousMembershipAmount: 12999, assignedEmployee: "Aarav Patel", lastOutcome: "No response", lastNote: "Two call attempts; try again next week.", membership: { planName: "Annual Fitness", serviceName: "Gym membership", status: "expired", startDate: day(-373), expiryDate: day(-8), amountInr: 14999, sourceBillId: "INV-2310-0874" } },
  { clientKey: "cli-1329", name: "Sneha Kulkarni", memberId: 1329, mobile: "+91 97690 33821", email: "sneha.kulkarni@gmail.com", gymName: "Iconic Fitness · Andheri West", renewalStatus: "expiring_16_30", paymentStatus: "unpaid", membershipCount: 1, daysRemaining: 24, overdueFollowup: false, nextFollowupAt: day(7), previousMembershipAmount: 0, assignedEmployee: "Riya Shah", lastOutcome: "Will renew later", lastNote: "Asked for a reminder closer to month end.", membership: { planName: "Quarterly Active", serviceName: "Gym membership", status: "active", startDate: day(-66), expiryDate: day(24), amountInr: 5999, sourceBillId: "INV-2410-2281" } },
];
const historyRow: RenewalRow = { ...rows[0], clientKey: "cli-1042-history", renewalStatus: "renewed", paymentStatus: "paid", paymentReference: "RCPT-76219", daysRemaining: -370, membership: { ...rows[0].membership, planName: "Annual Fitness", status: "expired", startDate: day(-730), expiryDate: day(-370), amountInr: 17999, sourceBillId: "INV-2301-0716" } };
const statusLabel = (status: string) => status.replaceAll("_", " ");
const money = (amount?: number | null) => amount == null ? "—" : `₹${amount.toLocaleString("en-IN")}`;
const date = (value?: string | null) => value ? new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

function Metric({ label, value, note, tone = "green" }: { label: string; value: string | number; note: string; tone?: "green" | "amber" | "red" | "dark" }) {
  return <article className={`renewal-metric metric-${tone}`}><span>{label}</span><strong>{value}</strong><small>{note}</small></article>;
}

export function DirectoryStyle() {
  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [view, setView] = useState<"current" | "history">("current");
  const [selected, setSelected] = useState<RenewalRow | null>(null);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [notice, setNotice] = useState("");
  const [localNotes, setLocalNotes] = useState<Record<string, string[]>>({});
  const visibleRows = useMemo(() => {
    const baseRows = view === "history" ? [historyRow] : rows;
    const query = search.trim().toLowerCase();
    return baseRows.filter((row) => {
      const matchesStatus = status === "all" || row.renewalStatus === status || (status === "overdue_followup" && row.overdueFollowup) || (status === "active" && row.renewalStatus.startsWith("expiring_"));
      const matchesSearch = !query || [row.name, row.mobile, row.email, String(row.memberId), row.gymName].some((value) => value.toLowerCase().includes(query));
      return matchesStatus && matchesSearch;
    });
  }, [search, status, view]);
  const submitSearch = (event: FormEvent) => { event.preventDefault(); setSearch(searchDraft.trim()); };
  const saveNote = (event: FormEvent) => {
    event.preventDefault();
    if (!selected || !noteDraft.trim()) return;
    setLocalNotes((current) => ({ ...current, [selected.clientKey]: [noteDraft.trim(), ...(current[selected.clientKey] ?? [])] }));
    setNoteDraft("");
    setNotice("Call note saved to this local mockup.");
  };
  const openRow = (row: RenewalRow) => { setSelected(row); setNoteDraft(""); setNotice(""); };

  return <section className="renewals-shell directory-renewals min-h-screen" data-testid="client-renewals-directory">
    <div className="renewals-heading">
      <div><div className="renewals-eyebrow"><span className="renewals-pulse" /> MEMBERSHIP DESK <span>/</span> NETWORK VIEW</div><h2>Client renewals</h2><p>Every member, every next step — in one branch-aware directory.</p></div>
      <div className="renewals-heading-actions">
        <label className="renewal-branch-picker"><span>Branch scope</span><select aria-label="Select branch" defaultValue=""><option value="">All authorized branches</option><option>Iconic Fitness · Andheri West</option><option>Iconic Fitness · Bandra</option><option>Iconic Fitness · Powai</option><option>Iconic Fitness · Juhu</option></select></label>
        <div className="renewal-export-group"><button type="button" onClick={() => setNotice("Excel export is not connected in this local mockup.")}><FileSpreadsheet size={15} />Excel<ChevronDown size={13} /></button><button type="button" className="renewal-csv" onClick={() => setNotice("CSV export is not connected in this local mockup.")}><Download size={14} />CSV</button></div>
      </div>
    </div>
    {notice && <div className="renewal-alert success" role="status"><Check size={16} />{notice}<button aria-label="Dismiss message" onClick={() => setNotice("")}><X size={15} /></button></div>}
    <div className="renewal-metrics"><Metric label="Due in 7 days" value="2" note="1 due today · 1 in the next 7 days" /><Metric label="Recently expired" value="1" note="1 expired overall" tone="amber" /><Metric label="Renewal revenue" value={money(36998)} note="2 renewed clients" tone="dark" /><Metric label="Follow-ups overdue" value="2" note={`${money(31_998)} pending value`} tone="red" /></div>
    <div className={`renewal-workspace${selected ? " has-detail" : ""}`}>
      <main className="renewal-queue">
        <div className="renewal-toolbar"><div className="renewal-tabs" role="tablist" aria-label="Membership view"><button role="tab" aria-selected={view === "current"} className={view === "current" ? "active" : ""} onClick={() => { setView("current"); setStatus("all"); }}><span className="tab-mark" />Current queue</button><button role="tab" aria-selected={view === "history"} className={view === "history" ? "active" : ""} onClick={() => { setView("history"); setStatus("all"); }}><History size={14} />All membership terms</button></div><div className="renewal-queue-count"><b>{visibleRows.length}</b> records</div></div>
        <div className="renewal-filters"><form className="renewal-search" onSubmit={submitSearch}><Search size={16} /><input value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)} placeholder="Name, mobile, email or member ID" aria-label="Search renewals" />{searchDraft && <button type="button" aria-label="Clear search" onClick={() => { setSearchDraft(""); setSearch(""); }}><X size={14} /></button>}<button type="submit">Search</button></form><label className="renewal-status-filter"><span>Status</span><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">All statuses</option><option value="active">Active</option><option value="expiring_today">Due today</option><option value="expiring_1_7">Due in 1–7 days</option><option value="expiring_8_15">Due in 8–15 days</option><option value="expiring_16_30">Due in 16–30 days</option><option value="expired">Expired</option><option value="renewed">Renewed</option><option value="overdue_followup">Overdue follow-up</option></select></label></div>
        {visibleRows.length === 0 ? <div className="renewal-state"><div className="empty-icon"><History /></div><strong>No renewal records in this view</strong><p>Try another search or clear your filters.</p><button type="button" onClick={() => { setSearch(""); setSearchDraft(""); setStatus("all"); }}>Clear filters</button></div> : <>
          <div className="renewal-table-wrap"><table className="renewal-table directory-renewal-table"><thead><tr><th className="directory-expand-head" aria-label="Expand row"></th><th>Photo</th><th>Name</th><th>Mobile</th><th>Email</th><th>Source</th><th>Status</th><th>Profile</th></tr></thead>
            <tbody>{visibleRows.map((row) => <Fragment key={row.clientKey}>
              <tr className={selected?.clientKey === row.clientKey ? "selected" : ""} data-testid={`row-renewal-${row.clientKey}`}>
                <td className="directory-chevron-cell"><button className={`directory-chevron${expandedKey === row.clientKey ? " is-open" : ""}`} aria-label={`${expandedKey === row.clientKey ? "Collapse" : "Expand"} renewal details for ${row.name}`} aria-expanded={expandedKey === row.clientKey} onClick={() => setExpandedKey((current) => current === row.clientKey ? null : row.clientKey)}><ChevronRight size={16} /></button></td>
                <td><span className="directory-avatar" aria-hidden="true">{row.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "—"}</span></td>
                <td><button className="directory-name-action" onClick={() => openRow(row)} data-testid={`button-open-renewal-${row.clientKey}`}><strong>{row.name}</strong><small>ID {row.memberId}</small></button></td>
                <td>{row.mobile || "—"}</td>
                <td>{row.email || "—"}</td>
                <td><span className="directory-source-badge">Members</span></td>
                <td><span className={`renewal-status-badge status-${row.renewalStatus}`}>{statusLabel(row.renewalStatus)}</span><small className={`directory-status-note${row.daysRemaining < 0 ? " is-expired" : ""}`}>{row.daysRemaining < 0 ? `${Math.abs(row.daysRemaining)} days ago` : row.daysRemaining === 0 ? "Due today" : `${row.daysRemaining} days left`}</small></td>
                <td><button className="directory-profile-action" onClick={() => openRow(row)} data-testid={`button-view-renewal-${row.clientKey}`}>View profile<ArrowRight size={13} /></button></td>
              </tr>
              {expandedKey === row.clientKey && <tr className="directory-expanded-row"><td colSpan={8}><div className="directory-renewal-summary">
                <div><span>Membership</span><strong>{row.membership.planName || row.membership.serviceName || "Membership"}</strong><small>{row.gymName} · {row.membershipCount} term{row.membershipCount === 1 ? "" : "s"}</small></div>
                <div><span>Expiry</span><strong>{date(row.membership.expiryDate)}</strong><small className={row.daysRemaining < 0 ? "text-expired" : ""}>{row.daysRemaining < 0 ? `${Math.abs(row.daysRemaining)} days ago` : row.daysRemaining === 0 ? "Today" : `${row.daysRemaining} days left`}</small></div>
                <div><span>Follow-up</span><strong className={row.overdueFollowup ? "followup-overdue" : ""}>{row.overdueFollowup ? "Overdue" : row.nextFollowupAt ? date(row.nextFollowupAt) : "Not scheduled"}</strong><small>{row.nextFollowupAt ? "Next follow-up" : "No follow-up date"}</small></div>
                <div><span>Payment</span><strong><span className={`payment-state payment-${row.paymentStatus}`}>{row.paymentStatus}</span></strong><small>{row.paymentReference || "No payment reference"}</small></div>
              </div></td></tr>}
            </Fragment>)}</tbody>
          </table></div><div className="renewal-pagination"><span>Page 1 of 1</span><div><button disabled>Previous</button><button disabled>Next</button></div></div>
        </>}
      </main>
      {selected && <aside className="renewal-detail" aria-label={`${selected.name} membership details`}>
        <header className="detail-header"><div><span className="renewals-eyebrow">MEMBER FILE · {selected.gymName}</span><button aria-label="Close member file" onClick={() => setSelected(null)}><X size={17} /></button></div><h3>{selected.name}</h3><p><Phone size={13} />{selected.mobile}<span>{selected.email}</span></p></header>
        <div className="detail-membership"><div className="detail-plan"><span>{view === "history" ? "Selected term" : "Current term"}</span><strong>{selected.membership.planName}</strong></div><div className="detail-facts"><div><small>Plan amount</small><b>{money(selected.membership.amountInr)}</b></div><div><small>Expiry</small><b>{date(selected.membership.expiryDate)}</b></div><div><small>Previous term</small><b>{money(selected.previousMembershipAmount)}</b></div><div><small>Assigned owner</small><b>{selected.assignedEmployee}</b></div><div><small>Renewal timing</small><b>{selected.daysRemaining < 0 ? `${Math.abs(selected.daysRemaining)} days expired` : selected.daysRemaining === 0 ? "Due today" : `${selected.daysRemaining} days left`}</b></div><div><small>Payment state</small><b>{selected.paymentStatus}{selected.paymentReference ? ` · ${selected.paymentReference}` : ""}</b></div></div><small className="detail-source">Source bill · {selected.membership.sourceBillId}</small></div>
        <div className="detail-section"><div className="detail-section-title"><History size={15} /><h4>Membership history</h4><span>{selected.membershipCount}</span></div><div className="history-list"><article><div><strong>{selected.membership.planName}</strong><span>{date(selected.membership.startDate)} – {date(selected.membership.expiryDate)}</span></div><b>{money(selected.membership.amountInr)}</b><small>{selected.membership.status} · bill {selected.membership.sourceBillId}</small></article>{selected.membershipCount > 1 && <article><div><strong>Previous membership</strong><span>{date(day(-730))} – {date(day(-370))}</span></div><b>{money(selected.previousMembershipAmount)}</b><small>expired · earlier term</small></article>}</div></div>
        <div className="detail-section"><div className="detail-section-title"><MessageSquareText size={15} /><h4>Follow-up activity</h4><span>{1 + (localNotes[selected.clientKey]?.length ?? 0)}</span></div><div className="followup-list"><article><span className="followup-timeline-dot" /><div><div className="followup-meta"><strong>{selected.lastOutcome}</strong><time>{date(day(-1))}</time></div><p>{selected.lastNote}</p><small>{selected.assignedEmployee}</small></div></article>{(localNotes[selected.clientKey] ?? []).map((note, index) => <article key={`${selected.clientKey}-note-${index}`}><span className="followup-timeline-dot" /><div><div className="followup-meta"><strong>Call note</strong><time>Just now</time></div><p>{note}</p><small>{selected.assignedEmployee}</small></div></article>)}</div><form className="renewal-form" onSubmit={saveNote}><label htmlFor="renewal-note">Add a call note</label><textarea id="renewal-note" rows={2} value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} placeholder="What did the client say?" /><button className="renewal-primary-action" type="submit"><CalendarDays size={15} />Save follow-up</button></form></div>
        <div className="detail-section"><div className="detail-section-title"><CircleDollarSign size={15} /><h4>Hosted checkout</h4></div><div className="checkout-unavailable"><ShieldCheck size={16} /><span>Continue payment is not connected in this local mockup.</span></div></div>
      </aside>}
    </div>
    <footer className="renewal-data-footer"><span><ShieldCheck size={14} /> Sample membership records for local preview only; no live member data is connected.</span><span>Current baseline · local mock data</span></footer>
  </section>;
}
