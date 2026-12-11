import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";

import { clearFranchiseProfile, franchiseFetch } from "@/lib/franchiseSession";

/** Fetch franchise JSON; a 401 means the session ended, so go back to the franchisee login. */
export function useFranchiseJson<T>(path: string | null) {
  const router = useRouter();
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(!!path);
  const [error, setError] = useState<string | null>(null);
  const token = useRef(0);

  const load = useCallback(
    async (fresh = false) => {
      if (!path) return;
      const mine = ++token.current;
      setLoading(true);
      try {
        const res = await franchiseFetch(fresh ? `${path}${path.includes("?") ? "&" : "?"}fresh=1` : path);
        if (mine !== token.current) return;
        if (res.status === 401) {
          await clearFranchiseProfile();
          router.replace("/franchise-login");
          return;
        }
        const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
        if (!res.ok || !body) {
          setError(body?.error ?? "Could not load right now.");
        } else {
          setError(null);
          setData(body);
        }
      } catch {
        if (mine === token.current) setError("Could not load right now.");
      } finally {
        if (mine === token.current) setLoading(false);
      }
    },
    [path, router],
  );

  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  return { data, loading, error, reload: load };
}

export const FRANCHISE_SECTIONS = {
  members: { title: "Membership & Clients", icon: "users" },
  appointments: { title: "Appointments & Sessions", icon: "calendar" },
  team: { title: "My Team (Staff)", icon: "user-check" },
  pt: { title: "Trainers & PT", icon: "activity" },
  diet: { title: "Dietician & Nutrition", icon: "heart" },
  physio: { title: "Physiotherapy & Recovery", icon: "plus-square" },
  operations: { title: "Operations & Maintenance", icon: "tool" },
  reports: { title: "Reports & Performance", icon: "bar-chart-2" },
  activity: { title: "Recent Activity", icon: "clock" },
} as const;
export type FranchiseSectionKey = keyof typeof FRANCHISE_SECTIONS;

export function timeAgo(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h} hr${h > 1 ? "s" : ""} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d > 1 ? "s" : ""} ago`;
}
