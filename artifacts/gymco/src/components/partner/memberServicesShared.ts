import { request as partnerRequest } from "@/lib/partnerApi";
import { request as staffRequest } from "@/lib/staffApi";
import { Apple, ClipboardList, Dumbbell, FileText, HeartPulse, Users, UserRound } from "lucide-react";

export type MemberServiceKey = "bca" | "assessment" | "gt" | "pt" | "dietician" | "physio" | "gx";
export type AppointmentStatus = "pending" | "confirmed" | "completed" | "cancelled";
export type AppointmentHistoryEntry = {
  action: "created" | "confirm" | "complete" | "cancel" | "reschedule";
  actor: string;
  at: string;
  from?: string;
  to?: string;
  reason?: string;
  note?: string;
};
export type MemberServiceAssignment = {
  id: number;
  source: string;
  sourceId: number;
  gymId: number;
  service: MemberServiceKey;
  memberName: string;
  mobile: string;
  staffId: number | null;
  staffName: string | null;
  className: string;
  scheduledAt: string;
  notes: string;
  status: AppointmentStatus;
  cancelReason: string;
  createdAt: string;
  confirmedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  reminderSentAt: string | null;
  history: AppointmentHistoryEntry[];
};
export type StaffAvailabilityDay = { staffId: number; dayOfWeek: number; startTime: string; endTime: string; slotMinutes: number };
export type MemberServicesOverview = {
  assignments: MemberServiceAssignment[];
  staff: { id: number; name: string; gymId: number; category: string }[];
  availability: StaffAvailabilityDay[];
  gx: { gymId: number; classes: { dayOfWeek: number; startTime: string; endTime: string; className: string }[] }[];
};
export type AppointmentAction =
  | { action: "confirm" }
  | { action: "complete"; note?: string; completedAt?: string }
  | { action: "cancel"; reason: string }
  | { action: "reschedule"; scheduledAt: string; reason?: string };

export const SERVICE_META: Record<MemberServiceKey, { label: string; short: string; categories: string[]; icon: typeof Dumbbell; noun: string }> = {
  bca: { label: "BCA Report", short: "BCA", categories: ["general_trainer", "pt_trainer", "self_experts"], icon: FileText, noun: "trainer" },
  assessment: { label: "Physical Assessment", short: "Assessment", categories: ["general_trainer", "pt_trainer", "self_experts"], icon: ClipboardList, noun: "trainer" },
  gt: { label: "General Trainer (GT)", short: "GT", categories: ["general_trainer", "self_experts"], icon: UserRound, noun: "trainer" },
  pt: { label: "Personal Trainer (PT)", short: "PT", categories: ["pt_trainer", "self_experts"], icon: Dumbbell, noun: "trainer" },
  dietician: { label: "Dietician", short: "Diet", categories: ["dietician"], icon: Apple, noun: "dietician" },
  physio: { label: "Physiotherapist", short: "Physio", categories: ["physiotherapist"], icon: HeartPulse, noun: "physiotherapist" },
  gx: { label: "GX Classes", short: "GX", categories: [], icon: Users, noun: "class" },
};
export const SERVICE_ORDER: MemberServiceKey[] = ["bca", "assessment", "gt", "pt", "dietician", "physio", "gx"];

export const STATUS_STYLE: Record<AppointmentStatus, string> = {
  pending: "bg-amber-50 text-amber-800 ring-amber-200",
  confirmed: "bg-sky-50 text-sky-800 ring-sky-200",
  completed: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  cancelled: "bg-zinc-100 text-zinc-500 ring-zinc-200",
};
/** Services that can be booked without naming a trainer. */
export const STAFF_OPTIONAL: MemberServiceKey[] = ["bca", "assessment"];
export const isOpen = (status: AppointmentStatus) => status === "pending" || status === "confirmed";

export function memberServicesApi(portal: "partner" | "staff") {
  const request = portal === "staff" ? staffRequest : partnerRequest;
  const base = `/${portal}/new-joiners`;
  return {
    list: () => request<MemberServicesOverview>(`${base}/services`),
    save: (body: Record<string, unknown>) => request<MemberServicesOverview>(`${base}/services`, { method: "POST", body: JSON.stringify(body) }),
    act: (id: number, body: AppointmentAction) => request<MemberServicesOverview>(`${base}/services/${id}/action`, { method: "POST", body: JSON.stringify(body) }),
    saveAvailability: (staffId: number, days: Omit<StaffAvailabilityDay, "staffId">[]) =>
      request<MemberServicesOverview>(`${base}/availability/${staffId}`, { method: "PUT", body: JSON.stringify({ days }) }),
  };
}

export const myAppointmentsApi = {
  list: () => staffRequest<MemberServiceAssignment[]>("/staff/my-appointments"),
  act: (id: number, body: AppointmentAction) =>
    staffRequest<MemberServiceAssignment[]>(`/staff/my-appointments/${id}/action`, { method: "POST", body: JSON.stringify(body) }),
};

// ── IST date helpers ──
const IST = "Asia/Kolkata";
export function istToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
export function istNowTime(): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: IST, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
}
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function isoDow(day: string): number {
  const d = new Date(`${day}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}
export const istIso = (day: string, time: string) => `${day}T${time}:00+05:30`;
export function fmtWhen(iso: string) {
  return new Date(iso).toLocaleString("en-IN", { timeZone: IST, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}
export function fmtDay(day: string) {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
}
export function fmtTime(time: string) {
  const [h, m] = time.split(":").map(Number);
  return new Date(Date.UTC(2000, 0, 1, h, m)).toLocaleTimeString("en-IN", { timeZone: "UTC", hour: "numeric", minute: "2-digit" });
}
export const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toHhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/**
 * Bookable slots for a staff member on an IST date. `null` = no working hours
 * are set for this person (any time may be entered). An empty array = not
 * working that day.
 */
export function staffSlots(
  overview: MemberServicesOverview | undefined,
  staffId: number,
  day: string,
  excludeId: number | null = null,
): { time: string; booked: boolean; past: boolean }[] | null {
  if (!overview) return null;
  const rows = overview.availability.filter((a) => a.staffId === staffId);
  if (rows.length === 0) return null;
  const row = rows.find((a) => a.dayOfWeek === isoDow(day));
  if (!row) return [];
  const taken = overview.assignments
    .filter((a) => a.staffId === staffId && isOpen(a.status) && a.id !== excludeId)
    .map((a) => new Date(a.scheduledAt).getTime());
  const now = Date.now();
  const out: { time: string; booked: boolean; past: boolean }[] = [];
  for (let m = toMin(row.startTime); m + row.slotMinutes <= toMin(row.endTime); m += row.slotMinutes) {
    const time = toHhmm(m);
    const at = new Date(istIso(day, time)).getTime();
    out.push({ time, past: at < now, booked: taken.some((t) => Math.abs(t - at) < row.slotMinutes * 60000) });
  }
  return out;
}

export function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}
