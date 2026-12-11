import { eq } from "drizzle-orm";
import { db, gymsTable, pool } from "@workspace/db";
import type {
  ClientCallLog,
  ClientDirectoryRow,
  ClientGroup,
  ClientProfileSummary,
} from "@workspace/api-zod";
import { ensureSalesMemberProfilesTable } from "./salesMemberProfiles";
import { listBranchMembers } from "./memberDirectoryStore";

let ensurePromise: Promise<void> | null = null;

export async function ensureClientToolsTables(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = pool
      .query(`
        CREATE TABLE IF NOT EXISTS client_directory_states (
          branch_id integer NOT NULL,
          client_key text NOT NULL,
          archived boolean NOT NULL DEFAULT false,
          deleted boolean NOT NULL DEFAULT false,
          updated_by_role text NOT NULL,
          updated_by_id integer NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (branch_id, client_key)
        );
        CREATE TABLE IF NOT EXISTS client_groups (
          id bigserial PRIMARY KEY,
          branch_id integer NOT NULL,
          name text NOT NULL,
          kind text NOT NULL CHECK (kind IN ('custom', 'mailer')),
          created_by_role text NOT NULL,
          created_by_id integer NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE (branch_id, kind, name)
        );
        CREATE TABLE IF NOT EXISTS client_group_members (
          group_id bigint NOT NULL REFERENCES client_groups(id) ON DELETE CASCADE,
          client_key text NOT NULL,
          added_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (group_id, client_key)
        );
        CREATE TABLE IF NOT EXISTS client_call_logs (
          id bigserial PRIMARY KEY,
          branch_id integer NOT NULL,
          client_key text NOT NULL,
          outcome text NOT NULL CHECK (outcome IN ('connected', 'no_answer', 'callback', 'voicemail', 'other')),
          note text NOT NULL DEFAULT '',
          staff_name text NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS client_call_logs_branch_client_created_idx
          ON client_call_logs (branch_id, client_key, created_at DESC);
      `)
      .then(() => ensureSalesMemberProfilesTable())
      .then(() => undefined)
      .catch((error: unknown) => {
        ensurePromise = null;
        throw error;
      });
  }
  await ensurePromise;
}

type RawSalesProfile = {
  gym_id: number;
  mobile: string;
  profile: unknown;
};

type DirectoryState = {
  client_key: string;
  archived: boolean;
  deleted: boolean;
};

function digits(value: unknown): string {
  return String(value ?? "").replace(/\D/g, "").slice(-10);
}

function jsonObject(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed && typeof parsed === "object"
        ? parsed as Record<string, unknown>
        : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === "object"
    ? value as Record<string, unknown>
    : {};
}

function profileSummary(value: unknown): ClientProfileSummary {
  const profile = jsonObject(value);
  const ageText = String(profile.age ?? "").trim();
  const ageValue = Number(ageText);
  const serviceCardValue = jsonObject(profile.serviceCard);
  const packageId = Number(serviceCardValue.packageId);
  const amountInr = Number(serviceCardValue.amountInr);
  const serviceCard = Number.isSafeInteger(packageId) && packageId !== 0 &&
    Number.isFinite(amountInr) && amountInr >= 0
    ? {
        packageId,
        packageName: String(serviceCardValue.packageName ?? ""),
        serviceName: String(serviceCardValue.serviceName ?? ""),
        amountInr,
        duration: String(serviceCardValue.duration ?? ""),
        startDate: String(serviceCardValue.startDate ?? ""),
      }
    : null;
  return {
    countryCode: String(profile.countryCode ?? "").trim() || null,
    gender: String(profile.gender ?? "").trim() || null,
    age: Number.isInteger(ageValue) && ageValue > 0 ? ageValue : null,
    dateOfBirth: String(profile.dateOfBirth ?? "").trim() || null,
    attendanceId: String(profile.attendanceId ?? "").trim() || null,
    rfIdCard: String(profile.rfIdCard ?? "").trim() || null,
    clubId: String(profile.clubId ?? "").trim() || null,
    fitnessGoal: String(profile.fitnessGoal ?? "").trim() || null,
    smsConsent: typeof profile.sms === "boolean" ? profile.sms : null,
    emailConsent: typeof profile.mail === "boolean" ? profile.mail : null,
    whatsappConsent: typeof profile.whatsapp === "boolean" ? profile.whatsapp : null,
    pushConsent: typeof profile.pushNotification === "boolean" ? profile.pushNotification : null,
    serviceCard,
  };
}

export async function gymsForBranch(branchId: number): Promise<number[]> {
  const rows = await db
    .select({ id: gymsTable.id })
    .from(gymsTable)
    .where(eq(gymsTable.yoactivBranchId, branchId));
  return rows.map((row) => row.id);
}

export async function branchExists(branchId: number): Promise<boolean> {
  const [gym] = await db
    .select({ id: gymsTable.id })
    .from(gymsTable)
    .where(eq(gymsTable.yoactivBranchId, branchId))
    .limit(1);
  if (gym) return true;
  const result = await pool.query(
    "SELECT 1 FROM branch_member_directory WHERE branch_id = $1 LIMIT 1",
    [branchId],
  );
  return result.rows.length > 0;
}

export async function partnerBranchGymMap(partnerId: number): Promise<Map<number, number[]>> {
  const rows = await db
    .select({ gymId: gymsTable.id, branchId: gymsTable.yoactivBranchId })
    .from(gymsTable)
    .where(eq(gymsTable.ownerPartnerId, partnerId));
  const map = new Map<number, number[]>();
  for (const row of rows) {
    if (!row.branchId) continue;
    map.set(row.branchId, [...(map.get(row.branchId) ?? []), row.gymId]);
  }
  return map;
}

export async function listClientsForBranch(
  branchId: number,
  gymIds: number[],
  includeDeleted = false,
): Promise<ClientDirectoryRow[]> {
  await ensureClientToolsTables();
  const [directoryMembers, salesRows, stateRows] = await Promise.all([
    listBranchMembers(branchId),
    gymIds.length
      ? pool.query<RawSalesProfile>(
          "SELECT gym_id, mobile, profile FROM sales_member_profiles WHERE gym_id = ANY($1::integer[])",
          [gymIds],
        )
      : Promise.resolve({ rows: [] as RawSalesProfile[] }),
    pool.query<DirectoryState>(
      "SELECT client_key, archived, deleted FROM client_directory_states WHERE branch_id = $1",
      [branchId],
    ),
  ]);
  const groupMemberships = await pool.query<{ client_key: string; group_id: number }>(
    `SELECT gm.client_key, gm.group_id
     FROM client_group_members gm
     INNER JOIN client_groups g ON g.id = gm.group_id
     WHERE g.branch_id = $1`,
    [branchId],
  );
  const groupIdsByClient = new Map<string, number[]>();
  for (const row of groupMemberships.rows) {
    groupIdsByClient.set(row.client_key, [
      ...(groupIdsByClient.get(row.client_key) ?? []),
      Number(row.group_id),
    ]);
  }
  const profilesByKey = new Map<string, RawSalesProfile>();
  for (const row of salesRows.rows) {
    const mobile = digits(row.mobile);
    if (mobile) profilesByKey.set(`${row.gym_id}:${mobile}`, row);
  }
  const stateByKey = new Map(stateRows.rows.map((row) => [row.client_key, row]));
  const preferredGymId = gymIds[0] ?? null;
  const directoryMobiles = new Set(directoryMembers.map((member) => digits(member.mobile)).filter(Boolean));
  const rows: ClientDirectoryRow[] = directoryMembers.map((member) => {
    const clientKey = `directory:${member.memberId}`;
    const state = stateByKey.get(clientKey);
    const mobile = digits(member.mobile);
    const profileRow = gymIds
      .map((gymId) => profilesByKey.get(`${gymId}:${mobile}`))
      .find((row): row is RawSalesProfile => !!row);
    return {
      clientKey,
      branchId,
      gymId: profileRow?.gym_id ?? preferredGymId,
      memberId: member.memberId,
      name: member.name,
      mobile: member.mobile,
      email: member.email,
      status: member.status,
      photoUrl: member.photoUrl,
      source: "directory",
      memberships: member.memberships,
      profile: profileRow ? profileSummary(profileRow.profile) : null,
      archived: state?.archived ?? false,
      deleted: state?.deleted ?? false,
      groupIds: groupIdsByClient.get(clientKey) ?? [],
    };
  });
  const salesOnlyRows: ClientDirectoryRow[] = salesRows.rows
    .filter((row) => {
      const mobile = digits(row.mobile);
      return mobile && !directoryMobiles.has(mobile);
    })
    .map((row) => {
      const profile = jsonObject(row.profile);
      const clientKey = `sales_profile:${row.gym_id}:${digits(row.mobile)}`;
      const state = stateByKey.get(clientKey);
      return {
        clientKey,
        branchId,
        gymId: row.gym_id,
        memberId: null,
        name: String(profile.name ?? ""),
        mobile: String(profile.mobile ?? row.mobile),
        email: String(profile.email ?? ""),
        status: "Unknown",
        photoUrl: null,
        source: "sales_profile",
        memberships: [],
        profile: profileSummary(profile),
        archived: state?.archived ?? false,
        deleted: state?.deleted ?? false,
        groupIds: groupIdsByClient.get(clientKey) ?? [],
      };
    });
  const combined = [...rows, ...salesOnlyRows]
    .filter((row) => includeDeleted || !row.deleted)
    .sort((a, b) => a.name.localeCompare(b.name) || a.clientKey.localeCompare(b.clientKey));
  return combined;
}

export async function clientExists(
  branchId: number,
  gymIds: number[],
  clientKey: string,
): Promise<boolean> {
  const clients = await listClientsForBranch(branchId, gymIds, true);
  return clients.some((client) => client.clientKey === clientKey);
}

export async function setClientState(input: {
  branchId: number;
  clientKey: string;
  archived: boolean;
  deleted: boolean;
  actorRole: string;
  actorId: number;
}): Promise<{ clientKey: string; archived: boolean; deleted: boolean }> {
  const archived = input.archived || input.deleted;
  await pool.query(
    `INSERT INTO client_directory_states
       (branch_id, client_key, archived, deleted, updated_by_role, updated_by_id)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (branch_id, client_key) DO UPDATE SET
       archived = EXCLUDED.archived,
       deleted = EXCLUDED.deleted,
       updated_by_role = EXCLUDED.updated_by_role,
       updated_by_id = EXCLUDED.updated_by_id,
       updated_at = now()`,
    [input.branchId, input.clientKey, archived, input.deleted, input.actorRole, input.actorId],
  );
  return { clientKey: input.clientKey, archived, deleted: input.deleted };
}

export async function listClientGroups(branchId: number): Promise<ClientGroup[]> {
  await ensureClientToolsTables();
  const result = await pool.query<{
    id: number;
    branch_id: number;
    name: string;
    kind: "custom" | "mailer";
    member_count: number;
    created_at: Date | string;
  }>(
    `SELECT g.id, g.branch_id, g.name, g.kind,
            count(m.client_key)::int AS member_count, g.created_at
     FROM client_groups g
     LEFT JOIN client_group_members m ON m.group_id = g.id
     WHERE g.branch_id = $1
     GROUP BY g.id
     ORDER BY g.kind, lower(g.name), g.id`,
    [branchId],
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    branchId: row.branch_id,
    name: row.name,
    kind: row.kind,
    memberCount: Number(row.member_count),
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
  }));
}

export async function createClientGroup(input: {
  branchId: number;
  name: string;
  kind: "custom" | "mailer";
  actorRole: string;
  actorId: number;
}): Promise<ClientGroup> {
  await ensureClientToolsTables();
  const result = await pool.query<{
    id: number;
    branch_id: number;
    name: string;
    kind: "custom" | "mailer";
    created_at: Date;
  }>(
    `INSERT INTO client_groups (branch_id, name, kind, created_by_role, created_by_id)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, branch_id, name, kind, created_at`,
    [input.branchId, input.name.trim(), input.kind, input.actorRole, input.actorId],
  );
  const row = result.rows[0]!;
  return {
    id: Number(row.id),
    branchId: row.branch_id,
    name: row.name,
    kind: row.kind,
    memberCount: 0,
    createdAt: row.created_at,
  };
}

export async function getClientGroupKind(
  branchId: number,
  groupId: number,
): Promise<"custom" | "mailer" | null> {
  await ensureClientToolsTables();
  const result = await pool.query<{ kind: "custom" | "mailer" }>(
    "SELECT kind FROM client_groups WHERE id = $1 AND branch_id = $2",
    [groupId, branchId],
  );
  return result.rows[0]?.kind ?? null;
}

export async function addClientsToGroup(input: {
  branchId: number;
  groupId: number;
  clientKeys: string[];
}): Promise<ClientGroup | null> {
  await ensureClientToolsTables();
  const group = await pool.query<{ id: number }>(
    "SELECT id FROM client_groups WHERE id = $1 AND branch_id = $2",
    [input.groupId, input.branchId],
  );
  if (!group.rowCount) return null;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const key of input.clientKeys) {
      await client.query(
        `INSERT INTO client_group_members (group_id, client_key)
         VALUES ($1, $2)
         ON CONFLICT (group_id, client_key) DO NOTHING`,
        [input.groupId, key],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return (await listClientGroups(input.branchId)).find((row) => row.id === input.groupId) ?? null;
}

export async function listClientCallLogs(branchId: number, clientKey: string): Promise<ClientCallLog[]> {
  await ensureClientToolsTables();
  const result = await pool.query<{
    id: number;
    client_key: string;
    outcome: ClientCallLog["outcome"];
    note: string;
    created_at: Date | string;
    staff_name: string;
  }>(
    `SELECT id, client_key, outcome, note, created_at, staff_name
     FROM client_call_logs
     WHERE branch_id = $1 AND client_key = $2
     ORDER BY created_at DESC, id DESC
     LIMIT 100`,
    [branchId, clientKey],
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    clientKey: row.client_key,
    outcome: row.outcome,
    note: row.note,
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    staffName: row.staff_name,
  }));
}

export async function createClientCallLog(input: {
  branchId: number;
  clientKey: string;
  outcome: ClientCallLog["outcome"];
  note: string;
  staffName: string;
}): Promise<ClientCallLog> {
  await ensureClientToolsTables();
  const result = await pool.query<{
    id: number;
    client_key: string;
    outcome: ClientCallLog["outcome"];
    note: string;
    created_at: Date;
    staff_name: string;
  }>(
    `INSERT INTO client_call_logs (branch_id, client_key, outcome, note, staff_name)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, client_key, outcome, note, created_at, staff_name`,
    [input.branchId, input.clientKey, input.outcome, input.note, input.staffName],
  );
  const row = result.rows[0]!;
  return {
    id: Number(row.id),
    clientKey: row.client_key,
    outcome: row.outcome,
    note: row.note,
    createdAt: row.created_at,
    staffName: row.staff_name,
  };
}
