import assert from "node:assert/strict";
import test from "node:test";
import { memberDirectorySourceBranches } from "./memberDirectorySource";

test("member and PT Sales filters select only their own source branch", () => {
  const branch = { branchId: 5431, ptBranchId: 95431 };
  assert.deepEqual(memberDirectorySourceBranches(branch, "members"), [5431]);
  assert.deepEqual(memberDirectorySourceBranches(branch, "pt"), [95431]);
});

test("missing or self-referencing PT mappings never expose membership data as PT", () => {
  assert.deepEqual(memberDirectorySourceBranches({ branchId: 5431 }, "pt"), []);
  assert.deepEqual(memberDirectorySourceBranches({ branchId: 5431, ptBranchId: null }, "pt"), []);
  assert.deepEqual(memberDirectorySourceBranches({ branchId: 5431, ptBranchId: 5431 }, "pt"), []);
});

test("switching studios uses only the selected studio's configured pair", () => {
  const first = { branchId: 10, ptBranchId: 20 };
  const second = { branchId: 30, ptBranchId: 40 };
  assert.deepEqual(memberDirectorySourceBranches(first, "pt"), [20]);
  assert.deepEqual(memberDirectorySourceBranches(second, "pt"), [40]);
  assert.deepEqual(memberDirectorySourceBranches(second, "members"), [30]);
});
