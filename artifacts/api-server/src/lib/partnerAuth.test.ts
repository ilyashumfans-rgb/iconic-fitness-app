import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import { eq } from "drizzle-orm";
import {
  db,
  partnersTable,
  partnerStaffTable,
} from "@workspace/db";
import {
  EXISTING_PARTNER_OWNER_DEFAULTS,
} from "./accessCatalog";
import { partnerAccessGate } from "./partnerAuth";

test("partner access migration preserves legacy access and keeps new accounts closed", async () => {
  const tag = randomUUID();
  const createPartner = (suffix: string, configured: boolean, permissions: string[] = []) =>
    db.insert(partnersTable).values({
      name: `Access test ${suffix} ${tag}`,
      email: `access-${suffix}-${tag}@example.invalid`,
      phone: `9${tag.replace(/\D/g, "").slice(0, 9).padEnd(9, "0")}`,
      passwordHash: "test-login-disabled",
      city: "Test city",
      kind: "gym",
      accessPermissions: permissions,
      accessPermissionsConfigured: configured,
    }).returning({ id: partnersTable.id });

  const [legacyOwner] = await createPartner("legacy-owner", false);
  const [newOwner] = await createPartner("new-owner", true);
  const [legacyTeamOwner] = await createPartner(
    "legacy-team-owner",
    true,
    [...EXISTING_PARTNER_OWNER_DEFAULTS],
  );
  const [legacyTeam] = await db.insert(partnerStaffTable).values({
    partnerId: legacyTeamOwner.id,
    name: "Legacy team",
    email: `access-team-${tag}@example.invalid`,
    passwordHash: "test-login-disabled",
    permissions: ["classes"],
    adminPermissions: [],
    adminPermissionsConfigured: false,
  }).returning({ id: partnerStaffTable.id });

  const requestAs = async (partnerId: number, staffId?: number) => {
    const app = express();
    app.use((req, _res, next) => {
      req.session = {
        partnerId,
        ...(staffId !== undefined ? { partnerStaffId: staffId } : {}),
      } as typeof req.session;
      next();
    });
    app.use(partnerAccessGate);
    app.get("/partner/stats", (_req, res) => res.sendStatus(200));
    app.get("/partner/dashboard/team-performance", (_req, res) => res.sendStatus(200));
    app.get("/partner/products", (_req, res) => res.sendStatus(200));
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    try {
      const response = await fetch(`http://127.0.0.1:${address.port}/partner/stats`);
      const teamPerformanceResponse = await fetch(
        `http://127.0.0.1:${address.port}/partner/dashboard/team-performance`,
      );
      const productResponse = await fetch(`http://127.0.0.1:${address.port}/partner/products`);
      return {
        status: response.status,
        teamPerformanceStatus: teamPerformanceResponse.status,
        productStatus: productResponse.status,
      };
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => error ? reject(error) : resolve()),
      );
    }
  };

  try {
    assert.deepEqual(await requestAs(legacyOwner.id), {
      status: 200,
      teamPerformanceStatus: 200,
      productStatus: 200,
    });
    assert.deepEqual(await requestAs(newOwner.id), {
      status: 403,
      teamPerformanceStatus: 403,
      productStatus: 403,
    });
    assert.deepEqual(await requestAs(legacyTeamOwner.id, legacyTeam.id), {
      status: 200,
      teamPerformanceStatus: 403,
      productStatus: 403,
    });

    const [storedOwner] = await db.select({
      accessPermissions: partnersTable.accessPermissions,
      configured: partnersTable.accessPermissionsConfigured,
    }).from(partnersTable).where(eq(partnersTable.id, legacyOwner.id));
    assert.equal(storedOwner?.configured, true);
    assert.deepEqual(
      [...(storedOwner?.accessPermissions ?? [])].sort(),
      [...EXISTING_PARTNER_OWNER_DEFAULTS].sort(),
    );

    const [storedTeam] = await db.select({
      permissions: partnerStaffTable.permissions,
      adminPermissions: partnerStaffTable.adminPermissions,
      configured: partnerStaffTable.adminPermissionsConfigured,
    }).from(partnerStaffTable).where(eq(partnerStaffTable.id, legacyTeam.id));
    assert.equal(storedTeam?.configured, true);
    assert.ok(storedTeam?.permissions.includes("dashboard.view"));
    assert.ok(storedTeam?.adminPermissions.includes("members.view"));
    assert.ok(!storedTeam?.permissions.includes("products"));
  } finally {
    await db.delete(partnerStaffTable).where(eq(partnerStaffTable.id, legacyTeam.id));
    await db.delete(partnersTable).where(eq(partnersTable.id, legacyOwner.id));
    await db.delete(partnersTable).where(eq(partnersTable.id, newOwner.id));
    await db.delete(partnersTable).where(eq(partnersTable.id, legacyTeamOwner.id));
  }
});

test("vendor owners can use store APIs without opening gym partner routes", async () => {
  const tag = randomUUID();
  const [vendor] = await db.insert(partnersTable).values({
    name: `Vendor gate test ${tag}`,
    email: `vendor-gate-${tag}@example.invalid`,
    phone: `9${tag.replace(/\D/g, "").slice(0, 9).padEnd(9, "0")}`,
    passwordHash: "test-login-disabled",
    city: "Test city",
    kind: "vendor",
    status: "active",
    accessPermissions: [],
    accessPermissionsConfigured: true,
  }).returning({ id: partnersTable.id });

  const app = express();
  app.use((req, _res, next) => {
    req.session = { partnerId: vendor.id } as typeof req.session;
    next();
  });
  app.use(partnerAccessGate);
  app.get("/partner/products", (_req, res) => res.sendStatus(200));
  app.post("/partner/products", (_req, res) => res.sendStatus(200));
  app.patch("/partner/products/:id", (_req, res) => res.sendStatus(200));
  app.delete("/partner/products/:id", (_req, res) => res.sendStatus(200));
  app.get("/partner/orders", (_req, res) => res.sendStatus(200));
  app.patch("/partner/orders/:id", (_req, res) => res.sendStatus(200));
  app.get("/partner/store-stats", (_req, res) => res.sendStatus(200));
  app.post("/partner/change-password", (_req, res) => res.sendStatus(200));
  app.get("/partner/gyms", (_req, res) => res.sendStatus(200));

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const call = async (path: string, method = "GET") =>
    (await fetch(`${base}${path}`, { method })).status;

  try {
    assert.equal(await call("/partner/products"), 200);
    assert.equal(await call("/partner/products", "POST"), 200);
    assert.equal(await call("/partner/products/123", "PATCH"), 200);
    assert.equal(await call("/partner/products/123", "DELETE"), 200);
    assert.equal(await call("/partner/orders"), 200);
    assert.equal(await call("/partner/orders/123", "PATCH"), 200);
    assert.equal(await call("/partner/store-stats"), 200);
    assert.equal(await call("/partner/change-password", "POST"), 200);
    assert.equal(await call("/partner/gyms"), 403);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()),
    );
    await db.delete(partnersTable).where(eq(partnersTable.id, vendor.id));
  }
});
