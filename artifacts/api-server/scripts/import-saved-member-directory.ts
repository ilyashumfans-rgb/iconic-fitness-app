/**
 * Import saved development directory records through the normal admin API.
 * No production DB connection, schema changes, deletes, or YoActiv calls.
 * Existing destination member IDs are never overwritten.
 *
 * Dry run: pnpm exec tsx scripts/import-saved-member-directory.ts <verified-origin>
 * Apply: append --apply
 */
import { pool } from "@workspace/db";
import { ImportAdminYoactivMembersBody } from "@workspace/api-zod";

async function main() {
  const target = process.argv[2];
  if (!target || new URL(target).protocol !== "https:") {
    throw new Error("Supply the verified HTTPS origin as the first argument.");
  }
  const base = new URL(target).origin;
  const apply = process.argv.includes("--apply");
  const login = await fetch(`${base}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: process.env.PT_LIVE_ADMIN_EMAIL,
      password: process.env.PT_LIVE_ADMIN_PASSWORD,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!login.ok) throw new Error(`Admin login failed: HTTP ${login.status}`);
  const cookie = login.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
  const headers = { "Content-Type": "application/json", Cookie: cookie };
  const { rows } = await pool.query(
    `SELECT branch_id, member_id, name, mobile, email, status, photo_url, memberships
     FROM branch_member_directory ORDER BY branch_id, member_id`,
  );
  const branches = [...new Set(rows.map(r => Number(r.branch_id)))];
  const batches: ReturnType<typeof ImportAdminYoactivMembersBody.parse>[] = [];
  for (const branchId of branches) {
    const response = await fetch(`${base}/api/admin/yoactiv/members?branchId=${branchId}`, {
      headers, signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Cannot read branch ${branchId}: HTTP ${response.status}`);
    const current = await response.json() as { memberId: number }[];
    const existing = new Set(current.map(r => r.memberId));
    const missing = rows.filter(r => Number(r.branch_id) === branchId && !existing.has(Number(r.member_id)));
    console.log(`Branch ${branchId}: ${current.length} saved; ${missing.length} missing.`);
    for (let i = 0; i < missing.length; i += 100) {
      const chunk = missing.slice(i, i + 100);
      batches.push(ImportAdminYoactivMembersBody.parse({
        branchId,
        members: chunk.map(r => ({
          branchId, memberId: Number(r.member_id), name: r.name, mobile: r.mobile,
          email: r.email, status: r.status, ...(r.photo_url ? { photoUrl: r.photo_url } : {}),
        })),
        memberships: chunk.flatMap(r => (r.memberships ?? []).map((m: Record<string, unknown>) => ({
          ...m, branchId, memberId: Number(r.member_id),
        }))),
      }));
    }
  }
  console.log(`Validated ${batches.length} batches. Mode: ${apply ? "apply" : "dry run"}.`);
  if (!apply) return;
  let next = 0;
  let stopped = false;
  let imported = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (!stopped && next < batches.length) {
      const payload = batches[next++]!;
      try {
        const response = await fetch(`${base}/api/admin/yoactiv/members/import`, {
          method: "POST", headers, body: JSON.stringify(payload),
          signal: AbortSignal.timeout(120_000),
        });
        if (!response.ok) throw new Error(`Import branch ${payload.branchId}: HTTP ${response.status}`);
        const result = await response.json() as { importedMembers: number };
        imported += result.importedMembers;
        console.log(`Imported ${imported} additional members.`);
      } catch (error) {
        stopped = true;
        throw error;
      }
    }
  }));
  for (const branchId of branches) {
    const response = await fetch(`${base}/api/admin/clients?branchId=${branchId}`, {
      headers, signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`Clients read branch ${branchId}: HTTP ${response.status}`);
    const clients = await response.json() as { memberId: number | null }[];
    const ids = new Set(clients.map(r => r.memberId));
    const missing = rows.filter(r => Number(r.branch_id) === branchId && !ids.has(Number(r.member_id)));
    if (missing.length) throw new Error(`Verification failed: branch ${branchId} has ${missing.length} missing members.`);
    console.log(`Verified branch ${branchId}: ${clients.length} clients; all source members present.`);
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "Directory import failed.");
  process.exitCode = 1;
}).finally(() => pool.end());
