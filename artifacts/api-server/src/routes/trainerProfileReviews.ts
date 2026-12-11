import { Router, type RequestHandler } from "express";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, appSettingsTable, branchReviewsTable, usersTable } from "@workspace/db";
import { requireAdmin } from "../lib/adminAuth";
import { requireUser } from "../lib/currentUser";
import { activeMemberHomeGymId } from "../lib/activeMemberHomeGym";
import { PtCheckoutError } from "../lib/ptTrainerPolicy";
import { liveTrainerProfile, trainerBranch, trainerProfileInput, trainerProfileKey, verifiedTrainer } from "../lib/liveTrainerProfiles";
import { MAX_REVIEW_COUNT, lockReviewCount, publicReview, reviewRating } from "../lib/branchReviews";
import { requireStaffPermission } from "../lib/staffAuth";
import { managedCoachDirectory, managedCoachProfile, saveManagedCoachProfile, setOnlineCoach } from "../lib/managedCoachProfiles";

const handle = (fn: RequestHandler): RequestHandler => async (req, res, next) => {
  try { await fn(req, res, next); }
  catch (error) {
    if (error instanceof PtCheckoutError) { res.status(error.status).json({ error: error.message }); return; }
    next(error);
  }
};
const ownReview = (row: typeof branchReviewsTable.$inferSelect | undefined) => row
  ? { id: row.id, rating: row.rating, reviewText: row.reviewText, status: row.moderationStatus, isPublished: row.isPublished }
  : null;
export const memberTrainerReviewInput = z.object({
  rating: reviewRating,
  reviewText: z.string().trim().min(1).max(2000),
}).strict();

export function createTrainerProfileReviewsRouter(deps: {
  memberAuth?: RequestHandler;
  homeGym?: typeof activeMemberHomeGymId;
  verifyTrainer?: typeof verifiedTrainer;
} = {}) {
const router = Router();
const memberAuth = deps.memberAuth ?? requireUser;
const homeGym = deps.homeGym ?? activeMemberHomeGymId;
const verifyTrainer = deps.verifyTrainer ?? verifiedTrainer;
router.patch("/admin/staff/:staffId/online-coach", requireAdmin, handle(async (req, res) => {
  const input = z.object({ enabled: z.boolean() }).strict().safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: "Choose whether Online coach is enabled." }); return; }
  res.json(await setOnlineCoach(trainerBranch(req.params.staffId), input.data.enabled));
}));
router.get("/admin/trainer-profiles", requireAdmin, handle(async (_req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ trainers: await managedCoachDirectory() });
}));
router.get("/admin/staff/:staffId/coach-profile", requireAdmin, handle(async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.json(await managedCoachProfile(trainerBranch(req.params.staffId)));
}));
router.put("/admin/staff/:staffId/coach-profile", requireAdmin, handle(async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.json(await saveManagedCoachProfile(trainerBranch(req.params.staffId), req.body));
}));
router.get("/staff/coach-profile", requireStaffPermission("online_coach.manage"), handle(async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.json(await managedCoachProfile(req.session.staffId!));
}));
router.put("/staff/coach-profile", requireStaffPermission("online_coach.manage"), handle(async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.json(await saveManagedCoachProfile(req.session.staffId!, req.body));
}));
router.get("/admin/trainers/live/:trainerId/profile", requireAdmin, handle(async (req, res) => {
  res.json(await liveTrainerProfile(trainerBranch(req.query.gymId), String(req.params.trainerId)));
}));
router.put("/admin/trainers/live/:trainerId/profile", requireAdmin, handle(async (req, res) => {
  const profile = trainerProfileInput.safeParse(req.body);
  if (!profile.success) { res.status(400).json({ error: profile.error.issues[0]?.message ?? "Invalid profile" }); return; }
  const gymId = trainerBranch(req.query.gymId);
  const trainerId = String(req.params.trainerId);
  await verifiedTrainer(gymId, trainerId);
  const key = trainerProfileKey(gymId, trainerId);
  await db.insert(appSettingsTable).values({ key, value: JSON.stringify(profile.data) })
    .onConflictDoUpdate({ target: appSettingsTable.key, set: { value: JSON.stringify(profile.data) } });
  res.json(await liveTrainerProfile(gymId, trainerId));
}));
router.get("/trainers/live/:trainerId/review", memberAuth, handle(async (req, res) => {
  const [row] = await db.select().from(branchReviewsTable).where(and(
    eq(branchReviewsTable.authorUserId, req.userId!), eq(branchReviewsTable.trainerId, String(req.params.trainerId)),
    eq(branchReviewsTable.gymId, trainerBranch(req.query.gymId)),
  ));
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ review: ownReview(row) });
}));
router.put("/trainers/live/:trainerId/review", memberAuth, handle(async (req, res) => {
  const parsed = memberTrainerReviewInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Choose a rating from 1.0 to 5.0 using at most one decimal place, and write a review of up to 2,000 characters." }); return; }
  const gymId = trainerBranch(req.query.gymId);
  if (await homeGym(req.userId!, true) !== gymId) {
    res.status(403).json({ error: "Reviews are available to active members for trainers at their home branch." }); return;
  }
  const trainerId = String(req.params.trainerId);
  const trainer = await verifyTrainer(gymId, trainerId);
  const [user] = await db.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, req.userId!));
  if (!user) { res.status(401).json({ error: "Please sign in again." }); return; }
  const values = { ...parsed.data, reviewerName: user.name, branchName: trainer.branchName,
    trainerId, gymId, authorUserId: req.userId!, moderationStatus: "pending", isPublished: false, isSample: false };
  const row = await db.transaction(async (tx) => {
    const count = await lockReviewCount(tx);
    const [existing] = await tx.select({ id: branchReviewsTable.id }).from(branchReviewsTable).where(and(
      eq(branchReviewsTable.authorUserId, req.userId!),
      eq(branchReviewsTable.trainerId, trainerId),
      eq(branchReviewsTable.gymId, gymId),
    )).for("update");
    if (!existing && count >= MAX_REVIEW_COUNT) return null;
    const [saved] = await tx.insert(branchReviewsTable).values(values).onConflictDoUpdate({
      target: [branchReviewsTable.authorUserId, branchReviewsTable.trainerId, branchReviewsTable.gymId],
      set: { ...values, updatedAt: sql`now()` },
    }).returning();
    return saved;
  });
  if (!row) { res.status(400).json({ error: "Maximum of 200,000 reviews reached" }); return; }
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ review: ownReview(row) });
}));
router.post("/admin/reviews/:id/moderation", requireAdmin, handle(async (req, res) => {
  const id = trainerBranch(req.params.id);
  const parsed = z.object({ status: z.enum(["approved", "rejected"]) }).strict().safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Choose approve or reject." }); return; }
  const [row] = await db.update(branchReviewsTable).set({
    moderationStatus: parsed.data.status, isPublished: parsed.data.status === "approved", updatedAt: sql`now()`,
  }).where(and(eq(branchReviewsTable.id, id), sql`${branchReviewsTable.authorUserId} IS NOT NULL`)).returning();
  if (!row) { res.status(404).json({ error: "Member review not found." }); return; }
  res.json(publicReview(row));
}));
return router;
}
export default createTrainerProfileReviewsRouter();