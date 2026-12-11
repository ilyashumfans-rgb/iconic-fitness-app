import assert from "node:assert/strict";
import test from "node:test";
import type { PoolClient, QueryResult, QueryResultRow } from "pg";
import type { YoactivMemberProfile, YoactivMembership } from "./yoactiv";
import { persistVerifiedMemberSnapshot } from "./memberDirectoryStore";

type SavedMember = {
  branch_id: number;
  member_id: number;
  name: string;
  mobile: string;
  normalized_mobile: string;
  email: string;
  status: string;
  photo_url: string | null;
  memberships: YoactivMembership[];
  source: string;
};

class FakeSnapshotDatabase {
  rows: SavedMember[] = [];
  mappings = new Map<number, number[]>([[5431, [13]], [6793, [13]], [7728, []]]);

  async connect(): Promise<Pick<PoolClient, "query" | "release">> {
    let before: SavedMember[] | null = null;
    const client = {
      query: async <Row extends QueryResultRow = QueryResultRow>(
        sql: string,
        values: unknown[] = [],
      ): Promise<QueryResult<Row>> => {
        const statement = sql.replace(/\s+/g, " ").trim().toLowerCase();
        if (statement === "begin") {
          before = structuredClone(this.rows);
          return { rows: [] } as unknown as QueryResult<Row>;
        }
        if (statement === "commit") {
          before = null;
          return { rows: [] } as unknown as QueryResult<Row>;
        }
        if (statement === "rollback") {
          if (before) this.rows = before;
          before = null;
          return { rows: [] } as unknown as QueryResult<Row>;
        }
        if (statement.startsWith("select pg_advisory_xact_lock")) {
          return { rows: [] } as unknown as QueryResult<Row>;
        }
        if (statement.includes("from gyms")) {
          const branchId = Number(values[0]);
          const ids = this.mappings.get(branchId) ?? [];
          return { rows: ids.slice(0, 2).map((id) => ({ id })) } as unknown as QueryResult<Row>;
        }
        if (statement.includes("from branch_member_directory")) {
          const [branchId, memberId, mobile] = values as number[] | string[];
          const rows = this.rows.filter((row) =>
            row.branch_id === Number(branchId) &&
            (row.member_id === Number(memberId) || row.normalized_mobile === mobile),
          );
          return {
            rows: structuredClone(rows) as unknown as Row[],
          } as unknown as QueryResult<Row>;
        }
        if (statement.startsWith("insert into branch_member_directory")) {
          const [branchId, memberId, name, mobile, normalizedMobile, photo, memberships] =
            values as (string | number)[];
          this.rows.push({
            branch_id: Number(branchId), member_id: Number(memberId),
            name: String(name), mobile: String(mobile),
            normalized_mobile: String(normalizedMobile), email: "",
            status: "Unknown", photo_url: photo ? String(photo) : null,
            memberships: JSON.parse(String(memberships)) as YoactivMembership[],
            source: "yoactiv",
          });
          return { rows: [] } as unknown as QueryResult<Row>;
        }
        if (statement.startsWith("update branch_member_directory")) {
          const [branchId, memberId, name, mobile, normalizedMobile, photo, memberships] =
            values as (string | number)[];
          const row = this.rows.find((candidate) =>
            candidate.branch_id === Number(branchId) && candidate.member_id === Number(memberId),
          );
          if (row) {
            if (!row.name.trim()) row.name = String(name);
            if (!row.normalized_mobile) {
              row.mobile = String(mobile);
              row.normalized_mobile = String(normalizedMobile);
            }
            row.photo_url ??= photo ? String(photo) : null;
            row.memberships = JSON.parse(String(memberships)) as YoactivMembership[];
          }
          return { rows: [] } as unknown as QueryResult<Row>;
        }
        throw new Error(`Unexpected query: ${sql}`);
      },
      release: () => undefined,
    };
    return client as unknown as Pick<PoolClient, "query" | "release">;
  }
}

function plan(
  branchId: number,
  billId: string,
  status: YoactivMembership["status"] = "active",
): YoactivMembership {
  return {
    branchId, branchName: "Studio", serviceName: "Membership",
    planName: "Annual", status, startDate: "2026-01-01",
    expiryDate: "2026-12-31", sessionsTotal: null, sessionsUsed: null,
    billId, invoiceDate: "2026-01-01", amountInr: 12000, discountInr: 0,
  };
}

function profile(
  branchIds: number[],
  memberships: YoactivMembership[],
  memberIdsByBranch: Record<string, number> = {},
): YoactivMemberProfile {
  return {
    memberId: Object.values(memberIdsByBranch)[0] ?? 42,
    name: "Member Example", mobile: "9000000000", photoUrl: null,
    branchCount: branchIds.length, branchIds, memberIdsByBranch, memberships,
  };
}

test("repeated verified sync stores one source row and one bill", async () => {
  const database = new FakeSnapshotDatabase();
  const snapshot = profile([5431], [plan(5431, "bill-1")], { "5431": 42 });

  const first = await persistVerifiedMemberSnapshot(snapshot, database);
  const second = await persistVerifiedMemberSnapshot(snapshot, database);

  assert.deepEqual(first.savedBranchIds, [5431]);
  assert.deepEqual(second.savedBranchIds, [5431]);
  assert.equal(database.rows.length, 1);
  assert.deepEqual(database.rows[0]!.memberships.map((row) => row.billId), ["bill-1"]);
});

test("same bill refreshes its current fields while old bills remain", async () => {
  const database = new FakeSnapshotDatabase();
  await persistVerifiedMemberSnapshot(
    profile([5431], [plan(5431, "bill-1")], { "5431": 42 }),
    database,
  );
  await persistVerifiedMemberSnapshot(
    profile([5431], [plan(5431, "bill-1", "expired"), plan(5431, "bill-2")], { "5431": 42 }),
    database,
  );

  assert.equal(database.rows[0]!.memberships.length, 2);
  assert.equal(database.rows[0]!.memberships.find((row) => row.billId === "bill-1")?.status, "expired");
});

test("branch member IDs and service rows remain isolated", async () => {
  const database = new FakeSnapshotDatabase();
  const result = await persistVerifiedMemberSnapshot(
    profile(
      [5431, 6793],
      [plan(5431, "main-bill"), plan(6793, "pt-bill")],
      { "5431": 42, "6793": 77 },
    ),
    database,
  );

  assert.deepEqual(result.savedBranchIds, [5431, 6793]);
  assert.equal(database.rows.find((row) => row.branch_id === 5431)?.member_id, 42);
  assert.equal(database.rows.find((row) => row.branch_id === 6793)?.member_id, 77);
  assert.deepEqual(database.rows.find((row) => row.branch_id === 5431)?.memberships.map((row) => row.billId), ["main-bill"]);
  assert.deepEqual(database.rows.find((row) => row.branch_id === 6793)?.memberships.map((row) => row.billId), ["pt-bill"]);
});

test("same-branch mobile collision refuses to create or overwrite a member", async () => {
  const database = new FakeSnapshotDatabase();
  database.rows.push({
    branch_id: 5431, member_id: 99, name: "Different Person",
    mobile: "9000000000", normalized_mobile: "9000000000", email: "",
    status: "Active", photo_url: null, memberships: [], source: "excel",
  });

  const result = await persistVerifiedMemberSnapshot(
    profile([5431], [plan(5431, "bill-1")], { "5431": 42 }),
    database,
  );

  assert.deepEqual(result.conflicts, [{ branchId: 5431, reason: "member_identity_conflict" }]);
  assert.equal(database.rows.length, 1);
  assert.equal(database.rows[0]!.member_id, 99);
});

test("unmapped and unkeyed service data roll back the full snapshot", async () => {
  const database = new FakeSnapshotDatabase();
  const unkeyed = { ...plan(5431, ""), billId: "" };

  const result = await persistVerifiedMemberSnapshot(
    profile([5431, 7728], [unkeyed], { "5431": 42, "7728": 42 }),
    database,
  );

  assert.deepEqual(result.savedBranchIds, []);
  assert.deepEqual(result.skippedUnmappedBranchIds, [7728]);
  assert.equal(result.skippedUnkeyedMemberships, 1);
  assert.equal(database.rows.length, 0);
});

test("conflicting IDs already assigned to the same branch are never overwritten", async () => {
  const database = new FakeSnapshotDatabase();
  database.rows.push({
    branch_id: 5431, member_id: 42, name: "Other Name",
    mobile: "9111111111", normalized_mobile: "9111111111", email: "",
    status: "Active", photo_url: null, memberships: [], source: "excel",
  });

  const result = await persistVerifiedMemberSnapshot(
    profile([5431], [plan(5431, "bill-1")], { "5431": 42 }),
    database,
  );

  assert.deepEqual(result.conflicts, [{ branchId: 5431, reason: "member_identity_conflict" }]);
  assert.equal(database.rows[0]!.mobile, "9111111111");
  assert.equal(database.rows[0]!.name, "Other Name");
});
