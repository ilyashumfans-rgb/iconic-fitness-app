import { pool } from "@workspace/db";

export type StaffRosterDownloadAuditRow = {
  id: number;
  staffId: number;
  staffName: string;
  staffEmail: string;
  gymId: number;
  gymName: string;
  downloadedAt: string;
};

let ensureTablePromise: Promise<void> | null = null;

async function ensureTable(): Promise<void> {
  if (!ensureTablePromise) {
    ensureTablePromise = pool
      .query(`
        CREATE TABLE IF NOT EXISTS staff_roster_download_audit (
          id BIGSERIAL PRIMARY KEY,
          staff_id INTEGER NOT NULL,
          staff_name TEXT NOT NULL,
          staff_email TEXT NOT NULL,
          gym_id INTEGER NOT NULL,
          gym_name TEXT NOT NULL,
          downloaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS staff_roster_download_audit_time_idx
          ON staff_roster_download_audit (downloaded_at DESC);
      `)
      .then(() => undefined)
      .catch((error: unknown) => {
        ensureTablePromise = null;
        throw error;
      });
  }
  await ensureTablePromise;
}

export async function recordStaffRosterDownload(input: {
  staffId: number;
  staffName: string;
  staffEmail: string;
  gymId: number;
  gymName: string;
}): Promise<void> {
  await ensureTable();
  await pool.query(
    `INSERT INTO staff_roster_download_audit
      (staff_id, staff_name, staff_email, gym_id, gym_name)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      input.staffId,
      input.staffName,
      input.staffEmail,
      input.gymId,
      input.gymName,
    ],
  );
}

export async function listStaffRosterDownloads(): Promise<
  StaffRosterDownloadAuditRow[]
> {
  await ensureTable();
  const { rows } = await pool.query<StaffRosterDownloadAuditRow>(
    `SELECT
       id,
       staff_id AS "staffId",
       staff_name AS "staffName",
       staff_email AS "staffEmail",
       gym_id AS "gymId",
       gym_name AS "gymName",
       downloaded_at AS "downloadedAt"
     FROM staff_roster_download_audit
     ORDER BY downloaded_at DESC, id DESC
     LIMIT 500`,
  );
  return rows.map((row) => ({
    ...row,
    downloadedAt: new Date(row.downloadedAt).toISOString(),
  }));
}
