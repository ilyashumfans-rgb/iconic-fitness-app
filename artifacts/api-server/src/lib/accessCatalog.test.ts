import assert from "node:assert/strict";
import test from "node:test";
import {
  ACCESS_CATALOG,
  EXISTING_PARTNER_OWNER_DEFAULTS,
  partnerRouteAccess,
  staffRouteAccess,
} from "./accessCatalog";

test("member profile view, profile edit, and personal information are distinct partner rights", () => {
  assert.equal(partnerRouteAccess("/partner/member-profiles", "GET")?.permission, "members.view");
  assert.equal(partnerRouteAccess("/partner/member-profiles", "PUT")?.permission, "member.profile.edit");
  const patchRule = partnerRouteAccess("/partner/member-profiles", "PATCH");
  assert.equal(patchRule?.permission, "member.profile.edit");
  assert.deepEqual(patchRule?.anyPermissions, ["member.personal_info.edit"]);
  assert.equal(
    ACCESS_CATALOG.partnerTeam.some((feature) => feature.key === "member.personal_info.edit"),
    true,
  );
});

test("member directory mutations and owner-only billing stay separately restricted", () => {
  assert.equal(
    partnerRouteAccess("/partner/yoactiv/members", "GET")?.permission,
    "members.view",
  );
  assert.equal(
    partnerRouteAccess("/partner/yoactiv/members/import", "POST")?.permission,
    "bookings",
  );
  assert.equal(
    partnerRouteAccess("/partner/yoactiv/members/import", "GET"),
    undefined,
  );
  assert.equal(
    partnerRouteAccess("/partner/member-enrollments", "POST")?.ownerOnly,
    true,
  );
  assert.equal(
    ACCESS_CATALOG.partnerTeam.some((feature) => feature.key === "member.enrollment"),
    false,
  );
});

test("active team performance is registered as an owner-only dashboard endpoint", () => {
  const rule = partnerRouteAccess("/partner/dashboard/team-performance", "GET");
  assert.equal(rule?.permission, "dashboard.view");
  assert.equal(rule?.ownerOnly, true);
});

test("staff mobile member lookup requires the clients permission", () => {
  assert.equal(staffRouteAccess("/staff/member-lookup", "POST")?.permission, "clients.manage");
});

test("existing partner access backfill retains every owner feature", () => {
  const ownerFeatureKeys = new Set(ACCESS_CATALOG.partnerOwner.map((feature) => feature.key));
  assert.deepEqual(
    [...EXISTING_PARTNER_OWNER_DEFAULTS].filter((key) => !ownerFeatureKeys.has(key)),
    [],
  );
});
