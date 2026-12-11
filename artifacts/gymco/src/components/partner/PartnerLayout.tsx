import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { QrCode, RefreshCcw, Search } from "lucide-react";
import { partnerApi, type Partner } from "@/lib/partnerApi";
import { adminApi } from "@/lib/adminApi";
import { NotificationBell } from "@/components/NotificationBell";
import { UnifiedDashboardShell } from "@/components/UnifiedDashboardShell";
import { PartnerQuickActions } from "./PartnerQuickActions";
import { BRANCH_NAVIGATION } from "@/components/branchNavigation";
import type { PartnerMemberLookupResponse } from "@workspace/api-client-react";

type SearchMode = "member" | "mobile" | "email" | "memberId" | "attendanceId" | "clubId" | "page";

type Item = {
  label: string;
  href: string;
  icon: ReactNode;
  // Permission a team member needs to see this item. Items with no `perm` are
  // always visible. `ownerOnly` items are hidden from team members entirely.
  perm?: string;
  permsAny?: string[];
  ownerOnly?: boolean;
};

const NAV: Item[] = BRANCH_NAVIGATION;

export function PartnerLayout({
  children,
  title,
  actions,
}: {
  children: ReactNode;
  title?: string;
  actions?: ReactNode;
}) {
  const [location, navigate] = useLocation();
  const [partner, setPartner] = useState<Partner | null>(null);
  const [centralPanelHref, setCentralPanelHref] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [searchMode, setSearchMode] = useState<SearchMode | null>(null);
  const [memberMatches, setMemberMatches] = useState<PartnerMemberLookupResponse["matches"]>([]);
  const [memberLookupLoading, setMemberLookupLoading] = useState(false);
  const [memberLookupError, setMemberLookupError] = useState("");
  const [yoactivLookupUnavailable, setYoactivLookupUnavailable] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const memberLookupAllowed = Boolean(
    partner && (partner.permissions ?? []).includes("members.view"),
  );
  const queryDigits = query.replace(/\D/g, "");
  const mobileLookupNumber =
    queryDigits.length === 10
      ? queryDigits
      : queryDigits.length === 12 && queryDigits.startsWith("91")
        ? queryDigits.slice(2)
        : "";

  useEffect(() => {
    partnerApi
      .me()
      .then(setPartner)
      .catch(() => navigate("/partner/login"))
      .finally(() => setLoading(false));
  }, [navigate]);

  useEffect(() => {
    let mounted = true;
    adminApi.me()
      .then((admin) => {
        if (mounted && admin.role === "superadmin") setCentralPanelHref("/admin/central-panel");
      })
      .catch(() => {
        // Regular partner sessions do not have an admin session.
      });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    setSearchOpen(false);
    setQuery("");
  }, [location]);

  useEffect(() => {
    if (!searchOpen) return;
    const onDown = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) setSearchOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [searchOpen]);

  useEffect(() => {
    if (!memberLookupAllowed || searchMode !== "mobile" || !mobileLookupNumber) {
      setMemberMatches([]);
      setMemberLookupLoading(false);
      setMemberLookupError("");
      setYoactivLookupUnavailable(false);
      return;
    }

    let active = true;
    setMemberMatches([]);
    setMemberLookupLoading(true);
    setMemberLookupError("");
    setYoactivLookupUnavailable(false);
    const timer = window.setTimeout(() => {
      void partnerApi.memberProfiles
        .lookupAcrossBranches(mobileLookupNumber)
        .then(({ matches, yoactivLookupUnavailable: unavailable }) => {
          if (!active) return;
          setMemberMatches(matches);
          setYoactivLookupUnavailable(unavailable);
        })
        .catch((error: unknown) => {
          if (!active) return;
          setMemberMatches([]);
          setYoactivLookupUnavailable(false);
          setMemberLookupError(
            error instanceof Error
              ? error.message
              : "Could not check records across branches.",
          );
        })
        .finally(() => {
          if (active) setMemberLookupLoading(false);
        });
    }, 250);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [memberLookupAllowed, mobileLookupNumber, searchMode]);

  const visibleNav = useMemo(
    () =>
      NAV.filter((item) => {
        if (!partner) return false;
        if (item.ownerOnly && partner.isStaff) return false;
        const permissions = new Set(partner.permissions ?? []);
        if (item.perm && !permissions.has(item.perm)) return false;
        if (item.permsAny && !item.permsAny.some((permission) => permissions.has(permission))) return false;
        return true;
      }),
    [partner],
  );

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return visibleNav;
    return visibleNav.filter((i) => i.label.toLowerCase().includes(q));
  }, [query, visibleNav]);

  const handleLogout = async () => {
    try {
      await partnerApi.logout();
    } catch {
      // ignore
    }
    navigate("/partner/login");
  };

  if (loading) {
    return (
      <div className="theme-portal partner-yo branch-console min-h-[100dvh] bg-[#f4f4f1] flex">
        <div className="hidden lg:block w-[200px] bg-white border-r border-zinc-200" />
        <div className="flex-1 p-6 space-y-4 animate-pulse">
          <div className="h-12 bg-white border border-zinc-200 rounded" />
          <div className="h-40 bg-white border border-zinc-200 rounded" />
          <div className="h-64 bg-white border border-zinc-200 rounded" />
        </div>
      </div>
    );
  }

  if (!partner) return null;

  const canMembers = !partner.isStaff || (partner.permissions ?? []).includes("bookings");
  const canCheckins = !partner.isStaff || (partner.permissions ?? []).includes("checkins");
  const mode: SearchMode = searchMode ?? (canMembers ? "member" : "page");
  const isPageMode = mode === "page";
  const unavailableSearch = mode === "attendanceId" || mode === "clubId";

  const submitSearch = () => {
    if (unavailableSearch) return;
    if (mode === "mobile" && canMembers) {
      setSearchOpen(true);
      return;
    }
    if (isPageMode) {
      if (results[hi]) navigate(results[hi].href);
      return;
    }
    const q = query.trim();
    if (!q) {
      inputRef.current?.focus();
      return;
    }
    navigate(`/partner/members?${new URLSearchParams({ q, by: mode === "member" ? "name" : mode }).toString()}`);
  };

  const searchBox = (
    <div ref={searchRef} className="relative w-full max-w-[520px]">
      <form
        className="flex items-stretch gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submitSearch();
        }}
      >
        <select
          value={mode}
          onChange={(e) => {
            setSearchMode(e.target.value as SearchMode);
            setQuery("");
            setHi(0);
            setSearchOpen(false);
          }}
          aria-label="Search type"
          data-testid="select-header-search-mode"
          className="h-8 shrink-0 pl-2 pr-1 text-[12px] text-zinc-700 border border-zinc-300 rounded bg-white focus:outline-none focus:border-[#ff6933]"
        >
          {canMembers && <option value="member">Member Name</option>}
          {canMembers && <option value="mobile">Mobile Number</option>}
          {canMembers && <option value="email">Member Email</option>}
          {canMembers && <option value="memberId">Member ID</option>}
          {canMembers && <option value="attendanceId">Attendance ID</option>}
          {canMembers && <option value="clubId">Club ID</option>}
          <option value="page">Go to page</option>
        </select>
        <input
          ref={inputRef}
          type={mode === "mobile" ? "tel" : "search"}
          inputMode={mode === "mobile" ? "numeric" : undefined}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (isPageMode || (mode === "mobile" && canMembers)) setSearchOpen(true);
            setHi(0);
          }}
          onFocus={() => {
            if (isPageMode || (mode === "mobile" && canMembers)) setSearchOpen(true);
          }}
          onKeyDown={(e) => {
            if (isPageMode) {
              if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, results.length - 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
              if (e.key === "Escape") setSearchOpen(false);
            } else if (mode === "mobile" && e.key === "Escape") {
              setSearchOpen(false);
            }
          }}
          placeholder={isPageMode ? "Search menu" : "Search"}
          aria-label={isPageMode ? "Search portal menu" : `Search members by ${mode === "member" ? "name" : mode === "memberId" ? "member ID" : mode === "attendanceId" ? "attendance ID" : mode === "clubId" ? "club ID" : mode}`}
          role={isPageMode ? "combobox" : undefined}
          aria-expanded={isPageMode ? searchOpen : undefined}
          aria-controls={isPageMode ? "partner-menu-results" : undefined}
          data-testid="input-header-search"
          className="flex-1 min-w-0 h-8 px-3 text-center placeholder:text-zinc-400 text-[13px] border border-zinc-300 rounded bg-white focus:outline-none focus:border-[#ff6933]"
        />
        <button
          type="submit"
          disabled={unavailableSearch || (isPageMode && !results.length)}
          className="h-8 px-3.5 shrink-0 rounded bg-[#ff6933] hover:bg-[#e85a28] text-white text-[12px] font-semibold disabled:opacity-50"
          data-testid="button-header-search-go"
        >
          Go
        </button>
      </form>
      {unavailableSearch && <p role="status" className="mt-1 text-[11px] text-amber-800">{mode === "attendanceId" ? "Attendance ID" : "Club ID"} search is not available: this field is not supplied by the member directory.</p>}
      {isPageMode && searchOpen && (
        <ul
          id="partner-menu-results"
          role="listbox"
          className="absolute z-50 mt-1 left-0 right-0 max-h-72 overflow-y-auto bg-white border border-zinc-200 rounded shadow-lg py-1"
        >
          {results.length === 0 ? (
            <li className="px-3 py-2 text-[12px] text-zinc-500">No pages match "{query}"</li>
          ) : (
            results.map((r, i) => (
              <li key={r.href} role="option" aria-selected={i === hi}>
                <Link
                  href={r.href}
                  onMouseEnter={() => setHi(i)}
                  className={`flex items-center gap-2.5 px-3 py-1.5 text-[13px] ${i === hi ? "bg-[#fff5ef] text-[#e85a28]" : "text-zinc-700"}`}
                >
                  <span className="text-zinc-500">{r.icon}</span>
                  {r.label}
                </Link>
              </li>
            ))
          )}
        </ul>
      )}
      {mode === "mobile" && searchOpen && canMembers && (
        <div
          role="status"
          aria-live="polite"
          data-testid="partner-mobile-lookup-results"
          className="absolute z-50 mt-1 left-0 right-0 max-h-80 overflow-y-auto rounded border border-zinc-200 bg-white shadow-lg"
        >
          {mobileLookupNumber.length !== 10 ? (
            <p className="px-3 py-2 text-[12px] text-zinc-500">Enter a 10-digit mobile number.</p>
          ) : memberLookupLoading ? (
            <p className="px-3 py-2 text-[12px] text-zinc-500">Checking members and enquiries across branches…</p>
          ) : memberLookupError ? (
            <p className="px-3 py-2 text-[12px] text-red-700">{memberLookupError}</p>
          ) : (
            <>
              {yoactivLookupUnavailable && (
                <p className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                  The live member directory could not be checked. Saved member and enquiry matches may be incomplete.
                </p>
              )}
              {memberMatches.length === 0 ? (
                <p className="px-3 py-2 text-[12px] text-zinc-500">
                  {yoactivLookupUnavailable
                    ? "No saved member or enquiry found. Live member data is unavailable."
                    : "No member or enquiry found across branches."}
                </p>
              ) : (
                (["member", "enquiry"] as const).map((kind) => {
                  const matches = memberMatches.filter((match) => match.kind === kind);
                  if (!matches.length) return null;
                  return (
                    <section key={kind} className="border-b border-zinc-100 last:border-b-0">
                      <h3 className="px-3 pt-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                        {kind === "member" ? "By Member" : "By Enquiry"}
                      </h3>
                      {matches.map((match) => (
                        <div
                          key={`${kind}:${match.branchName}:${match.name}`}
                          className="px-3 py-2 text-[12px] text-zinc-800"
                        >
                          <p className="font-semibold">{match.name}</p>
                          <p className="mt-0.5 text-zinc-600">
                            {match.branchName} · Follow-up: {match.followedBy}
                          </p>
                        </div>
                      ))}
                    </section>
                  );
                })
              )}
            </>
          )}
        </div>
      )}
    </div>
  );

  const iconBtn =
    "h-8 w-8 flex items-center justify-center rounded-full border border-zinc-300 text-zinc-600 hover:text-[#ff6933] hover:border-[#ff6933] bg-white";

  const headerActions = (
    <>
      <button
        type="button"
        onClick={() => inputRef.current?.focus()}
        title="Search"
        aria-label="Focus search"
        data-testid="button-header-focus-search"
        className={iconBtn}
      >
        <Search className="h-3.5 w-3.5" />
      </button>
      <PartnerQuickActions partner={partner} />
      {canCheckins && (
        <Link
          href="/partner/attendance-qr"
          title="Attendance QR"
          aria-label="Attendance QR"
          data-testid="link-header-attendance-qr"
          className={iconBtn}
        >
          <QrCode className="h-3.5 w-3.5" />
        </Link>
      )}
      <NotificationBell
        api={{
          list: () => partnerApi.notifications.list(),
          markRead: (id) => partnerApi.notifications.markRead(id),
          markAllRead: () => partnerApi.notifications.markAllRead(),
        }}
        theme="portal"
      />
      <button
        type="button"
        onClick={() => window.location.reload()}
        title="Refresh"
        aria-label="Refresh"
        data-testid="button-header-refresh"
        className={iconBtn}
      >
        <RefreshCcw className="h-3.5 w-3.5" />
      </button>
    </>
  );

  return (
    <UnifiedDashboardShell
      title={title}
      homeHref="/partner"
      organization={partner.name || partner.city || "Partner Portal"}
      identity={partner.name || partner.email}
      navItems={visibleNav}
      search={searchBox}
      actions={headerActions}
      pageActions={actions}
      status={partner.status}
      centralPanelHref={centralPanelHref}
      onLogout={() => void handleLogout()}
    >
      {children}
    </UnifiedDashboardShell>
  );
}

export function PartnerCard({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`rounded-md bg-white border border-zinc-200 ${className}`}>{children}</div>;
}
