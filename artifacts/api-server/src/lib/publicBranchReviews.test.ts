import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import { db, branchReviewsTable, gymsTable } from "@workspace/db";
import { displayedReview, publicReview } from "./branchReviews";
import { withGymReviewStats } from "./gymReviewStats";
import { createReviewsRouter } from "../routes/reviews";

test("published samples and legacy branch labels count consistently without public badges", async () => {
  const [gym] = await db.select().from(gymsTable).where(eq(gymsTable.isVerified, true)).limit(1);
  assert.ok(gym);
  const [before] = await withGymReviewStats([{ id: gym.id, rating: 0, reviewsCount: 0 }]);
  const rows = await db.insert(branchReviewsTable).values([
    { gymId: gym.id, branchName: gym.name, isPublished: true },
    { gymId: null, branchName: gym.name.toUpperCase(), isPublished: true },
    { gymId: gym.id, branchName: gym.name, isPublished: false },
  ].map(row => ({ ...row, reviewerName: "Review test", reviewText: "Sample test",
    rating: 4.6, isSample: true, sortOrder: 0 }))).returning();
  const app = express();
  app.use(createReviewsRouter());
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const res = await fetch(`http://127.0.0.1:${address.port}/gyms/${gym.id}/reviews`);
    assert.equal(res.status, 200);
    const body = await res.json() as {
      reviewCount: number; averageRating: number | null;
      reviews: { id: number; isSample: boolean }[];
    };
    const [after] = await withGymReviewStats([{ id: gym.id, rating: 0, reviewsCount: 0 }]);
    assert.equal(after.reviewsCount, before.reviewsCount + 2);
    assert.equal(body.reviewCount, after.reviewsCount);
    assert.equal(body.averageRating, after.rating);
    assert.equal(rows[0].rating, 4.6);
    assert.ok(body.reviews.some((r: { id: number }) => r.id === rows[1].id));
    assert.ok(!body.reviews.some((r: { id: number }) => r.id === rows[2].id));
    assert.ok(body.reviews.every((r: { isSample: boolean }) => !r.isSample));
    assert.equal(displayedReview(rows[0]).isSample, false);
    assert.equal(publicReview(rows[0]).isSample, true);
    const [stored] = await db.select().from(branchReviewsTable).where(eq(branchReviewsTable.id, rows[0].id));
    assert.equal(stored.isSample, true);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await db.delete(branchReviewsTable).where(inArray(branchReviewsTable.id, rows.map(row => row.id)));
  }
});
