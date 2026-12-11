import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import { db, pool, staffTable, gymsTable, appSettingsTable } from "@workspace/db";
import { createTrainerProfileReviewsRouter } from "../routes/trainerProfileReviews";
import { emptyTrainerProfile, trainerProfileKey } from "./liveTrainerProfiles";
import type { managedCoachDirectory, managedCoachProfile } from "./managedCoachProfiles";

const directoryJson = async (response: Response) => await response.json() as { trainers: Awaited<ReturnType<typeof managedCoachDirectory>> };
const profileJson = async (response: Response) => await response.json() as Awaited<ReturnType<typeof managedCoachProfile>>;

test("one checkbox enables local profiles; self edits are session-owned and revocation preserves data", async () => {
  const tag = `coach-profile-${randomBytes(5).toString("hex")}`;
  const [gym] = await db.select({ id: gymsTable.id }).from(gymsTable).limit(1);
  assert.ok(gym);
  const staff = await db.insert(staffTable).values([1, 2].map(n => ({
    name: `${tag}-${n}`, email: `${tag}-${n}@example.invalid`, gymId: gym.id,
    passwordHash: "test-login-disabled", permissions: ["lead.manage"], isActive: true,
  }))).returning();
  const app = express();
  app.use(express.json());
  // Test-only session injection. Production uses the existing signed cookie session.
  app.use((req, _res, next) => {
    req.session = {
      ...(req.get("x-test-admin") ? { adminId: 1 } : {}),
      ...(req.get("x-test-staff") ? { staffId: Number(req.get("x-test-staff")) } : {}),
    } as typeof req.session;
    next();
  });
  app.use(createTrainerProfileReviewsRouter());
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const call = (path: string, method = "GET", body?: unknown, who: number | "admin" | null = "admin") => fetch(base + path, {
    method, headers: {
      "Content-Type": "application/json",
      ...(who === "admin" ? { "x-test-admin": "yes" } : who ? { "x-test-staff": String(who) } : {}),
    }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const toggle = (enabled: boolean) => call(`/admin/staff/${staff[0].id}/online-coach`, "PATCH", { enabled });
  try {
    assert.equal((await call("/staff/coach-profile", "GET", undefined, null)).status, 401);
    assert.equal((await call("/staff/coach-profile", "GET", undefined, staff[0].id)).status, 403);
    const enabled = await toggle(true);
    assert.equal(enabled.status, 200);
    assert.deepEqual((await enabled.json() as { permissions: string[] }).permissions, ["lead.manage", "online_coach.manage"]);
    await toggle(true);
    const directory = await directoryJson(await call("/admin/trainer-profiles"));
    assert.equal(directory.trainers.filter((t: { staffId: number }) => t.staffId === staff[0].id).length, 1);
    assert.equal(directory.trainers.some((t: { staffId: number }) => t.staffId === staff[1].id), false);
    const own = await profileJson(await call("/staff/coach-profile", "GET", undefined, staff[0].id));
    assert.equal(own.id, `local-staff-${staff[0].id}`);
    const details = { ...emptyTrainerProfile(), bio: "Coach biography", qualifications: ["Certified trainer"] };
    assert.equal((await call("/staff/coach-profile", "PUT", details, staff[0].id)).status, 200);
    const adminRead = await profileJson(await call(`/admin/staff/${staff[0].id}/coach-profile`));
    assert.equal(adminRead.profile.bio, details.bio);
    assert.equal((await call("/staff/coach-profile", "PUT", { ...details, staffId: staff[1].id }, staff[0].id)).status, 400);
    assert.equal((await call(`/admin/staff/${staff[0].id}/coach-profile`, "PUT", details, staff[1].id)).status, 401);
    assert.equal((await call(`/admin/staff/${staff[0].id}/online-coach`, "PATCH", { enabled: true }, staff[1].id)).status, 401);
    assert.equal((await call("/staff/coach-profile", "PUT", { ...details, photoUrl: "javascript:alert(1)" }, staff[0].id)).status, 400);
    assert.equal((await call("/staff/coach-profile", "PUT", emptyTrainerProfile(), staff[0].id)).status, 200);
    assert.equal((await profileJson(await call(`/admin/staff/${staff[0].id}/coach-profile`))).profile.bio, "");
    await call("/staff/coach-profile", "PUT", details, staff[0].id);
    await toggle(false);
    assert.equal((await call("/staff/coach-profile", "PUT", details, staff[0].id)).status, 403);
    assert.equal((await directoryJson(await call("/admin/trainer-profiles"))).trainers.some((t: { staffId: number }) => t.staffId === staff[0].id), false);
    await toggle(true);
    assert.equal((await profileJson(await call("/staff/coach-profile", "GET", undefined, staff[0].id))).profile.bio, details.bio);
    await db.update(staffTable).set({ isActive: false }).where(eq(staffTable.id, staff[0].id));
    assert.equal((await call("/staff/coach-profile", "GET", undefined, staff[0].id)).status, 403);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await db.delete(appSettingsTable).where(inArray(appSettingsTable.key, staff.map(s => trainerProfileKey(gym.id, `local-staff-${s.id}`))));
    await db.delete(staffTable).where(inArray(staffTable.id, staff.map(s => s.id)));
    await pool.end();
  }
});
