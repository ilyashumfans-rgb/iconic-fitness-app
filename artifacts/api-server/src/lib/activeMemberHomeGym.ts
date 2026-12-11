import { eq } from "drizzle-orm";
import { db, gymsTable, usersTable } from "@workspace/db";
import { pickEntitledMembership } from "./yoactiv";
import { fetchMemberSyncProfile } from "./memberSyncProfile";

/** Account identity only; never use a checkout body's mobile for entitlement. */
export async function activeMemberHomeGymId(userId: number, requireComplete = false): Promise<number | null> {
  try {
    const [user] = await db.select({ mobile: usersTable.mobile }).from(usersTable).where(eq(usersTable.id, userId));
    const profile = await fetchMemberSyncProfile(user?.mobile, { requireComplete });
    // Started terms only: a future branch/upgrade grants nothing before it starts.
    const primary = profile ? pickEntitledMembership(profile) : null;
    if (!primary || primary.status !== "active") return null;
    if (primary.gymId) return primary.gymId;
    const [gym] = await db.select({ id: gymsTable.id }).from(gymsTable).where(eq(gymsTable.yoactivBranchId, primary.branchId));
    return gym?.id ?? null;
  } catch {
    return null;
  }
}