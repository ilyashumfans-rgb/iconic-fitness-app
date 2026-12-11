import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import express from "express";
import { build } from "esbuild";

// Exercise the real router and authorization middleware against isolated data.
// No real accounts, passwords, client links or branch assignments are changed.
const key = "__branchWorkforceTest";
type Column = { table: string; key: string };
type Row = Record<string, Record<string, any>>;
const columns = (table: string, keys: string[]) =>
  Object.fromEntries(keys.map((key) => [key, { table, key }]));
const tables = {
  gymsTable: columns("gyms", ["id", "name", "ownerPartnerId"]),
  staffTable: columns("staff", ["id", "name", "email", "username", "gymId", "staffCategory", "isActive", "archivedAt", "permissions", "yoactivStaffId", "employeeCode"]),
  partnersTable: columns("partners", ["id", "status"]),
  partnerStaffTable: columns("team", ["id", "partnerId", "isActive", "permissions"]),
};
const savedAssignments = [{ staffId: 3, categoryKey: "custom_front_desk" }, { staffId: 2, categoryKey: "custom_other_branch" }];
const savedCategories = [
  { key: "custom_front_desk", label: "Front desk", baseCategory: "general_trainer", isCustom: true, isActive: true },
  { key: "custom_other_branch", label: "Other branch role", baseCategory: "maintenance", isCustom: true, isActive: true },
];
const source = {
  gyms: [{ id: 100, name: "Branch A", ownerPartnerId: 10 }, { id: 200, name: "Branch B", ownerPartnerId: 20 }, { id: 300, name: "Branch C", ownerPartnerId: 10 }],
  partners: [{ id: 10, status: "approved" }, { id: 20, status: "approved" }],
  team: [{ id: 11, partnerId: 10, isActive: true, permissions: ["classes"] }, { id: 12, partnerId: 10, isActive: true, permissions: [] }],
  staff: [
    { id: 1, name: "A Trainer", gymId: 100, staffCategory: "pt_trainer", permissions: ["pt.manage"], isActive: true },
    { id: 2, name: "B Trainer", gymId: 200, staffCategory: "general_trainer", permissions: ["pt.manage"], isActive: true },
    { id: 3, name: "A Sales", gymId: 100, staffCategory: "sales_experts", permissions: ["lead.manage"], isActive: true },
    { id: 4, name: "Unassigned", gymId: null, staffCategory: "pt_trainer", permissions: ["pt.manage"], isActive: true },
    { id: 5, name: "A Legacy PT", gymId: 100, staffCategory: null, permissions: ["pt.manage"], isActive: false },
    { id: 6, name: "C Trainer", gymId: 300, staffCategory: "trainer", permissions: [], isActive: true },
    { id: 7, name: "Archived", gymId: 100, staffCategory: "sales_experts", permissions: [], isActive: false, archivedAt: new Date("2026-01-01T00:00:00Z") },
  ].map((row) => ({ ...row, archivedAt: row.archivedAt ?? null, email: `fixture-${row.id}@example.invalid`, username: `fixture-${row.id}`, yoactivStaffId: `external-${row.id}` })),
};
const value = (row: Row, item: any): any =>
  item && typeof item === "object" && "table" in item ? row[item.table]?.[item.key] : item;
const nameOf = (table: Record<string, Column>) => Object.values(table)[0].table as keyof typeof source;
const project = (row: Row, selection: Record<string, Column>) =>
  Object.fromEntries(Object.entries(selection).map(([key, col]) => [key, value(row, col)]));
class Query {
  table!: keyof typeof source;
  join?: keyof typeof source;
  condition?: (row: Row) => boolean;
  joinCondition?: (row: Row) => boolean;
  constructor(public selection: Record<string, Column>) {}
  from(table: Record<string, Column>) { this.table = nameOf(table); return this; }
  innerJoin(table: Record<string, Column>, condition: (row: Row) => boolean) { this.join = nameOf(table); this.joinCondition = condition; return this; }
  where(condition: (row: Row) => boolean) { this.condition = condition; return this; }
  orderBy() { return this; }
  rows() {
    let rows: Row[] = source[this.table].map((item) => ({ [this.table]: item }));
    if (this.join) rows = rows.flatMap((row) => source[this.join!].map((item) => ({ ...row, [this.join!]: item }))).filter((row) => this.joinCondition!(row));
    return rows.filter((row) => !this.condition || this.condition(row)).map((row) => project(row, this.selection));
  }
  then(resolve: (rows: any[]) => unknown, reject?: (error: any) => unknown) { return Promise.resolve().then(() => this.rows()).then(resolve, reject); }
}
const orm = {
  eq: (a: any, b: any) => (row: Row) => value(row, a) === value(row, b),
  and: (...conditions: ((row: Row) => boolean)[]) => (row: Row) => conditions.every((condition) => condition(row)),
  or: (...conditions: ((row: Row) => boolean)[]) => (row: Row) => conditions.some((condition) => condition(row)),
  isNull: (col: Column) => (row: Row) => value(row, col) == null,
  asc: (col: Column) => col,
  arrayContains: (col: Column, list: any[]) => (row: Row) => list.every((item) => (value(row, col) ?? []).includes(item)),
  inArray: (col: Column, list: any[] | Query) => (row: Row) => {
    const candidates = list instanceof Query ? list.rows().flatMap(Object.values) : list;
    return candidates.includes(value(row, col));
  },
};
const db = {
  select: (selection: Record<string, Column>) => new Query(selection),
  update: (table: Record<string, Column>) => ({
    set: (patch: Record<string, any>) => ({
      where: (condition: (row: Row) => boolean) => ({
        returning: async (selection: Record<string, Column>) => {
          const tableName = nameOf(table);
          return source[tableName].filter((item) => condition({ [tableName]: item })).map((item) => {
            Object.assign(item, patch);
            return project({ [tableName]: item }, selection);
          });
        },
      }),
    }),
  }),
};
const pool = {
  async query(sql: string, params: any[] = []) {
    if (sql.includes("WITH created AS")) {
      const [name, email, username, gymId, staffCategory, passwordHash, categoryKey] = params as [
        string, string, string | null, number, string, string, string | null,
      ];
      const id = Math.max(...source.staff.map((staff) => staff.id)) + 1;
      source.staff.push({
        id, name, email, username: username ?? "", gymId, staffCategory,
        permissions: [], isActive: true, archivedAt: null, yoactivStaffId: "",
      });
      if (categoryKey) savedAssignments.push({ staffId: id, categoryKey });
      return { rows: [{ id }] };
    }
    if (sql.includes("FROM staff_category_rights") && sql.includes("WHERE key = $1")) {
      return { rows: savedCategories.filter((category) => category.key === params[0]) };
    }
    if (sql.includes("FROM staff_category_rights")) {
      return { rows: savedCategories };
    }
    if (!sql.includes("SELECT s.id AS")) return { rows: [] };
    const [partnerId, gymId, ids] = params as [number, number, number[]];
    const gym = source.gyms.find((item) => item.id === gymId && item.ownerPartnerId === partnerId);
    if (!gym) return { rows: [] };
    return {
      rows: ids.flatMap((id) => {
        const staff = source.staff.find((item) => item.id === id && item.gymId === gym.id);
        if (!staff) return [];
        const categoryKey = savedAssignments.find((assignment) => assignment.staffId === id)?.categoryKey ?? staff.staffCategory;
        const category = savedCategories.find((item) => item.key === categoryKey);
        const defaultLabels: Record<string, string> = {
          club_manager: "CM — Club Manager",
          assistant_club_manager: "ACM — Assistant Club Manager",
          sales_experts: "SM — Sales Manager",
          fitness_manager: "FM — Fitness Manager",
          member_coordinator: "MC — Member Coordinator",
          maintenance: "Maintenance",
          technicians: "Technicians",
          pt_trainer: "PT Trainer",
          general_trainer: "General trainer",
          self_experts: "Self experts",
          finance: "Finance",
          hr: "HR",
        };
        return [{
          staffId: id,
          categoryKey,
          label: category?.label ?? (categoryKey ? defaultLabels[categoryKey] : undefined) ?? null,
        }];
      }),
    };
  },
};
const harness = { ...tables, db, orm, pool };
(globalThis as any)[key] = harness;

test("branch workforce keeps existing accounts within their saved branch", async (t) => {
  const built = await build({
    entryPoints: [new URL("./branchWorkforce.ts", import.meta.url).pathname],
    bundle: true, platform: "node", format: "cjs", write: false,
    external: ["express"],
    plugins: [{
      name: "isolated-workforce-data",
      setup(builder) {
        builder.onResolve({ filter: /^(@workspace\/db|drizzle-orm)$/ }, (args) => ({ path: args.path, namespace: "workforce-test" }));
        builder.onLoad({ filter: /.*/, namespace: "workforce-test" }, (args) => ({
          contents: args.path === "drizzle-orm"
            ? `const h=globalThis.${key}.orm; export const {eq,and,or,asc,inArray,arrayContains,isNull}=h;`
            : `const h=globalThis.${key}; export const {db,gymsTable,staffTable,partnersTable,partnerStaffTable,pool,adminsTable,adminUsersTable}=h;`,
          loader: "js",
        }));
      },
    }],
  });
  const mod = { exports: {} as any };
  new Function("require", "module", "exports", built.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).session = JSON.parse(req.header("x-fixture-session") ?? "{}");
    next();
  });
  app.use(mod.exports.default);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address() as { port: number };
  const call = async (path: string, body?: object, session: object = { partnerId: 10 }, method = body ? "PATCH" : "GET") => {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method,
      headers: { "content-type": "application/json", "x-fixture-session": JSON.stringify(session) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, data: await response.json() as any };
  };
  try {
    await t.test("requires a signed-in owner and explicit valid branch", async () => {
      assert.equal((await call("/partner/branch-workforce?gymId=100", undefined, {})).status, 401);
      for (const query of ["", "?gymId=0", "?gymId=1.5", "?gymId=100&gymId=200"]) {
        assert.equal((await call(`/partner/branch-workforce${query}`)).status, 400);
      }
      assert.equal((await call("/partner/branch-workforce?gymId=200")).status, 403);
    });
    await t.test("lists only selected-branch accounts including disabled accounts", async () => {
      const result = await call("/partner/branch-workforce?gymId=100");
      assert.equal(result.status, 200);
      assert.deepEqual(result.data.map((row: any) => row.id), [1, 3, 5]);
      assert.ok(result.data.every((row: any) => row.gymId === 100 && !("passwordHash" in row)));
      assert.equal(result.data.find((row: any) => row.id === 3).staffCategoryLabel, "Front desk");
      assert.equal(result.data.find((row: any) => row.id === 1).staffCategoryLabel, "PT — Personal Trainer");
      assert.equal(result.data.find((row: any) => row.id === 2), undefined);
      assert.equal(result.data.find((row: any) => row.id === 7), undefined);
      assert.deepEqual((await call("/partner/branch-workforce/branches")).data.map((row: any) => row.id), [100, 300]);
      assert.deepEqual((await call("/partner/branch-workforce?gymId=300")).data.map((row: any) => row.id), [6]);
    });
    await t.test("lists built-in and admin-created categories for branch owners only", async () => {
      const result = await call("/partner/branch-workforce/categories");
      assert.equal(result.status, 200);
      assert.ok(result.data.some((category: any) => category.key === "sales_experts" && category.label === "SM — Sales Manager"));
      for (const role of [
        "club_manager", "assistant_club_manager", "sales_experts", "fitness_manager",
        "member_coordinator", "pt_trainer", "self_experts", "general_trainer",
        "finance", "technicians", "maintenance", "hr",
      ]) {
        assert.ok(result.data.some((category: any) => category.key === role), `includes ${role}`);
      }
      assert.ok(result.data.some((category: any) => category.key === "custom_front_desk" && category.label === "Front desk"));
      assert.ok(result.data.some((category: any) => category.key === "custom_front_desk" && category.baseCategory === "general_trainer"));
      assert.equal(
        (await call("/partner/branch-workforce/categories", undefined, { partnerId: 10, partnerStaffId: 11 })).status,
        403,
      );
      savedCategories.push({
        key: "sales_experts",
        label: "Sales experts",
        baseCategory: "sales_experts",
        isCustom: false,
        isActive: false,
      });
      const afterRetiringBuiltin = await call("/partner/branch-workforce/categories");
      assert.equal(afterRetiringBuiltin.data.some((category: any) => category.key === "sales_experts"), false);
      savedCategories.pop();
    });
    await t.test("uses edited built-in dashboard and label when creating branch staff", async () => {
      const editedCategory = {
        key: "pt_trainer",
        label: "Club Manager",
        baseCategory: "general_trainer",
        isCustom: false,
        isActive: true,
      };
      savedCategories.push(editedCategory);
      let createdId: number | null = null;
      try {
        const categories = await call("/partner/branch-workforce/categories");
        const managerCategory = categories.data.find((category: any) => category.key === "pt_trainer");
        assert.equal(managerCategory.label, "Club Manager");
        assert.equal(managerCategory.baseCategory, "general_trainer");
        const staff = await call("/partner/branch-workforce?gymId=100");
        assert.equal(staff.data.find((row: any) => row.id === 1).staffCategoryLabel, "Club Manager");

        const result = await call("/partner/branch-workforce?gymId=100", {
          name: "Club Manager",
          email: "club-manager@example.invalid",
          whatsappMobile: "9876543210",
          password: "test-password",
          categoryKey: "pt_trainer",
        }, { partnerId: 10 }, "POST");
        assert.equal(result.status, 201);
        createdId = result.data.id;
        assert.equal(result.data.staffCategory, "general_trainer");
        assert.equal(result.data.staffCategoryLabel, "Club Manager");
        assert.match(result.data.employeeCode, /^IF-\d{6,}$/);
        assert.equal(
          savedAssignments.find((assignment) => assignment.staffId === createdId)?.categoryKey,
          "pt_trainer",
        );
      } finally {
        if (createdId !== null) {
          const staffIndex = source.staff.findIndex((staff) => staff.id === createdId);
          if (staffIndex >= 0) source.staff.splice(staffIndex, 1);
          const assignmentIndex = savedAssignments.findIndex((assignment) => assignment.staffId === createdId);
          if (assignmentIndex >= 0) savedAssignments.splice(assignmentIndex, 1);
        }
        savedCategories.splice(savedCategories.indexOf(editedCategory), 1);
      }
    });
    await t.test("creates staff with the selected admin category label and base dashboard", async () => {
      const result = await call("/partner/branch-workforce?gymId=100", {
        name: "Front Desk Member",
        email: "front-desk@example.invalid",
        whatsappMobile: "9876543210",
        password: "test-password",
        categoryKey: "custom_front_desk",
      }, { partnerId: 10 }, "POST");
      assert.equal(result.status, 201);
      assert.equal(result.data.staffCategory, "general_trainer");
      assert.equal(result.data.staffCategoryLabel, "Front desk");
      assert.deepEqual(result.data.permissions, []);
      const created = source.staff.find((staff) => staff.id === result.data.id)!;
      assert.equal(created.gymId, 100);
      assert.equal(savedAssignments.find((assignment) => assignment.staffId === created.id)?.categoryKey, "custom_front_desk");
      assert.equal(
        (await call("/partner/branch-workforce?gymId=100", {
          name: "Unknown Category",
          email: "unknown@example.invalid",
          whatsappMobile: "9876543210",
          password: "test-password",
          categoryKey: "custom_missing",
        }, { partnerId: 10 }, "POST")).status,
        400,
      );
      savedCategories.push({
        key: "sales_experts",
        label: "Sales experts",
        baseCategory: "sales_experts",
        isCustom: false,
        isActive: false,
      });
      assert.equal(
        (await call("/partner/branch-workforce?gymId=100", {
          name: "Retired Category",
          email: "retired@example.invalid",
          whatsappMobile: "9876543210",
          password: "test-password",
          categoryKey: "sales_experts",
        }, { partnerId: 10 }, "POST")).status,
        400,
      );
      savedCategories.pop();
      source.staff.splice(source.staff.indexOf(created), 1);
      const assignmentIndex = savedAssignments.findIndex((assignment) => assignment.staffId === created.id);
      if (assignmentIndex >= 0) savedAssignments.splice(assignmentIndex, 1);
    });
    await t.test("cannot move, repermission, or edit another branch's account", async () => {
      const before = structuredClone(source.staff);
      for (const id of [2, 4, 6]) {
        assert.equal((await call(`/partner/branch-workforce/${id}?gymId=100`, { isActive: false })).status, 404);
      }
      for (const body of [{ gymId: 200 }, { permissions: ["pt.manage"] }, { passwordHash: "unsafe" }, {}, { name: "  " }, { isActive: "false" }]) {
        assert.equal((await call("/partner/branch-workforce/1?gymId=100", body)).status, 400);
      }
      assert.deepEqual(source.staff, before);
    });
    await t.test("updates the same account without changing its identity or links", async () => {
      const before = structuredClone(source.staff[0]);
      const result = await call("/partner/branch-workforce/1?gymId=100", { name: " Updated trainer ", isActive: false });
      assert.equal(result.status, 200);
      assert.equal(result.data.id, before.id);
      assert.deepEqual(source.staff[0], { ...before, name: "Updated trainer", isActive: false });
      await call("/partner/branch-workforce/1?gymId=100", { name: before.name, isActive: true });
    });
    await t.test("category changes stay within the selected branch and cannot change staff rights", async () => {
      const branchAResult = await call("/partner/branch-workforce/1?gymId=100", { staffCategory: "maintenance" });
      assert.equal(branchAResult.status, 200);
      assert.equal(source.staff.find((staff) => staff.id === 1)?.staffCategory, "maintenance");
      assert.equal(source.staff.find((staff) => staff.id === 2)?.staffCategory, "general_trainer");

      const beforeRightsChange = structuredClone(source.staff);
      assert.equal(
        (await call("/partner/branch-workforce/1?gymId=100", { permissions: ["lead.manage"] })).status,
        400,
      );
      assert.deepEqual(source.staff, beforeRightsChange);
      savedCategories.push({
        key: "sales_experts",
        label: "Sales experts",
        baseCategory: "sales_experts",
        isCustom: false,
        isActive: false,
      });
      assert.equal(
        (await call("/partner/branch-workforce/1?gymId=100", { staffCategory: "sales_experts" })).status,
        400,
      );
      savedCategories.pop();
      assert.deepEqual(source.staff, beforeRightsChange);
      assert.equal(
        (await call("/partner/branch-workforce/2?gymId=100", { staffCategory: "maintenance" })).status,
        404,
      );

      await call("/partner/branch-workforce/1?gymId=100", { staffCategory: "pt_trainer" });
    });
    await t.test("team can see trainer identities only, with classes permission", async () => {
      const session = { partnerId: 10, partnerStaffId: 11 };
      assert.equal((await call("/partner/branch-workforce?gymId=100", undefined, session)).status, 403);
      assert.equal((await call("/partner/branch-workforce/1?gymId=100", { isActive: false }, session)).status, 403);
      const result = await call("/partner/branch-trainer-roster?gymId=100", undefined, session);
      assert.equal(result.status, 200);
      assert.deepEqual(result.data.map((row: any) => row.id), [1, 5]);
      assert.ok(result.data.every((row: any) => !("email" in row) && !("permissions" in row) && !("username" in row)));
      assert.equal((await call("/partner/branch-trainer-roster?gymId=200", undefined, session)).status, 403);
      assert.equal((await call("/partner/branch-trainer-roster?gymId=100", undefined, { partnerId: 10, partnerStaffId: 12 })).status, 403);
    });
    await t.test("archives only an owned branch account and retains it for admin records", async () => {
      assert.equal((await call("/partner/branch-workforce/2?gymId=100", undefined, { partnerId: 10 }, "DELETE")).status, 404);
      assert.equal((await call("/partner/branch-workforce/1?gymId=200", undefined, { partnerId: 10 }, "DELETE")).status, 403);
      assert.equal((await call("/partner/branch-workforce/1?gymId=100", undefined, { partnerId: 10, partnerStaffId: 11 }, "DELETE")).status, 403);

      const result = await call("/partner/branch-workforce/1?gymId=100", undefined, { partnerId: 10 }, "DELETE");
      assert.equal(result.status, 200);
      assert.deepEqual(result.data, { ok: true });
      const archived = source.staff.find((row) => row.id === 1)!;
      assert.equal(archived.isActive, false);
      assert.ok(archived.archivedAt instanceof Date);
      assert.equal((await call("/partner/branch-workforce?gymId=100")).data.some((row: any) => row.id === 1), false);
      const trainerRoster = await call("/partner/branch-trainer-roster?gymId=100", undefined, { partnerId: 10, partnerStaffId: 11 });
      assert.deepEqual(trainerRoster.data.map((row: any) => row.id), [5]);
      assert.equal((await call("/partner/branch-workforce/1?gymId=100", { isActive: true })).status, 404);
      assert.equal((await call("/partner/branch-workforce/1/password", { gymId: 100, password: "newpassword" }, { partnerId: 10 }, "POST")).status, 404);
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    delete (globalThis as any)[key];
  }
});
