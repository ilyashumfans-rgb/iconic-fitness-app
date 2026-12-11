import { logger } from "./logger";
import { yoactivMembershipBranchId } from "./yoactivBranchNames";

/**
 * YoActiv gym-management API client (https://api.yoactiv.com).
 *
 * Auth: every request carries `API_Key` + `Branch_Id` headers. The business
 * runs two production API keys, each covering a different set of branch ids;
 * development uses the sandbox key + sandbox branch. Mode is picked from
 * YOACTIV_MODE if set, otherwise NODE_ENV (production → live keys).
 */

const BASE_URL = process.env.YOACTIV_BASE_URL ?? "https://api.yoactiv.com";
const REQUEST_TIMEOUT_MS = 8000;

type KeyConfig = { apiKey: string; branchIds: number[] };

function parseBranchIds(raw: string | undefined): number[] {
  return (raw ?? "")
    .split(",")
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
}

function isProductionMode(): boolean {
  const override = process.env.YOACTIV_MODE;
  if (override === "production") return true;
  if (override === "sandbox") return false;
  return process.env.NODE_ENV === "production";
}

function availableKeys(): string[] {
  const keys = [
    process.env.YOACTIV_SANDBOX_API_KEY,
    process.env.YOACTIV_API_KEY_1,
    process.env.YOACTIV_API_KEY_2,
  ]
    .map((k) => (k ?? "").trim())
    .filter((k) => k.length > 0);
  return [...new Set(keys)];
}

function branchTargets(): { branchIds: number[] }[] {
  if (isProductionMode()) {
    return [
      { branchIds: parseBranchIds(process.env.YOACTIV_BRANCH_IDS_1) },
      { branchIds: parseBranchIds(process.env.YOACTIV_BRANCH_IDS_2) },
    ].filter((t) => t.branchIds.length > 0);
  }
  // Dev testing override: YOACTIV_DEV_BRANCH_IDS lists LIVE branch ids to use
  // instead of the sandbox branch. Each id is routed to the key set it belongs
  // to (BRANCH_IDS_1 vs _2) so the usual key probing still auto-assigns keys.
  const devIds = parseBranchIds(process.env.YOACTIV_DEV_BRANCH_IDS);
  if (devIds.length > 0) {
    const set1 = new Set(parseBranchIds(process.env.YOACTIV_BRANCH_IDS_1));
    const set2 = new Set(parseBranchIds(process.env.YOACTIV_BRANCH_IDS_2));
    return [
      { branchIds: devIds.filter((id) => set1.has(id)) },
      { branchIds: devIds.filter((id) => set2.has(id)) },
      // Unknown ids (not in either live set) get their own target so a key
      // can still be probed against them rather than being silently dropped.
      { branchIds: devIds.filter((id) => !set1.has(id) && !set2.has(id)) },
    ].filter((t) => t.branchIds.length > 0);
  }
  const sandboxBranch = Number.parseInt(
    process.env.YOACTIV_SANDBOX_BRANCH_ID ?? "7820",
    10,
  );
  return Number.isFinite(sandboxBranch) ? [{ branchIds: [sandboxBranch] }] : [];
}

async function validateKey(apiKey: string, branchId: number): Promise<boolean> {
  try {
    const res = await yoactivPost<{ MSG?: string; Results?: unknown }>(
      "/Users/GetUserList",
      apiKey,
      branchId,
      { Page_No: "1" },
    );
    return res.Results !== undefined;
  } catch {
    return false;
  }
}

// API keys arrive as three secrets, but which key covers which branch set
// isn't guaranteed (they have been pasted in swapped order before). Probe
// each key against each target's first branch once and cache the match.
let resolvedConfigs: Promise<KeyConfig[]> | null = null;
let resolvedAt = 0;
const RESOLVE_RETRY_MS = 60 * 1000;

async function resolveKeyConfigs(): Promise<KeyConfig[]> {
  const keys = availableKeys();
  const targets = branchTargets();
  const configs: KeyConfig[] = [];
  const used = new Set<string>();
  for (const target of targets) {
    for (const key of keys) {
      if (used.has(key)) continue;
      if (await validateKey(key, target.branchIds[0]!)) {
        configs.push({ apiKey: key, branchIds: target.branchIds });
        used.add(key);
        break;
      }
    }
  }
  if (configs.length === 0) {
    logger.warn("yoactiv: no API key matched any configured branch set");
  } else {
    logger.info(
      { targets: configs.map((c) => c.branchIds.length) },
      "yoactiv: key/branch-set assignment resolved",
    );
  }
  return configs;
}

/** Key configs for the current environment, resolved by live probing. */
export async function yoactivKeyConfigs(): Promise<KeyConfig[]> {
  const now = Date.now();
  if (resolvedConfigs) {
    const settled = await resolvedConfigs.catch(() => []);
    // Fully resolved (every branch set matched a key) → cache forever.
    // Partially or not resolved → retry after the TTL so a transient
    // outage during probing can't permanently drop a branch set.
    if (
      settled.length >= branchTargets().length ||
      now - resolvedAt < RESOLVE_RETRY_MS
    ) {
      return settled;
    }
  }
  resolvedAt = now;
  resolvedConfigs = resolveKeyConfigs();
  return resolvedConfigs.catch(() => []);
}

export function yoactivConfigured(): boolean {
  return availableKeys().length > 0 && branchTargets().length > 0;
}

export async function yoactivPost<T = unknown>(
  path: string,
  apiKey: string,
  branchId: number,
  body: Record<string, unknown>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      method: "POST",
      headers: {
        API_Key: apiKey,
        Branch_Id: String(branchId),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`YoActiv ${path} HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    return JSON.parse(text) as T;
  } finally {
    clearTimeout(timer);
  }
}

/** Keep only the last 10 digits — YoActiv stores bare Indian mobile numbers. */
export function normalizeMobile(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  if (digits.length < 10) return null;
  return digits.slice(-10);
}

/**
 * YoActiv returns an `Image` URL for members, but uses a generic
 * "noimg" placeholder when no real photo was uploaded there. Treat the
 * placeholder (and anything that isn't an http(s) URL) as "no photo".
 */
export function normalizeYoactivImage(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const url = raw.trim();
  if (!/^https?:\/\//i.test(url)) return null;
  if (/noimg/i.test(url)) return null;
  return url;
}

// ─── Member membership lookup ────────────────────────────────────────────────

export type YoactivMembership = {
  branchId: number;
  branchName: string;
  serviceName: string;
  planName: string;
  status: "active" | "paused" | "expired";
  startDate: string | null; // ISO date
  expiryDate: string | null; // ISO date
  sessionsTotal: number | null;
  sessionsUsed: number | null;
  billId: string;
  invoiceDate: string | null; // ISO date
  amountInr: number | null;
  discountInr: number | null;
  /** Local gym that owns the term, when known (saved CRM records). */
  gymId?: number | null;
};

export type YoactivMemberProfile = {
  memberId: number;
  name: string;
  mobile: string;
  /** Real member photo hosted by YoActiv, or null (placeholder filtered out). */
  photoUrl: string | null;
  branchCount: number;
  memberships: YoactivMembership[];
  /** Source scopes needed to persist a verified member snapshot without guessing. */
  branchIds?: number[];
  memberIdsByBranch?: Record<string, number>;
  identityConflictBranchIds?: number[];
};

type FetchResult = {
  MemberId?: number;
  Name?: string;
  Mobile?: string;
  Image?: string;
  Error?: string;
  Results?: Array<{
    Studio_ID?: string;
    Studio_Name?: string;
    Service_Name?: string;
    Service_Variation_Name?: string;
    Status?: string;
    Start_Date?: string;
    Expiry_date?: string;
    Total_Sessions?: string;
    Used_Sessions?: string;
    Bill_ID?: string;
    upgradeDetails?: {
      total_due?: number;
      discount_value?: number;
      invoice_date?: string;
    };
  }>;
};

/** Convert YoActiv "DD-MM-YYYY" to ISO "YYYY-MM-DD" (null if unparseable). */
function toIsoDate(raw: string | undefined): string | null {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(raw ?? "");
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function toCount(raw: string | undefined): number | null {
  const n = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(n) ? n : null;
}

/** Map YoActiv status strings to our enum without losing freeze/hold info. */
function toStatus(raw: string | undefined): "active" | "paused" | "expired" {
  const s = (raw ?? "").toLowerCase();
  if (s.includes("freez") || s.includes("froze") || s.includes("hold") || s.includes("pause")) {
    return "paused";
  }
  return s === "active" ? "active" : "expired";
}

/**
 * A member lookup fans out to branch discovery and one or more profile
 * requests. Several authenticated routes can ask for that same profile at
 * once (for example, Home + payments after a sign-in). Share only the
 * currently running request; do not retain a private profile after it
 * settles. This keeps plan/photo identity fresh while avoiding a burst of
 * duplicate YoActiv calls.
 *
 * The cap is deliberate: a stream of unique mobiles must not grow this map
 * without bound while YoActiv is slow. Requests arriving after the cap run
 * independently rather than being retained in memory.
 */
const MAX_MEMBER_LOOKUPS_IN_FLIGHT = 128;
const MEMBER_LOOKUP_KEY_SEPARATOR = "\u0000";
const memberLookupsInFlight = new Map<
  string,
  Promise<YoactivMemberProfile | null>
>();
const emailLookupsInFlight = new Map<
  string,
  Promise<YoactivMemberProfile | null>
>();

function memberLookupContextKey(
  kind: "mobile" | "email",
  identity: string,
  configs: KeyConfig[],
): string {
  // Include both the concrete key and its branch set. The same mobile must
  // not share a request if key/branch resolution changes, and a branch-scoped
  // request must never be confused with another branch context. The key is
  // internal only and is never logged or returned.
  const targets = configs
    .map((config) => ({
      apiKey: config.apiKey,
      branchIds: [...config.branchIds].sort((a, b) => a - b),
    }))
    .sort((a, b) => {
      const branches = a.branchIds.join(",");
      const otherBranches = b.branchIds.join(",");
      return branches.localeCompare(otherBranches) || a.apiKey.localeCompare(b.apiKey);
    });
  return `${kind}${MEMBER_LOOKUP_KEY_SEPARATOR}${identity}${MEMBER_LOOKUP_KEY_SEPARATOR}${JSON.stringify(targets)}`;
}

function shareMemberLookup(
  map: Map<string, Promise<YoactivMemberProfile | null>>,
  key: string,
  task: () => Promise<YoactivMemberProfile | null>,
): Promise<YoactivMemberProfile | null> {
  const existing = map.get(key);
  if (existing) return existing;
  if (map.size >= MAX_MEMBER_LOOKUPS_IN_FLIGHT) return task();

  let shared: Promise<YoactivMemberProfile | null>;
  shared = task().finally(() => {
    // An explicit invalidation can remove an older promise before it settles.
    // Do not delete a newer request that reused the same key.
    if (map.get(key) === shared) map.delete(key);
  });
  map.set(key, shared);
  return shared;
}

/**
 * Drop currently shared work for a mobile so a post-payment request starts
 * fresh. In-flight fetches cannot be cancelled safely, but removing their
 * map entries prevents a subsequent caller from joining that older result.
 */
export function invalidateYoactivMemberCache(
  rawMobile: string | null | undefined,
): void {
  const mobile = normalizeMobile(rawMobile);
  if (!mobile) return;
  const prefix = `mobile${MEMBER_LOOKUP_KEY_SEPARATOR}${mobile}${MEMBER_LOOKUP_KEY_SEPARATOR}`;
  for (const key of memberLookupsInFlight.keys()) {
    if (key.startsWith(prefix)) memberLookupsInFlight.delete(key);
  }
}

/**
 * Look up a member across all configured YoActiv keys/branches by mobile.
 * Returns null when the mobile isn't found anywhere (or nothing configured).
 * Unexpected upstream errors are logged and return null so local membership
 * fallback behavior remains intact.
 */
export async function fetchYoactivMemberByMobile(
  rawMobile: string | null | undefined,
  options: { requireComplete?: boolean; throwOnError?: boolean } = {},
): Promise<YoactivMemberProfile | null> {
  const mobile = normalizeMobile(rawMobile);
  if (!mobile) return null;
  const configs = await yoactivKeyConfigs();
  if (configs.length === 0) {
    if (options.throwOnError && yoactivConfigured()) throw new Error("YoActiv member lookup credentials are unavailable");
    return null;
  }

  const key = memberLookupContextKey("mobile", mobile, configs) +
    (options.requireComplete ? ":complete" : "") +
    (options.throwOnError ? ":strict" : "");
  return shareMemberLookup(memberLookupsInFlight, key, async () => {
    try {
      return await withDeadline(
        lookupAcrossKeys(mobile, configs, options.requireComplete),
        LOOKUP_BUDGET_MS,
      );
    } catch (err) {
      logger.warn({ err, mobile: `…${mobile.slice(-4)}` }, "yoactiv lookup failed");
      if (options.throwOnError) throw err;
      return null;
    }
  });
}

// Overall time budget for one member lookup — /memberships/mine is polled
// frequently, so a degraded upstream must fail fast to the local fallback.
const LOOKUP_BUDGET_MS = 6000;

async function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("yoactiv lookup deadline exceeded")), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function lookupAcrossKeys(
  mobile: string,
  configs: KeyConfig[],
  requireComplete = false,
): Promise<YoactivMemberProfile | null> {
  const results = await Promise.all(
    configs.map((config) => lookupForKey(mobile, config, requireComplete)),
  );
  const found = results.filter((r): r is YoactivMemberProfile => r !== null);
  if (found.length === 0) return null;
  const memberIdsByBranch: Record<string, number> = {};
  const identityConflictBranchIds = new Set<number>(
    found.flatMap((profile) => profile.identityConflictBranchIds ?? []),
  );
  for (const profile of found) {
    for (const [branchText, branchMemberId] of Object.entries(profile.memberIdsByBranch ?? {})) {
      const branchId = Number(branchText);
      const previous = memberIdsByBranch[branchText];
      if (previous !== undefined && previous !== branchMemberId) {
        identityConflictBranchIds.add(branchId);
      } else {
        memberIdsByBranch[branchText] = branchMemberId;
      }
    }
  }
  // A member can theoretically exist under both keys — merge their plans.
  return {
    memberId: found[0]!.memberId,
    name: found[0]!.name,
    mobile,
    photoUrl: found.find((p) => p.photoUrl)?.photoUrl ?? null,
    branchCount: found.reduce((n, p) => n + p.branchCount, 0),
    memberships: found.flatMap((p) => p.memberships),
    branchIds: [...new Set(found.flatMap((p) => p.branchIds ?? []))].sort((a, b) => a - b),
    memberIdsByBranch,
    identityConflictBranchIds: [...identityConflictBranchIds].sort((a, b) => a - b),
  };
}

async function lookupForKey(
  mobile: string,
  config: KeyConfig,
  requireComplete = false,
): Promise<YoactivMemberProfile | null> {
  // Ask which branches this member belongs to (any branch header works for
  // the key), then fetch the full profile from each matching branch.
  const probeBranch = config.branchIds[0]!;
  let memberBranches: number[] = [];
  try {
    const res = await yoactivPost<{
      Results?: Array<{ Branch_Id?: number }>;
    }>("/Users/Branches", config.apiKey, probeBranch, { Mobile_No: mobile });
    if (requireComplete && !Array.isArray(res.Results)) {
      throw new Error("YoActiv branch discovery could not be verified");
    }
    memberBranches = (res.Results ?? [])
      .map((b) => b.Branch_Id ?? 0)
      .filter((id) => config.branchIds.includes(id));
  } catch {
    if (requireComplete) throw new Error("YoActiv branch discovery incomplete");
    // Branch discovery failed — fall back to probing every branch directly
    // (in parallel below, bounded by the overall lookup deadline).
    memberBranches = config.branchIds;
  }
  if (memberBranches.length === 0) return null;

  const fetches = await Promise.allSettled(
    memberBranches.map((branchId) =>
      yoactivPost<FetchResult>("/Users/Fetch", config.apiKey, branchId, {
        Mobile_No: mobile,
      }).then((data) => ({ branchId, data })),
    ),
  );

  const memberships: YoactivMembership[] = [];
  let memberId = 0;
  let name = "";
  let photoUrl: string | null = null;
  let branchCount = 0;
  const branchIds: number[] = [];
  const memberIdsByBranch: Record<string, number> = {};
  for (const settled of fetches) {
    if (requireComplete && (settled.status !== "fulfilled" ||
      settled.value.data.Error || !settled.value.data.MemberId ||
      !Array.isArray(settled.value.data.Results))) {
      throw new Error("YoActiv member profile incomplete");
    }
    if (settled.status !== "fulfilled") continue;
    const { branchId, data } = settled.value;
    if (data.Error || !data.MemberId) continue;
    memberId = data.MemberId;
    name = data.Name ?? name;
    photoUrl = normalizeYoactivImage(data.Image) ?? photoUrl;
    branchCount += 1;
    branchIds.push(branchId);
    memberIdsByBranch[String(branchId)] = data.MemberId;
    for (const row of data.Results ?? []) {
      memberships.push({
        branchId,
        branchName: row.Studio_Name ?? "",
        serviceName: row.Service_Name ?? "",
        planName:
          row.Service_Variation_Name || row.Service_Name || "Membership",
        status: toStatus(row.Status),
        startDate: toIsoDate(row.Start_Date),
        expiryDate: toIsoDate(row.Expiry_date),
        sessionsTotal: toCount(row.Total_Sessions),
        sessionsUsed: toCount(row.Used_Sessions),
        billId: row.Bill_ID ?? "",
        invoiceDate: toIsoDate(row.upgradeDetails?.invoice_date),
        amountInr:
          typeof row.upgradeDetails?.total_due === "number"
            ? row.upgradeDetails.total_due
            : null,
        discountInr:
          typeof row.upgradeDetails?.discount_value === "number"
            ? row.upgradeDetails.discount_value
            : null,
      });
    }
  }
  if (!memberId) return null;
  return {
    memberId, name, mobile, photoUrl, branchCount, memberships,
    branchIds, memberIdsByBranch,
  };
}

/**
 * Pick the membership to surface as "the" plan: an active one with the
 * latest expiry wins; otherwise the most recently expired one.
 */
export function pickPrimaryMembership(
  profile: YoactivMemberProfile,
): YoactivMembership | null {
  const rows = [...profile.memberships];
  if (rows.length === 0) return null;
  const rank = { active: 0, paused: 1, expired: 2 } as const;
  rows.sort((a, b) => {
    if (a.status !== b.status) return rank[a.status] - rank[b.status];
    return (b.expiryDate ?? "").localeCompare(a.expiryDate ?? "");
  });
  return rows[0] ?? null;
}

/** IST calendar date (YYYY-MM-DD). Local copy keeps this module dependency-free. */
function istToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/**
 * Current-term selection: rows starting after today (an early renewal or
 * upgrade already paid) never replace the running term before their start.
 * `notStarted` is true only when EVERY row starts in the future; callers must
 * then grant no entitlement (start <= today guard).
 */
export function pickCurrentMembership(
  profile: YoactivMemberProfile,
  today: string = istToday(),
): { membership: YoactivMembership; notStarted: boolean } | null {
  const started = profile.memberships.filter((m) => !m.startDate || m.startDate <= today);
  if (started.length > 0) {
    const m = pickPrimaryMembership({ ...profile, memberships: started });
    return m ? { membership: m, notStarted: false } : null;
  }
  const future = [...profile.memberships].sort((a, b) => (a.startDate ?? "").localeCompare(b.startDate ?? ""));
  return future[0] ? { membership: future[0], notStarted: true } : null;
}

/** Entitlement view: started terms only; null if nothing has started yet. */
export function pickEntitledMembership(profile: YoactivMemberProfile, today?: string): YoactivMembership | null {
  const c = pickCurrentMembership(profile, today);
  return c && !c.notStarted ? c.membership : null;
}

// ─── Personal trainer roster ─────────────────────────────────────────────────

export type YoactivTrainer = {
  id: string;
  name: string;
};

type StaffRow = { ID?: unknown; Staff?: unknown; Mobile?: unknown };
type GetStaffResponse = { Data?: { PTStaffs?: StaffRow[] } };

const TRAINERS_SUCCESS_TTL_MS = 10 * 60 * 1000;
const TRAINERS_FAILURE_TTL_MS = 60 * 1000;
const TRAINERS_BUDGET_MS = 10_000;

const trainersCacheByBranch = new Map<
  string,
  { at: number; ttlMs: number; value: YoactivTrainer[] }
>();

/**
 * Fetch the personal-trainer (PT staff) roster, deduped by mobile number.
 * Trainer mobile numbers are intentionally NOT exposed on the returned
 * shape — they are staff PII.
 *
 * When `branchId` is provided (a gym's mapped YoActiv branch), only that
 * branch's staff is returned; otherwise the roster spans every configured
 * branch. Branch-scoped requests share the same cache keyed by branch.
 */
export async function fetchYoactivTrainers(
  branchId?: number,
  options?: { strict?: boolean },
): Promise<YoactivTrainer[]> {
  const configs = await yoactivKeyConfigs();
  if (configs.length === 0) {
    if (options?.strict) throw new Error("YoActiv trainer directory is not configured");
    return [];
  }
  const scoped =
    branchId !== undefined
      ? configs
          .filter((c) => c.branchIds.includes(branchId))
          .map((c) => ({ apiKey: c.apiKey, branchIds: [branchId] }))
      : configs;
  // A branch id that no key covers (bad mapping) yields an empty roster —
  // never show another branch's trainers as if they were this branch's.
  if (branchId !== undefined && scoped.length === 0) {
    if (options?.strict) throw new Error("No YoActiv key covers this branch");
    return [];
  }
  const effective = scoped.length > 0 ? scoped : configs;
  if (options?.strict) return withDeadline(fetchTrainersAcrossKeys(effective, true), TRAINERS_BUDGET_MS);
  const cacheKey = branchId !== undefined ? `b:${branchId}` : "all";

  const cached = trainersCacheByBranch.get(cacheKey);
  if (cached && Date.now() - cached.at < cached.ttlMs) return cached.value;
  try {
    const value = await withDeadline(
      fetchTrainersAcrossKeys(effective),
      TRAINERS_BUDGET_MS,
    );
    trainersCacheByBranch.set(cacheKey, {
      at: Date.now(),
      ttlMs: TRAINERS_SUCCESS_TTL_MS,
      value,
    });
    return value;
  } catch (err) {
    logger.warn({ err }, "yoactiv trainer roster fetch failed");
    const stale = cached?.value ?? [];
    trainersCacheByBranch.set(cacheKey, {
      at: Date.now(),
      ttlMs: TRAINERS_FAILURE_TTL_MS,
      value: stale,
    });
    return stale;
  }
}

async function fetchTrainersAcrossKeys(
  configs: KeyConfig[],
  strict = false,
): Promise<YoactivTrainer[]> {
  const perBranch = configs.flatMap((config) =>
    config.branchIds.map(async (branchId) => {
      try {
        const res = await yoactivPost<GetStaffResponse>(
          "/Billing/GetStaff",
          config.apiKey,
          branchId,
          { PT: 1 },
        );
        if (strict && !Array.isArray(res.Data?.PTStaffs)) throw new Error("Invalid trainer directory response");
        return res.Data?.PTStaffs ?? [];
      } catch (error) {
        if (strict) throw error;
        return [] as StaffRow[];
      }
    }),
  );
  const rows = (await Promise.all(perBranch)).flat();
  const seen = new Set<string>();
  const trainers: YoactivTrainer[] = [];
  for (const row of rows) {
    const id = String(row.ID ?? "").trim();
    const name = String(row.Staff ?? "").trim();
    if (!id || !name) continue;
    // Dedupe: the same trainer can appear under multiple branches. Mobile is
    // the stable identity when present; fall back to the staff id.
    const mobile = normalizeMobile(typeof row.Mobile === "string" ? row.Mobile : null);
    const dedupeKey = strict ? `id:${id}` : mobile ?? `id:${id}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    trainers.push({ id, name });
  }
  trainers.sort((a, b) => a.name.localeCompare(b.name));
  return trainers;
}

// ─── Branch trainer directory (admin/partner) ───────────────────────────────

export type YoactivStaffTrainer = {
  id: string;
  name: string;
  mobile: string;
};

const staffTrainersCache = new Map<
  number,
  { at: number; ttlMs: number; value: YoactivStaffTrainer[] }
>();

/**
 * PT staff roster for a single branch, INCLUDING mobile numbers — for the
 * admin/partner trainer directory only (both are staff-facing, access is
 * gated at the route level). The public member-facing roster must keep
 * using `fetchYoactivTrainers`, which strips mobiles.
 */
export async function fetchYoactivBranchTrainers(
  branchId: number,
  options: { strict?: boolean } = {},
): Promise<YoactivStaffTrainer[]> {
  const target = await resolveBranchTarget(branchId);
  if (!target) {
    if (options.strict) throw new Error("No YoActiv key covers this trainer branch");
    return [];
  }
  const cached = staffTrainersCache.get(branchId);
  if (
    !options.strict &&
    cached &&
    Date.now() - cached.at < cached.ttlMs
  ) return cached.value;
  try {
    const res = await withDeadline(
      yoactivPost<GetStaffResponse>("/Billing/GetStaff", target.apiKey, target.branchId, {
        PT: 1,
      }),
      TRAINERS_BUDGET_MS,
    );
    const rows = res.Data?.PTStaffs;
    if (options.strict && !Array.isArray(rows)) {
      throw new Error("Invalid YoActiv PT trainer roster response");
    }
    const trainers: YoactivStaffTrainer[] = [];
    const seen = new Set<string>();
    for (const row of rows ?? []) {
      const id = String(row.ID ?? "").trim();
      const name = String(row.Staff ?? "").trim();
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      trainers.push({
        id,
        name,
        mobile: typeof row.Mobile === "string" ? row.Mobile.trim() : "",
      });
    }
    trainers.sort((a, b) => a.name.localeCompare(b.name));
    staffTrainersCache.set(branchId, {
      at: Date.now(),
      ttlMs: TRAINERS_SUCCESS_TTL_MS,
      value: trainers,
    });
    return trainers;
  } catch (err) {
    logger.warn({ err, branchId }, "yoactiv branch trainer roster fetch failed");
    if (options.strict) throw err;
    const stale = cached?.value ?? [];
    staffTrainersCache.set(branchId, {
      at: Date.now(),
      ttlMs: TRAINERS_FAILURE_TTL_MS,
      value: stale,
    });
    return stale;
  }
}

// ─── Branch full-staff directory (admin) ────────────────────────────────────

export type YoactivStaffMember = YoactivStaffTrainer & {
  /**
   * "trainer" = appears in YoActiv's PT roster; "staff" = everyone else on
   * the branch staff list (MCs, sales, front desk …). YoActiv does not
   * expose finer designations, so two buckets is all we can distinguish.
   */
  role: "trainer" | "staff";
};

type GetAllStaffResponse = { Data?: { SaleStaffs?: StaffRow[] } };

const branchStaffCache = new Map<
  number,
  { at: number; ttlMs: number; value: YoactivStaffMember[] }
>();

/**
 * FULL staff roster for a single branch (trainers + everyone else),
 * including mobile numbers — admin-facing only. `GetStaff` with `PT: 1`
 * returns the PT roster; without it, the wider `SaleStaffs` list. People on
 * the PT roster are tagged "trainer", the rest "staff".
 */
export async function fetchYoactivBranchStaff(
  branchId: number,
): Promise<YoactivStaffMember[]> {
  const target = await resolveBranchTarget(branchId);
  if (!target) return [];
  const cached = branchStaffCache.get(branchId);
  if (cached && Date.now() - cached.at < cached.ttlMs) return cached.value;
  try {
    const [ptRes, allRes] = await withDeadline(
      Promise.all([
        yoactivPost<GetStaffResponse>(
          "/Billing/GetStaff",
          target.apiKey,
          target.branchId,
          { PT: 1 },
        ),
        yoactivPost<GetAllStaffResponse>(
          "/Billing/GetStaff",
          target.apiKey,
          target.branchId,
          {},
        ),
      ]),
      TRAINERS_BUDGET_MS,
    );
    const trainerIds = new Set(
      (ptRes.Data?.PTStaffs ?? [])
        .map((r) => String(r.ID ?? "").trim())
        .filter(Boolean),
    );
    const seen = new Set<string>();
    const staff: YoactivStaffMember[] = [];
    // The SaleStaffs list is the superset; anyone only on the PT list (edge
    // case) is appended afterwards.
    const rows = [
      ...(allRes.Data?.SaleStaffs ?? []),
      ...(ptRes.Data?.PTStaffs ?? []),
    ];
    for (const row of rows) {
      const id = String(row.ID ?? "").trim();
      const name = String(row.Staff ?? "").trim();
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      staff.push({
        id,
        name,
        mobile: typeof row.Mobile === "string" ? row.Mobile.trim() : "",
        role: trainerIds.has(id) ? "trainer" : "staff",
      });
    }
    staff.sort((a, b) => a.name.localeCompare(b.name));
    branchStaffCache.set(branchId, {
      at: Date.now(),
      ttlMs: TRAINERS_SUCCESS_TTL_MS,
      value: staff,
    });
    return staff;
  } catch (err) {
    logger.warn({ err, branchId }, "yoactiv branch full staff fetch failed");
    const stale = cached?.value ?? [];
    branchStaffCache.set(branchId, {
      at: Date.now(),
      ttlMs: TRAINERS_FAILURE_TTL_MS,
      value: stale,
    });
    return stale;
  }
}

// ─── Branch member directory (admin) ────────────────────────────────────────

export type YoactivMemberRow = {
  memberId: number;
  name: string;
  mobile: string;
  email: string;
  status: string; // "Active" | "Inactive" (as reported by YoActiv)
  /** Real member photo hosted by YoActiv, or null (placeholder filtered out). */
  photoUrl: string | null;
};

type UserListRow = {
  MemberId?: number;
  Name?: string;
  Mail?: string;
  Mobile?: string;
  Member_Status?: string;
  Image?: string;
};

const MEMBER_LIST_SUCCESS_TTL_MS = 5 * 60 * 1000;
const MEMBER_LIST_FAILURE_TTL_MS = 60 * 1000;
const MEMBER_LIST_BUDGET_MS = 20_000;
const MEMBER_LIST_MAX_PAGES = 200;

const memberListCache = new Map<
  number,
  { at: number; ttlMs: number; value: YoactivMemberRow[] }
>();
function normalizeEmail(raw: string | null | undefined): string | null {
  const email = (raw ?? "").trim().toLowerCase();
  if (
    email.length < 3 ||
    email.length > 254 ||
    !email.includes("@") ||
    email.endsWith("@gymco.local")
  ) {
    return null;
  }
  return email;
}

/**
 * Link a verified sign-in email to YoActiv when the local app profile has no
 * usable mobile yet. Exact, unique matches only: duplicated emails fail closed.
 */
export async function fetchYoactivMemberByVerifiedEmail(
  rawEmail: string | null | undefined,
): Promise<YoactivMemberProfile | null> {
  const email = normalizeEmail(rawEmail);
  if (!email) return null;

  const configs = await yoactivKeyConfigs();
  const branchIds = [
    ...new Set(
      configs
        .map((config) =>
          config.branchIds.find(
            (branchId) => yoactivMembershipBranchId(branchId) === branchId,
          ),
        )
        .filter((branchId): branchId is number => !!branchId),
    ),
  ];
  if (branchIds.length === 0) return null;

  const key = memberLookupContextKey("email", email, configs);
  return shareMemberLookup(emailLookupsInFlight, key, async () => {
    try {
      const directories = await Promise.all(
        branchIds.map((branchId) => fetchYoactivMemberList(branchId)),
      );
      const matches = directories
        .flat()
        .filter((member) => normalizeEmail(member.email) === email);
      const byMobile = new Map<string, YoactivMemberRow>();
      for (const match of matches) {
        const mobile = normalizeMobile(match.mobile);
        if (mobile) byMobile.set(mobile, match);
      }
      // Exact, unique matches only: duplicated emails fail closed. Keep this
      // check immediately before the mobile lookup so the verified-email
      // fallback cannot accidentally select an arbitrary member.
      if (byMobile.size !== 1) return null;
      const [match] = byMobile.values();
      return await fetchYoactivMemberByMobile(match!.mobile);
    } catch (err) {
      logger.warn({ err }, "yoactiv verified-email lookup failed");
      return null;
    }
  });
}

/**
 * Full member directory for a branch via paginated `Users/GetUserList`.
 * Pages are fetched until a page adds no new member ids (the API keeps
 * returning the last page for out-of-range page numbers). Cached per branch.
 */
export async function fetchYoactivMemberList(
  branchId: number,
  options: { forceRefresh?: boolean; throwOnError?: boolean } = {},
): Promise<YoactivMemberRow[]> {
  const target = await resolveBranchTarget(branchId);
  if (!target) {
    if (options.throwOnError) {
      throw new Error("YoActiv is not configured for this branch");
    }
    return [];
  }
  const cached = memberListCache.get(branchId);
  if (
    !options.forceRefresh &&
    cached &&
    Date.now() - cached.at < cached.ttlMs
  ) {
    return cached.value;
  }
  try {
    const value = await withDeadline(
      fetchMemberListAllPages(target),
      MEMBER_LIST_BUDGET_MS,
    );
    memberListCache.set(branchId, {
      at: Date.now(),
      ttlMs: MEMBER_LIST_SUCCESS_TTL_MS,
      value,
    });
    return value;
  } catch (err) {
    logger.warn({ err, branchId }, "yoactiv member list fetch failed");
    if (options.throwOnError) throw err;
    const stale = cached?.value ?? [];
    memberListCache.set(branchId, {
      at: Date.now(),
      ttlMs: MEMBER_LIST_FAILURE_TTL_MS,
      value: stale,
    });
    return stale;
  }
}

/**
 * Fetch one member's plan history from exactly one branch. The member directory
 * uses this during an explicit refresh so local branch records never inherit
 * another branch's plan history from the cross-branch mobile lookup.
 */
export async function fetchYoactivBranchMemberDetail(
  branchId: number,
  rawMobile: string,
): Promise<YoactivMemberProfile | null> {
  const mobile = normalizeMobile(rawMobile);
  if (!mobile) return null;
  const target = await resolveBranchTarget(branchId);
  if (!target) throw new Error("YoActiv is not configured for this branch");
  const data = await yoactivPost<FetchResult>(
    "/Users/Fetch",
    target.apiKey,
    target.branchId,
    { Mobile_No: mobile },
  );
  if (data.Error || !data.MemberId || !Array.isArray(data.Results)) {
    throw new Error("YoActiv did not return a complete member record");
  }
  const memberships: YoactivMembership[] = data.Results.map((row) => ({
    branchId,
    branchName: row.Studio_Name ?? "",
    serviceName: row.Service_Name ?? "",
    planName: row.Service_Variation_Name || row.Service_Name || "Membership",
    status: toStatus(row.Status),
    startDate: toIsoDate(row.Start_Date),
    expiryDate: toIsoDate(row.Expiry_date),
    sessionsTotal: toCount(row.Total_Sessions),
    sessionsUsed: toCount(row.Used_Sessions),
    billId: row.Bill_ID ?? "",
    invoiceDate: toIsoDate(row.upgradeDetails?.invoice_date),
    amountInr:
      typeof row.upgradeDetails?.total_due === "number"
        ? row.upgradeDetails.total_due
        : null,
    discountInr:
      typeof row.upgradeDetails?.discount_value === "number"
        ? row.upgradeDetails.discount_value
        : null,
  }));
  return {
    memberId: data.MemberId,
    name: String(data.Name ?? "").trim(),
    mobile,
    photoUrl: normalizeYoactivImage(data.Image),
    branchCount: 1,
    memberships,
    branchIds: [branchId],
    memberIdsByBranch: { [String(branchId)]: data.MemberId },
  };
}

async function fetchMemberListAllPages(target: {
  apiKey: string;
  branchId: number;
}): Promise<YoactivMemberRow[]> {
  const byId = new Map<number, YoactivMemberRow>();
  for (let page = 1; page <= MEMBER_LIST_MAX_PAGES; page++) {
    const res = await yoactivPost<{ Results?: UserListRow[] }>(
      "/Users/GetUserList",
      target.apiKey,
      target.branchId,
      { Page_No: String(page) },
    );
    const rows = res.Results ?? [];
    if (rows.length === 0) break;
    let added = 0;
    for (const row of rows) {
      const memberId = Number(row.MemberId ?? 0);
      if (!memberId || byId.has(memberId)) continue;
      added += 1;
      byId.set(memberId, {
        memberId,
        name: String(row.Name ?? "").trim(),
        mobile: String(row.Mobile ?? "").trim(),
        email: String(row.Mail ?? "").trim(),
        status: String(row.Member_Status ?? "").trim() || "Unknown",
        photoUrl: normalizeYoactivImage(row.Image),
      });
    }
    if (added === 0) break;
  }
  const members = [...byId.values()];
  members.sort((a, b) => a.name.localeCompare(b.name));
  return members;
}

// ─── PT packages, member creation & hosted payment ──────────────────────────

export type YoactivPackage = {
  id: number; // serviceVariationid — the id APIPayment books against
  serviceName: string;
  name: string;
  amountInr: number;
  sessions: number | null;
  duration: string;
  pt: boolean;
};

type ServiceRow = { serviceId?: number; serviceName?: string };
type VariationRow = {
  ServiceName?: string;
  ServiceVariation?: string;
  duration?: string;
  amount?: number;
  serviceVariationid?: number;
  Session?: string;
  PT?: number;
};

const PACKAGES_SUCCESS_TTL_MS = 10 * 60 * 1000;
const PACKAGES_FAILURE_TTL_MS = 60 * 1000;
const PACKAGES_BUDGET_MS = 12_000;

const packagesCache = new Map<
  string,
  { at: number; ttlMs: number; value: YoactivPackage[] }
>();

/** Pick the key config + concrete branch to use for a gym's mapped branch. */
export async function resolveBranchTarget(
  branchId: number | null | undefined,
): Promise<{ apiKey: string; branchId: number } | null> {
  const configs = await yoactivKeyConfigs();
  if (configs.length === 0) return null;
  // Strict mapping: an unmapped or mis-mapped gym must NOT silently use some
  // other branch — money would land in the wrong branch's account. Callers
  // treat null as "paid flow unavailable" and fall back to enquiry capture.
  if (!branchId) return null;
  const match = configs.find((c) => c.branchIds.includes(branchId));
  if (!match) return null;
  return { apiKey: match.apiKey, branchId };
}

/**
 * Purchasable session packages for a branch: every paid service variation,
 * PT-flagged ones first. Cached per branch.
 */
export async function fetchYoactivPackages(
  branchId: number | null | undefined,
): Promise<YoactivPackage[]> {
  const target = await resolveBranchTarget(branchId);
  if (!target) return [];
  const cacheKey = `b:${target.branchId}`;
  const cached = packagesCache.get(cacheKey);
  if (cached && Date.now() - cached.at < cached.ttlMs) return cached.value;
  try {
    const value = await withDeadline(fetchPackagesForBranch(target), PACKAGES_BUDGET_MS);
    packagesCache.set(cacheKey, { at: Date.now(), ttlMs: PACKAGES_SUCCESS_TTL_MS, value });
    return value;
  } catch (err) {
    logger.warn({ err }, "yoactiv packages fetch failed");
    const stale = cached?.value ?? [];
    packagesCache.set(cacheKey, { at: Date.now(), ttlMs: PACKAGES_FAILURE_TTL_MS, value: stale });
    return stale;
  }
}

async function fetchPackagesForBranch(target: {
  apiKey: string;
  branchId: number;
}): Promise<YoactivPackage[]> {
  const services = await yoactivPost<{ Data?: { Services?: ServiceRow[] } }>(
    "/Billing/GetServices",
    target.apiKey,
    target.branchId,
    {},
  );
  const rows = (services.Data?.Services ?? []).filter(
    (s) => typeof s.serviceId === "number",
  );
  const variationLists = await Promise.allSettled(
    rows.map((s) =>
      yoactivPost<{ Data?: { ServiceVariations?: VariationRow[] } }>(
        "/Billing/GetServiceVariations",
        target.apiKey,
        target.branchId,
        { ServiceId: s.serviceId },
      ),
    ),
  );
  const packages: YoactivPackage[] = [];
  for (const settled of variationLists) {
    if (settled.status !== "fulfilled") continue;
    for (const v of settled.value.Data?.ServiceVariations ?? []) {
      if (typeof v.serviceVariationid !== "number") continue;
      const amount = typeof v.amount === "number" ? v.amount : 0;
      if (amount <= 0) continue; // free/test variations aren't sellable
      const sessions = Number.parseInt(v.Session ?? "", 10);
      packages.push({
        id: v.serviceVariationid,
        serviceName: v.ServiceName ?? "",
        name: v.ServiceVariation ?? "",
        amountInr: amount,
        sessions: Number.isFinite(sessions) ? sessions : null,
        duration: v.duration ?? "",
        pt: v.PT === 1,
      });
    }
  }
  // PT-flagged packages first, then cheapest first inside each group.
  packages.sort((a, b) =>
    a.pt !== b.pt ? (a.pt ? -1 : 1) : a.amountInr - b.amountInr,
  );
  return packages;
}

/**
 * Find (or create) the YoActiv member id for a mobile number on a branch.
 * APIPayment needs a memberId; new customers are registered via AddMember.
 */
export async function ensureYoactivMemberId(
  target: { apiKey: string; branchId: number },
  mobile: string,
  name: string,
  email: string | null,
): Promise<number | null> {
  try {
    const res = await yoactivPost<{ MemberId?: number; Error?: string }>(
      "/Users/Fetch",
      target.apiKey,
      target.branchId,
      { Mobile_No: mobile },
    );
    if (typeof res.MemberId === "number" && res.MemberId > 0) return res.MemberId;
  } catch {
    // fall through to AddMember
  }
  // YoActiv rejects AddMember when the mail collides with ANY existing
  // member — including blank mail, which "already exists" for everyone who
  // registered without one. A per-mobile placeholder mail is always unique
  // (mobile is unique per member) and is never shown to anyone.
  const placeholderMail = `member${mobile}@iconicfitnessindia.com`;
  const attemptMails =
    email && email.trim()
      ? [email.trim(), placeholderMail]
      : [placeholderMail];
  try {
    for (const mail of attemptMails) {
      const created = await yoactivPost<{
        Data?: { Member_Id?: number };
        Error?: string | null;
      }>("/Billing/AddMember", target.apiKey, target.branchId, {
        Name: name,
        Mail: mail,
        Ccode: "+91",
        Mobile: mobile,
      });
      const id = created.Data?.Member_Id;
      if (typeof id === "number" && id > 0) return id;
      // "already exists" without an id: either the mobile is genuinely
      // registered (re-fetch will find it) or the MAIL collided with another
      // member — retry with the guaranteed-unique placeholder mail.
      const refetch = await yoactivPost<{ MemberId?: number }>(
        "/Users/Fetch",
        target.apiKey,
        target.branchId,
        { Mobile_No: mobile },
      );
      if (typeof refetch.MemberId === "number" && refetch.MemberId > 0) {
        return refetch.MemberId;
      }
    }
    logger.warn({ branchId: target.branchId }, "yoactiv AddMember exhausted");
    return null;
  } catch (err) {
    logger.warn({ err }, "yoactiv member ensure failed");
    return null;
  }
}

/** Format a Date as YoActiv's DD-MM-YYYY in IST. */
export function toYoactivDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) throw new Error(`invalid ISO date: ${isoDate}`);
  return `${m[3]}-${m[2]}-${m[1]}`;
}

/**
 * Create a hosted Razorpay payment link for a service booking via YoActiv's
 * Billing/APIPayment. The link is valid for ~5 minutes.
 */
export async function createYoactivPaymentUrl(args: {
  target: { apiKey: string; branchId: number };
  memberId: number;
  variationId: number;
  amountInr: number;
  startDateIso: string;
  successUrl: string;
  failedUrl: string;
}): Promise<string | null> {
  const serviceDetail = {
    Fee: args.amountInr,
    ServiceVariationID: args.variationId,
    TotAmt: args.amountInr,
    discount: 0,
    disctype: 0,
    Qty: 1,
    StartDate: toYoactivDate(args.startDateIso),
  };
  const basePayload = {
    memberId: String(args.memberId),
    Busid: String(args.target.branchId),
    Booktype: 0,
    Amount: args.amountInr,
    SuccessURL: args.successUrl,
    FailedURL: args.failedUrl,
  };

  try {
    let res: { PaymentURL?: string; Error?: string };
    try {
      res = await yoactivPost<{ PaymentURL?: string; Error?: string }>(
        "/Billing/APIPayment",
        args.target.apiKey,
        args.target.branchId,
        { ...basePayload, ServiceDetails: [serviceDetail] },
      );
    } catch (err) {
      // Some YoActiv branches run a legacy APIPayment model that rejects even
      // a one-element array with "Only one service item can be booked". Retry
      // that exact compatibility failure with the singular object shape.
      if (
        !(err instanceof Error) ||
        !err.message.includes("Only one service item can be booked at a time")
      ) {
        throw err;
      }
      res = await yoactivPost<{ PaymentURL?: string; Error?: string }>(
        "/Billing/APIPayment",
        args.target.apiKey,
        args.target.branchId,
        { ...basePayload, ServiceDetails: serviceDetail },
      );
    }
    return typeof res.PaymentURL === "string" && res.PaymentURL.length > 0
      ? res.PaymentURL
      : null;
  } catch (err) {
    logger.warn({ err }, "yoactiv APIPayment failed");
    return null;
  }
}
