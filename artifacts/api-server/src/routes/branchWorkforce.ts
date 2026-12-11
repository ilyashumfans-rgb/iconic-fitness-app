import { Router, type Request, type Response } from "express";
import { and, arrayContains, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { db, gymsTable, pool, staffTable } from "@workspace/db";
import {
  canonicalStaffCategoryLabel,
  STAFF_CATEGORY_OPTIONS,
  isStaffCategory,
} from "../lib/staffCategories";
import {
  CreatePartnerBranchWorkforceMemberBody,
  GetPartnerBranchWorkforceQueryParams,
  GetPartnerBranchTrainerRosterQueryParams,
  UpdatePartnerBranchWorkforceMemberBody,
  ResetPartnerBranchWorkforcePasswordBody,
} from "@workspace/api-zod";
import { requirePartner, requirePartnerOwner, requirePartnerPerm } from "../lib/partnerAuth";
import { hashPassword } from "../lib/adminAuth";
import { staffEmployeeCode } from "../lib/staffEmployeeCode";
import { normalizeOtpPhone } from "../lib/whatsappOtp";

const router = Router();
const NO_STAFF_DASHBOARD = "__no_staff_dashboard__";
const identity = {
  id: staffTable.id,
  name: staffTable.name,
  gymId: gymsTable.id,
  gymName: gymsTable.name,
  staffCategory: staffTable.staffCategory,
  isActive: staffTable.isActive,
};
const account = {
  ...identity,
  email: staffTable.email,
  username: staffTable.username,
  whatsappMobile: staffTable.whatsappMobile,
  permissions: staffTable.permissions,
  yoactivStaffId: staffTable.yoactivStaffId,
  employeeCode: staffTable.employeeCode,
};
let categoryTablesReady: Promise<void> | null = null;
function ensureCategoryTables(): Promise<void> {
  categoryTablesReady ??= (async () => {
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
    categoryTablesReady = null;
    throw error;
  });
  return categoryTablesReady;
}

function currentIstMonth(): string {
  return new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 7);
}

async function includeSavedCategoryLabels<T extends { id: number }>(
  rows: T[],
  partnerId: number,
  gymId: number,
): Promise<(T & { staffCategoryLabel: string | null; targetInr: number | null })[]> {
  if (!rows.length) return [];
  await ensureCategoryTables();
  const ids = rows.map((row) => row.id);
  const month = currentIstMonth();
  const [{ rows: labels }, { rows: targetRows }] = await Promise.all([
    pool.query<{
      staffId: number;
      categoryKey: string | null;
      label: string | null;
    }>(
      `SELECT s.id AS "staffId",
              COALESCE(assignments.category_key, s.staff_category) AS "categoryKey",
              categories.label
       FROM staff s
       INNER JOIN gyms g ON g.id = s.gym_id
       LEFT JOIN staff_category_assignments assignments ON assignments.staff_id = s.id
       LEFT JOIN staff_category_rights categories
         ON categories.key = COALESCE(assignments.category_key, s.staff_category)
       WHERE g.owner_partner_id = $1 AND g.id = $2 AND s.gym_id = g.id
         AND s.id = ANY($3::integer[])`,
      [partnerId, gymId, ids],
    ),
    pool.query<{ staffId: number; targetInr: number }>(
      `SELECT staff_id AS "staffId", target_inr AS "targetInr"
       FROM staff_sales_targets
       WHERE month = $1 AND staff_id = ANY($2::integer[])`,
      [month, ids],
    ),
  ]);
  const labelsByStaff = new Map(labels.map((row) => [
    row.staffId,
    canonicalStaffCategoryLabel(row.categoryKey ?? "", row.label),
  ]));
  const targetsByStaff = new Map(targetRows.map((row) => [row.staffId, row.targetInr]));
  return rows.map((row) => ({
    ...row,
    staffCategoryLabel: labelsByStaff.get(row.id) ?? null,
    targetInr: targetsByStaff.get(row.id) ?? null,
  }));
}

// This join is the source of ownership for every read and write. Existing
// staff IDs, passwords, trainer assignments and branch IDs are never copied.
function branchScope(partnerId: number, gymId: number) {
  return and(eq(gymsTable.ownerPartnerId, partnerId), eq(gymsTable.id, gymId));
}

async function ownedBranch(req: Request, res: Response): Promise<number | null> {
  const query = GetPartnerBranchWorkforceQueryParams.safeParse(req.query);
  if (!query.success || !Number.isSafeInteger(query.data.gymId)) {
    res.status(400).json({ error: "A valid branch gymId is required." });
    return null;
  }
  const [gym] = await db.select({ id: gymsTable.id }).from(gymsTable)
    .where(branchScope(req.session.partnerId!, query.data.gymId));
  if (!gym) {
    res.status(403).json({ error: "This branch does not belong to your account." });
    return null;
  }
  return gym.id;
}

router.get("/partner/branch-workforce/branches", requirePartner, requirePartnerPerm("partner.workforce.manage"), async (req, res) => {
  const branches = await db.select({ id: gymsTable.id, name: gymsTable.name }).from(gymsTable)
    .where(eq(gymsTable.ownerPartnerId, req.session.partnerId!))
    .orderBy(asc(gymsTable.name), asc(gymsTable.id));
  res.json(branches);
});

router.get("/partner/branch-workforce/categories", requirePartner, requirePartnerOwner, async (_req, res) => {
  await ensureCategoryTables();
  const { rows: savedCategories } = await pool.query<{
    key: string;
    label: string;
    baseCategory: string;
    isCustom: boolean;
    isActive: boolean;
  }>(
    `SELECT key, label, base_category AS "baseCategory", is_custom AS "isCustom", is_active AS "isActive"
     FROM staff_category_rights
     ORDER BY label, key`,
  );
  const savedByKey = new Map(savedCategories.map((category) => [category.key, category]));
  const categories = new Map<string, { key: string; label: string; baseCategory: string | null }>();
  for (const category of STAFF_CATEGORY_OPTIONS) {
    const saved = savedByKey.get(category.value);
    if (saved?.isActive === false) continue;
    const baseCategory = saved?.baseCategory === NO_STAFF_DASHBOARD
      ? null
      : saved?.baseCategory && isStaffCategory(saved.baseCategory)
        ? saved.baseCategory
        : category.value;
    categories.set(category.value, {
      key: category.value,
      label: canonicalStaffCategoryLabel(category.value, saved?.label) ?? category.label,
      baseCategory,
    });
  }
  for (const category of savedCategories) {
    if (!category.isCustom || !category.isActive) continue;
    if (category.baseCategory !== NO_STAFF_DASHBOARD && !isStaffCategory(category.baseCategory)) continue;
    categories.set(category.key, {
      key: category.key,
      label: category.label,
      baseCategory: category.baseCategory === NO_STAFF_DASHBOARD ? null : category.baseCategory,
    });
  }
  res.json([...categories.values()]);
});

router.get("/partner/branch-workforce", requirePartner, requirePartnerOwner, async (req, res) => {
  const gymId = await ownedBranch(req, res);
  if (gymId === null) return;
  const rows = await db.select(account).from(staffTable)
    .innerJoin(gymsTable, eq(staffTable.gymId, gymsTable.id))
    .where(and(branchScope(req.session.partnerId!, gymId), isNull(staffTable.archivedAt)))
    .orderBy(asc(staffTable.name), asc(staffTable.id));
  res.json(await includeSavedCategoryLabels(rows, req.session.partnerId!, gymId));
});

// Branch owners add new staff logins to their own branch with a category.
// Admin-only rights (permissions, YoActiv trainer link) stay with the admin team.
router.post("/partner/branch-workforce", requirePartner, requirePartnerOwner, async (req, res) => {
  const gymId = await ownedBranch(req, res);
  if (gymId === null) return;
  const input = CreatePartnerBranchWorkforceMemberBody.strict().safeParse(req.body);
  if (!input.success || input.data.name.trim().length < 2) {
    res.status(400).json({ error: "Enter a name, a valid email, a WhatsApp mobile, a password of at least 6 characters and a staff category." });
    return;
  }
  await ensureCategoryTables();
  const builtinCategory = STAFF_CATEGORY_OPTIONS.find((category) => category.value === input.data.categoryKey);
  const { rows: savedCategories } = await pool.query<{
    key: string;
    baseCategory: string;
    isCustom: boolean;
    isActive: boolean;
  }>(
    `SELECT key, base_category AS "baseCategory", is_custom AS "isCustom", is_active AS "isActive"
     FROM staff_category_rights
     WHERE key = $1`,
    [input.data.categoryKey],
  );
  const savedCategory = savedCategories[0];
  const inactiveBuiltin = Boolean(builtinCategory && savedCategory?.isActive === false);
  const invalidCustom = !builtinCategory && (
    !savedCategory ||
    !savedCategory.isCustom ||
    !savedCategory.isActive ||
    (savedCategory.baseCategory !== NO_STAFF_DASHBOARD && !isStaffCategory(savedCategory.baseCategory))
  );
  if (inactiveBuiltin || invalidCustom) {
    res.status(400).json({ error: "Select a current staff category from the admin list." });
    return;
  }
  const baseCategory = builtinCategory
    ? savedCategory?.baseCategory === NO_STAFF_DASHBOARD
      ? NO_STAFF_DASHBOARD
      : savedCategory?.baseCategory && isStaffCategory(savedCategory.baseCategory)
        ? savedCategory.baseCategory
        : builtinCategory.value
    : savedCategory!.baseCategory === NO_STAFF_DASHBOARD
      ? NO_STAFF_DASHBOARD
      : savedCategory!.baseCategory;
  const categoryAssignmentKey = baseCategory === input.data.categoryKey ? null : input.data.categoryKey;
  const rawUsername = (input.data.username ?? "").trim().toLowerCase();
  if (rawUsername && (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(rawUsername) || rawUsername.includes("@"))) {
    res.status(400).json({ error: "Username must be 3-30 characters: letters, numbers, dot, dash or underscore." });
    return;
  }
  const whatsappMobile = normalizeOtpPhone(input.data.whatsappMobile.trim());
  if (!whatsappMobile) {
    res.status(400).json({ error: "Enter a valid 10-digit Indian WhatsApp mobile number." });
    return;
  }
  const passwordHash = await hashPassword(input.data.password);
  let createdId: number;
  try {
    const { rows } = await pool.query<{ id: number }>(
      `WITH created AS (
         INSERT INTO staff
           (name, email, username, gym_id, staff_category, password_hash, permissions, is_active, whatsapp_mobile)
         VALUES ($1, $2, $3, $4, $5, $6, '{}', true, $8)
         RETURNING id
       ),
       category_assignment AS (
         INSERT INTO staff_category_assignments (staff_id, category_key)
         SELECT id, $7 FROM created WHERE $7::text IS NOT NULL
         RETURNING staff_id
       )
       SELECT id FROM created`,
      [
        input.data.name.trim(),
        input.data.email.toLowerCase().trim(),
        rawUsername || null,
        gymId,
        baseCategory,
        passwordHash,
        categoryAssignmentKey,
        whatsappMobile,
      ],
    );
    createdId = rows[0]!.id;
  } catch (error) {
    const code = (error as { code?: string; cause?: { code?: string } })?.code ??
      (error as { cause?: { code?: string } })?.cause?.code;
    if (code === "23505") {
      res.status(409).json({ error: "A staff member with this email, username or WhatsApp mobile already exists." });
      return;
    }
    throw error;
  }
  await db
    .update(staffTable)
    .set({ employeeCode: staffEmployeeCode(createdId) })
    .where(eq(staffTable.id, createdId))
    .returning({ id: staffTable.id });
  if (typeof input.data.targetInr === "number" && Number.isSafeInteger(input.data.targetInr) && input.data.targetInr > 0) {
    const month = currentIstMonth();
    await pool.query(
      `INSERT INTO staff_sales_targets (staff_id, month, target_inr)
       VALUES ($1, $2, $3)
       ON CONFLICT (staff_id, month) DO UPDATE SET target_inr = EXCLUDED.target_inr, updated_at = now()`,
      [createdId, month, input.data.targetInr],
    );
  }
  const [row] = await db.select(account).from(staffTable)
    .innerJoin(gymsTable, eq(staffTable.gymId, gymsTable.id))
    .where(and(eq(staffTable.id, createdId), branchScope(req.session.partnerId!, gymId)));
  res.status(201).json((await includeSavedCategoryLabels(row ? [row] : [], req.session.partnerId!, gymId))[0]);
});

router.patch("/partner/branch-workforce/:id", requirePartner, requirePartnerOwner, async (req, res) => {
  const gymId = await ownedBranch(req, res);
  if (gymId === null) return;
  const id = Number(req.params.id);
  const input = UpdatePartnerBranchWorkforceMemberBody.strict().safeParse(req.body);
  if (!Number.isSafeInteger(id) || id <= 0 || !input.success ||
      !Object.keys(input.data).length ||
      (input.data.name !== undefined && input.data.name.trim().length < 2)) {
    res.status(400).json({ error: "Provide a valid account and a name, email, username, WhatsApp mobile, category or active status. Branch and permissions cannot be changed here." });
    return;
  }
  const rawUsername = input.data.username?.trim().toLowerCase();
  if (rawUsername && !/^[a-z0-9][a-z0-9._-]{2,29}$/.test(rawUsername)) {
    res.status(400).json({ error: "Username must be 3-30 characters: letters, numbers, dot, dash or underscore." });
    return;
  }
  const email = input.data.email?.trim().toLowerCase();
  if (input.data.email !== undefined) {
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: "Enter a valid email address." });
      return;
    }
    // The unique index is case-sensitive; also block case-only duplicates.
    const { rows: clash } = await pool.query(
      "SELECT 1 FROM staff WHERE lower(email) = $1 AND id <> $2 LIMIT 1",
      [email, id],
    );
    if (clash.length) {
      res.status(409).json({ error: "Another staff account already uses that email." });
      return;
    }
  }
  let whatsappMobile: string | null | undefined;
  if (input.data.whatsappMobile !== undefined) {
    const raw = input.data.whatsappMobile.trim();
    whatsappMobile = raw ? normalizeOtpPhone(raw) : null;
    if (raw && !whatsappMobile) {
      res.status(400).json({ error: "Enter a valid 10-digit Indian WhatsApp mobile number." });
      return;
    }
  }
  if (input.data.staffCategory !== undefined) {
    await ensureCategoryTables();
    const { rows: categoryRows } = await pool.query<{ isActive: boolean }>(
      `SELECT is_active AS "isActive"
       FROM staff_category_rights
       WHERE key = $1 AND is_custom = false`,
      [input.data.staffCategory],
    );
    if (categoryRows[0]?.isActive === false) {
      res.status(400).json({ error: "That staff category was deleted. Choose an active category." });
      return;
    }
  }
  const ownedIds = db.select({ id: gymsTable.id }).from(gymsTable)
    .where(branchScope(req.session.partnerId!, gymId));
  const staffPatch = {
    ...(input.data.name !== undefined ? { name: input.data.name.trim() } : {}),
    ...(email !== undefined ? { email } : {}),
    ...(input.data.username !== undefined ? { username: rawUsername || null } : {}),
    ...(whatsappMobile !== undefined ? { whatsappMobile } : {}),
    ...(input.data.isActive !== undefined ? { isActive: input.data.isActive } : {}),
    ...(input.data.staffCategory !== undefined ? { staffCategory: input.data.staffCategory } : {}),
  };
  let updated: { id: number } | undefined;
  try {
    if (Object.keys(staffPatch).length > 0) {
      [updated] = await db.update(staffTable)
        .set(staffPatch)
        .where(and(eq(staffTable.id, id), eq(staffTable.gymId, gymId), isNull(staffTable.archivedAt), inArray(staffTable.gymId, ownedIds)))
        .returning({ id: staffTable.id });
    } else {
      [updated] = await db.select({ id: staffTable.id }).from(staffTable)
        .where(and(eq(staffTable.id, id), eq(staffTable.gymId, gymId), isNull(staffTable.archivedAt), inArray(staffTable.gymId, ownedIds)));
    }
  } catch (error) {
    const code = (error as { code?: string; cause?: { code?: string } })?.code ??
      (error as { cause?: { code?: string } })?.cause?.code;
    if (code === "23505") {
      res.status(409).json({ error: "That email, username or WhatsApp mobile is already in use." });
      return;
    }
    throw error;
  }
  if (!updated) {
    res.status(404).json({ error: "Staff account not found in this branch." });
    return;
  }
  if (input.data.targetInr !== undefined) {
    const month = currentIstMonth();
    if (input.data.targetInr === null) {
      await pool.query(
        `DELETE FROM staff_sales_targets WHERE staff_id = $1 AND month = $2`,
        [id, month],
      );
    } else if (Number.isSafeInteger(input.data.targetInr) && input.data.targetInr > 0) {
      await pool.query(
        `INSERT INTO staff_sales_targets (staff_id, month, target_inr)
         VALUES ($1, $2, $3)
         ON CONFLICT (staff_id, month) DO UPDATE SET target_inr = EXCLUDED.target_inr, updated_at = now()`,
        [id, month, input.data.targetInr],
      );
    }
  }
  const [row] = await db.select(account).from(staffTable)
    .innerJoin(gymsTable, eq(staffTable.gymId, gymsTable.id))
    .where(and(eq(staffTable.id, id), branchScope(req.session.partnerId!, gymId), isNull(staffTable.archivedAt)));
  if (!row) {
    res.status(404).json({ error: "Staff account is no longer available in this branch." });
    return;
  }
  res.json((await includeSavedCategoryLabels([row], req.session.partnerId!, gymId))[0]);
});

router.post("/partner/branch-workforce/:id/password", requirePartner, requirePartnerOwner, async (req, res) => {
  const id = Number(req.params.id);
  const input = ResetPartnerBranchWorkforcePasswordBody.safeParse(req.body);
  if (!Number.isSafeInteger(id) || id <= 0 || !input.success) {
    res.status(400).json({ error: "Enter a password with at least 6 characters." });
    return;
  }
  const gymId = input.data.gymId;
  const [gym] = await db.select({ id: gymsTable.id }).from(gymsTable)
    .where(branchScope(req.session.partnerId!, gymId));
  if (!gym) {
    res.status(403).json({ error: "This branch does not belong to your account." });
    return;
  }
  const ownedIds = db.select({ id: gymsTable.id }).from(gymsTable)
    .where(branchScope(req.session.partnerId!, gymId));
  const passwordHash = await hashPassword(input.data.password);
  const [updated] = await db.update(staffTable)
    .set({ passwordHash })
    .where(and(eq(staffTable.id, id), eq(staffTable.gymId, gymId), isNull(staffTable.archivedAt), inArray(staffTable.gymId, ownedIds)))
    .returning({ id: staffTable.id });
  if (!updated) {
    res.status(404).json({ error: "Staff account not found in this branch." });
    return;
  }
  res.json({ ok: true });
});

router.delete("/partner/branch-workforce/:id", requirePartner, requirePartnerOwner, async (req, res) => {
  const gymId = await ownedBranch(req, res);
  if (gymId === null) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(400).json({ error: "A valid staff account is required." });
    return;
  }
  const ownedIds = db.select({ id: gymsTable.id }).from(gymsTable)
    .where(branchScope(req.session.partnerId!, gymId));
  const [archived] = await db.update(staffTable)
    .set({ archivedAt: new Date(), isActive: false })
    .where(and(
      eq(staffTable.id, id),
      eq(staffTable.gymId, gymId),
      isNull(staffTable.archivedAt),
      inArray(staffTable.gymId, ownedIds),
    ))
    .returning({ id: staffTable.id });
  if (!archived) {
    res.status(404).json({ error: "Staff account not found in this branch." });
    return;
  }
  res.json({ ok: true });
});

router.get("/partner/branch-trainer-roster", requirePartner, requirePartnerPerm("classes"), async (req, res) => {
  const query = GetPartnerBranchTrainerRosterQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "A valid branch gymId is required." });
    return;
  }
  const gymId = await ownedBranch(req, res);
  if (gymId === null) return;
  const rows = await db.select(identity).from(staffTable)
    .innerJoin(gymsTable, eq(staffTable.gymId, gymsTable.id))
    .where(and(
      branchScope(req.session.partnerId!, gymId),
      isNull(staffTable.archivedAt),
      or(
        inArray(staffTable.staffCategory, ["trainer", "pt_trainer", "general_trainer", "self_experts"]),
        arrayContains(staffTable.permissions, ["pt.manage"]),
      ),
    ))
    .orderBy(asc(staffTable.name), asc(staffTable.id));
  // Legacy accounts with PT access remain trainers even before classification.
  // The safe projection above deliberately omits emails and permission details.
  res.json(rows);
});

export default router;
