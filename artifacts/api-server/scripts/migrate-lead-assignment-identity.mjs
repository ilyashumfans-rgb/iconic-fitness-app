import { readFile } from "node:fs/promises";
import pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  const migration = await readFile(
    new URL("../../../scripts/src/lead-assignment-identity-migration.sql", import.meta.url),
    "utf8",
  );
  await pool.query(migration);
  console.log("Lead assignment identities are ready.");
} finally {
  await pool.end();
}
