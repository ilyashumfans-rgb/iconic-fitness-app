/**
 * Save configured branch rosters into the workspace database, without replacing
 * any saved member or plan history. Run with NODE_ENV=production for live
 * YoActiv source credentials. This does not connect to a production database.
 *
 * pnpm exec tsx scripts/save-all-branch-rosters.ts <verified-live-origin>
 * Run import-saved-member-directory.ts afterwards to fill missing live rows.
 */
import { pool } from "@workspace/db";
import { fetchYoactivMemberList } from "../src/lib/yoactiv";

async function main() {
  const target = process.argv[2];
  if (!target || new URL(target).protocol !== "https:") {
    throw new Error("Supply the verified HTTPS origin.");
  }
  const base = new URL(target).origin;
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
  const response = await fetch(`${base}/api/admin/yoactiv/branches`, {
    headers: { Cookie: cookie }, signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Branch list failed: HTTP ${response.status}`);
  const branches = await response.json() as { branchId: number }[];
  let failures = 0;
  for (const { branchId } of branches) {
    try {
      const members = await fetchYoactivMemberList(branchId, {
        forceRefresh: true, throwOnError: true,
      });
      if (!members.length) throw new Error("Source returned no members; branch needs confirmation");
      let added = 0;
      for (let start = 0; start < members.length; start += 500) {
        const rows = members.slice(start, start + 500).map(member => ({
          member_id: member.memberId,
          name: member.name,
          mobile: member.mobile,
          normalized_mobile: member.mobile.replace(/\D/g, "").slice(-10),
          email: member.email,
          status: member.status,
          photo_url: member.photoUrl,
        }));
        const result = await pool.query(
          `INSERT INTO branch_member_directory
             (branch_id, member_id, name, mobile, normalized_mobile, email,
              status, photo_url, source, last_refreshed_at)
           SELECT $1, member_id, name, mobile, normalized_mobile, email,
                  status, photo_url, 'yoactiv', now()
           FROM jsonb_to_recordset($2::jsonb) AS r(
             member_id bigint, name text, mobile text, normalized_mobile text,
             email text, status text, photo_url text)
           ON CONFLICT (branch_id, member_id) DO NOTHING`,
          [branchId, JSON.stringify(rows)],
        );
        added += result.rowCount ?? 0;
      }
      console.log(`Branch ${branchId}: source=${members.length}; newly saved=${added}; existing records preserved.`);
    } catch (error) {
      failures++;
      console.error(`Branch ${branchId} blocked: ${error instanceof Error ? error.message : "request failed"}`);
    }
  }
  if (failures) throw new Error(`${failures} branches could not be saved; do not report full coverage.`);
  console.log(`All ${branches.length} configured branch rosters saved locally.`);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "Roster import failed");
  process.exitCode = 1;
}).finally(() => pool.end());
