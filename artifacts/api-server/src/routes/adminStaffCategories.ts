import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { pool } from "@workspace/db";
import { requireAdmin } from "../lib/adminAuth";
import { expandLegacyStaffPermissions, STAFF_PERMISSIONS } from "../lib/staffAuth";
import { PARTNER_ACCESS_FEATURES, STAFF_ACCESS_FEATURES } from "../lib/accessCatalog";
import {
  canonicalStaffCategoryLabel,
  STAFF_CATEGORY_OPTIONS,
  isStaffCategory,
  type StaffCategory,
} from "../lib/staffCategories";

import {
  enforceStaffCategoryPermissionCeiling,
  isRestrictedLegacyCategory,
} from "../lib/staffCategoryPolicy";

/**
 * Admin-managed staff categories and the default rights each one grants.
 * Built-in dashboard categories and legacy labels live in code with default rights;
 * rows are written only after an admin edits one. Custom categories work like one
 * built-in dashboard (or the restricted no-dashboard option). Staff keep
 * `staff.staff_category` = the dashboard category; alternate labels are recorded
 * in `staff_category_assignments`.
 */
const router: IRouter = Router();
// The existing table is NOT NULL; this sentinel represents a deliberately restricted category.
const NO_STAFF_DASHBOARD = "__no_staff_dashboard__";

/** Keep category defaults aligned with every server-enforced staff permission. */
export const CATEGORY_RIGHTS = STAFF_PERMISSIONS;
const RIGHTS = new Set<string>(CATEGORY_RIGHTS);

// Every staff portal previously opened its dashboard and tickets without a
// switch; keep those on by default so the per-page switches change nothing.
const BASE_PAGES = ["staff.dashboard", "tickets.manage"];
const SALES_RIGHTS = ["crm.billing", "enquiry.manage", "enquiry_calls.manage", "clients.manage", "client_renewals.manage", "new_joiners.manage", "member.personal_info.edit", "sales.dashboard", "sales.target"];

const BUILT_IN_DEFAULT_RIGHTS: Record<StaffCategory, string[]> = {
  club_manager: [...BASE_PAGES],
  assistant_club_manager: [...BASE_PAGES],
  sales_experts: [...BASE_PAGES, ...SALES_RIGHTS],
  fitness_manager: [...BASE_PAGES],
  member_coordinator: [...BASE_PAGES],
  maintenance: [...BASE_PAGES],
  technicians: [...BASE_PAGES],
  pt_trainer: [...BASE_PAGES, "pt.manage"],
  general_trainer: [...BASE_PAGES, "trainer.dashboard"],
  self_experts: [...BASE_PAGES, "trainer.dashboard"],
  finance: [...BASE_PAGES],
  hr: [...BASE_PAGES],
  dietician: [...BASE_PAGES],
  physiotherapist: [...BASE_PAGES],
};

const BUILT_IN_DESCRIPTIONS: Record<StaffCategory, string> = {
  club_manager: "Branch leadership workspace; access is set by Admin.",
  assistant_club_manager: "Assistant branch leadership workspace; access is set by Admin.",
  sales_experts: "Sales Manager workspace for branch enquiries and memberships.",
  fitness_manager: "Fitness operations workspace; access is set by Admin.",
  member_coordinator: "Member coordination workspace; access is set by Admin.",
  maintenance: "Housekeeping workspace for branch facility operations.",
  technicians: "Handles equipment and devices.",
  pt_trainer: "Personal trainers working with assigned members.",
  general_trainer: "General trainers helping members on the branch floor.",
  self_experts: "Combined general and personal trainer workspace.",
  finance: "Finance workspace; access is set by Admin.",
  hr: "Human resources workspace; access is set by Admin.",
  dietician: "Dieticians receiving member diet appointments.",
  physiotherapist: "Physiotherapists receiving member physio appointments.",
};

let ensured: Promise<void> | null = null;
function ensureTables(): Promise<void> {
  ensured ??= (async () => {
    await pool.query(`CREATE TABLE IF NOT EXISTS staff_category_rights (
      key text PRIMARY KEY,
      label text NOT NULL,
      base_category text NOT NULL,
      permissions text[] NOT NULL DEFAULT '{}',
      description text NOT NULL DEFAULT '',
      is_custom boolean NOT NULL DEFAULT false,
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await pool.query(`ALTER TABLE staff_category_rights ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true`);
    await pool.query(`CREATE TABLE IF NOT EXISTS staff_category_assignments (
      staff_id integer PRIMARY KEY,
      category_key text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
  })().catch((error) => {
    ensured = null;
    throw error;
  });
  return ensured;
}

type CategoryRow = {
  key: string;
  label: string;
  baseCategory: StaffCategory | null;
  permissions: string[];
  description: string;
  isCustom: boolean;
  isActive: boolean;
};

/** Legacy job labels, excluding global admin privilege levels. */
const LEGACY_CATEGORY_DEFAULTS: CategoryRow[] = [
  { key: "legacy_finance", label: "Finance (restricted legacy)", baseCategory: null, permissions: [], description: "Legacy restricted access; use the Finance dashboard category for new staff.", isCustom: false, isActive: true },
  { key: "legacy_training", label: "Training", baseCategory: "general_trainer", permissions: [], description: "Training staff using the general trainer workspace.", isCustom: false, isActive: true },
  { key: "legacy_sales", label: "Sales", baseCategory: "sales_experts", permissions: [...BASE_PAGES, ...SALES_RIGHTS], description: "Sales staff using the existing enquiries and sales access.", isCustom: false, isActive: true },
  { key: "legacy_client_management", label: "Client Management", baseCategory: null, permissions: [], description: "Restricted access until client-management rights are assigned.", isCustom: false, isActive: true },
  { key: "legacy_customer_service", label: "Customer Service", baseCategory: null, permissions: [], description: "Restricted access until customer-service rights are assigned.", isCustom: false, isActive: true },
  { key: "legacy_housekeeping", label: "Housekeeping (legacy)", baseCategory: "maintenance", permissions: [], description: "Legacy category; new staff should use the Housekeeping dashboard category.", isCustom: false, isActive: true },
  { key: "legacy_marketing", label: "Marketing", baseCategory: null, permissions: [], description: "Restricted access; available content tools are not limited to the assigned branch.", isCustom: false, isActive: true },
  { key: "legacy_after_sales_client_service", label: "After Sales Client Service", baseCategory: null, permissions: [], description: "Restricted access until after-sales rights are assigned.", isCustom: false, isActive: true },
  { key: "legacy_group_class_instructor", label: "Group Class Instructor", baseCategory: "general_trainer", permissions: [], description: "Instructors using the general trainer workspace.", isCustom: false, isActive: true },
  { key: "legacy_corporate_enquiry", label: "Corporate Enquiry", baseCategory: null, permissions: [], description: "Restricted access until corporate-enquiry rights are assigned.", isCustom: false, isActive: true },
];

// These teams have no currently approved permission that is safe for their
// assigned-branch scope. Keep their built-in categories restricted even if an
// older saved category row or an admin request contains broader rights.
function cleanCategoryRights(key: string, input: unknown): string[] {
  return expandLegacyStaffPermissions(
    enforceStaffCategoryPermissionCeiling(key, cleanRights(input)),
  );
}

async function loadCategories(): Promise<CategoryRow[]> {
  await ensureTables();
  const { rows: storedRows } = await pool.query<Omit<CategoryRow, "baseCategory"> & { baseCategory: string }>(
    `SELECT key, label, base_category AS "baseCategory", permissions, description,
            is_custom AS "isCustom", is_active AS "isActive"
     FROM staff_category_rights ORDER BY created_at`,
  );
  const rows: CategoryRow[] = storedRows
    .filter((row) => row.baseCategory === NO_STAFF_DASHBOARD || isStaffCategory(row.baseCategory))
    .map((row) => ({
      ...row,
      baseCategory: row.baseCategory === NO_STAFF_DASHBOARD ? null : row.baseCategory as StaffCategory,
    }));
  const saved = new Map(rows.map((row) => [row.key, row]));
  const builtIns: CategoryRow[] = STAFF_CATEGORY_OPTIONS.map((option) => {
    const row = saved.get(option.value);
    return {
      key: option.value,
      label: canonicalStaffCategoryLabel(option.value, row?.label) ?? option.label,
      baseCategory: row?.baseCategory ?? option.value,
      permissions: expandLegacyStaffPermissions(
        row ? row.permissions : BUILT_IN_DEFAULT_RIGHTS[option.value],
      ),
      description: row?.description || BUILT_IN_DESCRIPTIONS[option.value],
      isCustom: false,
      isActive: row?.isActive ?? true,
    };
  });
  const legacyCategories = LEGACY_CATEGORY_DEFAULTS.map((fallback) => {
    const row = saved.get(fallback.key);
    return row
      ? {
          ...fallback,
          label: row.label || fallback.label,
          baseCategory: row.baseCategory,
          permissions: cleanCategoryRights(fallback.key, row.permissions),
          description: row.description || fallback.description,
          isActive: row.isActive,
        }
      : fallback;
  });
  return [
    ...builtIns,
    ...legacyCategories,
    ...rows
      .filter((row) => row.isCustom && !LEGACY_CATEGORY_DEFAULTS.some((fallback) => fallback.key === row.key))
      .map((row) => ({ ...row, permissions: expandLegacyStaffPermissions(row.permissions) })),
  ].filter((category) => category.isActive);
}

/** Staff ids per category key (custom assignment wins over the dashboard category). */
async function staffByCategory(): Promise<{
  byStaff: Record<number, string>;
  counts: Record<string, number>;
  emptyPermissionCounts: Record<string, number>;
}> {
  await ensureTables();
  const { rows } = await pool.query<{
    id: number;
    key: string | null;
    emptyActive: boolean;
  }>(
    `SELECT s.id,
            COALESCE(a.category_key, s.staff_category) AS key,
            (s.is_active = true AND s.archived_at IS NULL AND cardinality(COALESCE(s.permissions, '{}'::text[])) = 0) AS "emptyActive"
     FROM staff s LEFT JOIN staff_category_assignments a ON a.staff_id = s.id`,
  );
  const byStaff: Record<number, string> = {};
  const counts: Record<string, number> = {};
  const emptyPermissionCounts: Record<string, number> = {};
  for (const row of rows) {
    if (!row.key) continue;
    byStaff[row.id] = row.key;
    counts[row.key] = (counts[row.key] ?? 0) + 1;
    if (row.emptyActive) {
      emptyPermissionCounts[row.key] = (emptyPermissionCounts[row.key] ?? 0) + 1;
    }
  }
  return { byStaff, counts, emptyPermissionCounts };
}

const cleanRights = (input: unknown) =>
  Array.isArray(input)
    ? [...new Set(input.filter(
        (p): p is string => typeof p === "string" && (RIGHTS.has(p) || p === "lead.manage"),
      ))]
    : [];

router.get("/admin/staff-categories", requireAdmin, async (_req: Request, res: Response): Promise<void> => {
  const [categories, staff] = await Promise.all([loadCategories(), staffByCategory()]);
  res.json({
    rights: STAFF_ACCESS_FEATURES,
    partnerRights: PARTNER_ACCESS_FEATURES,
    categories: categories.map((category) => ({
      ...category,
      staffCount: staff.counts[category.key] ?? 0,
      emptyPermissionCount: staff.emptyPermissionCounts[category.key] ?? 0,
    })),
    assignments: staff.byStaff,
  });
});

const MAX_CATEGORY_LABEL_LENGTH = 80;
const MAX_CATEGORY_DESCRIPTION_LENGTH = 240;

const createSchema = z.object({
  label: z
    .string()
    .trim()
    .min(2, "Category name must be at least 2 characters")
    .max(MAX_CATEGORY_LABEL_LENGTH, `Category name must be ${MAX_CATEGORY_LABEL_LENGTH} characters or fewer`),
  baseCategory: z.union([
    z.string().refine(isStaffCategory, "Choose a valid staff dashboard"),
    z.null(),
  ]),
  permissions: z.unknown(),
  description: z
    .string()
    .trim()
    .max(MAX_CATEGORY_DESCRIPTION_LENGTH, `Description must be ${MAX_CATEGORY_DESCRIPTION_LENGTH} characters or fewer`)
    .optional(),
});

router.post("/admin/staff-categories", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const parsed = createSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid category" });
    return;
  }
  const existing = await loadCategories();
  const label = parsed.data.label;
  if (existing.some((category) => category.label.toLowerCase() === label.toLowerCase())) {
    res.status(409).json({ error: "A category with this name already exists" });
    return;
  }
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30) || "category";
  const key = `custom_${slug}_${Date.now().toString(36)}`;
  await pool.query(
    `INSERT INTO staff_category_rights (key, label, base_category, permissions, description, is_custom)
     VALUES ($1, $2, $3, $4, $5, true)`,
    [key, label, parsed.data.baseCategory ?? NO_STAFF_DASHBOARD, expandLegacyStaffPermissions(cleanRights(parsed.data.permissions)), parsed.data.description ?? ""],
  );
  res.status(201).json({ key });
});

const updateSchema = z.object({
  label: z
    .string()
    .trim()
    .min(2, "Category name must be at least 2 characters")
    .max(MAX_CATEGORY_LABEL_LENGTH, `Category name must be ${MAX_CATEGORY_LABEL_LENGTH} characters or fewer`)
    .optional(),
  baseCategory: z.union([
    z.string().refine(isStaffCategory, "Choose a valid staff dashboard"),
    z.null(),
  ]).optional(),
  permissions: z.unknown(),
  description: z
    .string()
    .trim()
    .max(MAX_CATEGORY_DESCRIPTION_LENGTH, `Description must be ${MAX_CATEGORY_DESCRIPTION_LENGTH} characters or fewer`)
    .optional(),
  applyDashboardToStaff: z.boolean().optional(),
  repairEmptyStaff: z.boolean().optional(),
});

router.put("/admin/staff-categories/:key", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const parsed = updateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid category" });
    return;
  }
  const key = String(req.params.key);
  const categories = await loadCategories();
  const category = categories.find((item) => item.key === key);
  if (!category) {
    res.status(404).json({ error: "Category not found" });
    return;
  }
  const rights = cleanCategoryRights(key, parsed.data.permissions);
  const categoryPermissionsChanged =
    rights.length !== category.permissions.length ||
    rights.some((permission) => !category.permissions.includes(permission));
  const label = parsed.data.label ?? category.label;
  if (categories.some((item) => item.key !== key && item.label.toLowerCase() === label.toLowerCase())) {
    res.status(409).json({ error: "A category with this name already exists" });
    return;
  }
  const baseCategory = parsed.data.baseCategory === undefined
    ? category.baseCategory
    : parsed.data.baseCategory;
  const storedBaseCategory = baseCategory ?? NO_STAFF_DASHBOARD;
  const description = parsed.data.description ?? category.description;

  let applied = 0;
  let dashboardApplied = 0;
  let repaired = 0;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO staff_category_rights (key, label, base_category, permissions, description, is_custom)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (key) DO UPDATE SET label = EXCLUDED.label, base_category = EXCLUDED.base_category,
         permissions = EXCLUDED.permissions, description = EXCLUDED.description, updated_at = now()`,
      [key, label, storedBaseCategory, rights, description, category.isCustom],
    );

    if (parsed.data.applyDashboardToStaff && baseCategory !== category.baseCategory) {
      const assigned = await client.query<{ id: number }>(
        `SELECT s.id
         FROM staff s
         LEFT JOIN staff_category_assignments a ON a.staff_id = s.id
         WHERE COALESCE(a.category_key, s.staff_category) = $1
         FOR UPDATE OF s`,
        [key],
      );
      const staffIds = assigned.rows.map((row) => row.id);
      if (staffIds.length) {
        await client.query(
          `UPDATE staff SET staff_category = $1 WHERE id = ANY($2::integer[])`,
          [storedBaseCategory, staffIds],
        );
        if (key === storedBaseCategory) {
          await client.query(
            `DELETE FROM staff_category_assignments
             WHERE staff_id = ANY($1::integer[]) AND category_key = $2`,
            [staffIds, key],
          );
        } else {
          await client.query(
            `INSERT INTO staff_category_assignments (staff_id, category_key)
             SELECT unnest($1::integer[]), $2
             ON CONFLICT (staff_id) DO UPDATE
             SET category_key = EXCLUDED.category_key, updated_at = now()`,
            [staffIds, key],
          );
        }
        dashboardApplied = staffIds.length;
      }
    }

    if (categoryPermissionsChanged || isRestrictedLegacyCategory(key)) {
      // Changed category defaults automatically replace category-controlled rights for current staff.
      const result = await client.query(
        isRestrictedLegacyCategory(key)
          ? `UPDATE staff s SET permissions = '{}'
             WHERE COALESCE((SELECT a.category_key FROM staff_category_assignments a WHERE a.staff_id = s.id), s.staff_category) = $1`
          : `UPDATE staff s SET permissions = ARRAY(
               SELECT DISTINCT p FROM unnest(
                 ARRAY(SELECT x FROM unnest(COALESCE(s.permissions, '{}'::text[])) x WHERE x <> 'lead.manage' AND NOT (x = ANY($2::text[])))
                 || ARRAY(SELECT r FROM unnest($3::text[]) r WHERE r <> 'pt.manage' OR COALESCE(s.yoactiv_staff_id, '') <> '')
               ) p)
             WHERE COALESCE((SELECT a.category_key FROM staff_category_assignments a WHERE a.staff_id = s.id), s.staff_category) = $1`,
        isRestrictedLegacyCategory(key) ? [key] : [key, [...CATEGORY_RIGHTS], rights],
      );
      applied = result.rowCount ?? 0;
    }

    // Existing accounts can predate category assignment or have no individual
    // grants saved. This explicit repair fills only empty permission arrays;
    // it never overwrites a staff member's non-empty per-person choices.
    if (parsed.data.repairEmptyStaff && rights.length > 0) {
      const result = await client.query(
        `UPDATE staff s
            SET permissions = ARRAY(
              SELECT DISTINCT p
                FROM unnest($2::text[]) AS p
               WHERE p <> 'pt.manage'
                  OR (
                    COALESCE(s.yoactiv_staff_id, '') <> ''
                    AND EXISTS (
                      SELECT 1
                        FROM gyms g
                       WHERE g.id = s.gym_id
                         AND g.yoactiv_branch_id IS NOT NULL
                    )
                  )
            )
          WHERE COALESCE(
              (SELECT a.category_key FROM staff_category_assignments a WHERE a.staff_id = s.id),
              s.staff_category
            ) = $1
            AND s.is_active = true
            AND s.archived_at IS NULL
            AND cardinality(COALESCE(s.permissions, '{}'::text[])) = 0
          RETURNING s.id`,
        [key, rights],
      );
      repaired = result.rowCount ?? 0;
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    req.log?.error({ err: error, categoryKey: key }, "Failed to update staff category");
    throw error;
  } finally {
    client.release();
  }
  res.json({ ok: true, applied, dashboardApplied, repaired });
});

router.delete("/admin/staff-categories/:key", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const key = String(req.params.key);
  const categories = await loadCategories();
  const category = categories.find((item) => item.key === key);
  if (!category) {
    res.status(404).json({ error: "Category not found or already deleted" });
    return;
  }
  const { counts } = await staffByCategory();
  if (counts[key]) {
    res.status(409).json({ error: `Move the ${counts[key]} staff in this category to another category first` });
    return;
  }
  if (category.isCustom) {
    await pool.query(`DELETE FROM staff_category_rights WHERE key = $1`, [key]);
    res.json({ ok: true, retired: false });
    return;
  }
  await pool.query(
    `INSERT INTO staff_category_rights (key, label, base_category, permissions, description, is_custom, is_active)
     VALUES ($1, $2, $3, $4, $5, false, false)
     ON CONFLICT (key) DO UPDATE SET is_active = false, updated_at = now()`,
    [key, category.label, category.baseCategory ?? NO_STAFF_DASHBOARD, category.permissions, category.description],
  );
  res.json({ ok: true, retired: true });
});

/** Put a staff member in a category: sets their dashboard category and remembers custom choices. */
router.put("/admin/staff/:id/category-key", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const staffId = Number(req.params.id);
  const parsed = z.object({
    categoryKey: z.string().min(1),
    permissions: z.array(z.string()).optional(),
  }).safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: "Select a valid staff category" });
    return;
  }
  const key = parsed.data.categoryKey;
  const category = (await loadCategories()).find((item) => item.key === key);
  if (!Number.isInteger(staffId) || staffId <= 0 || !category || !category.isActive) {
    res.status(400).json({ error: "Select a valid staff category" });
    return;
  }
  const client = await pool.connect();
  let effectivePermissions: string[] = [];
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{
      yoactivStaffId: string | null;
      yoactivBranchId: string | null;
    }>(
      `SELECT s.yoactiv_staff_id AS "yoactivStaffId",
              g.yoactiv_branch_id AS "yoactivBranchId"
         FROM staff s
    LEFT JOIN gyms g ON g.id = s.gym_id
        WHERE s.id = $1
        FOR UPDATE OF s`,
      [staffId],
    );
    const staff = rows[0];
    if (!staff) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Staff member not found" });
      return;
    }

    effectivePermissions = cleanCategoryRights(
      key,
      parsed.data.permissions ?? category.permissions,
    ).filter((permission) =>
      permission !== "pt.manage" ||
      (Boolean(staff.yoactivStaffId) && Boolean(staff.yoactivBranchId)),
    );
    await client.query(
      `UPDATE staff SET staff_category = $2, permissions = $3 WHERE id = $1`,
      [staffId, category.baseCategory ?? NO_STAFF_DASHBOARD, effectivePermissions],
    );
    if (category.isCustom || category.key !== category.baseCategory) {
      await client.query(
        `INSERT INTO staff_category_assignments (staff_id, category_key) VALUES ($1, $2)
         ON CONFLICT (staff_id) DO UPDATE SET category_key = EXCLUDED.category_key, updated_at = now()`,
        [staffId, key],
      );
    } else {
      await client.query(`DELETE FROM staff_category_assignments WHERE staff_id = $1`, [staffId]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  res.json({
    ok: true,
    staffCategory: category.baseCategory,
    appliedPermissions: effectivePermissions.length,
  });
});

export default router;
