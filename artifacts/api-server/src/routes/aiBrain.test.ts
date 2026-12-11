import assert from "node:assert/strict";
import test from "node:test";
import { requireAdminRole } from "../lib/adminAuth";
import { monthWindow, parseMonth, parseRange, resolveScope, leadDistribution } from "../lib/aiBrain";
import { AI_BRAIN_TOOLS, runAiBrainTool } from "./aiBrain";

function runGuard(adminId: number | undefined, role: string | undefined) {
  const guard = requireAdminRole(async () => role);
  let status = 200;
  let nextCalled = false;
  const res = { status(code: number) { status = code; return this; }, json() { return this; } };
  return Promise.resolve(guard({ session: { adminId } } as never, res as never, () => { nextCalled = true; })).then(() => ({ status, nextCalled }));
}

test("AI Brain guard: signed-out is 401, staff-level admin roles are 403, admin/superadmin pass", async () => {
  assert.deepEqual(await runGuard(undefined, undefined), { status: 401, nextCalled: false });
  assert.deepEqual(await runGuard(7, "staff"), { status: 403, nextCalled: false });
  assert.deepEqual(await runGuard(7, undefined), { status: 403, nextCalled: false });
  assert.equal((await runGuard(7, "admin")).nextCalled, true);
  assert.equal((await runGuard(7, "superadmin")).nextCalled, true);
});

test("AI Brain month and range parsing use IST month edges and safe defaults", () => {
  assert.deepEqual(monthWindow("2026-12"), {
    start: new Date("2026-11-30T18:30:00.000Z"),
    end: new Date("2026-12-31T18:30:00.000Z"),
  });
  assert.equal(monthWindow("2026-12").end.toISOString(), "2026-12-31T18:30:00.000Z");
  assert.equal(parseMonth("2026-13"), parseMonth(undefined));
  assert.equal(parseMonth("2026-02"), "2026-02");
  assert.equal(parseRange("drop table"), "month");
  assert.equal(parseRange("week"), "week");
});

test("AI Brain tools are a fixed set and reject bad input", async () => {
  const names = AI_BRAIN_TOOLS.map((t) => t.function.name);
  assert.ok(names.every((n) => /^(list_|lead_|sales_|staff_|membership_|inactive_|messaging_|md_|run_automation$|automation_log$)/.test(n)));
  const badAutomation = (await runAiBrainTool("run_automation", JSON.stringify({ automation: "refund_everyone" }))) as { error: string };
  assert.match(badAutomation.error, /Unknown automation/);
  assert.deepEqual(await runAiBrainTool("lead_overview", "{not json"), { error: "Invalid tool arguments." });
  assert.deepEqual(await runAiBrainTool("lead_overview", "null"), { error: "Invalid tool arguments." });
  const unknownBranch = (await runAiBrainTool("sales_targets", JSON.stringify({ branch: "zz-no-such-branch-zz" }))) as { error: string };
  assert.match(unknownBranch.error, /No branch matches/);
  const unknownTool = (await runAiBrainTool("run_sql", "{}")) as { error: string };
  assert.match(unknownTool.error, /Unknown tool/);
});

test("AI Brain tool outputs always state branch scope and period, and omit phone numbers", async () => {
  const scope = await resolveScope();
  assert.ok(scope);
  const distribution = await leadDistribution(scope, 3);
  assert.equal(distribution.branch, "All branches");
  assert.match(distribution.period, /IST/);
  assert.ok(distribution.oldestUnassigned.every((row) => !("phone" in row) && !("mobile" in row)));
  const sales = (await runAiBrainTool("sales_targets", JSON.stringify({ month: "2026-12" }))) as { period: string; branch: string; byBranch: unknown[] };
  assert.equal(sales.period, "December 2026 (IST)");
  assert.equal(sales.byBranch.length, scope.gymIds.length);
});
