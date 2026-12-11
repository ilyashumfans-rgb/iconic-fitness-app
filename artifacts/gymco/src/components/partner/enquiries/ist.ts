import { kolkataDayKey } from "../../../lib/enquiryFilters";

/** Today's calendar date (YYYY-MM-DD) in Asia/Kolkata. */
export function todayIst(now: Date = new Date()): string {
  return kolkataDayKey(now) ?? now.toISOString().slice(0, 10);
}

/** Interpret a datetime-local value ("YYYY-MM-DDTHH:mm") strictly as IST and return ISO UTC. */
export function istLocalToIso(v: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  const d = new Date(`${v}:00+05:30`);
  if (Number.isNaN(d.getTime())) return null;
  const roundTrip = new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 16);
  return roundTrip === v ? d.toISOString() : null;
}

export function fmtIstDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true }) + " IST";
}

/** Display a YYYY-MM-DD calendar date as DD-MM-YYYY without timezone shifts. */
export function fmtDayKey(key: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "—";
}

/** Date key to filter on: metadata enquiryDate if valid, otherwise createdAt in IST. */
export function enquiryDayKey(row: { createdAt: string; partnerEnquiry: { enquiryDate: string } | null }): string | null {
  const ed = row.partnerEnquiry?.enquiryDate;
  if (ed && /^\d{4}-\d{2}-\d{2}$/.test(ed)) return ed;
  return kolkataDayKey(row.createdAt);
}
