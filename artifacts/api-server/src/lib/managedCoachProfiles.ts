import { and, asc, eq, sql } from "drizzle-orm";
import { db, appSettingsTable, gymsTable, staffTable } from "@workspace/db";
import { emptyTrainerProfile, trainerProfileInput, trainerProfileKey, trainerProfileMap } from "./liveTrainerProfiles";
import { PtCheckoutError } from "./ptTrainerPolicy";
import { clearMicroCache } from "./microCache";

export const ONLINE_COACH_PERMISSION = "online_coach.manage";
export async function setOnlineCoach(staffId: number, enabled: boolean) {
  const [staff] = await db.select({ gymId: staffTable.gymId }).from(staffTable).where(eq(staffTable.id, staffId));
  if (!staff) throw new PtCheckoutError(404, "Staff profile not found.");
  if (enabled && !staff.gymId) throw new PtCheckoutError(400, "Assign a branch to this staff profile first.");
  const [updated] = await db.update(staffTable).set({
    permissions: enabled
      ? sql`array_append(array_remove(${staffTable.permissions}, ${ONLINE_COACH_PERMISSION}), ${ONLINE_COACH_PERMISSION})`
      : sql`array_remove(${staffTable.permissions}, ${ONLINE_COACH_PERMISSION})`,
  }).where(eq(staffTable.id, staffId)).returning({ permissions: staffTable.permissions });
  clearMicroCache();
  return { enabled, permissions: updated.permissions };
}
export function coachIdentity(row: { id: number; yoactivStaffId: string | null }) {
  return row.yoactivStaffId || `local-staff-${row.id}`;
}

// This is a profile-management directory, not a substitute for verified PT
// availability. Upstream outages must not block editing locally owned profiles.
export async function managedCoachDirectory() {
  const rows = await db.select({
    staffId: staffTable.id, name: staffTable.name, gymId: gymsTable.id,
    branchName: gymsTable.name, yoactivStaffId: staffTable.yoactivStaffId,
    permissions: staffTable.permissions,
  }).from(staffTable).innerJoin(gymsTable, eq(staffTable.gymId, gymsTable.id))
    .where(eq(staffTable.isActive, true)).orderBy(asc(staffTable.name), asc(staffTable.id));
  return rows.filter(row => row.permissions.includes(ONLINE_COACH_PERMISSION)).map(row => ({
    id: coachIdentity({ id: row.staffId, yoactivStaffId: row.yoactivStaffId }),
    staffId: row.staffId, name: row.name, gymId: row.gymId, branchName: row.branchName,
    linkedToYoactiv: !!row.yoactivStaffId,
  }));
}

export async function managedCoachProfile(staffId: number) {
  const coach = (await managedCoachDirectory()).find(row => row.staffId === staffId);
  if (!coach) throw new PtCheckoutError(403, "Online coach access is not enabled for this active staff account.");
  if (coach.linkedToYoactiv) {
    // A shared upstream link must never let two logins edit one another's data.
    const matches = await db.select({ id: staffTable.id }).from(staffTable).where(and(
      eq(staffTable.gymId, coach.gymId), eq(staffTable.yoactivStaffId, coach.id), eq(staffTable.isActive, true),
    ));
    if (matches.length !== 1) throw new PtCheckoutError(409, "This trainer is linked to multiple staff accounts. Ask an admin to correct the duplicate link.");
  }
  const profiles = await trainerProfileMap(coach.gymId, [coach.id]);
  return { ...coach, profile: profiles.get(coach.id) ?? emptyTrainerProfile() };
}

export async function saveManagedCoachProfile(staffId: number, input: unknown) {
  const parsed = trainerProfileInput.safeParse(input);
  if (!parsed.success) throw new PtCheckoutError(400, parsed.error.issues[0]?.message ?? "Invalid profile");
  const coach = await managedCoachProfile(staffId);
  const key = trainerProfileKey(coach.gymId, coach.id);
  const value = JSON.stringify(parsed.data);
  await db.insert(appSettingsTable).values({ key, value })
    .onConflictDoUpdate({ target: appSettingsTable.key, set: { value } });
  clearMicroCache();
  return { ...coach, profile: parsed.data };
}
