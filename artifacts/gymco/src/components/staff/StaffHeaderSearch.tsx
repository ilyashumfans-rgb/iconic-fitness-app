import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import type { UnifiedDashboardNavItem } from "@/components/UnifiedDashboardShell";
import { staffApi } from "@/lib/staffApi";
import type { PartnerMemberLookupResponse } from "@workspace/api-client-react";

type Mode = "name" | "mobile" | "email" | "memberId" | "page";

const MEMBER_MODES: [Mode, string][] = [
  ["name", "Member Name"],
  ["mobile", "Mobile Number"],
  ["email", "Member Email"],
  ["memberId", "Member ID"],
];

/** Branch-portal style header search for staff: member lookup (own branch only,
 *  via the Clients page) when the Clients switch is on, plus "Go to page". */
export function StaffHeaderSearch({
  canMembers,
  navItems,
}: {
  canMembers: boolean;
  navItems: UnifiedDashboardNavItem[];
}) {
  const [, navigate] = useLocation();
  const [chosen, setChosen] = useState<Mode | null>(null);
  const mode: Mode = chosen ?? (canMembers ? "name" : "page");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [memberMatches, setMemberMatches] = useState<PartnerMemberLookupResponse["matches"]>([]);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [yoactivLookupUnavailable, setYoactivLookupUnavailable] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const isPage = mode === "page";
  const queryDigits = query.replace(/\D/g, "");
  const mobileLookupNumber = queryDigits.length === 10
    ? queryDigits
    : queryDigits.length === 12 && queryDigits.startsWith("91")
      ? queryDigits.slice(2)
      : "";

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  useEffect(() => {
    if (!canMembers || mode !== "mobile" || !mobileLookupNumber) {
      setMemberMatches([]);
      setLookupLoading(false);
      setLookupError("");
      setYoactivLookupUnavailable(false);
      return;
    }

    let active = true;
    setMemberMatches([]);
    setLookupLoading(true);
    setLookupError("");
    setYoactivLookupUnavailable(false);
    const timer = window.setTimeout(() => {
      void staffApi.memberProfiles
        .lookupMobile(mobileLookupNumber)
        .then(({ matches, yoactivLookupUnavailable: unavailable }) => {
          if (!active) return;
          setMemberMatches(matches);
          setYoactivLookupUnavailable(unavailable);
        })
        .catch((error: unknown) => {
          if (!active) return;
          setMemberMatches([]);
          setYoactivLookupUnavailable(false);
          setLookupError(error instanceof Error ? error.message : "Could not check this branch.");
        })
        .finally(() => {
          if (active) setLookupLoading(false);
        });
    }, 250);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [canMembers, mobileLookupNumber, mode]);

  const pages = useMemo(() => {
    const q = query.trim().toLowerCase();
    const seen = new Set<string>();
    return navItems.flatMap((item) => item.href && !item.disabled ? [{ ...item, href: item.href }] : []).filter((item) => {
      if (seen.has(item.href)) return false;
      seen.add(item.href);
      return !q || item.label.toLowerCase().includes(q);
    });
  }, [navItems, query]);

  const submit = () => {
    if (mode === "mobile" && canMembers) {
      setOpen(true);
      return;
    }
    if (isPage) {
      if (pages[hi]) navigate(pages[hi].href);
      setOpen(false);
      return;
    }
    const q = query.trim();
    if (!q) {
      inputRef.current?.focus();
      return;
    }
    navigate(`/staff/clients?${new URLSearchParams({ q, by: mode }).toString()}`);
  };

  return (
    <div ref={boxRef} className="relative w-full max-w-[520px]">
      <form className="flex items-stretch gap-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <select
          value={mode}
          onChange={(e) => { setChosen(e.target.value as Mode); setQuery(""); setHi(0); setOpen(false); }}
          aria-label="Search type"
          data-testid="select-staff-header-search-mode"
          className="h-8 shrink-0 rounded border border-zinc-300 bg-white pl-2 pr-1 text-[12px] text-zinc-700 focus:border-[#ff6933] focus:outline-none"
        >
          {canMembers && MEMBER_MODES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          <option value="page">Go to page</option>
        </select>
        <input
          ref={inputRef}
          type={mode === "mobile" ? "tel" : "search"}
          inputMode={mode === "mobile" ? "numeric" : undefined}
          value={query}
          onChange={(e) => { setQuery(e.target.value); setHi(0); if (isPage || (mode === "mobile" && canMembers)) setOpen(true); }}
          onFocus={() => { if (isPage || (mode === "mobile" && canMembers)) setOpen(true); }}
          onKeyDown={(e) => {
            if (isPage) {
              if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, pages.length - 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
              if (e.key === "Escape") setOpen(false);
            } else if (mode === "mobile" && e.key === "Escape") {
              setOpen(false);
            }
          }}
          placeholder={isPage ? "Search menu" : "Search"}
          aria-label={isPage ? "Search staff menu" : `Search members by ${MEMBER_MODES.find(([v]) => v === mode)?.[1].toLowerCase()}`}
          role={isPage ? "combobox" : undefined}
          aria-expanded={isPage ? open : undefined}
          aria-controls={isPage ? "staff-menu-results" : undefined}
          data-testid="input-staff-header-search"
          className="h-8 min-w-0 flex-1 rounded border border-zinc-300 bg-white px-3 text-center text-[13px] placeholder:text-zinc-400 focus:border-[#ff6933] focus:outline-none"
        />
        <button
          type="submit"
          disabled={isPage && !pages.length}
          data-testid="button-staff-header-search-go"
          className="h-8 shrink-0 rounded bg-[#ff6933] px-3.5 text-[12px] font-semibold text-white hover:bg-[#e85a28] disabled:opacity-50"
        >
          Go
        </button>
      </form>
      {isPage && open && (
        <ul id="staff-menu-results" role="listbox" className="absolute left-0 right-0 z-50 mt-1 max-h-72 overflow-y-auto rounded border border-zinc-200 bg-white py-1 shadow-lg">
          {pages.length === 0 ? (
            <li className="px-3 py-2 text-[12px] text-zinc-500">No pages match "{query}"</li>
          ) : pages.map((item, index) => (
            <li key={item.href} role="option" aria-selected={index === hi}>
              <Link
                href={item.href}
                onClick={() => setOpen(false)}
                onMouseEnter={() => setHi(index)}
                className={`flex items-center gap-2.5 px-3 py-1.5 text-[13px] ${index === hi ? "bg-[#fff5ef] text-[#e85a28]" : "text-zinc-700"}`}
              >
                <span className="text-zinc-500">{item.icon}</span>
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {mode === "mobile" && open && canMembers && (
        <div
          role="status"
          aria-live="polite"
          data-testid="staff-mobile-lookup-results"
          className="absolute left-0 right-0 z-50 mt-1 max-h-80 overflow-y-auto rounded border border-zinc-200 bg-white shadow-lg"
        >
          {mobileLookupNumber.length !== 10 ? (
            <p className="px-3 py-2 text-[12px] text-zinc-500">Enter a 10-digit mobile number.</p>
          ) : lookupLoading ? (
            <p className="px-3 py-2 text-[12px] text-zinc-500">Checking members and enquiries for this branch…</p>
          ) : lookupError ? (
            <p className="px-3 py-2 text-[12px] text-red-700">{lookupError}</p>
          ) : (
            <>
              {yoactivLookupUnavailable && (
                <p className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                  The live member directory could not be checked. Saved matches may be incomplete.
                </p>
              )}
              {memberMatches.length === 0 ? (
                <p className="px-3 py-2 text-[12px] text-zinc-500">
                  {yoactivLookupUnavailable
                    ? "No saved member or enquiry found. Live member data is unavailable."
                    : "No member or enquiry found for this branch."}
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
                          <button
                            type="button"
                            className="text-left font-semibold text-[#c84d20] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6933]"
                            data-testid={`staff-mobile-result-${kind}-${match.gymId ?? "unknown"}-${match.leadId ?? "none"}`}
                            onClick={() => {
                              setOpen(false);
                              if (kind === "member" && match.gymId) {
                                navigate(`/staff/clients/gym-${match.gymId}/mobile-${mobileLookupNumber}`);
                                return;
                              }
                              if (kind === "enquiry") {
                                const query = match.leadId
                                  ? new URLSearchParams({ leadId: String(match.leadId) })
                                  : new URLSearchParams({ q: mobileLookupNumber });
                                navigate(`/staff/leads?${query.toString()}`);
                                return;
                              }
                              navigate(`/staff/clients?${new URLSearchParams({ q: mobileLookupNumber, by: "mobile" }).toString()}`);
                            }}
                          >
                            {match.name}
                          </button>
                          <p className="mt-0.5 text-zinc-600">{match.branchName} · Follow-up: {match.followedBy}</p>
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
}
