import assert from "node:assert/strict";
import test from "node:test";
import {
  adminMembershipDurationDays,
  parseElectronicCityAdminPlanId,
  toElectronicCityCheckoutPlan,
} from "./electronicCityAdminPlans";

test("Electronic City checkout IDs only resolve admin membership IDs", () => {
  assert.equal(parseElectronicCityAdminPlanId("admin-42"), 42);
  assert.equal(parseElectronicCityAdminPlanId("42"), null);
  assert.equal(parseElectronicCityAdminPlanId("admin-0"), null);
  assert.equal(parseElectronicCityAdminPlanId("admin-4x"), null);
});

test("membership duration uses an explicit term before its billing period", () => {
  assert.equal(adminMembershipDurationDays("15 Months", "", "yearly"), 450);
  assert.equal(adminMembershipDurationDays("Gym Plan", "One day plan", "monthly"), 1);
  assert.equal(adminMembershipDurationDays("Quarterly Plan", "", "quarterly"), 90);
});

test("admin membership data maps to the public checkout plan", () => {
  const plan = toElectronicCityCheckoutPlan({
    id: 42,
    name: "3 Months",
    tagline: "₹81/day",
    billingPeriod: "quarterly",
    priceInr: 7260,
    originalPriceInr: 8500,
    gymsIncluded: 17,
    classesPerMonth: 20,
    perks: ["Flexible EMI Options"],
    badge: "Popular",
    popular: true,
  });

  assert.deepEqual(plan, {
    id: "admin-42",
    name: "3 Months",
    serviceName: "Quarterly",
    description: "Flexible EMI Options",
    durationDays: 90,
    amountInr: 7260,
    originalPriceInr: 8500,
    badge: "Popular",
    popular: true,
  });
});
