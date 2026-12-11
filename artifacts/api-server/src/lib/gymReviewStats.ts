import { and, inArray, isNull, sql } from "drizzle-orm";
import { db, branchReviewsTable, gymsTable } from "@workspace/db";
import { publishedReviewCondition } from "./liveTrainerProfiles";

// Legacy imports saved a branch label without an ID. Resolve only an exact,
// punctuation/case-insensitive unique catalog match; never guess between gyms.
export const reviewGymId = sql<number>`coalesce(${branchReviewsTable.gymId}, (
  select min(${gymsTable.id}) from ${gymsTable}
  where regexp_replace(lower(${gymsTable.name}), '[^a-z0-9]', '', 'g')
    = regexp_replace(lower(${branchReviewsTable.branchName}), '[^a-z0-9]', '', 'g')
  having count(*) = 1
))`;

/** Include all published branch reviews, as requested, including samples. */
export async function withGymReviewStats<T extends { id: number; rating: number; reviewsCount: number }>(gyms: T[]): Promise<T[]> {
  if (!gyms.length) return [];
  const rows = await db.select({
    gymId: reviewGymId,
    count: sql<number>`count(*)::integer`,
    rating: sql<number>`round(avg(${branchReviewsTable.rating})::numeric, 1)::float8`,
  }).from(branchReviewsTable).where(and(
    inArray(reviewGymId, gyms.map(g => g.id)),
    isNull(branchReviewsTable.trainerId),
    publishedReviewCondition,
  )).groupBy(reviewGymId);
  const stats = new Map(rows.map(row => [row.gymId, row]));
  return gyms.map(gym => ({
    ...gym,
    rating: stats.get(gym.id)?.rating ?? 0,
    reviewsCount: stats.get(gym.id)?.count ?? 0,
  }));
}
