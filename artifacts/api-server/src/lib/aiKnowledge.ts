import { pool } from "@workspace/db";

/**
 * Facts the Iconic AI caller and support agent may state: branches, timings and
 * the plans sold online. Built from live CRM/website data, cached briefly.
 */

export type BranchFact = { gymId: number; name: string; city: string; area: string; address: string; hours: string };
export type PlanFact = { name: string; period: string; priceInr: number; branches: string };
export type Knowledge = { branches: BranchFact[]; plans: PlanFact[]; builtAt: number };

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const clock = (m: number) => {
  const h = Math.floor(m / 60) % 24;
  const mm = m % 60;
  const suffix = h < 12 ? "am" : "pm";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${suffix}`;
};

/** Collapses per-day rows into "Mon-Sat 5am-11pm, Sun closed". */
export function describeHours(rows: { day: number; closed: boolean; open: number; close: number }[], fallback: string): string {
  if (!rows.length) return fallback || "Timings not published";
  const label = (r: { closed: boolean; open: number; close: number }) => (r.closed ? "closed" : `${clock(r.open)}-${clock(r.close)}`);
  const ordered = [1, 2, 3, 4, 5, 6, 0].map((d) => rows.find((r) => r.day === d)).filter((r): r is NonNullable<typeof r> => !!r);
  const groups: { from: number; to: number; text: string }[] = [];
  for (const r of ordered) {
    const text = label(r);
    const last = groups[groups.length - 1];
    if (last && last.text === text) last.to = r.day;
    else groups.push({ from: r.day, to: r.day, text });
  }
  return groups.map((g) => `${DAY[g.from]}${g.from !== g.to ? `-${DAY[g.to]}` : ""} ${g.text}`).join(", ");
}

const PERIOD: Record<string, string> = { monthly: "1 month", quarterly: "3 months", half_yearly: "6 months", yearly: "12 months", annual: "annual package" };

let cache: Knowledge | null = null;
export async function getKnowledge(): Promise<Knowledge> {
  if (cache && Date.now() - cache.builtAt < 5 * 60_000) return cache;
  const [gyms, hours, plans] = await Promise.all([
    pool.query<{ id: number; name: string; city: string; area: string; address: string; hours: string }>(
      `SELECT id, name, city, area, address, hours FROM gyms WHERE is_verified ORDER BY city, name`),
    pool.query<{ gym_id: number; day_of_week: number; is_closed: boolean; open_minute: number; close_minute: number }>(
      `SELECT gym_id, day_of_week, is_closed, open_minute, close_minute FROM gym_hours`),
    pool.query<{ name: string; billing_period: string; price_inr: number; crm_gym_ids: number[] }>(
      `SELECT name, billing_period, price_inr, crm_gym_ids FROM memberships WHERE show_online AND package_type = 'membership' ORDER BY price_inr`),
  ]);
  const branchName = new Map(gyms.rows.map((g) => [g.id, g.name.trim()]));
  const branches = gyms.rows.map((g) => ({
    gymId: g.id, name: g.name.trim(), city: g.city, area: g.area, address: g.address,
    hours: describeHours(hours.rows.filter((h) => h.gym_id === g.id).map((h) => ({ day: h.day_of_week, closed: h.is_closed, open: h.open_minute, close: h.close_minute })), g.hours),
  }));
  const allIds = gyms.rows.map((g) => g.id);
  const planFacts = plans.rows.map((p) => {
    const ids = p.crm_gym_ids ?? [];
    const coversAll = !ids.length || allIds.every((id) => ids.includes(id));
    return {
      name: p.name.trim(), period: PERIOD[p.billing_period] ?? p.billing_period, priceInr: p.price_inr,
      branches: coversAll ? "all branches" : ids.map((id) => branchName.get(id)).filter(Boolean).join(", ") || "selected branches",
    };
  });
  cache = { branches, plans: planFacts, builtAt: Date.now() };
  return cache;
}

export function knowledgeText(k: Knowledge, opts: { maxBranches?: number } = {}): string {
  const branches = k.branches.slice(0, opts.maxBranches ?? 40)
    .map((b) => `- ${b.name} (${[b.area, b.city].filter(Boolean).join(", ")}): ${b.hours}${b.address ? `. Address: ${b.address}` : ""}`).join("\n");
  const plans = k.plans.length
    ? k.plans.map((p) => `- ${p.name}: Rs ${p.priceInr.toLocaleString("en-IN")} (${p.period}), ${p.branches}`).join("\n")
    : "- Plan prices are shared by the branch team.";
  return `BRANCHES AND TIMINGS:\n${branches || "- Branch list unavailable."}\n\nPLANS SOLD ONLINE (prices include GST unless the branch says otherwise):\n${plans}`;
}

export function resetKnowledgeCache() { cache = null; }
