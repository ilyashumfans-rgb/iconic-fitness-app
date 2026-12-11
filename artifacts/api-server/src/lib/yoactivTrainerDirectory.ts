import { and, eq } from "drizzle-orm";
import {
  db,
  gymsTable,
  yoactivTrainerDirectoryTable,
} from "@workspace/db";
import {
  yoactivMembershipBranchId,
  yoactivPeopleDirectoryBranchId,
} from "./yoactivBranchNames";
import { fetchYoactivBranchTrainers } from "./yoactiv";

export type YoactivTrainerDirectorySyncResult = {
  branchCount: number;
  branchesSucceeded: number;
  branchesFailed: number;
  trainersSaved: number;
  details: Array<{
    gymId: number;
    branchId: number;
    sourceBranchId: number;
    trainersSaved: number;
    error?: string;
  }>;
};

export async function currentYoactivTrainersForGym(gymId: number) {
  const rows = await db
    .select({
      id: yoactivTrainerDirectoryTable.yoactivTrainerId,
      name: yoactivTrainerDirectoryTable.name,
      mobile: yoactivTrainerDirectoryTable.mobile,
      lastSeenAt: yoactivTrainerDirectoryTable.lastSeenAt,
    })
    .from(yoactivTrainerDirectoryTable)
    .where(and(
      eq(yoactivTrainerDirectoryTable.gymId, gymId),
      eq(yoactivTrainerDirectoryTable.isCurrent, true),
    ))
    .orderBy(yoactivTrainerDirectoryTable.lastSeenAt);
  const byId = new Map<string, (typeof rows)[number]>();
  for (const row of rows) byId.set(row.id, row);
  return [...byId.values()].map(({ id, name, mobile }) => ({
    id,
    name,
    mobile,
    role: "trainer" as const,
  }));
}

/**
 * Snapshot PT trainer identities into our database. A branch is marked
 * current only after a complete upstream response; failures never deactivate
 * or delete the last saved roster.
 */
export async function syncYoactivTrainerDirectory(): Promise<YoactivTrainerDirectorySyncResult> {
  const gyms = await db
    .select({
      gymId: gymsTable.id,
      branchId: gymsTable.yoactivBranchId,
      ptBranchId: gymsTable.yoactivPtBranchId,
    })
    .from(gymsTable);

  const result: YoactivTrainerDirectorySyncResult = {
    branchCount: 0,
    branchesSucceeded: 0,
    branchesFailed: 0,
    trainersSaved: 0,
    details: [],
  };
  const work: Array<{
    gymId: number;
    branchId: number;
    sourceBranchId: number;
  }> = [];

  for (const gym of gyms) {
    const branchId = gym.branchId ?? (
      gym.ptBranchId ? yoactivMembershipBranchId(gym.ptBranchId) : null
    );
    if (!branchId) continue;
    for (const configuredBranch of [gym.branchId, gym.ptBranchId]) {
      if (!configuredBranch) continue;
      const sourceBranchId = yoactivPeopleDirectoryBranchId(configuredBranch);
      if (!work.some((item) =>
        item.gymId === gym.gymId && item.sourceBranchId === sourceBranchId
      )) {
        work.push({ gymId: gym.gymId, branchId, sourceBranchId });
      }
    }
  }
  result.branchCount = work.length;

  // Keep requests sequential so a full sync does not fan out against
  // YoActiv's per-merchant API limits.
  for (const branch of work) {
    try {
      const trainers = await fetchYoactivBranchTrainers(branch.sourceBranchId, {
        strict: true,
      });
      await db.transaction(async (tx) => {
        await tx
          .update(yoactivTrainerDirectoryTable)
          .set({ isCurrent: false })
          .where(and(
            eq(yoactivTrainerDirectoryTable.gymId, branch.gymId),
            eq(yoactivTrainerDirectoryTable.sourceBranchId, branch.sourceBranchId),
          ));
        for (const trainer of trainers) {
          await tx
            .insert(yoactivTrainerDirectoryTable)
            .values({
              gymId: branch.gymId,
              branchId: branch.branchId,
              sourceBranchId: branch.sourceBranchId,
              yoactivTrainerId: trainer.id,
              name: trainer.name,
              mobile: trainer.mobile,
              role: "trainer",
              isCurrent: true,
              lastSeenAt: new Date(),
            })
            .onConflictDoUpdate({
              target: [
                yoactivTrainerDirectoryTable.gymId,
                yoactivTrainerDirectoryTable.sourceBranchId,
                yoactivTrainerDirectoryTable.yoactivTrainerId,
              ],
              set: {
                branchId: branch.branchId,
                name: trainer.name,
                mobile: trainer.mobile,
                role: "trainer",
                isCurrent: true,
                lastSeenAt: new Date(),
              },
            });
        }
      });
      result.branchesSucceeded += 1;
      result.trainersSaved += trainers.length;
      result.details.push({ ...branch, trainersSaved: trainers.length });
    } catch (error) {
      result.branchesFailed += 1;
      result.details.push({
        ...branch,
        trainersSaved: 0,
        error: error instanceof Error ? error.message.slice(0, 200) : "YoActiv request failed",
      });
    }
  }
  return result;
}
