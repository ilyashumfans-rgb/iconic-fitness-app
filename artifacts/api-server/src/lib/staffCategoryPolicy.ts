import { pool } from "@workspace/db";

const RESTRICTED_LEGACY_CATEGORY_KEYS = new Set([
  "legacy_finance",
  "legacy_marketing",
]);

export async function getAssignedStaffCategoryKey(staffId: number): Promise<string | null> {
  const { rows: tableRows } = await pool.query<{ ready: boolean }>(
    `SELECT to_regclass('public.staff_category_assignments') IS NOT NULL AS ready`,
  );
  const { rows } = tableRows[0]?.ready
    ? await pool.query<{ categoryKey: string | null }>(
        `SELECT COALESCE(a.category_key, s.staff_category) AS "categoryKey"
         FROM staff s LEFT JOIN staff_category_assignments a ON a.staff_id = s.id
         WHERE s.id = $1`,
        [staffId],
      )
    : await pool.query<{ categoryKey: string | null }>(
        `SELECT staff_category AS "categoryKey" FROM staff WHERE id = $1`,
        [staffId],
      );
  return rows[0]?.categoryKey ?? null;
}

export function isRestrictedLegacyCategory(key: string | null | undefined): boolean {
  return key != null && RESTRICTED_LEGACY_CATEGORY_KEYS.has(key);
}

export function enforceStaffCategoryPermissionCeiling(
  categoryKey: string | null | undefined,
  permissions: string[],
): string[] {
  return isRestrictedLegacyCategory(categoryKey) ? [] : permissions;
}
