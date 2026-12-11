/**
 * Read-only development CRM audit. Never imports, updates, or switches sources.
 * Run: pnpm --filter @workspace/api-server exec tsx scripts/audit-member-source.ts [--live]
 * Output contains aggregate counts only; identities and provider responses stay in memory.
 */
import pg from "pg";
import {
  fetchYoactivBranchMemberDetail,
  normalizeMobile,
  resolveBranchTarget,
  yoactivKeyConfigs,
  yoactivPost,
} from "../src/lib/yoactiv";

type Plan = Record<string, unknown>;
type Member = {
  branch_id: number; member_id: string; normalized_mobile: string;
  name: string; email: string; memberships: Plan[]; last_refreshed_at: Date | null;
};
type Branch = {
  gymId: number | null; name: string; branchId: number;
  kind: "membership" | "pt" | "unmapped";
};
type SourceMember = { MemberId?: unknown; Mobile?: unknown; Name?: unknown };

const live = process.argv.includes("--live");
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  options: "-c default_transaction_read_only=on -c statement_timeout=30000",
  max: 1,
});
let requests = 0;
const requestLimit = 240;
let providerLimited = false;
const pause = () => new Promise(resolve => setTimeout(resolve, 150));

function sourceFailure(message: unknown) {
  if (/limit|too many|429/i.test(String(message))) providerLimited = true;
  return new Error("Unverifiable provider response");
}

async function readSource<T>(path: string, branchId: number, body: Record<string, unknown>): Promise<T> {
  if (providerLimited || requests >= requestLimit) throw new Error("Audit request budget exhausted");
  const target = await resolveBranchTarget(branchId);
  if (!target) throw new Error("Branch credentials unavailable");
  requests++;
  await pause();
  try {
    const result = await yoactivPost<T & { Error?: unknown; MSG?: unknown }>(
      path, target.apiKey, target.branchId, body,
    );
    if (result.Error || /limit|invalid|not found/i.test(String(result.MSG ?? ""))) {
      throw sourceFailure(result.Error ?? result.MSG);
    }
    return result;
  } catch (error) {
    sourceFailure(error instanceof Error ? error.message : "");
    throw new Error("Provider read failed");
  }
}

function planKey(plan: Plan) {
  return JSON.stringify([
    plan.branchId, plan.billId ?? "", plan.serviceName ?? "", plan.planName ?? "",
    plan.status, plan.startDate ?? null, plan.expiryDate ?? null,
    plan.sessionsTotal ?? null, plan.sessionsUsed ?? null,
    plan.invoiceDate ?? null, plan.amountInr ?? null, plan.discountInr ?? null,
  ]);
}

async function upstreamAudit(branch: Branch, local: Member[], savedTrainerIds: Set<string>) {
  const roster = new Map<number, SourceMember>();
  let rosterComplete = false;
  let rosterError = false;
  try {
    // Hard bound: a repeated last page or empty page terminates pagination.
    // Hitting the bound is incomplete, never a successful empty-directory result.
    for (let page = 1; page <= 5; page++) {
      const result = await readSource<{ Results?: SourceMember[] }>(
        "/Users/GetUserList", branch.branchId, { Page_No: String(page) },
      );
      if (!Array.isArray(result.Results)) throw new Error("Invalid directory");
      let added = 0;
      for (const member of result.Results) {
        const id = Number(member.MemberId);
        if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Invalid source identity");
        if (!roster.has(id)) { roster.set(id, member); added++; }
      }
      if (added === 0) { rosterComplete = true; break; }
    }
  } catch { rosterError = true; }
  const localById = new Map(local.map(member => [Number(member.member_id), member]));
  const missingLocal = [...roster.keys()].filter(id => !localById.has(id)).length;
  const localOnly = [...localById.keys()].filter(id => !roster.has(id)).length;
  let mobileDifferences = 0;
  for (const [id, member] of roster) {
    const saved = localById.get(id);
    if (saved && normalizeMobile(String(member.Mobile ?? "")) !== normalizeMobile(saved.normalized_mobile)) {
      mobileDifferences++;
    }
  }
  let trainerResult: Record<string, unknown>;
  try {
    const result = await readSource<{ Data?: { PTStaffs?: { ID?: unknown }[] } }>(
      "/Billing/GetStaff", branch.branchId, { PT: 1 },
    );
    if (!Array.isArray(result.Data?.PTStaffs)) throw new Error("Invalid trainer response");
    const ids = new Set(result.Data.PTStaffs.map(row => String(row.ID ?? "").trim()));
    if (ids.has("")) throw new Error("Invalid trainer identity");
    trainerResult = {
      status: "measured", upstream: ids.size, saved: savedTrainerIds.size,
      missingLocal: [...ids].filter(id => !savedTrainerIds.has(id)).length,
      localOnly: [...savedTrainerIds].filter(id => !ids.has(id)).length,
      note: "ID comparison only; names, assignments and historical roster are not proven",
    };
  } catch { trainerResult = { status: "unverified", saved: savedTrainerIds.size }; }
  let sample: Record<string, unknown> = { status: "unverified", sampledMembers: 0 };
  const candidate = [...roster.entries()].sort(([a], [b]) => a - b).find(([id, row]) => {
    const saved = localById.get(id);
    return saved && normalizeMobile(String(row.Mobile ?? "")) === normalizeMobile(saved.normalized_mobile)
      && normalizeMobile(saved.normalized_mobile);
  });
  if (candidate && !providerLimited && requests < requestLimit) {
    const [id, row] = candidate;
    try {
      // Exactly one real detail lookup per source; sampling never proves whole-branch history parity.
      requests++;
      await pause();
      const detail = await fetchYoactivBranchMemberDetail(branch.branchId, String(row.Mobile));
      if (!detail || detail.memberId !== id) throw new Error("Identity mismatch");
      const saved = localById.get(id)!;
      const oldTerms = saved.memberships.map(planKey).sort();
      const sourceTerms = detail.memberships.map(plan => planKey(plan as unknown as Plan)).sort();
      sample = {
        status: "sampled", sampledMembers: 1,
        savedTerms: oldTerms.length, upstreamTerms: sourceTerms.length,
        exactTermsMatch: JSON.stringify(oldTerms) === JSON.stringify(sourceTerms),
      };
    } catch { sample = { status: "unverified", sampledMembers: 0 }; }
  }
  return {
    roster: {
      status: rosterComplete && !rosterError ? "measured" : "unverified",
      upstreamObserved: roster.size,
      upstreamOnlyObserved: missingLocal,
      localOnly: rosterComplete && !rosterError ? localOnly : null,
      mobileDifferencesObserved: mobileDifferences,
    },
    planSample: sample, trainers: trainerResult,
    historyParity: "unverified", cutoverAllowed: false,
  };
}

async function main() {
  const gyms = await pool.query<{
    id: number; name: string; yoactiv_branch_id: number | null; yoactiv_pt_branch_id: number | null;
  }>("SELECT id,name,yoactiv_branch_id,yoactiv_pt_branch_id FROM gyms ORDER BY id");
  const directory = await pool.query<Member>(
    `SELECT branch_id,member_id,normalized_mobile,name,email,memberships,last_refreshed_at
     FROM branch_member_directory ORDER BY branch_id,member_id`,
  );
  const trainers = await pool.query<{ gym_id: number; source_branch_id: number; yoactiv_trainer_id: string }>(
    "SELECT gym_id,source_branch_id,yoactiv_trainer_id FROM yoactiv_trainer_directory WHERE is_current",
  );
  const branches: Branch[] = gyms.rows.flatMap(gym => [
    ...(gym.yoactiv_branch_id ? [{ gymId: gym.id, name: gym.name, branchId: gym.yoactiv_branch_id, kind: "membership" as const }] : []),
    ...(gym.yoactiv_pt_branch_id ? [{ gymId: gym.id, name: gym.name, branchId: gym.yoactiv_pt_branch_id, kind: "pt" as const }] : []),
  ]);
  const configs = live ? await yoactivKeyConfigs() : [];
  const allIds = new Set([
    ...directory.rows.map(row => row.branch_id), ...configs.flatMap(config => config.branchIds),
  ]);
  for (const id of allIds) {
    if (!branches.some(branch => branch.branchId === id)) {
      branches.push({ gymId: null, name: "Unmapped source", branchId: id, kind: "unmapped" });
    }
  }
  const output: Record<string, unknown>[] = [];
  for (const branch of branches) {
    const local = directory.rows.filter(row => row.branch_id === branch.branchId);
    const mobiles = new Map<string, Member[]>();
    for (const member of local) {
      if (member.normalized_mobile.length !== 10) continue;
      const group = mobiles.get(member.normalized_mobile) ?? [];
      group.push(member);
      mobiles.set(member.normalized_mobile, group);
    }
    const duplicateGroups = [...mobiles.values()].filter(group => group.length > 1);
    const savedTrainers = new Set(trainers.rows.filter(row =>
      row.gym_id === branch.gymId && row.source_branch_id === branch.branchId,
    ).map(row => row.yoactiv_trainer_id));
    const record = {
      ...branch, localMembers: local.length,
      membersWithTerms: local.filter(member => member.memberships.length > 0).length,
      localTerms: local.reduce((sum, member) => sum + member.memberships.length, 0),
      neverRefreshed: local.filter(member => !member.last_refreshed_at).length,
      invalidMobiles: local.filter(member => member.normalized_mobile.length !== 10).length,
      duplicateMobileGroups: duplicateGroups.length,
      conflictingMobileGroups: duplicateGroups.filter(group =>
        new Set(group.map(member => member.name.trim().toLowerCase())).size > 1 ||
        new Set(group.map(member => member.email.trim().toLowerCase()).filter(Boolean)).size > 1,
      ).length,
      ...(live ? await upstreamAudit(branch, local, savedTrainers) : { cutoverAllowed: false }),
    };
    output.push(record);
    process.stdout.write(JSON.stringify({ event: "branch", ...record }) + "\n");
  }
  process.stdout.write(JSON.stringify({
    event: "summary", auditedAt: new Date().toISOString(),
    database: "development only", liveReadsRequested: live,
    branches: output.length, directSourceRequests: requests, providerLimited,
    productionVerified: false, cutoverAllowed: false,
    note: "Request count excludes client credential validation. No identities or raw responses were exported.",
  }) + "\n");
}

main().catch(() => {
  process.stderr.write("Read-only audit failed; no database changes were requested.\n");
  process.exitCode = 1;
}).finally(() => pool.end());
