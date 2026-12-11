import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";
import express from "express";
import { eq } from "drizzle-orm";
import { db, gymsTable, staffTable } from "@workspace/db";
import {
  STAFF_ACCESS_FEATURES,
  STAFF_ACCESS_GROUPS,
  STAFF_ROUTE_ACCESS,
  staffRouteAccess,
} from "../lib/accessCatalog";
import { STAFF_PERMISSIONS } from "../lib/staffAuth";
import { staffAccessGate } from "../lib/staffAccessGate";
import apiRouter from "./index";

const here = path.dirname(fileURLToPath(import.meta.url));
const gymcoSrc = path.resolve(here, "../../../gymco/src");
const KNOWN = new Set<string>(STAFF_PERMISSIONS);

function collectRoutes(stack: any[], out: { method: string; path: string }[]) {
  for (const layer of stack) {
    if (layer.route) {
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const routePath of paths) {
        for (const method of Object.keys(layer.route.methods)) {
          out.push({ method: method.toUpperCase(), path: String(routePath) });
        }
      }
    } else if (layer.handle?.stack) {
      collectRoutes(layer.handle.stack, out);
    }
  }
  return out;
}

test("staff access catalog: one grouped switch per feature", () => {
  const keys = STAFF_ACCESS_FEATURES.map((feature) => feature.key);
  assert.equal(new Set(keys).size, keys.length, "catalog keys must be unique");
  const groups = new Set(Object.values(STAFF_ACCESS_GROUPS) as string[]);
  for (const feature of STAFF_ACCESS_FEATURES) {
    assert.ok(groups.has(feature.group), `${feature.key} must sit in a Staff Management group`);
    assert.ok(feature.label && feature.help, `${feature.key} needs a label and help text`);
  }
});

test("every /staff API route is registered to a staff switch", () => {
  const routes = collectRoutes((apiRouter as any).stack, [])
    .filter((route) => route.path === "/staff" || route.path.startsWith("/staff/"));
  assert.ok(routes.length > 50, "expected to discover the staff API routes");
  const missing = routes.filter((route) =>
    !staffRouteAccess(route.path.replace(/:[A-Za-z]+/g, "x"), route.method));
  assert.deepEqual(missing, [], "add a STAFF_ROUTE_ACCESS rule (and a catalog key) for these staff routes");
  for (const rule of STAFF_ROUTE_ACCESS) {
    for (const permission of [rule.permission, ...(rule.anyPermissions ?? [])]) {
      if (permission !== null) assert.ok(KNOWN.has(permission), `${rule.pattern} uses unknown key ${permission}`);
    }
  }
});

test("every staff portal page and menu item has a catalog switch", () => {
  const pages = new Set(STAFF_ACCESS_FEATURES.flatMap((feature) => feature.page ? [feature.page] : []));
  const sharedStaffPages = new Set(["/staff/my-hr"]);
  const routeAliases = new Map([["/staff/collections", "/staff/sales"]]);
  const covered = (href: string) => {
    const path = href.split("?")[0];
    const clean = routeAliases.get(path) ?? path;
    return sharedStaffPages.has(clean) ||
      [...pages].some((page) => clean === page || (page !== "/staff" && clean.startsWith(`${page}/`)));
  };
  const app = readFileSync(path.join(gymcoSrc, "App.tsx"), "utf8");
  const routePaths = [...app.matchAll(/<Route path="(\/staff[^"]*)"/g)].map((match) => match[1])
    .filter((href) => href !== "/staff/login");
  assert.ok(routePaths.length > 10, "expected to discover staff page routes");
  for (const href of routePaths) assert.ok(covered(href), `staff page ${href} has no Staff Management switch`);

  const layout = readFileSync(path.join(gymcoSrc, "components/staff/StaffLayout.tsx"), "utf8");
  const navBlock = layout.slice(layout.indexOf("const NAV"), layout.indexOf("export function StaffCard"));
  const navItems = [...navBlock.matchAll(/^\s*\{ label: .*\},?$/gm)].map((match) => match[0]);
  assert.ok(navItems.length >= 10, "expected one NAV item per line");
  for (const item of navItems) {
    const href = /href: "([^"]+)"/.exec(item)?.[1] ?? "";
    assert.ok(covered(href), `staff menu item ${href} has no Staff Management switch`);
    const keys = [...item.matchAll(/"([a-z_]+\.[a-z_]+)"/g)].map((match) => match[1]);
    const alwaysForStaff = /alwaysForStaff: true/.test(item);
    assert.ok(
      (alwaysForStaff && href === "/staff/my-hr" && keys.length === 0) ||
      (/perm: "|anyPerms: \[/.test(item) && keys.length > 0 && keys.every((key) => KNOWN.has(key))),
      `staff menu item ${href} must name catalog switch keys`);
  }
  const branchNav = readFileSync(path.join(gymcoSrc, "components/branchNavigation.tsx"), "utf8");
  for (const mapping of branchNav.matchAll(/staff: \{ href: "([^"]+)", perm: "([^"]*)"/g)) {
    assert.ok(KNOWN.has(mapping[2]), `branch menu staff mapping ${mapping[1]} must name a catalog key`);
    assert.ok(covered(mapping[1]), `branch menu staff mapping ${mapping[1]} has no Staff Management page`);
  }
});

test("switching a page off blocks its staff API data", async () => {
  const tag = randomUUID();
  const [gym] = await db.select({ id: gymsTable.id }).from(gymsTable).limit(1);
  assert.ok(gym, "Development fixture needs an existing gym");
  const [staff] = await db.insert(staffTable).values({
    name: `Access gate test ${tag}`,
    email: `access-gate-${tag}@example.invalid`,
    passwordHash: "test-login-disabled",
    staffCategory: "maintenance",
    gymId: gym.id,
    permissions: [],
  }).returning({ id: staffTable.id });

  const app = express();
  app.use((req, _res, next) => {
    req.session = { staffId: staff.id } as typeof req.session;
    next();
  });
  app.use(staffAccessGate);
  app.use((_req, res) => { res.json({ ok: true }); });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const call = async (urlPath: string, method = "GET") =>
    (await fetch(`http://127.0.0.1:${address.port}${urlPath}`, { method })).status;
  try {
    const cases: [string, string, string][] = [
      ["tickets.manage", "/staff/tickets/mine", "GET"],
      ["sales.dashboard", "/staff/dashboard/sales", "GET"],
      ["trainer.dashboard", "/staff/dashboard/trainer", "GET"],
      ["new_joiners.manage", "/staff/new-joiners", "GET"],
      ["trainer.dashboard", "/staff/new-joiners", "GET"],
      ["trainer.dashboard", "/staff/new-joiners/assign", "POST"],
      ["new_joiners.manage", "/staff/new-joiners/approve", "POST"],
      ["staff.dashboard", "/staff/enrollments", "GET"],
      ["enquiry.manage", "/staff/leads/options", "GET"],
      ["enquiry.manage", "/staff/leads/duplicates", "POST"],
      ["clients.manage", "/staff/clients", "GET"],
      ["clients.manage", "/staff/member-directory", "GET"],
      ["clients.manage", "/staff/member-profile-actions", "GET"],
      ["clients.manage", "/staff/member-profile-actions/calls", "POST"],
      ["clients.manage", "/staff/member-profile-actions/appointments", "POST"],
      ["crm.billing", "/staff/member-bills", "GET"],
      ["crm.billing", "/staff/package-bookings", "GET"],
      ["crm.billing", "/staff/member-profile-actions/advance-payments", "POST"],
      ["pt.manage", "/staff/pt/requests", "GET"],
    ];
    for (const [permission, urlPath, method] of cases) {
      await db.update(staffTable).set({ permissions: [] }).where(eq(staffTable.id, staff.id));
      assert.equal(await call(urlPath, method), 403, `${permission} off must block ${method} ${urlPath}`);
      await db.update(staffTable).set({ permissions: [permission] }).where(eq(staffTable.id, staff.id));
      assert.equal(await call(urlPath, method), 200, `${permission} on must allow ${method} ${urlPath}`);
    }
    await db.update(staffTable).set({ permissions: ["lead.manage"] }).where(eq(staffTable.id, staff.id));
    assert.equal(await call("/staff/new-joiners"), 200, "legacy CRM grants keep new member joining");
    assert.equal(await call("/staff/me"), 200, "sign-in essentials stay open");
    assert.equal(await call("/staff/not-a-registered-feature"), 403, "unregistered staff paths fail closed");
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.delete(staffTable).where(eq(staffTable.id, staff.id));
  }
});

test("full API router: mixed-case or trailing-slash staff paths cannot skip a switched-off page", async () => {
  const tag = randomUUID();
  const [gym] = await db.select({ id: gymsTable.id }).from(gymsTable).limit(1);
  assert.ok(gym, "Development fixture needs an existing gym");
  const [staff] = await db.insert(staffTable).values({
    name: `Access case test ${tag}`,
    email: `access-case-${tag}@example.invalid`,
    passwordHash: "test-login-disabled",
    staffCategory: "sales_experts",
    gymId: gym.id,
    permissions: [],
  }).returning({ id: staffTable.id });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = { staffId: staff.id } as typeof req.session;
    next();
  });
  app.use("/api", apiRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const call = async (urlPath: string) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api${urlPath}`);
    const text = await response.text();
    let body: any = text;
    try { body = JSON.parse(text); } catch {}
    return { status: response.status, body };
  };
  try {
    for (const variant of ["/staff/tickets/mine", "/STAFF/tickets/mine", "/Staff/Tickets/Mine", "/staff/tickets/mine/"]) {
      const denied = await call(variant);
      assert.equal(denied.status, 403, `${variant} must be blocked with Support tickets off`);
      assert.equal(denied.body?.required, "tickets.manage");
    }
    const salesOff = await call("/STAFF/dashboard/sales");
    assert.equal(salesOff.status, 403);
    assert.equal(salesOff.body?.required, "sales.dashboard");

    // Sales 360 on, Billing off: the dashboard still loads its own data.
    await db.update(staffTable).set({ permissions: ["sales.dashboard"] }).where(eq(staffTable.id, staff.id));
    const salesOn = await call("/staff/dashboard/sales");
    assert.equal(salesOn.status, 200, `Sales 360 alone must load: ${JSON.stringify(salesOn.body).slice(0, 200)}`);
    assert.equal(salesOn.body.summary.targetInr, null, "target stays hidden without Sales target & incentive");

    await db.update(staffTable).set({ permissions: ["tickets.manage"] }).where(eq(staffTable.id, staff.id));
    assert.equal((await call("/STAFF/tickets/mine")).status, 200, "switched-on page works at any case");
    await db.update(staffTable).set({ permissions: ["clients.manage"] }).where(eq(staffTable.id, staff.id));
    const localMembers = await call("/staff/member-directory");
    assert.equal(localMembers.status, 200, `local member directory should load: ${JSON.stringify(localMembers.body).slice(0, 200)}`);
    assert.ok(Array.isArray(localMembers.body), "local directory returns a member list");
    const memberProfile = await call("/staff/member-profiles/9876543210");
    assert.equal(memberProfile.status, 200, "member-directory access can open the branch-scoped profile");
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.delete(staffTable).where(eq(staffTable.id, staff.id));
  }
});
