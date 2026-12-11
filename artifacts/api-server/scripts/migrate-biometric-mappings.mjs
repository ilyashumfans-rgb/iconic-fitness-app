import { readFile } from "node:fs/promises";
import pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  const sql = await readFile(new URL("../../../scripts/src/biometric-mappings-migration.sql", import.meta.url), "utf8");
  await pool.query(sql);
  console.log("Biometric mapping schema ready (existing punches unchanged).");
} finally {
  await pool.end();
}
