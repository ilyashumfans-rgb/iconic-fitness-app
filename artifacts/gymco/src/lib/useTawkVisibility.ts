import { useEffect } from "react";

type TawkApi = {
  hideWidget?: () => void;
  showWidget?: () => void;
  onLoad?: () => void;
};

declare global {
  interface Window {
    Tawk_API?: TawkApi;
  }
}

const CRM_PREFIXES = ["/admin", "/staff", "/partner", "/kiosk"];

function isCrmPath(path: string): boolean {
  return CRM_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/**
 * The Tawk.to live-chat bubble is injected site-wide by Google Tag Manager.
 * Hide it on admin, staff and partner (CRM) screens; keep it on public pages.
 */
export function useTawkVisibility(location: string): void {
  useEffect(() => {
    const hide = isCrmPath(location);
    document.documentElement.classList.toggle("hide-tawk", hide);
    const apply = (): boolean => {
      const api = window.Tawk_API;
      const fn = hide ? api?.hideWidget : api?.showWidget;
      if (typeof fn !== "function") return false;
      try {
        fn();
        return true;
      } catch {
        return false; // widget not fully initialised yet
      }
    };
    // Tawk loads asynchronously via GTM; keep trying until its API is ready,
    // then keep re-applying briefly in case it re-shows itself on load.
    let ready = apply();
    let ticks = 0;
    const timer = window.setInterval(() => {
      ticks += 1;
      if (apply()) ready = true;
      if ((ready && ticks > 10) || ticks > 120) window.clearInterval(timer);
    }, 500);
    return () => window.clearInterval(timer);
  }, [location]);
}
