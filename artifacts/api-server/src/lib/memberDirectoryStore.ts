import { pool } from "@workspace/db";
import type { PoolClient } from "pg";
import type { YoactivMemberProfile, YoactivMemberRow, YoactivMembership } from "./yoactiv";
import {
  mergeMemberDirectoryMemberships,
  type MembershipDirectoryImportRow,
} from "./memberDirectoryPolicy";

export type StoredMember = YoactivMemberRow & {
  branchId: number;
  memberships: YoactivMembership[];
  updatedAt: string;
  lastRefreshedAt: string | null;
};

export type MemberDirectoryImportRow = {
  branchId: number;
  memberId: number;
  name?: string;
  mobile?: string;
  email?: string;
  status?: string;
  photoUrl?: string;
};

export class InvalidMemberDirectoryImport extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidMemberDirectoryImport";
  }
}

export type MemberDirectorySnapshotResult = {
  savedBranchIds: number[];
  skippedUnmappedBranchIds: number[];
  skippedUnkeyedMemberships: number;
  conflicts: Array<{
    branchId: number;
    reason: "branch_identity_ambiguous" | "member_identity_conflict" | "duplicate_bill_id";
  }>;
};

export class MemberDirectorySnapshotConflict extends Error {
  constructor() {
    super("The gym member record could not be matched safely. Contact your branch.");
    this.name = "MemberDirectorySnapshotConflict";
  }
}

type MemberSnapshotPool = {
  connect: () => Promise<Pick<PoolClient, "query" | "release">>;
};

export function mergeVerifiedMemberTerms(
  current: YoactivMembership[],
  incoming: YoactivMembership[],
  branchId: number,
): { memberships: YoactivMembership[]; skippedUnkeyed: number; conflict: boolean } {
  const memberships = [...current];
  const indexesByBillId = new Map<string, number>();
  for (const [index, row] of memberships.entries()) {
    const billId = String(row.billId ?? "").trim();
    if (!billId) continue;
    if (indexesByBillId.has(billId)) {
      return { memberships: current, skippedUnkeyed: 0, conflict: true };
    }
    indexesByBillId.set(billId, index);
  }

  let skippedUnkeyed = 0;
  for (const term of incoming) {
    if (term.branchId !== branchId) {
      return { memberships: current, skippedUnkeyed, conflict: true };
    }
    const billId = String(term.billId ?? "").trim();
    if (!billId) {
      skippedUnkeyed++;
      continue;
    }
    const existingIndex = indexesByBillId.get(billId);
    if (existingIndex === undefined) {
      indexesByBillId.set(billId, memberships.length);
      memberships.push({ ...term, billId, branchId });
    } else {
      memberships[existingIndex] = { ...term, billId, branchId };
    }
  }
  return { memberships, skippedUnkeyed, conflict: false };
}

type DatabaseMember = {
  branch_id: number;
  member_id: number;
  name: string;
  mobile: string;
  email: string;
  status: string;
  photo_url: string | null;
  memberships: YoactivMembership[] | string;
  updated_at: Date | string;
  last_refreshed_at: Date | string | null;
};

function digits(value: string | null | undefined): string {
  return String(value ?? "").replace(/\D/g, "").slice(-10);
}

function membershipsFor(row: DatabaseMember): YoactivMembership[] {
  const value =
    typeof row.memberships === "string"
      ? JSON.parse(row.memberships)
      : row.memberships;
  return Array.isArray(value) ? value : [];
}

function toStoredMember(row: DatabaseMember): StoredMember {
  return {
    branchId: row.branch_id,
    memberId: Number(row.member_id),
    name: row.name,
    mobile: row.mobile,
    email: row.email,
    status: row.status,
    photoUrl: row.photo_url,
    memberships: membershipsFor(row),
    updatedAt: new Date(row.updated_at).toISOString(),
    lastRefreshedAt: row.last_refreshed_at
      ? new Date(row.last_refreshed_at).toISOString()
      : null,
  };
}

const memberColumns = `
  branch_id, member_id, name, mobile, email, status, photo_url,
  memberships, updated_at, last_refreshed_at
`;

export async function listBranchMembers(branchId: number): Promise<StoredMember[]> {
  const result = await pool.query<DatabaseMember>(
    `SELECT ${memberColumns}
     FROM branch_member_directory
     WHERE branch_id = $1
     ORDER BY lower(name), member_id`,
    [branchId],
  );
  return result.rows.map(toStoredMember);
}

export async function getBranchMemberDetails(input: {
  mobile?: string;
  branchId?: number;
  branchIds?: readonly number[];
  memberId?: number;
}): Promise<{
  memberId: number | null;
  name: string;
  memberships: YoactivMembership[];
}> {
  const conditions: string[] = [];
  const values: unknown[] = [];
  const branchIds = input.branchIds
    ? [...new Set(input.branchIds.filter((id) => Number.isSafeInteger(id) && id > 0))]
    : [];
  if (branchIds.length > 0) {
    values.push(branchIds);
    conditions.push(`branch_id = ANY($${values.length}::int[])`);
  } else if (input.branchId !== undefined) {
    values.push(input.branchId);
    conditions.push(`branch_id = $${values.length}`);
  }
  if (input.mobile && branchIds.length > 0) {
    values.push(digits(input.mobile));
    conditions.push(`normalized_mobile = $${values.length}`);
  } else if (input.memberId !== undefined) {
    values.push(input.memberId);
    conditions.push(`member_id = $${values.length}`);
  } else if (input.mobile) {
    values.push(digits(input.mobile));
    conditions.push(`normalized_mobile = $${values.length}`);
  }
  if (conditions.length === 0) {
    return { memberId: null, name: "", memberships: [] };
  }
  const result = await pool.query<DatabaseMember>(
    `SELECT ${memberColumns} FROM branch_member_directory
     WHERE ${conditions.join(" AND ")}
     ORDER BY ${
       branchIds.length > 0
         ? `array_position($1::int[], branch_id), branch_id, member_id`
         : "branch_id, member_id"
     }`,
    values,
  );
  const rows = result.rows;
  if (rows.length === 0) return { memberId: null, name: "", memberships: [] };
  return {
    memberId: Number(rows[0]!.member_id),
    name: rows[0]!.name,
    memberships: rows.flatMap((row) => membershipsFor(row).map((membership) => ({
      ...membership,
      branchId: membership.branchId || row.branch_id,
    }))),
  };
}

export async function exportBranchMembers(branchId: number): Promise<{
  members: Array<YoactivMemberRow & { branchId: number }>;
  memberships: Array<YoactivMembership & { memberId: number }>;
}> {
  const members = await listBranchMembers(branchId);
  return {
    members: members.map(({ branchId: sourceBranchId, memberId, name, mobile, email, status, photoUrl }) => ({
      branchId: sourceBranchId,
      memberId,
      name,
      mobile,
      email,
      status,
      photoUrl,
    })),
    memberships: members.flatMap((member) =>
      member.memberships.map((membership) => ({
        ...membership,
        memberId: member.memberId,
      })),
    ),
  };
}

async function upsertMember(
  queryable: Pick<PoolClient, "query"> | typeof pool,
  branchId: number,
  member: {
    memberId: number;
    name?: string;
    mobile?: string;
    email?: string;
    status?: string;
    photoUrl?: string | null;
  },
  source: "yoactiv" | "excel",
  memberships: YoactivMembership[] | null,
): Promise<void> {
  const name = String(member.name ?? "").trim();
  const mobile = String(member.mobile ?? "").trim();
  const email = String(member.email ?? "").trim();
  const status = String(member.status ?? "").trim();
  const photoUrl = String(member.photoUrl ?? "").trim();
  await queryable.query(
    `INSERT INTO branch_member_directory
       (branch_id, member_id, name, mobile, normalized_mobile, email, status, photo_url,
        memberships, source, last_refreshed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, NULLIF($8, ''),
             COALESCE($9::jsonb, '[]'::jsonb), $10,
              CASE WHEN $10 = 'yoactiv' AND $11::boolean THEN now() ELSE NULL END)
     ON CONFLICT (branch_id, member_id) DO UPDATE SET
       name = CASE WHEN EXCLUDED.source = 'yoactiv' OR EXCLUDED.name <> '' THEN EXCLUDED.name ELSE branch_member_directory.name END,
       mobile = CASE WHEN EXCLUDED.source = 'yoactiv' OR EXCLUDED.mobile <> '' THEN EXCLUDED.mobile ELSE branch_member_directory.mobile END,
       normalized_mobile = CASE WHEN EXCLUDED.source = 'yoactiv' OR EXCLUDED.normalized_mobile <> '' THEN EXCLUDED.normalized_mobile ELSE branch_member_directory.normalized_mobile END,
       email = CASE WHEN EXCLUDED.source = 'yoactiv' OR EXCLUDED.email <> '' THEN EXCLUDED.email ELSE branch_member_directory.email END,
       status = CASE
         WHEN EXCLUDED.source = 'yoactiv' THEN EXCLUDED.status
         WHEN EXCLUDED.status <> '' AND EXCLUDED.status <> 'Unknown' THEN EXCLUDED.status
         ELSE branch_member_directory.status
       END,
       photo_url = CASE
         WHEN EXCLUDED.source = 'yoactiv' THEN EXCLUDED.photo_url
         ELSE COALESCE(EXCLUDED.photo_url, branch_member_directory.photo_url)
       END,
       memberships = CASE
         WHEN $11::boolean THEN EXCLUDED.memberships
         ELSE branch_member_directory.memberships
       END,
       source = EXCLUDED.source,
       last_refreshed_at = CASE
          WHEN EXCLUDED.source = 'yoactiv' AND $11::boolean THEN now()
         ELSE branch_member_directory.last_refreshed_at
       END,
       updated_at = now()`,
    [
      branchId,
      member.memberId,
      name,
      mobile,
      digits(mobile),
      email,
      status || "Unknown",
      photoUrl,
      memberships ? JSON.stringify(memberships) : null,
      source,
      memberships !== null,
    ],
  );
}

export async function refreshBranchMembers(
  branchId: number,
  members: YoactivMemberRow[],
  detailByMemberId: Map<number, YoactivMemberProfile>,
): Promise<{ memberCount: number; detailsRefreshed: number }> {
  let detailsRefreshed = 0;
  for (const row of members) {
    const detail = detailByMemberId.get(row.memberId);
    await upsertMember(
      pool,
      branchId,
      row,
      "yoactiv",
      detail
        ? detail.memberships.filter((membership) => membership.branchId === branchId)
        : null,
    );
    if (detail) detailsRefreshed += 1;
  }
  return { memberCount: members.length, detailsRefreshed };
}

/**
 * Persist a profile only after a signed-in member has explicitly verified the
 * gym-registered mobile. Branch/member IDs stay paired; no phone-only merge,
 * account creation, transaction creation, or record deletion occurs here.
 */
export async function persistVerifiedMemberSnapshot(
  profile: YoactivMemberProfile,
  database: MemberSnapshotPool = pool,
): Promise<MemberDirectorySnapshotResult> {
  const branchIds = [...new Set([
    ...(profile.branchIds ?? []),
    ...profile.memberships.map((term) => term.branchId),
  ])].filter((id) => Number.isSafeInteger(id) && id > 0).sort((a, b) => a - b);
  const result: MemberDirectorySnapshotResult = {
    savedBranchIds: [],
    skippedUnmappedBranchIds: [],
    skippedUnkeyedMemberships: 0,
    conflicts: [],
  };
  const mobile = digits(profile.mobile);
  if (!Number.isSafeInteger(profile.memberId) || profile.memberId <= 0 || mobile.length !== 10) {
    result.conflicts.push({ branchId: 0, reason: "member_identity_conflict" });
    return result;
  }
  if (profile.identityConflictBranchIds?.length) {
    result.conflicts.push(...profile.identityConflictBranchIds.map((branchId) => ({
      branchId,
      reason: "member_identity_conflict" as const,
    })));
    return result;
  }

  const client = await database.connect();
  try {
    await client.query("BEGIN");
    for (const branchId of branchIds) {
      const memberId =
        Number(profile.memberIdsByBranch?.[String(branchId)]) || profile.memberId;
      if (!Number.isSafeInteger(memberId) || memberId <= 0) {
        result.conflicts.push({ branchId, reason: "member_identity_conflict" });
        break;
      }
      const branchMappings = await client.query<{ id: number }>(
        `SELECT id FROM gyms
         WHERE yoactiv_branch_id = $1 OR yoactiv_pt_branch_id = $1
         LIMIT 2`,
        [branchId],
      );
      if (branchMappings.rows.length === 0) {
        result.skippedUnmappedBranchIds.push(branchId);
        continue;
      }
      if (branchMappings.rows.length !== 1) {
        result.conflicts.push({ branchId, reason: "branch_identity_ambiguous" });
        break;
      }

      // Lock both stable identity and mobile within this branch so concurrent
      // explicit syncs cannot create a duplicate or claim another member row.
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))",
        [`branch-id:${branchId}`, String(memberId)],
      );
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))",
        [`branch-mobile:${branchId}`, mobile],
      );

      const existingResult = await client.query<{
        member_id: number | string;
        name: string;
        mobile: string;
        normalized_mobile: string;
        photo_url: string | null;
        memberships: YoactivMembership[] | string;
      }>(
        `SELECT member_id,name,mobile,normalized_mobile,photo_url,memberships
         FROM branch_member_directory
         WHERE branch_id=$1 AND (member_id=$2 OR normalized_mobile=$3)
         FOR UPDATE`,
        [branchId, memberId, mobile],
      );
      if (existingResult.rows.length > 1) {
        result.conflicts.push({ branchId, reason: "member_identity_conflict" });
        break;
      }
      const existing = existingResult.rows[0];
      if (existing) {
        const savedMobile = digits(existing.normalized_mobile || existing.mobile);
        const savedName = existing.name.trim().replace(/\s+/g, " ").toLowerCase();
        const incomingName = profile.name.trim().replace(/\s+/g, " ").toLowerCase();
        if (
          Number(existing.member_id) !== memberId ||
          (savedMobile && savedMobile !== mobile) ||
          (savedName && incomingName && savedName !== incomingName)
        ) {
          result.conflicts.push({ branchId, reason: "member_identity_conflict" });
          break;
        }
      }

      const branchTerms = profile.memberships.filter((term) => term.branchId === branchId);
      const oldTermsValue = existing?.memberships ?? [];
      const oldTerms =
        typeof oldTermsValue === "string" ? JSON.parse(oldTermsValue) : oldTermsValue;
      if (!Array.isArray(oldTerms)) {
        result.conflicts.push({ branchId, reason: "member_identity_conflict" });
        break;
      }
      const merged = mergeVerifiedMemberTerms(oldTerms, branchTerms, branchId);
      if (merged.conflict) {
        result.conflicts.push({ branchId, reason: "duplicate_bill_id" });
        break;
      }
      result.skippedUnkeyedMemberships += merged.skippedUnkeyed;

      if (existing) {
        await client.query(
          `UPDATE branch_member_directory SET
             name=CASE WHEN trim(name)='' THEN $3 ELSE name END,
             mobile=CASE WHEN normalized_mobile='' THEN $4 ELSE mobile END,
             normalized_mobile=CASE WHEN normalized_mobile='' THEN $5 ELSE normalized_mobile END,
             photo_url=COALESCE(photo_url,NULLIF($6,'')),
             memberships=$7::jsonb,last_refreshed_at=now(),updated_at=now()
           WHERE branch_id=$1 AND member_id=$2`,
          [
            branchId, memberId, profile.name.trim(), mobile, mobile,
            profile.photoUrl ?? "", JSON.stringify(merged.memberships),
          ],
        );
      } else {
        await client.query(
          `INSERT INTO branch_member_directory
             (branch_id,member_id,name,mobile,normalized_mobile,email,status,photo_url,
              memberships,source,last_refreshed_at)
           VALUES ($1,$2,$3,$4,$5,'','Unknown',NULLIF($6,''),
              $7::jsonb,'yoactiv',now())`,
          [
            branchId, memberId, profile.name.trim(), mobile, mobile,
            profile.photoUrl ?? "", JSON.stringify(merged.memberships),
          ],
        );
      }
      result.savedBranchIds.push(branchId);
    }

    if (
      result.conflicts.length ||
      result.skippedUnmappedBranchIds.length > 0 ||
      result.skippedUnkeyedMemberships > 0
    ) {
      await client.query("ROLLBACK");
      result.savedBranchIds = [];
      return result;
    }
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function importBranchMemberWorkbook(input: {
  branchId: number;
  branchIds?: number[];
  members: MemberDirectoryImportRow[];
  memberships: MembershipDirectoryImportRow[];
}): Promise<{ importedMembers: number; importedMemberships: number }> {
  const allowedBranchIds = new Set(input.branchIds ?? [input.branchId]);
  const dedupedMembersById = new Map<string, MemberDirectoryImportRow>();
  for (const member of input.members) {
    if (!allowedBranchIds.has(member.branchId)) {
      throw new InvalidMemberDirectoryImport("Workbook contains a member from a branch outside this studio");
    }
    const key = `${member.branchId}:${member.memberId}`;
    const existing = dedupedMembersById.get(key);
    if (existing) {
      dedupedMembersById.set(key, {
        ...existing,
        name: existing.name?.trim() || member.name,
        mobile: existing.mobile?.trim() || member.mobile,
        email: existing.email?.trim() || member.email,
        status: existing.status?.trim() || member.status,
        photoUrl: existing.photoUrl?.trim() || member.photoUrl,
      });
    } else {
      dedupedMembersById.set(key, member);
    }
  }
  const dedupedMemberships: MembershipDirectoryImportRow[] = [];
  const seenMembershipKeys = new Set<string>();
  for (const membership of input.memberships) {
    if (!allowedBranchIds.has(membership.branchId)) {
      throw new InvalidMemberDirectoryImport("Workbook contains plan history from a branch outside this studio");
    }
    const billKey = membership.billId?.trim().toLowerCase();
    const dedupeKey = billKey
      ? `${membership.branchId}:${membership.memberId}:bill:${billKey}`
      : `${membership.branchId}:${membership.memberId}:plan:${(membership.planName ?? "").trim().toLowerCase()}:${membership.startDate ?? ""}:${membership.expiryDate ?? ""}:${membership.invoiceDate ?? ""}:${membership.amountInr ?? ""}`;
    if (seenMembershipKeys.has(dedupeKey)) continue;
    seenMembershipKeys.add(dedupeKey);
    dedupedMemberships.push(membership);
  }
  const uniqueMembers = Array.from(dedupedMembersById.values());
  const seen = new Set(dedupedMembersById.keys());

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const membersById = dedupedMembersById;
    const membershipsByMember = new Map<string, MembershipDirectoryImportRow[]>();
    for (const membership of dedupedMemberships) {
      const key = `${membership.branchId}:${membership.memberId}`;
      const rows = membershipsByMember.get(key) ?? [];
      rows.push(membership);
      membershipsByMember.set(key, rows);
    }
    const rowIds = new Set([...seen, ...membershipsByMember.keys()]);
    for (const key of rowIds) {
      const [branchIdText, memberIdText] = key.split(":");
      const branchId = Number(branchIdText);
      const memberId = Number(memberIdText);
      const member = membersById.get(key);
      if (member) {
        await client.query(
          `INSERT INTO branch_member_directory (branch_id, member_id)
           VALUES ($1, $2)
           ON CONFLICT (branch_id, member_id) DO NOTHING`,
          [branchId, memberId],
        );
      }
      const existing = await client.query<{ memberships: YoactivMembership[] }>(
        `SELECT memberships FROM branch_member_directory
         WHERE branch_id = $1 AND member_id = $2 FOR UPDATE`,
        [branchId, memberId],
      );
      if (!member && existing.rows.length === 0) {
        throw new InvalidMemberDirectoryImport(
          `Membership history references unknown member ID ${memberId}`,
        );
      }
      const current = existing.rows[0]?.memberships ?? [];
      const mergedMemberships = mergeMemberDirectoryMemberships(
        Array.isArray(current) ? current : [],
        membershipsByMember.get(key) ?? [],
        branchId,
      );
      await upsertMember(
        client,
        branchId,
        member ?? { memberId },
        "excel",
        mergedMemberships,
      );
    }
    await client.query("COMMIT");
    return {
      importedMembers: uniqueMembers.length,
      importedMemberships: dedupedMemberships.length,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export type ImportedPtSaleRow = {
  gymId: number;
  gymName: string;
  branchId: number;
  memberId: number;
  memberName: string;
  mobile: string;
  trainerName: string;
  packageName: string;
  serviceName: string;
  billId: string;
  amountInr: number;
  saleDate: string;
  at: string;
};

/**
 * Returns paid PT sales stored in branch_member_directory under each gym's
 * mapped yoactiv_pt_branch_id (for example, imported from YoActiv PT Excel),
 * deduplicated by branch + billId (or member + plan + date + amount).
 */
export async function listImportedPtSalesForGyms(
  gymIds: readonly number[],
): Promise<ImportedPtSaleRow[]> {
  const cleanIds = [...new Set(gymIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (!cleanIds.length) return [];

  const gymRows = await pool.query<{ id: number; name: string; ptBranchId: number }>(
    `SELECT id, name, yoactiv_pt_branch_id AS "ptBranchId"
       FROM gyms
      WHERE id = ANY($1::int[]) AND yoactiv_pt_branch_id IS NOT NULL`,
    [cleanIds],
  );
  if (!gymRows.rows.length) return [];

  const gymByPtBranch = new Map<number, { id: number; name: string }>();
  for (const g of gymRows.rows) {
    gymByPtBranch.set(g.ptBranchId, { id: g.id, name: g.name });
  }
  const ptBranchIds = [...gymByPtBranch.keys()];

  const dirRows = await pool.query<DatabaseMember>(
    `SELECT ${memberColumns}
       FROM branch_member_directory
      WHERE branch_id = ANY($1::int[])`,
    [ptBranchIds],
  );

  const seen = new Set<string>();
  const out: ImportedPtSaleRow[] = [];
  for (const row of dirRows.rows) {
    const gym = gymByPtBranch.get(row.branch_id);
    if (!gym) continue;
    const plans = membershipsFor(row);
    for (const plan of plans) {
      const amount = Number(plan.amountInr ?? 0);
      if (!Number.isFinite(amount) || amount <= 0) continue;
      const rawDate = (plan.invoiceDate || plan.startDate || "").trim().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) continue;
      const billKey = (plan.billId || "").trim().toLowerCase();
      const dedupeKey = billKey
        ? `${row.branch_id}:bill:${billKey}`
        : `${row.branch_id}:${row.member_id}:${(plan.planName || "").trim().toLowerCase()}:${rawDate}:${Math.round(amount)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push({
        gymId: gym.id,
        gymName: gym.name,
        branchId: row.branch_id,
        memberId: Number(row.member_id),
        memberName: row.name || "Member",
        mobile: row.mobile || "",
        trainerName: plan.serviceName || "",
        packageName: plan.planName || "Personal Training",
        serviceName: plan.serviceName || "PT Sales",
        billId: plan.billId || "",
        amountInr: Math.round(amount),
        saleDate: rawDate,
        at: `${rawDate}T12:00:00+05:30`,
      });
    }
  }
  return out;
}

/**
 * Returns paid membership sales stored in branch_member_directory under each gym's
 * mapped yoactiv_branch_id (for example, imported from YoActiv Excel),
 * deduplicated by branch + billId (or member + plan + date + amount).
 */
export async function listImportedMembershipSalesForGyms(
  gymIds: readonly number[],
): Promise<ImportedPtSaleRow[]> {
  const cleanIds = [...new Set(gymIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (!cleanIds.length) return [];

  const gymRows = await pool.query<{ id: number; name: string; branchId: number }>(
    `SELECT id, name, yoactiv_branch_id AS "branchId"
       FROM gyms
      WHERE id = ANY($1::int[]) AND yoactiv_branch_id IS NOT NULL`,
    [cleanIds],
  );
  if (!gymRows.rows.length) return [];

  const gymByBranch = new Map<number, { id: number; name: string }>();
  for (const g of gymRows.rows) {
    gymByBranch.set(g.branchId, { id: g.id, name: g.name });
  }
  const branchIds = [...gymByBranch.keys()];

  const dirRows = await pool.query<DatabaseMember>(
    `SELECT ${memberColumns}
       FROM branch_member_directory
      WHERE branch_id = ANY($1::int[])`,
    [branchIds],
  );

  const seen = new Set<string>();
  const out: ImportedPtSaleRow[] = [];
  for (const row of dirRows.rows) {
    const gym = gymByBranch.get(row.branch_id);
    if (!gym) continue;
    const plans = membershipsFor(row);
    for (const plan of plans) {
      const amount = Number(plan.amountInr ?? 0);
      if (!Number.isFinite(amount) || amount <= 0) continue;
      const rawDate = (plan.invoiceDate || plan.startDate || "").trim().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) continue;
      const billKey = (plan.billId || "").trim().toLowerCase();
      const dedupeKey = billKey
        ? `${row.branch_id}:bill:${billKey}`
        : `${row.branch_id}:${row.member_id}:${(plan.planName || "").trim().toLowerCase()}:${rawDate}:${Math.round(amount)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push({
        gymId: gym.id,
        gymName: gym.name,
        branchId: row.branch_id,
        memberId: Number(row.member_id),
        memberName: row.name || "Member",
        mobile: row.mobile || "",
        trainerName: "",
        packageName: plan.planName || "Membership",
        serviceName: plan.serviceName || "Membership",
        billId: plan.billId || "",
        amountInr: Math.round(amount),
        saleDate: rawDate,
        at: `${rawDate}T12:00:00+05:30`,
      });
    }
  }
  return out;
}
