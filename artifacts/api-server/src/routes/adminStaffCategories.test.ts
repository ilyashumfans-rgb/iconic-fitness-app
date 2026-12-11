import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import express from "express";
import { eq } from "drizzle-orm";
import { db, pool, staffTable } from "@workspace/db";
import staffRouter from "./staff";
import categoriesRouter, { CATEGORY_RIGHTS } from "./adminStaffCategories";
import { journeyInScope } from "../lib/memberJourneyScope";
import { HRMS_ACCESS_FEATURES, STAFF_ACCESS_FEATURES } from "../lib/accessCatalog";

test("staff category defaults update current staff automatically and preserve journey scope", async () => {
  const tag = randomUUID().slice(0, 8);
  const journeyGymIds = [910000001, 910000002];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = {
      ...(req.headers["x-test-admin"] === "yes" ? { adminId: 1 } : {}),
      ...(req.headers["x-test-staff-id"]
        ? { staffId: Number(req.headers["x-test-staff-id"]) }
        : {}),
    } as typeof req.session;
    next();
  });
  app.use(categoriesRouter);
  app.use(staffRouter);

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const call = async (path: string, method = "GET", body?: unknown, admin = false, staffId?: number) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(admin ? { "x-test-admin": "yes" } : {}),
        ...(staffId ? { "x-test-staff-id": String(staffId) } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return {
      status: response.status,
      body: response.status === 204 ? null : await response.json() as Record<string, any>,
    };
  };

  let categoryKey: string | null = null;
  let retiredBuiltinKey: string | null = null;
  let staffId: number | null = null;
  let restrictedStaffId: number | null = null;
  let assignedStaffId: number | null = null;
  let originalSalesCategory: {
    label: string;
    baseCategory: string;
    permissions: string[];
    description: string;
    isCustom: boolean;
    isActive: boolean;
  } | null = null;
  let salesCategoryTouched = false;
  try {
    assert.equal(CATEGORY_RIGHTS.length, STAFF_ACCESS_FEATURES.length);
    assert.ok(CATEGORY_RIGHTS.length >= 22 + HRMS_ACCESS_FEATURES.length);
    const categoryList = await call("/admin/staff-categories", "GET", undefined, true);
    assert.equal(categoryList.status, 200);
    assert.ok(categoryList.body);
    const { rows: savedSalesCategory } = await pool.query<{
      label: string;
      baseCategory: string;
      permissions: string[];
      description: string;
      isCustom: boolean;
      isActive: boolean;
    }>(
      `SELECT label, base_category AS "baseCategory", permissions, description,
              is_custom AS "isCustom", is_active AS "isActive"
       FROM staff_category_rights WHERE key = 'sales_experts'`,
    );
    originalSalesCategory = savedSalesCategory[0] ?? null;
    const categories = categoryList.body.categories as Array<{
      key: string;
      label: string;
      baseCategory: string | null;
      permissions: string[];
      isCustom: boolean;
      staffCount: number;
    }>;
    const categoryByKey = new Map(categories.map((category) => [category.key, category]));
    for (const key of ["legacy_finance", "legacy_marketing"]) {
      assert.equal(categoryByKey.get(key)?.baseCategory, null, `${key} has no staff dashboard`);
      assert.deepEqual(categoryByKey.get(key)?.permissions, [], `${key} grants no staff rights`);
    }
    const salesDefaults = categoryByKey.get("sales_experts");
    if (salesDefaults) {
      // Admin may add more switches; the Sales pages they already had must stay on.
      for (const key of ["client_renewals.manage", "clients.manage", "crm.billing", "enquiry.manage", "enquiry_calls.manage", "sales.dashboard", "staff.dashboard"]) {
        assert.ok(salesDefaults.permissions.includes(key), `sales category keeps ${key}`);
      }
    }
    for (const [key, baseCategory] of [
      ["legacy_sales", "sales_experts"],
      ["legacy_training", "general_trainer"],
      ["legacy_housekeeping", "maintenance"],
      ["legacy_group_class_instructor", "general_trainer"],
    ] as const) {
      const category = categoryByKey.get(key);
      if (category) assert.equal(category.baseCategory, baseCategory);
    }

    // Cross-check every active category (including 42-char GT/PT) can be saved with its own label/description.
    const { rows: preSnapshot } = await pool.query<{
      key: string;
      label: string;
      baseCategory: string;
      permissions: string[];
      description: string;
      isCustom: boolean;
      isActive: boolean;
    }>(
      `SELECT key, label, base_category AS "baseCategory", permissions, description,
              is_custom AS "isCustom", is_active AS "isActive"
       FROM staff_category_rights`,
    );
    const snapshotByKey = new Map(preSnapshot.map((row) => [row.key, row]));
    try {
      for (const item of categories) {
        const res = await call(`/admin/staff-categories/${encodeURIComponent(item.key)}`, "PUT", {
          label: item.label,
          baseCategory: item.baseCategory,
          permissions: item.permissions,
          description: (item as any).description ?? "",
          applyDashboardToStaff: false,
        }, true);
        assert.equal(res.status, 200, `saving category ${item.key} (${item.label}) should succeed, got ${JSON.stringify(res.body)}`);
      }
    } finally {
      for (const item of categories) {
        const orig = snapshotByKey.get(item.key);
        if (orig) {
          await pool.query(
            `UPDATE staff_category_rights
             SET label = $2, base_category = $3, permissions = $4, description = $5, is_custom = $6, is_active = $7
             WHERE key = $1`,
            [orig.key, orig.label, orig.baseCategory, orig.permissions, orig.description, orig.isCustom, orig.isActive],
          );
        } else {
          await pool.query(`DELETE FROM staff_category_rights WHERE key = $1`, [item.key]);
        }
      }
    }
    assert.equal(categories.some((category) =>
      !category.isCustom && ["Admin", "Master Admin", "Super Admin"].includes(category.label),
    ), false, "global admin privilege levels are not staff categories");
    for (const adminLevel of ["admin", "master_admin", "super_admin"]) {
      const invalid = await call("/admin/staff-categories", "POST", {
        label: `Invalid ${adminLevel} ${tag}`,
        baseCategory: adminLevel,
        permissions: [],
      }, true);
      assert.equal(invalid.status, 400, `${adminLevel} is not a staff dashboard`);
    }

    const createdCategory = await call("/admin/staff-categories", "POST", {
      label: `Matrix ${tag}`,
      baseCategory: "maintenance",
      permissions: [],
      description: "Temporary permissions test",
    }, true);
    assert.equal(createdCategory.status, 201);
    assert.ok(createdCategory.body);
    categoryKey = createdCategory.body.key;

    const [staff] = await db.insert(staffTable).values({
      name: `Matrix test ${tag}`,
      email: `matrix-${tag}@example.invalid`,
      passwordHash: "test-hash",
      staffCategory: "maintenance",
      permissions: ["blog.manage", "journey.view"],
      journeyRole: "corporate",
      journeyGymIds,
    }).returning({ id: staffTable.id });
    staffId = staff.id;
    const [restrictedStaff] = await db.insert(staffTable).values({
      name: `Restricted category test ${tag}`,
      email: `restricted-category-${tag}@example.invalid`,
      passwordHash: "test-hash",
      staffCategory: "maintenance",
      permissions: ["lead.manage", "journey.view"],
    }).returning({ id: staffTable.id });
    restrictedStaffId = restrictedStaff.id;

    const restrictedAssignment = await call(`/admin/staff/${restrictedStaffId}/category-key`, "PUT", {
      categoryKey: "legacy_finance",
    }, true);
    assert.equal(restrictedAssignment.status, 200);
    assert.ok(restrictedAssignment.body);
    assert.equal(restrictedAssignment.body.staffCategory, null);
    const [restrictedRow] = await db.select().from(staffTable).where(eq(staffTable.id, restrictedStaffId));
    assert.equal(restrictedRow.staffCategory, "__no_staff_dashboard__");
    assert.deepEqual(restrictedRow.permissions, []);
    assert.equal(
      (await call("/admin/staff-categories/legacy_finance", "DELETE", undefined, true)).status,
      409,
      "a built-in category with assigned staff cannot be deleted",
    );

    await pool.query(
      `INSERT INTO staff_category_assignments (staff_id, category_key) VALUES ($1, $2)`,
      [staffId, categoryKey],
    );

    const allRights = [...CATEGORY_RIGHTS];
    const saved = await call(`/admin/staff-categories/${categoryKey}`, "PUT", {
      permissions: allRights,
      description: "All current staff rights",
      applyToStaff: false,
    }, true);
    assert.equal(saved.status, 200);
    assert.ok(saved.body);
    assert.equal(saved.body.applied, 1, "changed defaults apply even when an older client sends applyToStaff=false");
    const list = await call("/admin/staff-categories", "GET", undefined, true);
    assert.ok(list.body);
    const category = list.body.categories.find((item: { key: string }) => item.key === categoryKey);
    assert.deepEqual([...category.permissions].sort(), [...allRights].sort());

    const beforeApply = await db.select().from(staffTable).where(eq(staffTable.id, staffId));
    assert.deepEqual(
      [...beforeApply[0].permissions].sort(),
      allRights.filter((permission) => permission !== "pt.manage").sort(),
    );

    const rightsWithoutEnquiries = allRights.filter((permission) => permission !== "enquiry.manage");
    const applied = await call(`/admin/staff-categories/${categoryKey}`, "PUT", {
      permissions: rightsWithoutEnquiries,
      description: "Enquiry access removed",
      applyToStaff: true,
    }, true);
    assert.equal(applied.status, 200);
    assert.ok(applied.body);
    assert.equal(applied.body.applied, 1);

    const [updated] = await db.select().from(staffTable).where(eq(staffTable.id, staffId));
    assert.deepEqual(
      [...updated.permissions].sort(),
      rightsWithoutEnquiries.filter((permission) => permission !== "pt.manage").sort(),
    );
    assert.deepEqual(updated.journeyGymIds, journeyGymIds);
    assert.equal(updated.journeyRole, "corporate");

    const [assignedStaff] = await db.insert(staffTable).values({
      name: `Assigned category test ${tag}`,
      email: `assigned-category-${tag}@example.invalid`,
      passwordHash: "test-hash",
      staffCategory: "maintenance",
      permissions: [],
    }).returning({ id: staffTable.id });
    assignedStaffId = assignedStaff.id;
    const assignment = await call(`/admin/staff/${assignedStaffId}/category-key`, "PUT", {
      categoryKey,
    }, true);
    assert.equal(assignment.status, 200);
    const [assignedRow] = await db.select().from(staffTable).where(eq(staffTable.id, assignedStaffId));
    assert.deepEqual(
      [...assignedRow.permissions].sort(),
      rightsWithoutEnquiries.filter((permission) => permission !== "pt.manage").sort(),
      "a new category assignment receives saved category rights, subject to the PT roster guard",
    );

    await db.update(staffTable).set({ permissions: [] }).where(eq(staffTable.id, assignedStaffId));
    const repaired = await call(`/admin/staff-categories/${categoryKey}`, "PUT", {
      permissions: rightsWithoutEnquiries,
      repairEmptyStaff: true,
    }, true);
    assert.equal(repaired.status, 200);
    assert.equal(repaired.body?.repaired, 1, "repair fills only staff accounts with no individual grants");
    const [repairedRow] = await db.select().from(staffTable).where(eq(staffTable.id, assignedStaffId));
    assert.deepEqual(
      [...repairedRow.permissions].sort(),
      rightsWithoutEnquiries.filter((permission) => permission !== "pt.manage").sort(),
    );

    const explicitOverride = await call(`/admin/staff/${assignedStaffId}/category-key`, "PUT", {
      categoryKey,
      permissions: ["crm.billing"],
    }, true);
    assert.equal(explicitOverride.status, 200);
    const [overriddenRow] = await db.select().from(staffTable).where(eq(staffTable.id, assignedStaffId));
    assert.deepEqual(overriddenRow.permissions, ["crm.billing"], "explicit per-person choices survive category assignment");

    const dashboardChanged = await call(`/admin/staff-categories/${categoryKey}`, "PUT", {
      label: `Renamed ${tag}`,
      baseCategory: "general_trainer",
      permissions: rightsWithoutEnquiries,
      description: "Updated category dashboard",
      applyToStaff: false,
      applyDashboardToStaff: true,
    }, true);
    assert.equal(dashboardChanged.status, 200);
    assert.ok(dashboardChanged.body);
    assert.equal(dashboardChanged.body.applied, 0, "editing only the dashboard and description leaves current permissions alone");
    assert.equal(dashboardChanged.body.dashboardApplied, 2);
    const [movedStaff] = await db.select().from(staffTable).where(eq(staffTable.id, staffId));
    assert.equal(movedStaff.staffCategory, "general_trainer");
    const { rows: retainedAssignment } = await pool.query<{ categoryKey: string }>(
      `SELECT category_key AS "categoryKey" FROM staff_category_assignments WHERE staff_id = $1`,
      [staffId],
    );
    assert.equal(retainedAssignment[0]?.categoryKey, categoryKey);
    const renamedCategories = await call("/admin/staff-categories", "GET", undefined, true);
    assert.ok(renamedCategories.body);
    const renamedCategory = renamedCategories.body.categories.find((item: { key: string }) => item.key === categoryKey);
    assert.equal(renamedCategory.label, `Renamed ${tag}`);
    assert.equal(renamedCategory.baseCategory, "general_trainer");

    salesCategoryTouched = true;
    const renamedBuiltin = await call("/admin/staff-categories/sales_experts", "PUT", {
      label: `Sales team ${tag}`,
      baseCategory: "technicians",
      permissions: categoryByKey.get("sales_experts")?.permissions ?? [],
      description: "Renamed built-in test",
      applyToStaff: false,
      applyDashboardToStaff: false,
    }, true);
    assert.equal(renamedBuiltin.status, 200);
    const afterBuiltinEdit = await call("/admin/staff-categories", "GET", undefined, true);
    assert.ok(afterBuiltinEdit.body);
    const salesCategory = afterBuiltinEdit.body.categories.find((item: { key: string }) => item.key === "sales_experts");
    assert.equal(salesCategory.label, `Sales team ${tag}`);
    assert.equal(salesCategory.baseCategory, "technicians");

    const leadRequest = await call("/staff/leads", "GET", undefined, false, staffId);
    assert.equal(leadRequest.status, 403);
    assert.ok(leadRequest.body);
    assert.equal(leadRequest.body.required, "enquiry.manage");

    const scope = { actor: `staff:${staffId}`, gyms: updated.journeyGymIds, manage: true };
    assert.equal(journeyInScope(scope, { gym_id: journeyGymIds[0] }), true);
    assert.equal(journeyInScope(scope, { gym_id: journeyGymIds[0] + 2 }), false);

    assert.equal(
      (await call(`/admin/staff-categories/${categoryKey}`, "DELETE", undefined, true)).status,
      409,
      "a custom category with assigned staff cannot be deleted",
    );
    const unusedBuiltin = categories.find((category) => !category.isCustom && category.staffCount === 0);
    if (unusedBuiltin) {
      retiredBuiltinKey = unusedBuiltin.key;
      const deletedBuiltin = await call(`/admin/staff-categories/${unusedBuiltin.key}`, "DELETE", undefined, true);
      assert.equal(deletedBuiltin.status, 200);
      assert.ok(deletedBuiltin.body);
      assert.equal(deletedBuiltin.body.retired, true);
      const afterDelete = await call("/admin/staff-categories", "GET", undefined, true);
      assert.ok(afterDelete.body);
      assert.equal(afterDelete.body.categories.some((category: { key: string }) => category.key === unusedBuiltin.key), false);
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (staffId !== null) {
      await pool.query("DELETE FROM staff_category_assignments WHERE staff_id = $1", [staffId]);
      await db.delete(staffTable).where(eq(staffTable.id, staffId));
    }
    if (assignedStaffId !== null) {
      await pool.query("DELETE FROM staff_category_assignments WHERE staff_id = $1", [assignedStaffId]);
      await db.delete(staffTable).where(eq(staffTable.id, assignedStaffId));
    }
    if (restrictedStaffId !== null) {
      await pool.query("DELETE FROM staff_category_assignments WHERE staff_id = $1", [restrictedStaffId]);
      await db.delete(staffTable).where(eq(staffTable.id, restrictedStaffId));
    }
    if (categoryKey) {
      await pool.query("DELETE FROM staff_category_rights WHERE key = $1", [categoryKey]);
    }
    if (retiredBuiltinKey) {
      await pool.query(
        `UPDATE staff_category_rights SET is_active = true WHERE key = $1`,
        [retiredBuiltinKey],
      );
    }
    if (salesCategoryTouched) {
      if (originalSalesCategory) {
        await pool.query(
          `UPDATE staff_category_rights
           SET label = $1, base_category = $2, permissions = $3, description = $4,
               is_custom = $5, is_active = $6
           WHERE key = 'sales_experts'`,
          [
            originalSalesCategory.label,
            originalSalesCategory.baseCategory,
            originalSalesCategory.permissions,
            originalSalesCategory.description,
            originalSalesCategory.isCustom,
            originalSalesCategory.isActive,
          ],
        );
      } else {
        await pool.query(`DELETE FROM staff_category_rights WHERE key = 'sales_experts'`);
      }
    }
  }
});
