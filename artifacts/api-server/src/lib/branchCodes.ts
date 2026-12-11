import type { Pool } from "pg";
import { logger } from "./logger";

/**
 * Add a stable, four-digit Iconic branch code without changing either the
 * internal gym primary key or the branch's YoActiv mapping. The trigger also
 * covers future branch creation paths that do not pass through the admin API.
 */
export async function ensureBranchCodesSchema(pool: Pool): Promise<void> {
  await pool.query(`
    ALTER TABLE gyms
      ADD COLUMN IF NOT EXISTS branch_code integer
  `);

  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS gyms_branch_code_unique
      ON gyms (branch_code)
      WHERE branch_code IS NOT NULL
  `);

  // Backfill current branches once. The advisory lock serializes this with
  // any concurrent trigger execution while the new schema is being applied.
  await pool.query(`
    DO $$
    DECLARE
      gym_row RECORD;
      candidate integer;
    BEGIN
      PERFORM pg_advisory_xact_lock(731423, 1000);
      IF (SELECT count(*) FROM gyms WHERE branch_code IS NOT NULL) >= 9000 THEN
        RAISE EXCEPTION 'No four-digit branch codes remain';
      END IF;
      FOR gym_row IN
        SELECT id FROM gyms WHERE branch_code IS NULL ORDER BY id
      LOOP
        LOOP
          candidate := floor(random() * 9000)::integer + 1000;
          EXIT WHEN NOT EXISTS (
            SELECT 1 FROM gyms WHERE branch_code = candidate
          );
        END LOOP;
        UPDATE gyms SET branch_code = candidate WHERE id = gym_row.id;
      END LOOP;
    END
    $$;
  `);

  await pool.query(`
    CREATE OR REPLACE FUNCTION assign_random_gym_branch_code()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      candidate integer;
    BEGIN
      IF NEW.branch_code IS NULL THEN
        PERFORM pg_advisory_xact_lock(731423, 1000);
        IF (SELECT count(*) FROM gyms WHERE branch_code IS NOT NULL) >= 9000 THEN
          RAISE EXCEPTION 'No four-digit branch codes remain';
        END IF;
        LOOP
          candidate := floor(random() * 9000)::integer + 1000;
          EXIT WHEN NOT EXISTS (
            SELECT 1 FROM gyms WHERE branch_code = candidate
          );
        END LOOP;
        NEW.branch_code := candidate;
      END IF;
      RETURN NEW;
    END
    $$;
  `);

  await pool.query(`
    DROP TRIGGER IF EXISTS gyms_assign_branch_code ON gyms;
    CREATE TRIGGER gyms_assign_branch_code
      BEFORE INSERT ON gyms
      FOR EACH ROW
      EXECUTE FUNCTION assign_random_gym_branch_code()
  `);

  logger.info("Four-digit branch codes are ready");
}
