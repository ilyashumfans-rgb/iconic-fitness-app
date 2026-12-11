import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { ChartNoAxesCombined, ChevronDown, LogOut, MapPin, Menu, X } from "lucide-react";
import "@/components/dashboard/sales360.css";
import { CrmLogo } from "@/components/CrmLogo";

export type UnifiedDashboardNavItem = {
  label: string;
  icon: ReactNode;
  href?: string;
  disabled?: boolean;
  disabledHint?: string;
  onClick?: () => void;
  active?: boolean;
  badge?: string;
  chevron?: boolean;
};

export function UnifiedDashboardShell({
  children,
  title,
  homeHref,
  organization,
  identity,
  navItems,
  search,
  actions,
  pageActions,
  contextLabel,
  status,
  centralPanelHref,
  onLogout,
}: {
  children: ReactNode;
  title?: string;
  homeHref: string;
  organization: string;
  identity: string;
  navItems: UnifiedDashboardNavItem[];
  search?: ReactNode;
  actions?: ReactNode;
  pageActions?: ReactNode;
  contextLabel?: string;
  status?: string;
  centralPanelHref?: string;
  onLogout: () => void;
}) {
  const [location] = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [location]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileOpen]);

  const initial = identity.trim().charAt(0).toUpperCase() || "I";

  return (
    <div data-dashboard-home={location === homeHref} className="theme-portal partner-yo branch-console s360 min-h-[100dvh] bg-[#f4f4f1] text-zinc-800 lg:flex">
      {mobileOpen && (
        <button
          type="button"
          className="fixed inset-0 z-40 bg-zinc-900/40 lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation"
        />
      )}

      <aside
        className={`branch-console__rail fixed inset-y-0 left-0 z-50 flex w-64 max-w-[85vw] shrink-0 transform flex-col border-r border-zinc-200 bg-white transition-transform duration-200 lg:sticky lg:top-0 lg:h-[100dvh] lg:w-[200px] lg:transform-none ${
          mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        }`}
      >
        <div className="relative px-2 pb-2 pt-2 text-center">
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded text-zinc-500 hover:bg-zinc-100 lg:hidden"
            aria-label="Close menu"
          >
            <X className="h-5 w-5" />
          </button>
          <div className="flex justify-start px-2 lg:px-1">
            <CrmLogo className="h-11 w-auto" data-testid="img-shell-logo" />
          </div>
          <div
            className="mt-1 truncate px-2 text-left text-[10.5px] font-medium leading-tight text-zinc-500 lg:px-1"
            title={organization}
          >
            {organization}
          </div>
        </div>

        <nav aria-label="Dashboard" className="yo-scroll flex-1 overflow-y-auto pb-3">
          {navItems.map((item) => {
            const active =
              item.active ??
              (item.href === homeHref
                ? location === homeHref
                : Boolean(item.href && (location === item.href || location.startsWith(`${item.href}/`))));
            const className = `group flex items-center gap-3 px-4 py-2 text-[13px] leading-tight transition-colors lg:flex-row lg:gap-2.5 lg:px-3 lg:py-2 lg:text-left lg:text-[13px] ${
              item.disabled
                ? "cursor-not-allowed text-zinc-400"
                : active
                  ? "bg-[#fff5ef] text-[#ff6933] lg:bg-transparent"
                  : "text-zinc-700 hover:text-[#ff6933]"
            }`;
            const content = (
              <>
                <span className={active ? "text-[#ff6933]" : "text-zinc-600 group-hover:text-[#ff6933]"}>
                  {item.icon}
                </span>
                <span className="min-w-0 flex-1 lg:line-clamp-2 lg:text-left">
                  {item.label}
                </span>
                {item.badge && (
                  <span className="rounded-sm bg-[#753b91] px-1 py-0.5 text-[8px] font-bold text-white lg:absolute lg:right-0 lg:top-0">
                    {item.badge}
                  </span>
                )}
                {item.chevron && (
                  <span className="text-zinc-400 lg:absolute lg:right-0 lg:top-2.5">
                    ›
                  </span>
                )}
              </>
            );

            if (item.disabled) {
              return (
                <button
                  key={item.label}
                  type="button"
                  disabled
                  aria-disabled="true"
                  title={item.disabledHint ?? "Not available for this account"}
                  data-testid={`nav-disabled-${item.label.toLowerCase().replaceAll(" ", "-")}`}
                  className={`relative w-full ${className}`}
                >
                  {content}
                </button>
              );
            }

            if (item.href) {
              return (
                <Link
                  key={item.label}
                  href={item.href}
                  title={item.label}
                  aria-current={active ? "page" : undefined}
                  data-testid={`link-nav-${item.href.replace(/\//g, "-")}`}
                  onClick={() => setMobileOpen(false)}
                  className={`relative ${className}`}
                >
                  {content}
                </Link>
              );
            }

            return (
              <button
                key={item.label}
                type="button"
                title={item.label}
                aria-current={active ? "page" : undefined}
                data-testid={`nav-${item.label.toLowerCase().replaceAll(" ", "-")}`}
                onClick={() => {
                  item.onClick?.();
                  setMobileOpen(false);
                }}
                className={`relative w-full ${className}`}
              >
                {content}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-zinc-200 p-2">
          <div className="hidden px-1 py-2 text-center text-[9px] text-zinc-500 lg:block">
            {identity}
            <div className="mx-auto mt-2 grid h-7 w-7 place-items-center rounded-full bg-[#f1e7dc] text-[10px] font-bold text-[#765946]">
              {initial}
            </div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            data-testid="button-logout"
            className="flex w-full items-center gap-3 px-2 py-2 text-[13px] text-zinc-700 hover:text-[#ff6933] lg:flex-col lg:gap-1 lg:text-[10.5px]"
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </button>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="branch-console__topbar sticky top-0 z-30 flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 border-b border-zinc-200 bg-white px-3 py-2 lg:px-6">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-zinc-300 text-zinc-600 lg:hidden"
            aria-label="Open menu"
          >
            <Menu className="h-4 w-4" />
          </button>
          <div className="hidden h-9 max-w-[220px] shrink-0 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 text-[12.5px] font-medium text-zinc-800 md:flex" title={organization} data-testid="text-shell-branch">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-[#ff6933]" />
            <span className="truncate">{organization}</span>
          </div>
          <div className="order-last flex basis-full min-w-0 sm:order-none sm:basis-auto sm:flex-1 lg:pl-3">
            {search}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
            {actions}
            {centralPanelHref ? (
              <details className="relative" data-testid="account-menu">
                <summary
                  className="flex cursor-pointer list-none items-center gap-2 rounded-full text-left outline-none focus-visible:ring-2 focus-visible:ring-[#ff6933] focus-visible:ring-offset-2"
                  aria-label="Open account menu"
                  data-testid="button-account-menu"
                >
                  <span
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-[#ff6933] text-[13px] font-semibold text-white"
                    title={identity}
                    data-testid="text-dashboard-initial"
                  >
                    {initial}
                  </span>
                  <span className="hidden max-w-[160px] truncate text-[12.5px] font-semibold text-zinc-800 xl:block">{identity}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />
                </summary>
                <div className="absolute right-0 z-50 mt-2 min-w-48 rounded-xl border border-zinc-200 bg-white p-1.5 shadow-lg">
                  <Link
                    href={centralPanelHref}
                    onClick={(event) => {
                      const details = event.currentTarget.closest("details");
                      if (details) details.open = false;
                    }}
                    data-testid="link-account-central-panel"
                    className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-semibold text-zinc-700 hover:bg-[#fff5ef] hover:text-[#e85a28]"
                  >
                    <ChartNoAxesCombined className="h-4 w-4" aria-hidden="true" />
                    Central Panel
                  </Link>
                </div>
              </details>
            ) : (
              <>
                <div
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[#ff6933] text-[13px] font-semibold text-white"
                  title={identity}
                  data-testid="text-dashboard-initial"
                >
                  {initial}
                </div>
                <span className="hidden max-w-[120px] truncate text-[12.5px] font-semibold text-zinc-800 xl:block">{identity}</span>
              </>
            )}
          </div>
        </header>

        <div data-has-actions={Boolean(pageActions || (status && status !== "active"))} className="branch-console__crumb flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-white px-3 py-2 lg:px-6">
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-[13px]">
            <Link href={homeHref} className="text-zinc-800 hover:text-[#ff6933]">
              Home
            </Link>
            <span className="text-zinc-400">/</span>
            <h1 className="truncate font-normal text-[#ff6933]">
              {title ?? "Dashboard"}
            </h1>
            {status && status !== "active" && (
              <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                {status}
              </span>
            )}
          </nav>
          {(contextLabel || pageActions) && (
            <div className="flex flex-wrap items-center gap-2">
              {contextLabel && (
                <span className="text-[10px] text-zinc-500">{contextLabel}</span>
              )}
              {pageActions}
            </div>
          )}
        </div>

        <div className="branch-console__content flex-1 p-3 lg:p-5">{children}</div>
      </main>
    </div>
  );
}
