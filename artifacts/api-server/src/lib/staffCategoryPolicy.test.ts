import assert from "node:assert/strict";
import test from "node:test";
import {
  enforceStaffCategoryPermissionCeiling,
  isRestrictedLegacyCategory,
} from "./staffCategoryPolicy";

test("Finance and Marketing categories cannot retain staff permissions", () => {
  for (const key of ["legacy_finance", "legacy_marketing"]) {
    assert.equal(isRestrictedLegacyCategory(key), true);
    assert.deepEqual(
      enforceStaffCategoryPermissionCeiling(key, [
        "lead.manage",
        "blog.manage",
        "journey.view",
      ]),
      [],
    );
  }
});

test("the restriction does not change other category permissions", () => {
  assert.deepEqual(
    enforceStaffCategoryPermissionCeiling("legacy_sales", ["lead.manage"]),
    ["lead.manage"],
  );
});
