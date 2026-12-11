import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";

import type { FeatherName } from "@/components/staff-dashboard/shared";
import { clearFcProfile, fcFetch } from "@/lib/fcSession";

/** Fetch consultant JSON; 401 = session ended → back to the login. Reloads when the screen regains focus. */
export function useFcJson<T>(path: string | null) {
  const router = useRouter();
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(!!path);
  const [error, setError] = useState<string | null>(null);
  const token = useRef(0);

  const load = useCallback(async () => {
    if (!path) return;
    const mine = ++token.current;
    setLoading(true);
    try {
      const res = await fcFetch(path);
      if (mine !== token.current) return;
      if (res.status === 401) {
        await clearFcProfile();
        router.replace("/franchise-login");
        return;
      }
      const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
      if (!res.ok || !body) setError(body?.error ?? "Could not load right now.");
      else {
        setError(null);
        setData(body);
      }
    } catch {
      if (mine === token.current) setError("Could not load right now.");
    } finally {
      if (mine === token.current) setLoading(false);
    }
  }, [path, router]);

  useEffect(() => {
    setData(null);
  }, [path]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  return { data, loading, error, reload: load };
}

export const STAGES = [
  { value: "new", label: "New lead", color: "#6B7280" },
  { value: "discussion", label: "In discussion", color: "#65A30D" },
  { value: "presentation", label: "Presentation", color: "#0EA5E9" },
  { value: "proposal_sent", label: "Proposal sent", color: "#F59E0B" },
  { value: "site_visit", label: "Site visit", color: "#F97316" },
  { value: "negotiation", label: "Near closure", color: "#8B5CF6" },
  { value: "won", label: "Deal closed", color: "#16A34A" },
  { value: "lost", label: "Lost", color: "#DC2626" },
] as const;
export type Stage = (typeof STAGES)[number]["value"];
export const stageOf = (s: string) => STAGES.find((x) => x.value === s) ?? STAGES[0];

export const SOURCES = [
  { value: "referral", label: "Referral" },
  { value: "website", label: "Website" },
  { value: "social", label: "Social media" },
  { value: "event", label: "Event / expo" },
  { value: "walk_in", label: "Walk-in" },
  { value: "cold_call", label: "Cold call" },
  { value: "advertisement", label: "Advertisement" },
  { value: "other", label: "Other" },
] as const;
export const sourceLabel = (s: string) => SOURCES.find((x) => x.value === s)?.label ?? s;

export const KINDS: Record<string, { label: string; icon: FeatherName; title: string }> = {
  meeting: { label: "Client meeting", icon: "users", title: "Client Meetings" },
  call: { label: "Call", icon: "phone", title: "Calls" },
  presentation: { label: "Franchise presentation", icon: "monitor", title: "Franchise Presentations" },
  proposal: { label: "Proposal / offer", icon: "file-text", title: "Proposals & Offers" },
  site_visit: { label: "Site visit / assessment", icon: "map-pin", title: "Site Visits & Assessments" },
  business_case: { label: "Business case & ROI", icon: "pie-chart", title: "Business Case & ROI" },
  message: { label: "Message / email", icon: "message-circle", title: "Client Communication" },
  note: { label: "Note", icon: "edit-3", title: "Notes" },
};

export const STATUSES = [
  { value: "scheduled", label: "Scheduled", color: "#2563EB", bg: "#DBEAFE" },
  { value: "in_progress", label: "In progress", color: "#C2410C", bg: "#FFEDD5" },
  { value: "completed", label: "Completed", color: "#15803D", bg: "#DCFCE7" },
  { value: "sent", label: "Sent", color: "#1D4ED8", bg: "#DBEAFE" },
  { value: "accepted", label: "Accepted", color: "#15803D", bg: "#DCFCE7" },
  { value: "rejected", label: "Rejected", color: "#B91C1C", bg: "#FEE2E2" },
  { value: "cancelled", label: "Cancelled", color: "#6B7280", bg: "#F3F4F6" },
] as const;
export const statusOf = (s: string) => STATUSES.find((x) => x.value === s) ?? STATUSES[0];

/** Statuses that make sense for each activity type. */
export const KIND_STATUSES: Record<string, string[]> = {
  proposal: ["in_progress", "sent", "accepted", "rejected", "cancelled"],
  business_case: ["in_progress", "sent", "completed"],
  message: ["sent", "completed"],
  note: ["completed"],
};
export const statusesFor = (kind: string) =>
  STATUSES.filter((s) => (KIND_STATUSES[kind] ?? ["scheduled", "in_progress", "completed", "cancelled"]).includes(s.value));

export type Lead = {
  id: number;
  name: string;
  company: string;
  mobile: string;
  email: string;
  city: string;
  proposedLocation: string;
  investmentBudget: number | null;
  source: string;
  stage: Stage;
  dealValue: number | null;
  nextFollowUp: string | null;
  notes: string;
  wonAt: string | null;
  lostReason: string;
  createdAt: string;
  updatedAt: string;
  activityCount?: number;
  lastActivityAt?: string | null;
};

export type Activity = {
  id: number;
  leadId: number;
  kind: string;
  title: string;
  detail: string;
  status: string;
  scheduledAt: string | null;
  data: Record<string, string | number | boolean | null>;
  createdAt: string;
  updatedAt?: string;
  leadName?: string;
  company?: string;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const istParts = (iso: string) => {
  const d = new Date(new Date(iso).getTime() + 330 * 60_000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes() };
};
export function istDateKey(iso: string): string {
  const p = istParts(iso);
  return `${p.y}-${String(p.m + 1).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}
export function istTodayKey(): string {
  return istDateKey(new Date().toISOString());
}
export function fmtTime(iso: string): string {
  const p = istParts(iso);
  const h12 = p.h % 12 === 0 ? 12 : p.h % 12;
  return `${String(h12).padStart(2, "0")}:${String(p.min).padStart(2, "0")} ${p.h < 12 ? "AM" : "PM"}`;
}
/** "10:30 AM" today, "Yesterday", "Tomorrow, 02:00 PM", else "09 Dec". */
export function fmtWhen(iso: string): string {
  const key = istDateKey(iso);
  const today = istTodayKey();
  const dayMs = 86_400_000;
  const y = istDateKey(new Date(Date.now() - dayMs).toISOString());
  const t = istDateKey(new Date(Date.now() + dayMs).toISOString());
  if (key === today) return fmtTime(iso);
  if (key === y) return "Yesterday";
  if (key === t) return `Tomorrow, ${fmtTime(iso)}`;
  const p = istParts(iso);
  return `${String(p.d).padStart(2, "0")} ${MONTHS[p.m]}`;
}
export function fmtDateKey(key: string | null): string {
  if (!key) return "—";
  const [y, m, d] = key.split("-").map(Number);
  return `${String(d).padStart(2, "0")} ${MONTHS[(m ?? 1) - 1]} ${y}`;
}
/** YYYY-MM-DD + HH:MM (IST) → ISO string, or null when invalid/blank. */
export function istToIso(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) return null;
  const t = /^\d{1,2}:\d{2}$/.test(time.trim()) ? time.trim().padStart(5, "0") : "10:00";
  const d = new Date(`${date.trim()}T${t}:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
export function isoToIstInputs(iso: string | null): { date: string; time: string } {
  if (!iso) return { date: "", time: "" };
  const p = istParts(iso);
  return { date: istDateKey(iso), time: `${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}` };
}
export const validDateKey = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime());

/** Parses an optional rupee amount: "" → null, invalid → NaN. */
export function parseAmount(s: string): number | null {
  const clean = s.replace(/[,₹\s]/g, "");
  if (!clean) return null;
  const n = Number(clean);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

/** Franchise business-case maths used by the ROI calculator and saved business cases. */
export function roi(input: { investment: number; monthlyRevenue: number; monthlyExpenses: number; royaltyPct: number }) {
  const royalty = (input.monthlyRevenue * input.royaltyPct) / 100;
  const monthlyProfit = input.monthlyRevenue - input.monthlyExpenses - royalty;
  const annualProfit = monthlyProfit * 12;
  const paybackMonths = monthlyProfit > 0 ? input.investment / monthlyProfit : null;
  const roiPct = input.investment > 0 ? (annualProfit / input.investment) * 100 : null;
  return { royalty, monthlyProfit, annualProfit, paybackMonths, roiPct };
}
