import { Router, type IRouter, type Request, type Response } from "express";
import {
  ApplyIconicRewardsReferralCodeBody,
  ClaimIconicRewardsGiftBody,
  ClaimIconicRewardsGiftParams,
  ClaimIconicRewardsGiftResponse,
  DecideAdminIconicRewardsAdjustmentBody,
  DecideAdminIconicRewardsAdjustmentParams,
  DecideAdminIconicRewardsAdjustmentResponse,
  ExportAdminIconicRewardsReportQueryParams,
  GetAdminIconicRewardsOverviewResponse,
  GetMyIconicRewardsResponse,
  ListAdminIconicRewardsAdjustmentsResponse,
  ListAdminIconicRewardsAdjustmentsResponseItem,
  ListAdminIconicRewardsGiftClaimsResponse,
  ListAdminIconicRewardsGiftsResponse,
  ListAdminIconicRewardsReferralsQueryParams,
  ListAdminIconicRewardsReferralsResponse,
  RequestAdminIconicRewardsAdjustmentBody,
  ReviewAdminIconicRewardsReferralBody,
  ReviewAdminIconicRewardsReferralParams,
  ReviewAdminIconicRewardsReferralResponse,
  ReverseAdminIconicRewardsReferralBody,
  ReverseAdminIconicRewardsReferralParams,
  UpdateAdminIconicRewardsGiftBody,
  UpdateAdminIconicRewardsGiftParams,
  UpdateAdminIconicRewardsGiftResponse,
  UpdateAdminIconicRewardsGiftClaimBody,
  UpdateAdminIconicRewardsGiftClaimParams,
  UpdateAdminIconicRewardsGiftClaimResponse,
} from "@workspace/api-zod";
import { requireAdmin } from "../lib/adminAuth";
import { requireUser } from "../lib/currentUser";
import {
  applyIconicRewardReferralCode,
  claimIconicRewardsGift,
  decideIconicRewardsAdjustment,
  exportIconicRewardsReport,
  getIconicRewardsAdminOverview,
  getIconicRewardsMemberSummary,
  IconicRewardsError,
  listIconicRewardsAdminReferrals,
  listIconicRewardsAdjustments,
  listIconicRewardsAdminGifts,
  listIconicRewardsGiftClaims,
  requestIconicRewardsAdjustment,
  reviewIconicRewardReferral,
  updateIconicRewardsGift,
  updateIconicRewardsGiftClaim,
  updateIconicRewardsPurchaseRefund,
} from "../lib/iconicRewards";

const router: IRouter = Router();

function sendServiceError(res: Response, error: unknown): boolean {
  if (!(error instanceof IconicRewardsError)) return false;
  res.status(error.status).json({ error: error.message });
  return true;
}

router.get(
  "/iconic-rewards/mine",
  requireUser,
  async (req: Request, res: Response): Promise<void> => {
    const summary = await getIconicRewardsMemberSummary(req.userId!);
    res.json(GetMyIconicRewardsResponse.parse(summary));
  },
);

router.post(
  "/iconic-rewards/referrals/apply",
  requireUser,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = ApplyIconicRewardsReferralCodeBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    try {
      await applyIconicRewardReferralCode(req.userId!, parsed.data.code);
      res.sendStatus(204);
    } catch (error) {
      if (sendServiceError(res, error)) return;
      throw error;
    }
  },
);

router.post(
  "/iconic-rewards/gifts/:claimId/claim",
  requireUser,
  async (req: Request, res: Response): Promise<void> => {
    const params = ClaimIconicRewardsGiftParams.safeParse(req.params);
    const body = ClaimIconicRewardsGiftBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: params.error?.message ?? body.error?.message });
      return;
    }
    try {
      const claim = await claimIconicRewardsGift({
        userId: req.userId!,
        claimId: params.data.claimId,
        gymId: body.data.gymId,
      });
      res.json(
        ClaimIconicRewardsGiftResponse.parse({
          claimId: claim.id,
          milestoneCount: claim.milestoneCount,
          name: claim.giftName,
          description: claim.giftDescription,
          inventory: claim.inventory,
          costInr: claim.costInr,
          status: claim.status,
          gymId: claim.gymId,
          claimedAt: claim.claimedAt?.toISOString() ?? null,
          readyAt: null,
          collectedAt: null,
          note: claim.note,
        }),
      );
    } catch (error) {
      if (sendServiceError(res, error)) return;
      throw error;
    }
  },
);

router.get(
  "/admin/iconic-rewards/overview",
  requireAdmin,
  async (_req: Request, res: Response): Promise<void> => {
    const overview = await getIconicRewardsAdminOverview();
    res.json(GetAdminIconicRewardsOverviewResponse.parse(overview));
  },
);

router.get(
  "/admin/iconic-rewards/referrals",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = ListAdminIconicRewardsReferralsQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const rows = await listIconicRewardsAdminReferrals({
      status: parsed.data.status,
      reviewStatus: parsed.data.reviewStatus,
      branchId: parsed.data.branchId,
      query: parsed.data.query,
    });
    res.json(ListAdminIconicRewardsReferralsResponse.parse(rows));
  },
);

router.post(
  "/admin/iconic-rewards/referrals/:referralId/review",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const params = ReviewAdminIconicRewardsReferralParams.safeParse(req.params);
    const body = ReviewAdminIconicRewardsReferralBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: params.error?.message ?? body.error?.message });
      return;
    }
    try {
      await reviewIconicRewardReferral({
        referralId: params.data.referralId,
        action: body.data.action,
        reason: body.data.reason,
        adminId: req.session.adminId!,
      });
      const rows = await listIconicRewardsAdminReferrals({
        query: String(params.data.referralId),
      });
      const row = rows.find((item) => item.id === params.data.referralId);
      if (!row) {
        res.status(404).json({ error: "Referral not found" });
        return;
      }
      res.json(ReviewAdminIconicRewardsReferralResponse.parse(row));
    } catch (error) {
      if (sendServiceError(res, error)) return;
      throw error;
    }
  },
);

router.post(
  "/admin/iconic-rewards/referrals/:referralId/reverse",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const params = ReverseAdminIconicRewardsReferralParams.safeParse(req.params);
    const body = ReverseAdminIconicRewardsReferralBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: params.error?.message ?? body.error?.message });
      return;
    }
    try {
      await updateIconicRewardsPurchaseRefund({
        referralId: params.data.referralId,
        reason: body.data.reason,
        adminId: req.session.adminId!,
      });
      res.sendStatus(204);
    } catch (error) {
      if (sendServiceError(res, error)) return;
      throw error;
    }
  },
);

router.get(
  "/admin/iconic-rewards/gifts",
  requireAdmin,
  async (_req: Request, res: Response): Promise<void> => {
    const gifts = await listIconicRewardsAdminGifts();
    res.json(ListAdminIconicRewardsGiftsResponse.parse(gifts));
  },
);

router.patch(
  "/admin/iconic-rewards/gifts/:giftId",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const params = UpdateAdminIconicRewardsGiftParams.safeParse(req.params);
    const body = UpdateAdminIconicRewardsGiftBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: params.error?.message ?? body.error?.message });
      return;
    }
    try {
      const gift = await updateIconicRewardsGift({
        giftId: params.data.giftId,
        ...body.data,
        adminId: req.session.adminId!,
      });
      res.json(
        UpdateAdminIconicRewardsGiftResponse.parse({
          ...gift,
          updatedAt: gift.updatedAt.toISOString(),
        }),
      );
    } catch (error) {
      if (sendServiceError(res, error)) return;
      throw error;
    }
  },
);

router.get(
  "/admin/iconic-rewards/gift-claims",
  requireAdmin,
  async (_req: Request, res: Response): Promise<void> => {
    const claims = await listIconicRewardsGiftClaims();
    res.json(ListAdminIconicRewardsGiftClaimsResponse.parse(claims));
  },
);

router.patch(
  "/admin/iconic-rewards/gift-claims/:claimId",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const params = UpdateAdminIconicRewardsGiftClaimParams.safeParse(req.params);
    const body = UpdateAdminIconicRewardsGiftClaimBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: params.error?.message ?? body.error?.message });
      return;
    }
    try {
      await updateIconicRewardsGiftClaim({
        claimId: params.data.claimId,
        ...body.data,
        adminId: req.session.adminId!,
      });
      const claims = await listIconicRewardsGiftClaims();
      const claim = claims.find((item) => item.id === params.data.claimId);
      if (!claim) {
        res.status(404).json({ error: "Gift claim not found" });
        return;
      }
      res.json(UpdateAdminIconicRewardsGiftClaimResponse.parse(claim));
    } catch (error) {
      if (sendServiceError(res, error)) return;
      throw error;
    }
  },
);

router.get(
  "/admin/iconic-rewards/adjustments",
  requireAdmin,
  async (_req: Request, res: Response): Promise<void> => {
    const adjustments = await listIconicRewardsAdjustments();
    res.json(ListAdminIconicRewardsAdjustmentsResponse.parse(adjustments));
  },
);

router.post(
  "/admin/iconic-rewards/adjustments",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = RequestAdminIconicRewardsAdjustmentBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    try {
      const adjustment = await requestIconicRewardsAdjustment({
        ...parsed.data,
        adminId: req.session.adminId!,
      });
      const rows = await listIconicRewardsAdjustments();
      const row = rows.find((item) => item.id === adjustment?.id);
      if (!row) {
        res.status(500).json({ error: "Adjustment request was not saved" });
        return;
      }
      res.status(201).json(ListAdminIconicRewardsAdjustmentsResponseItem.parse(row));
    } catch (error) {
      if (sendServiceError(res, error)) return;
      throw error;
    }
  },
);

router.post(
  "/admin/iconic-rewards/adjustments/:adjustmentId/decision",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const params = DecideAdminIconicRewardsAdjustmentParams.safeParse(req.params);
    const body = DecideAdminIconicRewardsAdjustmentBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: params.error?.message ?? body.error?.message });
      return;
    }
    try {
      await decideIconicRewardsAdjustment({
        adjustmentId: params.data.adjustmentId,
        approve: body.data.approve,
        adminId: req.session.adminId!,
      });
      const rows = await listIconicRewardsAdjustments();
      const row = rows.find((item) => item.id === params.data.adjustmentId);
      if (!row) {
        res.status(404).json({ error: "Adjustment request not found" });
        return;
      }
      res.json(DecideAdminIconicRewardsAdjustmentResponse.parse(row));
    } catch (error) {
      if (sendServiceError(res, error)) return;
      throw error;
    }
  },
);

router.get(
  "/admin/iconic-rewards/export",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = ExportAdminIconicRewardsReportQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const csv = await exportIconicRewardsReport(parsed.data.branchId);
    res.setHeader("Cache-Control", "no-store");
    res.type("text/csv; charset=utf-8").attachment("iconic-rewards-report.csv").send(csv);
  },
);

export default router;
