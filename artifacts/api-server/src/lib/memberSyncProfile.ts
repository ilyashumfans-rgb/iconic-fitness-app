import { pool } from "@workspace/db";
import {
  normalizeMobile,
  type YoactivMemberProfile, type YoactivMembership,
} from "./yoactiv";
import {
  MemberDirectorySnapshotConflict,
  persistVerifiedMemberSnapshot,
} from "./memberDirectoryStore";
import { membershipEndDate } from "./packageMembershipDates";

export type MemberSyncProfile = YoactivMemberProfile & {
  source?: "local";
  savedBranchName?: string;
};

/**
 * The saved CRM directory is authoritative for app sync as well as the CRM.
 * Do not make existing app binaries depend on a working third-party API key.
 * This is a read model only: it never creates paid bookings or renewals.
 */
export async function fetchMemberSyncProfile(
  rawMobile: string | null | undefined,
  options: {
    requireComplete?: boolean;
    throwOnError?: boolean;
    kind?: "membership" | "pt" | "all";
  } = {},
): Promise<MemberSyncProfile | null> {
  const mobile = normalizeMobile(rawMobile);
  if (!mobile) return null;
  const result = await pool.query<{
    branch_id: number; member_id: string | number; name: string; email: string;
    photo_url: string | null; memberships: YoactivMembership[]; branch_name: string;
    gym_id: number; is_pt_branch: boolean;
  }>(`SELECT d.branch_id,d.member_id,d.name,d.email,d.photo_url,d.memberships,g.name AS branch_name,
             g.id AS gym_id,(d.branch_id IS DISTINCT FROM g.yoactiv_branch_id) AS is_pt_branch
      FROM branch_member_directory d JOIN gyms g
        ON g.yoactiv_branch_id=d.branch_id OR g.yoactiv_pt_branch_id=d.branch_id
      WHERE d.normalized_mobile=$1
      ORDER BY (d.branch_id IS DISTINCT FROM g.yoactiv_branch_id),d.branch_id,d.member_id`, [mobile]);
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit",
  }).format(new Date());
  const local = await loadPurchasedTerms(mobile, today, options.kind ?? "membership");
  if (result.rows.length) {
    // The verified mobile owns every saved record under it (owner decision):
    // records with differing names/emails are shown together, never rejected.
    const rows = result.rows;
    const memberIdsByBranch: Record<string, number> = {};
    const identityConflictBranchIds = new Set<number>();
    for (const row of rows) {
      const branchKey = String(row.branch_id);
      const branchMemberId = Number(row.member_id);
      if (memberIdsByBranch[branchKey] !== undefined &&
          memberIdsByBranch[branchKey] !== branchMemberId) {
        identityConflictBranchIds.add(row.branch_id);
      } else {
        memberIdsByBranch[branchKey] = branchMemberId;
      }
    }
    const first = rows[0]!;
    const memberId = Number(first.member_id);
    if (!Number.isSafeInteger(memberId) || memberId<=0) throw new Error("Saved member identity is invalid.");
    const directoryTerms = rows.flatMap(row =>
      (Array.isArray(row.memberships) ? row.memberships : [])
        .filter(plan => plan && plan.branchId===row.branch_id && plan.planName?.trim()
          && ["active","paused","expired"].includes(plan.status)
          && (options.kind==="all" ||
            (options.kind==="pt"
              ? row.is_pt_branch && /\bpt\b|personal[\s_-]*train/i.test(`${plan.serviceName} ${plan.planName}`)
              : !row.is_pt_branch && !/\bpt\b|personal[\s_-]*train/i.test(plan.serviceName || plan.planName)))
        )
        .map(plan => ({
          ...plan, branchId:row.branch_id, branchName:row.branch_name, gymId:row.gym_id,
          // Saved Active flags must never extend a term beyond its actual expiry.
          status: plan.expiryDate && plan.expiryDate<today ? "expired" as const
            : plan.startDate && plan.startDate>today && plan.status==="active" ? "paused" as const
            : plan.status,
        })),
    );
    const memberships = mergeTerms(directoryTerms, local.terms);
    return {
      memberId, name:first.name, mobile,
      photoUrl:rows.find(row=>row.photo_url)?.photo_url ?? null,
      branchCount:new Set([...rows.map(row=>row.gym_id), ...local.terms.map(t=>t.gymId)]).size,
      memberships, source:"local", savedBranchName:first.branch_name,
      branchIds:[...new Set(rows.map(row=>row.branch_id))].sort((a,b)=>a-b),
      memberIdsByBranch,
      identityConflictBranchIds:[...identityConflictBranchIds],
    };
  }
  // YoActiv is retired for member reads: only saved CRM records count.
  if (local.terms.length) {
    return {
      // No directory row yet: the verified 10-digit mobile is the stable identity.
      memberId: Number(mobile), name: local.name, mobile, photoUrl: null,
      branchCount: new Set(local.terms.map(t => t.gymId)).size,
      memberships: local.terms, source: "local", savedBranchName: local.terms[0]!.branchName,
      branchIds: [...new Set(local.terms.map(t => t.branchId))].sort((a, b) => a - b),
      memberIdsByBranch: {}, identityConflictBranchIds: [],
    };
  }
  return null;
}

const PT_RE = /\bpt\b|personal[\s_-]*train/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Same term already saved in the directory (e.g. imported after billing) is shown once. */
function mergeTerms(directory: YoactivMembership[], purchased: YoactivMembership[]): YoactivMembership[] {
  const key = (m: YoactivMembership) => `${m.gymId ?? m.branchId}|${m.startDate ?? ""}|${m.expiryDate ?? ""}`;
  const seen = new Set(directory.map(key));
  return [...directory, ...purchased.filter(m => !seen.has(key(m)))];
}

function termStatus(start: string | null, expiry: string | null, today: string): YoactivMembership["status"] {
  if (expiry && expiry < today) return "expired";
  if (start && start > today) return "paused";
  return "active";
}

/**
 * Memberships bought through the CRM desk (member bills, incl. paid online PT
 * invoices) and paid online package checkouts, matched by the member's
 * verified last-10 mobile. Read-only; never grants a term without a paid record.
 */
async function loadPurchasedTerms(
  mobile: string, today: string, kind: "membership" | "pt" | "all",
): Promise<{ name: string; terms: YoactivMembership[] }> {
  const wanted = (text: string) => kind === "all" || (kind === "pt" ? PT_RE.test(text) : !PT_RE.test(text));
  const terms: YoactivMembership[] = [];
  let name = "";
  const bills = await pool.query<{
    id: number; gym_id: number; member_name: string; invoice_date: string; items: unknown;
    gym_name: string; branch_id: number | null;
  }>(`SELECT b.id,b.gym_id,b.member_name,b.invoice_date,b.items,g.name AS gym_name,g.yoactiv_branch_id AS branch_id
        FROM member_bills b JOIN gyms g ON g.id=b.gym_id
       WHERE right(regexp_replace(b.mobile,'\\D','','g'),10)=$1 AND b.paid_inr > 0
       ORDER BY b.id`, [mobile]).catch((err: { code?: string }) => {
    if (err?.code === "42P01") return { rows: [] };
    throw err;
  });
  for (const b of bills.rows) {
    name ||= b.member_name;
    const items = Array.isArray(b.items) ? b.items as Record<string, unknown>[] : [];
    items.forEach((it, i) => {
      const planName = String(it.description ?? "").trim();
      const serviceName = String(it.serviceName ?? "").trim();
      const start = DATE_RE.test(String(it.startDate ?? "")) ? String(it.startDate) : null;
      const expiry = DATE_RE.test(String(it.expiryDate ?? "")) ? String(it.expiryDate) : null;
      if (!planName || (!start && !expiry) || !wanted(`${serviceName} ${planName}`)) return;
      const sessions = Number(it.sessions);
      terms.push({
        branchId: b.branch_id ?? 0, branchName: b.gym_name, gymId: b.gym_id,
        serviceName, planName, status: termStatus(start, expiry, today),
        startDate: start, expiryDate: expiry,
        sessionsTotal: Number.isFinite(sessions) && sessions > 0 ? sessions : null, sessionsUsed: null,
        billId: `CRM-${b.id}${items.length > 1 ? `-${i + 1}` : ""}`,
        invoiceDate: DATE_RE.test(b.invoice_date) ? b.invoice_date : null,
        amountInr: Number.isFinite(Number(it.totalInr)) ? Number(it.totalInr) : null,
        discountInr: Number.isFinite(Number(it.discountInr)) ? Number(it.discountInr) : null,
      });
    });
  }
  const online = await pool.query<{
    id: number; gym_id: number; member_name: string; package_name: string; service_name: string;
    amount_inr: number; start_date: string; duration_days: number | null; paid_on: string;
    coupon_discount_inr: number; gym_name: string; branch_id: number | null;
  }>(`SELECT p.id,p.gym_id,p.member_name,p.package_name,p.service_name,p.amount_inr,p.start_date,p.duration_days,
             to_char(COALESCE(p.paid_at,p.created_at) AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') AS paid_on,
             p.coupon_discount_inr,g.name AS gym_name,g.yoactiv_branch_id AS branch_id
        FROM package_bookings p JOIN gyms g ON g.id=p.gym_id
       WHERE right(regexp_replace(p.mobile,'\\D','','g'),10)=$1 AND p.status='paid'
       ORDER BY p.id`, [mobile]).catch((err: { code?: string }) => {
    if (err?.code === "42P01") return { rows: [] };
    throw err;
  });
  for (const p of online.rows) {
    name ||= p.member_name;
    const planName = p.package_name.trim();
    if (!planName || !wanted(`${p.service_name} ${planName}`)) continue;
    const start = DATE_RE.test(p.start_date) ? p.start_date : p.paid_on;
    const expiry = membershipEndDate(start, p.duration_days);
    terms.push({
      branchId: p.branch_id ?? 0, branchName: p.gym_name, gymId: p.gym_id,
      serviceName: p.service_name, planName, status: termStatus(start, expiry, today),
      startDate: start, expiryDate: expiry, sessionsTotal: null, sessionsUsed: null,
      billId: `ONL-${p.id}`, invoiceDate: p.paid_on, amountInr: p.amount_inr,
      discountInr: p.coupon_discount_inr || null,
    });
  }
  return { name, terms };
}

/**
 * Refresh the signed-in member's branch-scoped CRM snapshot after explicit
 * mobile verification. When the CRM already has the identity, a failed
 * upstream read leaves that saved profile usable; it never deletes or
 * replaces local history. Unsafe identities and incomplete source scopes fail
 * closed instead of manufacturing a partial sync receipt.
 */
export async function syncVerifiedMemberDirectory(
  mobile: string,
  current: MemberSyncProfile,
  options: { refreshLocalFromUpstream?: boolean } = {},
): Promise<MemberSyncProfile> {
  // Saved CRM records are the source of truth; there is no upstream refresh.
  void options;
  if (current.source === "local") return current;
  const sourceProfile: YoactivMemberProfile = current;

  const result = await persistVerifiedMemberSnapshot(sourceProfile);
  if (
    result.conflicts.length > 0 ||
    result.skippedUnmappedBranchIds.length > 0 ||
    result.skippedUnkeyedMemberships > 0 ||
    result.savedBranchIds.length === 0
  ) {
    throw new MemberDirectorySnapshotConflict();
  }
  const saved = await fetchMemberSyncProfile(mobile, { kind: "all" });
  if (!saved || saved.source !== "local") throw new MemberDirectorySnapshotConflict();
  return saved;
}
