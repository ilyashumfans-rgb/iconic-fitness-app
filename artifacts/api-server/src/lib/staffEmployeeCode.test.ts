import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeStaffEmployeeCode,
  staffEmployeeCode,
} from "./staffEmployeeCode";

test("generates a stable employee code from the staff id", () => {
  assert.equal(staffEmployeeCode(1), "IF-000001");
  assert.equal(staffEmployeeCode(1234567), "IF-1234567");
  assert.throws(() => staffEmployeeCode(0));
});

test("normalizes custom employee codes and rejects invalid values", () => {
  assert.equal(normalizeStaffEmployeeCode(" emp-45 "), "EMP-45");
  assert.equal(normalizeStaffEmployeeCode("A"), null);
  assert.equal(normalizeStaffEmployeeCode("bad code"), null);
  assert.equal(normalizeStaffEmployeeCode(null), null);
});
