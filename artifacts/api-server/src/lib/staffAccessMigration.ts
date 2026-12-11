import { pool } from "@workspace/db";
import { logger } from "./logger";

/**
 * One-time grants that keep existing staff access unchanged when a page that
 * used to be implicitly available gets its own switch. Each step runs once,
 * recorded in staff_access_migrations; new catalog entries are otherwise off.
 */
const MIGRATIONS: { key: string; staffSql: string; categorySql: string }[] = [
  {
    key: "2026-12-per-page-staff-switches",
    staffSql: `UPDATE staff SET permissions = ARRAY(SELECT DISTINCT unnest(permissions || ARRAY(
        SELECT p FROM unnest(ARRAY[
          'staff.dashboard',
          'tickets.manage',
          CASE WHEN staff_category = 'sales_experts' AND permissions && ARRAY['crm.billing','lead.manage']::text[] THEN 'sales.dashboard' END,
          CASE WHEN staff_category = 'sales_experts' AND permissions && ARRAY['crm.billing','lead.manage']::text[] THEN 'sales.target' END,
          CASE WHEN staff_category IN ('general_trainer','self_experts') THEN 'trainer.dashboard' END,
          CASE WHEN permissions && ARRAY['enquiry.manage','lead.manage']::text[] THEN 'enquiry_calls.manage' END,
          CASE WHEN permissions && ARRAY['crm.billing','clients.manage','journey.manage','lead.manage']::text[] THEN 'new_joiners.manage' END
        ]::text[]) p WHERE p IS NOT NULL)))`,
    categorySql: `UPDATE staff_category_rights SET permissions = ARRAY(SELECT DISTINCT unnest(permissions || ARRAY(
        SELECT p FROM unnest(ARRAY[
          'staff.dashboard',
          'tickets.manage',
          CASE WHEN base_category = 'sales_experts' AND permissions && ARRAY['crm.billing','lead.manage']::text[] THEN 'sales.dashboard' END,
          CASE WHEN base_category = 'sales_experts' AND permissions && ARRAY['crm.billing','lead.manage']::text[] THEN 'sales.target' END,
          CASE WHEN base_category IN ('general_trainer','self_experts') THEN 'trainer.dashboard' END,
          CASE WHEN permissions && ARRAY['enquiry.manage','lead.manage']::text[] THEN 'enquiry_calls.manage' END,
          CASE WHEN permissions && ARRAY['crm.billing','clients.manage','journey.manage','lead.manage']::text[] THEN 'new_joiners.manage' END
        ]::text[]) p WHERE p IS NOT NULL)))`,
  },
];

let running: Promise<void> | null = null;

export function ensureStaffAccessCatalogMigration(): Promise<void> {
  running ??= (async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext('staff_access_migrations'))");
      await client.query(`CREATE TABLE IF NOT EXISTS staff_access_migrations (
        key text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
      for (const migration of MIGRATIONS) {
        const done = await client.query("SELECT 1 FROM staff_access_migrations WHERE key = $1", [migration.key]);
        if (done.rowCount) continue;
        await client.query(migration.staffSql);
        const categories = await client.query<{ ready: boolean }>(
          "SELECT to_regclass('public.staff_category_rights') IS NOT NULL AS ready",
        );
        if (categories.rows[0]?.ready) await client.query(migration.categorySql);
        await client.query("INSERT INTO staff_access_migrations (key) VALUES ($1)", [migration.key]);
        logger.info({ migration: migration.key }, "Applied staff access migration");
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  })().catch((error) => {
    running = null;
    logger.error({ err: error }, "Staff access migration failed");
    throw error;
  });
  return running;
}
