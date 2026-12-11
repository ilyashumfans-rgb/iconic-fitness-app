import { randomBytes, timingSafeEqual } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, asc, count, desc, eq, gte, gt, inArray, isNull, lt, lte } from "drizzle-orm";
import {
  db,
  enquiryCallTasksTable,
  gymsTable,
  leadsTable,
  membershipsTable,
  packageBookingsTable,
  pool,
  ptAttendanceTable,
  ptMembershipsTable,
  branchSalesTargetsTable,
  staffSalesTargetsTable,
  staffTable,
  usersTable,
} from "@workspace/db";
import {
  ListMembershipPackagesQueryParams,
  ListMembershipPackagesResponse,
  CreatePackageBookingBody,
  CreatePackageBookingResponse,
  GetPackageBookingParams,
  GetPackageBookingResponse,
  ListMyPackageBookingsResponse,
  ListStaffEnrollmentsResponse,
  GetStaffSalesDashboardResponse,
  GetStaffTrainerDashboardResponse,
  RetryStaffSalesInvoiceParams,
  RetryStaffSalesInvoiceResponse,
  GetPartnerPackageBookingInvoiceDocumentParams,
  GetPartnerPackageBookingInvoiceDocumentResponse,
  ListPartnerPackageBookingsResponse,
  AssignPartnerPackageBookingIncentiveStaffParams,
  AssignPartnerPackageBookingIncentiveStaffBody,
  AssignPartnerPackageBookingIncentiveStaffResponse,
  DeliverPartnerOnlineInvoiceParams,
  DeliverPartnerOnlineInvoiceBody,
  DeliverPartnerOnlineInvoiceResponse,
} from "@workspace/api-zod";
import { optionalUser, requireUser } from "../lib/currentUser";
import { microCache } from "../lib/microCache";
import { hasStaffPermission, loadStaffOrUnauthorized } from "../lib/staffAuth";
import { requirePartner, requirePartnerOwner } from "../lib/partnerAuth";
import { ensureMemberBillsTable } from "../lib/memberBills";
import { isSalesWorkspaceCategory,
  staffEnrollmentBranchMatches,
  staffOwnsEnrollmentInBranch,
} from "../lib/staffCategories";
import {
  creditReferralRewardOnce,
  debitWallet,
  walletBalance,
} from "../lib/referrals";
import {
  recordIconicRewardsMembershipPayment,
  releaseIconicRewardsRedemption,
  reserveIconicRewardsRedemption,
  settleIconicRewardsRedemption,
} from "../lib/iconicRewards";
import {
  applyPackagePref,
  isPackageVisible,
  packagePrefs,
} from "../lib/yoactivPackagePrefs";
import {
  createYoactivPaymentUrl,
  ensureYoactivMemberId,
  fetchYoactivPackages,
  invalidateYoactivMemberCache,
  normalizeMobile,
  resolveBranchTarget,
  yoactivConfigured,
} from "../lib/yoactiv";
import { updateRenewalCheckoutFromBooking } from "../lib/clientRenewalStore";
import { quoteCoupon, recordCouponRedemption } from "../lib/coupons";
import { packageDurationDays, membershipEndDate } from "../lib/packageMembershipDates";

import { recordStaffRosterDownload } from "../lib/staffRosterAudit";
import {
  ensureSalesInvoiceDeliverySchema,
  createPaidSalesInvoiceDocumentUrl,
  processSalesInvoiceDelivery,
  deliverPaidSalesInvoice,
} from "../lib/salesInvoiceDelivery";
import { listImportedMembershipSalesForGyms } from "../lib/memberDirectoryStore";
import { logger } from "../lib/logger";
import {
  ELECTRONIC_CITY_SLUG,
  electronicCityCrmPackages,
  electronicCityPlanByCrmId,
} from "../lib/electronicCityMembership";
import { airpayConfigured } from "../lib/airpay";
import { listPaymentCollections } from "../lib/paymentCollections";
import { ensureSalesMemberProfilesTable } from "../lib/salesMemberProfiles";

const router: IRouter = Router();
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function istDate(date: Date): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function istMonth(date: Date): string {
  return istDate(date).slice(0, 7);
}

/** Absolute public base URL for payment redirect landings. */
function publicBaseUrl(req: Request): string {
  const domains = (process.env.REPLIT_DOMAINS ?? "").split(",");
  const domain =
    domains[0]?.trim() || process.env.REPLIT_DEV_DOMAIN?.trim() || req.get("host");
  return `https://${domain}`;
}

function requestOrigin(req: Request): string {
  const host = req.get("host");
  return host ? `${req.protocol}://${host}` : "";
}

function localMembershipCrmPackage(plan: typeof membershipsTable.$inferSelect) {
  const duration = plan.durationLabel || (
    plan.billingPeriod === "quarterly"
      ? "3 Months"
      : plan.billingPeriod === "half_yearly"
        ? "6 Months"
        : plan.billingPeriod === "annual" || plan.billingPeriod === "yearly"
          ? "1 Year"
          : "1 Month"
  );
  return {
    // Keep local plan IDs separate from YoActiv variation IDs and Electronic
    // City's negative CRM IDs.
    id: -1_000_000 - plan.id,
    serviceName: plan.serviceName || "Membership Plan",
    name: plan.name,
    amountInr: plan.priceInr,
    sessions: plan.sessionCount ?? null,
    duration,
    pt: plan.packageType === "personal_training",
    description: plan.tagline,
    imageUrl: plan.imageUrl,
    minPriceInr: plan.minPriceInr ?? null,
    maxPriceInr: plan.maxPriceInr ?? null,
  };
}

// Purchasable membership packages (live prices) for a branch: every paid
// non-PT service variation, cheapest first.
router.get("/membership-packages", microCache(30_000), async (req, res): Promise<void> => {
  const parsed = ListMembershipPackagesQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (!yoactivConfigured()) {
    res.json(ListMembershipPackagesResponse.parse([]));
    return;
  }
  const [gym] = await db
    .select({ yoactivBranchId: gymsTable.yoactivBranchId })
    .from(gymsTable)
    .where(eq(gymsTable.id, parsed.data.gymId));
  // No branch mapping → no paid packages; the app falls back to enquiries.
  if (!gym?.yoactivBranchId) {
    res.json(ListMembershipPackagesResponse.parse([]));
    return;
  }
  const [all, prefs] = await Promise.all([
    fetchYoactivPackages(gym.yoactivBranchId),
    packagePrefs(gym.yoactivBranchId),
  ]);
  const memberships = all
    .filter((p) => !p.pt && isPackageVisible(p.id, prefs))
    .map((p) => applyPackagePref(p, prefs))
    .sort((a, b) => a.amountInr - b.amountInr);
  res.json(ListMembershipPackagesResponse.parse(memberships));
});

// Front-desk (Sales staff / partner owner) plan list: every paid non-PT plan
// for the branch except ones an admin explicitly hid. The member app only
// shows admin-enabled plans, but the CRM must be able to bill any branch plan.
router.get("/crm/membership-packages", async (req, res): Promise<void> => {
  const gymId = Number(req.query.gymId);
  if (!Number.isInteger(gymId) || gymId <= 0) {
    res.status(400).json({ error: "Choose a branch." });
    return;
  }
  let allowed = false;
  if (req.session.partnerId && !req.session.partnerStaffId) {
    const [gym] = await db
      .select({ ownerPartnerId: gymsTable.ownerPartnerId })
      .from(gymsTable)
      .where(eq(gymsTable.id, gymId));
    allowed = gym?.ownerPartnerId === req.session.partnerId;
  } else if (req.session.staffId) {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (!hasStaffPermission(staff.permissions, "crm.billing")) {
      res.status(403).json({ error: "Permission denied", required: "crm.billing" });
      return;
    }
    if (!isSalesWorkspaceCategory(staff.staffCategory)) {
      res.status(403).json({ error: "Staff membership sales are limited to Sales and branch manager accounts" });
      return;
    }
    allowed = staffEnrollmentBranchMatches(staff.gymId, gymId);
  } else {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  if (!allowed) {
    res.status(403).json({ error: "Plans are limited to your own branches." });
    return;
  }
  const [branch] = await db
    .select({ slug: gymsTable.slug })
    .from(gymsTable)
    .where(eq(gymsTable.id, gymId));
  const plans = await db.select().from(membershipsTable);
  const localPackages = plans
    .filter((plan) => plan.crmGymIds.includes(gymId))
    .map(localMembershipCrmPackage);
  // Electronic City sells our own plans (Airpay), not YoActiv packages.
  if (branch?.slug === ELECTRONIC_CITY_SLUG) {
    res.json(
      ListMembershipPackagesResponse.parse([
        ...electronicCityCrmPackages(),
        ...localPackages,
      ]),
    );
    return;
  }
  if (!yoactivConfigured()) {
    res.json(ListMembershipPackagesResponse.parse(localPackages));
    return;
  }
  const [gym] = await db
    .select({ yoactivBranchId: gymsTable.yoactivBranchId })
    .from(gymsTable)
    .where(eq(gymsTable.id, gymId));
  if (!gym?.yoactivBranchId) {
    if (localPackages.length > 0) {
      res.json(ListMembershipPackagesResponse.parse(localPackages));
      return;
    }
    res.status(409).json({ error: "This branch is not connected to YoActiv yet, so no plans can be billed." });
    return;
  }
  const [all, prefs] = await Promise.all([
    fetchYoactivPackages(gym.yoactivBranchId),
    packagePrefs(gym.yoactivBranchId),
  ]);
  res.json(
    ListMembershipPackagesResponse.parse(
      all
        .filter((pkg) => !pkg.pt && prefs.get(pkg.id)?.hidden !== true)
        .map((pkg) => applyPackagePref(pkg, prefs))
        .concat(localPackages)
        .sort((a, b) => a.amountInr - b.amountInr),
    ),
  );
});

// Start a paid package purchase: verify the package server-side, register the
// member in the gym-management system if needed, create a pending purchase row,
// and hand back YoActiv's hosted Razorpay payment link (valid ~5 minutes).
// Guests can buy too (name + mobile identify them in the gym system); signed-in
// members get the purchase attached to their account.
async function handleCreatePackageBooking(
  req: Request,
  res: Response,
  partnerOwnerId?: number,
): Promise<void> {
    const parsed = CreatePackageBookingBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const body = parsed.data;
    if (partnerOwnerId !== undefined && body.staffEnrollment) {
      res.status(400).json({ error: "Partner enrollment cannot be marked as staff-owned" });
      return;
    }
    let enrolledByStaffId: number | null = null;
    if (partnerOwnerId === undefined && body.staffEnrollment) {
      const staff = await loadStaffOrUnauthorized(req, res);
      if (!staff) return;
      if (!hasStaffPermission(staff.permissions, "crm.billing")) {
        res.status(403).json({ error: "Permission denied", required: "crm.billing" });
        return;
      }
      if (!isSalesWorkspaceCategory(staff.staffCategory)) {
        res.status(403).json({ error: "Staff membership sales are limited to Sales and branch manager accounts" });
        return;
      }
      if (!staffEnrollmentBranchMatches(staff.gymId, body.gymId)) {
        res.status(403).json({
          error: "Enrollments are limited to your assigned branch",
        });
        return;
      }
      enrolledByStaffId = staff.id;
    }
    const mobile = normalizeMobile(body.mobile);
    if (!mobile) {
      res.status(400).json({ error: "Please enter a valid 10-digit mobile number" });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(body.startDate)) {
      res.status(400).json({ error: "Invalid start date" });
      return;
    }
    // Signed-in members must have a profile photo before paying — it goes on
    // their member card. (Guests are identified in the gym system by
    // name+mobile and add a photo after signing in.)
    if (req.userId) {
      const [me] = await db
        .select({ avatarUrl: usersTable.avatarUrl })
        .from(usersTable)
        .where(eq(usersTable.id, req.userId));
      if (me && !me.avatarUrl.trim()) {
        res.status(400).json({
          error:
            "Please add your profile photo before payment — it will appear on your member card.",
        });
        return;
      }
    }
    const [gym] = await db
      .select({
        id: gymsTable.id,
        name: gymsTable.name,
        yoactivBranchId: gymsTable.yoactivBranchId,
        ownerPartnerId: gymsTable.ownerPartnerId,
        slug: gymsTable.slug,
        address: gymsTable.address,
      })
      .from(gymsTable)
      .where(eq(gymsTable.id, body.gymId));
    if (!gym) {
      res.status(404).json({ error: "Branch not found" });
      return;
    }
    if (
      partnerOwnerId !== undefined &&
      gym.ownerPartnerId !== partnerOwnerId
    ) {
      res.status(403).json({ error: "Enrollments are limited to your own branches" });
      return;
    }
    if (gym.slug === ELECTRONIC_CITY_SLUG) {
      if (enrolledByStaffId === null && partnerOwnerId === undefined) {
        res.status(400).json({ error: "Please use the Electronic City membership page to buy this plan" });
        return;
      }
      await createElectronicCityCrmBooking(req, res, body, mobile, gym, enrolledByStaffId, partnerOwnerId);
      return;
    }
    if (!yoactivConfigured()) {
      res.status(503).json({ error: "Payments are temporarily unavailable" });
      return;
    }
    const target = await resolveBranchTarget(gym.yoactivBranchId);
    if (!target) {
      res.status(409).json({
        error: "Online payment isn't available for this branch yet",
      });
      return;
    }
    // Never trust the client's price — re-read the package from YoActiv.
    // Only admin-enabled (visible) packages are purchasable.
    const [packages, prefs] = await Promise.all([
      fetchYoactivPackages(gym.yoactivBranchId),
      packagePrefs(target.branchId),
    ]);
    const rawPkg = packages.find(
      (p) =>
        p.id === body.packageId &&
        !p.pt &&
        (enrolledByStaffId !== null || partnerOwnerId !== undefined
          ? prefs.get(p.id)?.hidden !== true
          : isPackageVisible(p.id, prefs)),
    );
    if (!rawPkg) {
      res.status(400).json({ error: "That package is no longer available" });
      return;
    }
    // Snapshot the curated display name so purchase history matches what
    // the member saw when buying; price always comes from live YoActiv data.
    const pkg = applyPackagePref(rawPkg, prefs);
    // Prefer the email typed into the purchase form; fall back to the
    // signed-in account's email so the gym system still gets one.
    let email: string | null = body.email?.trim() || null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: "Please enter a valid email address" });
      return;
    }
    if (!email && req.userId) {
      const [user] = await db
        .select({ email: usersTable.email })
        .from(usersTable)
        .where(eq(usersTable.id, req.userId));
      email = user?.email ?? null;
    }
    const memberId = await ensureYoactivMemberId(
      target,
      mobile,
      body.name.trim(),
      email,
    );
    if (!memberId) {
      res.status(502).json({
        error: "Could not register you with the gym system. Please try again.",
      });
      return;
    }

    // Refer & Earn: signed-in members may apply wallet points (1 point = ₹1)
    // as a discount. Clamp to their balance and keep at least ₹1 payable so
    // the hosted payment page always has a real charge. Points are debited at
    // the paid-flip (a pending purchase that never completes costs nothing).
    const listPrice = Math.round(pkg.amountInr);

    // Coupon first (validated against the list price), then wallet points on
    // the remainder. Both keep at least ₹1 payable.
    let couponId = 0;
    let couponCode = "";
    let couponDiscountInr = 0;
    if (typeof body.couponCode === "string" && body.couponCode.trim()) {
      const quote = await quoteCoupon({
        code: body.couponCode,
        amountInr: listPrice,
        kind: "package",
        userId: req.userId ?? null,
        mobile,
      });
      if (!quote.ok) {
        res.status(400).json({ error: quote.error ?? "Invalid coupon" });
        return;
      }
      couponId = quote.couponId!;
      couponCode = quote.code!;
      couponDiscountInr = quote.discountInr!;
    }
    const afterCoupon = listPrice - couponDiscountInr;

    let redeemInr = 0;
    if (req.userId && (body.redeemPoints ?? 0) > 0) {
      const balance = await walletBalance(req.userId);
      redeemInr = Math.min(
        Math.round(body.redeemPoints!),
        balance,
        Math.max(afterCoupon - 1, 0),
      );
      redeemInr = Math.max(redeemInr, 0);
    }
    const baseChargeInr = afterCoupon - redeemInr;
    let chargeInr = baseChargeInr;

    const token = randomBytes(24).toString("hex");
    const [booking] = await db
      .insert(packageBookingsTable)
      .values({
        token,
        userId: req.userId ?? null,
        enrolledByStaffId,
        gymId: gym.id,
        gymName: gym.name,
        branchId: target.branchId,
        memberName: body.name.trim(),
        mobile,
        email: email ?? "",
        packageName: pkg.name,
        serviceName: pkg.serviceName,
        amountInr: baseChargeInr,
        redeemPointsInr: redeemInr,
        couponId,
        couponCode,
        couponDiscountInr,
        startDate: body.startDate,
        durationDays: packageDurationDays(pkg.duration),
        status: "pending",
      })
      .returning();

    // Partner-added memberships reuse the Sales invoice email/WhatsApp
    // delivery: register the delivery now; it is sent once payment completes.
    if (partnerOwnerId !== undefined && booking) {
      await ensureSalesInvoiceDeliverySchema();
      await pool.query(
        `INSERT INTO sales_invoice_deliveries
           (package_booking_id, partner_id, recipient_email, whatsapp_opt_in, public_origin)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (package_booking_id) DO NOTHING`,
        [booking.id, partnerOwnerId, email, req.body?.whatsappOptIn === true, requestOrigin(req)],
      );
    }

    let iconicRewardsPointsRedeemed = 0;
    let iconicRewardsDiscountInr = 0;
    if (
      req.userId &&
      partnerOwnerId === undefined &&
      !body.staffEnrollment &&
      (body.iconicRewardPoints ?? 0) > 0
    ) {
      const reservation = await reserveIconicRewardsRedemption({
        userId: req.userId,
        purchaseType: "package_booking",
        purchaseId: booking!.id,
        invoiceAfterDiscountsInr: baseChargeInr,
        requestedPoints: body.iconicRewardPoints!,
      });
      iconicRewardsPointsRedeemed = reservation.points;
      iconicRewardsDiscountInr = reservation.amountInr;
      chargeInr = Math.max(1, baseChargeInr - iconicRewardsDiscountInr);
      await db
        .update(packageBookingsTable)
        .set({
          amountInr: chargeInr,
          iconicRewardPointsRedeemed: iconicRewardsPointsRedeemed,
          iconicRewardDiscountInr: iconicRewardsDiscountInr,
        })
        .where(eq(packageBookingsTable.id, booking!.id));
    }

    const base = publicBaseUrl(req);
    let paymentUrl: string | null = null;
    try {
      paymentUrl = await createYoactivPaymentUrl({
        target,
        memberId,
        variationId: pkg.id,
        amountInr: chargeInr,
        startDateIso: body.startDate,
        successUrl: `${base}/api/pay/package/${token}/success`,
        failedUrl: `${base}/api/pay/package/${token}/failed`,
      });
    } catch (error) {
      if (req.userId && iconicRewardsPointsRedeemed > 0) {
        await releaseIconicRewardsRedemption(req.userId, "package_booking", booking!.id);
      }
      await db
        .update(packageBookingsTable)
        .set({ status: "failed" })
        .where(eq(packageBookingsTable.id, booking!.id));
      throw error;
    }
    if (!paymentUrl) {
      if (req.userId && iconicRewardsPointsRedeemed > 0) {
        await releaseIconicRewardsRedemption(req.userId, "package_booking", booking!.id);
      }
      await db
        .update(packageBookingsTable)
        .set({ status: "failed" })
        .where(eq(packageBookingsTable.id, booking!.id));
      res.status(502).json({
        error: "Could not start the payment. Please try again.",
      });
      return;
    }
    res.json(
      CreatePackageBookingResponse.parse({
        id: booking!.id,
        status: "pending",
        amountInr: chargeInr,
        redeemedInr: redeemInr,
        iconicRewardsPointsRedeemed,
        iconicRewardsDiscountInr,
        paymentUrl,
        // Returned only here, to the purchase creator — lets a guest poll
        // their purchase status without an account.
        token,
      }),
    );
}

// Electronic City CRM enrollment: our own plan + Airpay checkout (no YoActiv).
async function createElectronicCityCrmBooking(
  req: Request,
  res: Response,
  body: { packageId: number; name: string; email?: string; startDate: string; couponCode?: string },
  mobile: string,
  gym: { id: number; name: string; address: string | null },
  enrolledByStaffId: number | null,
  partnerOwnerId: number | undefined,
): Promise<void> {
  const plan = electronicCityPlanByCrmId(body.packageId);
  if (!plan) {
    res.status(400).json({ error: "That package is no longer available" });
    return;
  }
  if (!airpayConfigured()) {
    res.status(503).json({ error: "Payments are temporarily unavailable" });
    return;
  }
  const email = body.email?.trim().toLowerCase() || "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: "Please enter a valid email address" });
    return;
  }
  // Billing details come from the Add Member profile saved just before checkout.
  await ensureSalesMemberProfilesTable();
  const { rows } = await pool.query<{ profile: Record<string, unknown> | null }>(
    `SELECT profile FROM sales_member_profiles WHERE gym_id = $1 AND mobile = $2 LIMIT 1`,
    [gym.id, mobile],
  );
  const profile = rows[0]?.profile ?? {};
  const text = (key: string) => (typeof profile[key] === "string" ? (profile[key] as string).trim() : "");
  const genderRaw = text("gender").toLowerCase();
  const gender = genderRaw === "male" || genderRaw === "female" ? genderRaw : "other";
  const address = text("address") || (gym.address ?? "").trim() || "Electronic City";
  const pincode = address.match(/\b(5\d{5})\b/)?.[1] ?? "560100";
  const city = text("locality") || "Bengaluru";

  let couponId = 0;
  let couponCode = "";
  let couponDiscountInr = 0;
  if (body.couponCode?.trim()) {
    const quote = await quoteCoupon({ code: body.couponCode, amountInr: plan.amountInr, kind: "package", userId: null, mobile });
    if (!quote.ok) {
      res.status(400).json({ error: quote.error ?? "Invalid coupon" });
      return;
    }
    couponId = quote.couponId!;
    couponCode = quote.code!;
    couponDiscountInr = quote.discountInr!;
  }
  const amountInr = plan.amountInr - couponDiscountInr;
  if (amountInr < 1) {
    res.status(400).json({ error: "The discount cannot make the purchase free" });
    return;
  }
  const token = randomBytes(24).toString("hex");
  const [booking] = await db
    .insert(packageBookingsTable)
    .values({
      token,
      userId: null,
      enrolledByStaffId,
      gymId: gym.id,
      gymName: gym.name.trim(),
      branchId: 0,
      memberName: body.name.trim(),
      mobile,
      email,
      gender,
      billingAddress: address,
      billingCity: city,
      billingPincode: pincode,
      packageName: plan.name,
      serviceName: plan.serviceName,
      amountInr,
      couponId,
      couponCode,
      couponDiscountInr,
      startDate: body.startDate,
      durationDays: plan.durationDays,
      status: "pending",
    })
    .returning();
  if (partnerOwnerId !== undefined && booking) {
    await ensureSalesInvoiceDeliverySchema();
    await pool.query(
      `INSERT INTO sales_invoice_deliveries
         (package_booking_id, partner_id, recipient_email, whatsapp_opt_in, public_origin)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (package_booking_id) DO NOTHING`,
      [booking.id, partnerOwnerId, email, req.body?.whatsappOptIn === true, requestOrigin(req)],
    );
  }
  res.json(
    CreatePackageBookingResponse.parse({
      id: booking!.id,
      status: "pending",
      amountInr,
      redeemedInr: 0,
      paymentUrl: `${publicBaseUrl(req)}/api/pay/electronic-city/${token}/start`,
      token,
    }),
  );
}

router.post("/package-bookings", optionalUser, (req, res) =>
  handleCreatePackageBooking(req, res),
);

router.post(
  "/partner/member-enrollments",
  requirePartner,
  requirePartnerOwner,
  (req, res) => handleCreatePackageBooking(req, res, req.session.partnerId),
);

router.post(
  "/partner/package-bookings/:bookingId/invoice-delivery",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    const params = DeliverPartnerOnlineInvoiceParams.safeParse(req.params);
    const body = DeliverPartnerOnlineInvoiceBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: "Choose a valid paid purchase and delivery channel." });
      return;
    }
    const [booking] = await db
      .select({ id: packageBookingsTable.id })
      .from(packageBookingsTable)
      .innerJoin(gymsTable, eq(gymsTable.id, packageBookingsTable.gymId))
      .where(and(
        eq(packageBookingsTable.id, params.data.bookingId),
        eq(packageBookingsTable.status, "paid"),
        eq(gymsTable.ownerPartnerId, req.session.partnerId!),
      ));
    if (!booking) {
      res.status(404).json({ error: "Paid purchase not found" });
      return;
    }
    const result = await deliverPaidSalesInvoice(booking.id, body.data.channel, requestOrigin(req));
    res.json(DeliverPartnerOnlineInvoiceResponse.parse(result));
  },
);

router.get(
  "/partner/package-bookings/:bookingId/invoice-document",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    const params = GetPartnerPackageBookingInvoiceDocumentParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const [booking] = await db
      .select({
        id: packageBookingsTable.id,
        gymId: packageBookingsTable.gymId,
        status: packageBookingsTable.status,
      })
      .from(packageBookingsTable)
      .innerJoin(gymsTable, eq(gymsTable.id, packageBookingsTable.gymId))
      .where(
        and(
          eq(packageBookingsTable.id, params.data.bookingId),
          eq(gymsTable.ownerPartnerId, req.session.partnerId!),
        ),
      );
    if (!booking || booking.status !== "paid") {
      res.status(404).json({ error: "Paid purchase not found" });
      return;
    }
    const origin = requestOrigin(req);
    if (!origin) {
      res.status(500).json({ error: "Invoice document links are not configured." });
      return;
    }
    const url = await createPaidSalesInvoiceDocumentUrl(booking.id, origin);
    if (!url) {
      res.status(409).json({ error: "Invoice is not ready yet." });
      return;
    }
    res.json(GetPartnerPackageBookingInvoiceDocumentResponse.parse({ url }));
  },
);

router.put(
  "/partner/package-bookings/:bookingId/incentive-staff",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    const params = AssignPartnerPackageBookingIncentiveStaffParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = AssignPartnerPackageBookingIncentiveStaffBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }

    const ownedBranches = await db
      .select({ id: gymsTable.id })
      .from(gymsTable)
      .where(eq(gymsTable.ownerPartnerId, req.session.partnerId!));
    const gymIds = ownedBranches.map((branch) => branch.id);
    if (gymIds.length === 0) {
      res.status(404).json({ error: "Purchase not found" });
      return;
    }

    const [booking] = await db
      .select({
        id: packageBookingsTable.id,
        gymId: packageBookingsTable.gymId,
        status: packageBookingsTable.status,
        incentiveStaffId: packageBookingsTable.incentiveStaffId,
      })
      .from(packageBookingsTable)
      .where(
        and(
          eq(packageBookingsTable.id, params.data.bookingId),
          inArray(packageBookingsTable.gymId, gymIds),
        ),
      );
    if (!booking) {
      res.status(404).json({ error: "Purchase not found" });
      return;
    }
    if (booking.status !== "paid") {
      res.status(409).json({ error: "Only confirmed paid purchases can be assigned" });
      return;
    }

    const staffId = body.data.staffId;
    if (staffId !== null && staffId !== booking.incentiveStaffId) {
      const [staff] = await db
        .select({ id: staffTable.id })
        .from(staffTable)
        .where(
          and(
            eq(staffTable.id, staffId),
            eq(staffTable.gymId, booking.gymId),
            eq(staffTable.staffCategory, "sales_experts"),
            eq(staffTable.isActive, true),
            isNull(staffTable.archivedAt),
          ),
        );
      if (!staff) {
        res.status(400).json({
          error: "Choose an active Sales expert assigned to this branch",
        });
        return;
      }
    }

    const [updated] = await db
      .update(packageBookingsTable)
      .set({ incentiveStaffId: staffId })
      .where(
        and(
          eq(packageBookingsTable.id, booking.id),
          eq(packageBookingsTable.status, "paid"),
          inArray(packageBookingsTable.gymId, gymIds),
        ),
      )
      .returning({ id: packageBookingsTable.id });
    if (!updated) {
      res.status(409).json({ error: "Purchase is no longer eligible for assignment" });
      return;
    }

    res.json(
      AssignPartnerPackageBookingIncentiveStaffResponse.parse({
        ok: true,
        incentiveStaffId: staffId,
      }),
    );
  },
);

router.get(
  "/staff/package-bookings",
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (!hasStaffPermission(staff.permissions, "crm.billing")) {
      res.status(403).json({ error: "Permission denied", required: "crm.billing" });
      return;
    }
    if (staff.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account" });
      return;
    }

    await ensureSalesInvoiceDeliverySchema();
    const rows = await db
      .select({
        id: packageBookingsTable.id,
        gymId: packageBookingsTable.gymId,
        gymName: packageBookingsTable.gymName,
        memberName: packageBookingsTable.memberName,
        mobile: packageBookingsTable.mobile,
        packageName: packageBookingsTable.packageName,
        serviceName: packageBookingsTable.serviceName,
        amountInr: packageBookingsTable.amountInr,
        startDate: packageBookingsTable.startDate,
        status: packageBookingsTable.status,
        createdAt: packageBookingsTable.createdAt,
        paidAt: packageBookingsTable.paidAt,
        incentiveStaffId: packageBookingsTable.incentiveStaffId,
        incentiveStaffName: staffTable.name,
      })
      .from(packageBookingsTable)
      .leftJoin(staffTable, eq(packageBookingsTable.incentiveStaffId, staffTable.id))
      .where(eq(packageBookingsTable.gymId, staff.gymId))
      .orderBy(desc(packageBookingsTable.createdAt))
      .limit(2000);

    const paidBookingIds = rows
      .filter((row) => row.status === "paid")
      .map((row) => row.id);
    const deliveryByBookingId = new Map<number, {
      invoice_status: string;
      invoice_number: string | null;
      email_status: string;
      whatsapp_status: string;
      manual_email_status: string;
      manual_whatsapp_status: string;
    }>();
    if (paidBookingIds.length > 0) {
      const deliveryRows = await pool.query<{
        package_booking_id: number;
        invoice_status: string;
        invoice_number: string | null;
        email_status: string;
        whatsapp_status: string;
        manual_email_status: string;
        manual_whatsapp_status: string;
      }>(
        `SELECT package_booking_id, invoice_status, invoice_number,
                email_status, whatsapp_status, manual_email_status, manual_whatsapp_status
           FROM sales_invoice_deliveries
          WHERE package_booking_id = ANY($1::integer[])`,
        [paidBookingIds],
      );
      for (const delivery of deliveryRows.rows) {
        deliveryByBookingId.set(delivery.package_booking_id, delivery);
      }
    }

    const invoiceStatuses = new Set(["pending", "ready", "failed"]);
    const deliveryStatuses = new Set([
      "pending",
      "sending",
      "sent",
      "failed",
      "needs_setup",
      "skipped",
    ]);
    res.json(
      ListPartnerPackageBookingsResponse.parse(
        rows.map((row) => ({
          ...row,
          createdAt: row.createdAt.toISOString(),
          paidAt: row.paidAt?.toISOString() ?? null,
          invoiceStatus: invoiceStatuses.has(deliveryByBookingId.get(row.id)?.invoice_status ?? "")
            ? deliveryByBookingId.get(row.id)!.invoice_status
            : "pending",
          invoiceNumber: deliveryByBookingId.get(row.id)?.invoice_number || null,
          manualEmailStatus: deliveryByBookingId.get(row.id)?.manual_email_status || "pending",
          manualWhatsappStatus: deliveryByBookingId.get(row.id)?.manual_whatsapp_status || "pending",
          emailStatus: deliveryStatuses.has(deliveryByBookingId.get(row.id)?.email_status ?? "")
            ? deliveryByBookingId.get(row.id)!.email_status
            : "pending",
          whatsappStatus: deliveryStatuses.has(deliveryByBookingId.get(row.id)?.whatsapp_status ?? "")
            ? deliveryByBookingId.get(row.id)!.whatsapp_status
            : "pending",
        })),
      ),
    );
  },
);

// One source for future staff dashboards: return only records whose owner is
// the signed-in staff account and whose branch is still their assigned branch.
router.get(
  "/staff/enrollments",
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (staff.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account" });
      return;
    }

    const [gymRows, ptRows] = await Promise.all([
      db
        .select({
          id: packageBookingsTable.id,
          enrolledByStaffId: packageBookingsTable.enrolledByStaffId,
          memberName: packageBookingsTable.memberName,
          mobile: packageBookingsTable.mobile,
          gymId: packageBookingsTable.gymId,
          gymName: packageBookingsTable.gymName,
          packageName: packageBookingsTable.packageName,
          amountInr: packageBookingsTable.amountInr,
          paymentStatus: packageBookingsTable.status,
          startDate: packageBookingsTable.startDate,
          durationDays: packageBookingsTable.durationDays,
          createdAt: packageBookingsTable.createdAt,
        })
        .from(packageBookingsTable)
        .where(
          and(
            eq(packageBookingsTable.enrolledByStaffId, staff.id),
            eq(packageBookingsTable.gymId, staff.gymId),
            inArray(packageBookingsTable.status, ["pending", "paid"]),
          ),
        )
        .orderBy(desc(packageBookingsTable.createdAt)),
      db
        .select({
          id: ptMembershipsTable.id,
          staffId: ptMembershipsTable.staffId,
          memberName: ptMembershipsTable.memberName,
          mobile: ptMembershipsTable.mobile,
          gymId: ptMembershipsTable.gymId,
          gymName: ptMembershipsTable.gymName,
          packageName: ptMembershipsTable.packageName,
          amountInr: ptMembershipsTable.amountPaidInr,
          paymentStatus: ptMembershipsTable.paymentStatus,
          startDate: ptMembershipsTable.startDate,
          endDate: ptMembershipsTable.endDate,
          createdAt: ptMembershipsTable.createdAt,
        })
        .from(ptMembershipsTable)
        .where(
          and(
            eq(ptMembershipsTable.staffId, staff.id),
            eq(ptMembershipsTable.gymId, staff.gymId),
          ),
        )
        .orderBy(desc(ptMembershipsTable.createdAt)),
    ]);

    const gymEnrollments = gymRows
      .filter((row) =>
        staffOwnsEnrollmentInBranch(
          staff.id,
          staff.gymId,
          row.enrolledByStaffId,
          row.gymId,
        ),
      )
      .map((row) => ({
        id: row.id,
        kind: "gym" as const,
        memberName: row.memberName,
        mobile: row.mobile,
        gymId: row.gymId,
        gymName: row.gymName,
        packageName: row.packageName,
        amountInr: row.amountInr,
        paymentStatus: row.paymentStatus as "pending" | "paid",
        startDate: row.startDate,
        endDate: membershipEndDate(row.startDate, row.durationDays),
        createdAt: row.createdAt.toISOString(),
      }));
    const ptEnrollments = ptRows
      .filter((row) =>
        staffOwnsEnrollmentInBranch(
          staff.id,
          staff.gymId,
          row.staffId,
          row.gymId,
        ),
      )
      .map((row) => ({
        id: row.id,
        kind: "pt" as const,
        memberName: row.memberName,
        mobile: row.mobile,
        gymId: staff.gymId!,
        gymName: row.gymName,
        packageName: row.packageName,
        amountInr: row.amountInr,
        paymentStatus: row.paymentStatus === "paid" ? "paid" as const : "pending" as const,
        startDate: row.startDate,
        endDate: row.endDate,
        createdAt: row.createdAt.toISOString(),
      }));

    const rows = [...gymEnrollments, ...ptEnrollments].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
    res.json(ListStaffEnrollmentsResponse.parse(rows));
  },
);

/**
 * Sales 360 custom date range for a Sales expert: their own paid memberships and desk bills
 * between two IST calendar days (inclusive, max 366 days). Same attribution as /staff/dashboard/sales.
 */
async function resolveOverviewStaff(
  staff: { id: number; name: string; gymId: number; permissions: string[] },
  rawStaffId: unknown,
  res: Response,
): Promise<{ id: number; name: string } | null> {
  if (rawStaffId === undefined || rawStaffId === null || rawStaffId === "") {
    return { id: staff.id, name: staff.name };
  }
  const parsed = Number(rawStaffId);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    res.status(400).json({ error: "Invalid staffId" });
    return null;
  }
  if (parsed === staff.id) {
    return { id: staff.id, name: staff.name };
  }
  if (!hasStaffPermission(staff.permissions, "sales.staff_overview")) {
    res.status(403).json({ error: "Permission denied", required: "sales.staff_overview" });
    return null;
  }
  const [target] = await db
    .select({ id: staffTable.id, name: staffTable.name })
    .from(staffTable)
    .where(
      and(
        eq(staffTable.id, parsed),
        eq(staffTable.gymId, staff.gymId),
        eq(staffTable.isActive, true),
      ),
    )
    .limit(1);
  if (!target) {
    res.status(404).json({ error: "Selected staff member not found in your branch" });
    return null;
  }
  return target;
}

router.get(
  "/staff/dashboard/sales/collections",
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (!isSalesWorkspaceCategory(staff.staffCategory)) {
      res.status(403).json({ error: "This dashboard is for Sales and branch manager accounts" });
      return;
    }
    if (!hasStaffPermission(staff.permissions, "sales.dashboard")) {
      res.status(403).json({ error: "Permission denied", required: "sales.dashboard" });
      return;
    }
    if (staff.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account" });
      return;
    }
    const targetStaff = await resolveOverviewStaff(
      { id: staff.id, name: staff.name, gymId: staff.gymId, permissions: staff.permissions },
      req.query.staffId,
      res,
    );
    if (!targetStaff) return;
    // Club (whole-branch) figures: the default for Club Managers and for anyone
    // allowed to switch between staff overviews. Picking a staff member
    // (including yourself) narrows to that person's sales.
    const isBranchOverview =
      req.query.staffId === undefined &&
      (["club_manager", "assistant_club_manager"].includes(staff.staffCategory ?? "") ||
        hasStaffPermission(staff.permissions, "sales.staff_overview"));
    const isDay = (v: unknown): v is string =>
      typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
    const { from, to } = req.query;
    if (!isDay(from) || !isDay(to) || from > to) {
      res.status(400).json({ error: "Choose a valid date range." });
      return;
    }
    const start = new Date(`${from}T00:00:00+05:30`);
    const end = new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 24 * 60 * 60 * 1000);
    if (end.getTime() - start.getTime() > 93 * 24 * 60 * 60 * 1000) {
      res.status(400).json({ error: "Choose a range of up to 3 months." });
      return;
    }
    await ensureMemberBillsTable();
    const [bookings, bills, importedMembershipSales] = await Promise.all([
      db
        .select({
          id: packageBookingsTable.id,
          memberName: packageBookingsTable.memberName,
          packageName: packageBookingsTable.packageName,
          amountInr: packageBookingsTable.amountInr,
          paidAt: packageBookingsTable.paidAt,
        })
        .from(packageBookingsTable)
        .where(and(
          eq(packageBookingsTable.gymId, staff.gymId),
          isBranchOverview ? undefined : eq(packageBookingsTable.enrolledByStaffId, targetStaff.id),
          eq(packageBookingsTable.status, "paid"),
          gte(packageBookingsTable.paidAt, start),
          lt(packageBookingsTable.paidAt, end),
        ))
        .orderBy(desc(packageBookingsTable.paidAt)),
      pool.query<{ id: number; memberName: string; item: string; amountInr: number; paidAt: Date; paymentModes: unknown }>(
        `SELECT b.id, b.member_name AS "memberName",
                COALESCE((SELECT string_agg(i->>'description', ', ') FROM jsonb_array_elements(b.items) i), initcap(b.bill_type)) AS item,
                b.paid_inr::float8 AS "amountInr", b.created_at AS "paidAt", b.payments AS "paymentModes"
           FROM member_bills b
          WHERE b.gym_id = $1 AND ($2::int IS NULL OR b.created_by_staff_id = $2) AND b.paid_inr > 0
            AND b.created_at >= $3 AND b.created_at < $4
          ORDER BY b.created_at DESC`,
        [staff.gymId, isBranchOverview ? null : targetStaff.id, start, end],
      ),
      isBranchOverview ? listImportedMembershipSalesForGyms([staff.gymId]) : Promise.resolve([]),
    ]);
    const importedCollections = importedMembershipSales
      .filter((sale) => sale.saleDate >= from && sale.saleDate <= to)
      .map((sale, index) => ({
        id: -(index + 1),
        memberName: sale.memberName,
        packageName: sale.packageName,
        amountInr: sale.amountInr,
        paidAt: new Date(sale.at).toISOString(),
      }));
    res.json({
      from,
      to,
      collections: [
        ...bookings.map((row) => ({
          id: row.id, memberName: row.memberName, packageName: row.packageName,
          amountInr: row.amountInr, paidAt: row.paidAt!.toISOString(),
        })),
        ...importedCollections,
      ].sort((a, b) => b.paidAt.localeCompare(a.paidAt)),
      deskBills: bills.rows.map((row) => ({
        id: row.id, memberName: row.memberName, item: row.item, amountInr: row.amountInr,
        paidAt: new Date(row.paidAt).toISOString(), paymentModes: row.paymentModes,
      })),
    });
  },
);

router.get(
  "/staff/dashboard/sales",
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (!isSalesWorkspaceCategory(staff.staffCategory)) {
      res.status(403).json({ error: "This dashboard is for Sales and branch manager accounts" });
      return;
    }
    // Reading Sales 360 has its own switch; billing actions keep crm.billing.
    if (!hasStaffPermission(staff.permissions, "sales.dashboard")) {
      res.status(403).json({ error: "Permission denied", required: "sales.dashboard" });
      return;
    }
    if (staff.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account" });
      return;
    }
    const [gym] = await db
      .select({ name: gymsTable.name })
      .from(gymsTable)
      .where(eq(gymsTable.id, staff.gymId));
    if (!gym) {
      res.status(403).json({ error: "The assigned branch is unavailable" });
      return;
    }
    const canManageEnquiries = hasStaffPermission(staff.permissions, "enquiry.manage");
    const canStaffOverview = hasStaffPermission(staff.permissions, "sales.staff_overview");
    const targetStaff = await resolveOverviewStaff(
      { id: staff.id, name: staff.name, gymId: staff.gymId, permissions: staff.permissions },
      req.query.staffId,
      res,
    );
    if (!targetStaff) return;
    const isViewingOtherStaff = targetStaff.id !== staff.id;
    // Club Managers see branch-wide Sales 360 figures by default. Sales staff
    // continue to see their own sales unless they have staff-overview access.
    // Club (whole-branch) figures: the default for Club Managers and for anyone
    // allowed to switch between staff overviews. Picking a staff member
    // (including yourself) narrows to that person's sales.
    const isBranchOverview =
      req.query.staffId === undefined &&
      (["club_manager", "assistant_club_manager"].includes(staff.staffCategory ?? "") ||
        hasStaffPermission(staff.permissions, "sales.staff_overview"));

    await Promise.all([ensureSalesInvoiceDeliverySchema(), ensureMemberBillsTable()]);
    const now = new Date();
    const today = istDate(now);
    const month = today.slice(0, 7);
    const [monthYear, monthNumber] = month.split("-").map(Number);
    const nextMonth = monthNumber === 12
      ? `${monthYear + 1}-01`
      : `${monthYear}-${String(monthNumber + 1).padStart(2, "0")}`;
    const monthStart = new Date(`${month}-01T00:00:00+05:30`);
    const monthEnd = new Date(`${nextMonth}-01T00:00:00+05:30`);
    const tomorrow = new Date(new Date(`${today}T00:00:00+05:30`).getTime() + 24 * 60 * 60 * 1000);
    const [
      bookings,
      branchLeads,
      dueCallRows,
      staffTargets,
      missedCallRows,
      deskBillTotalResult,
      deskBillRowsResult,
      clubTargets,
      branchStaffRows,
    ] = await Promise.all([
      db
        .select({
          id: packageBookingsTable.id,
          memberName: packageBookingsTable.memberName,
          packageName: packageBookingsTable.packageName,
          amountInr: packageBookingsTable.amountInr,
          status: packageBookingsTable.status,
          paidAt: packageBookingsTable.paidAt,
        })
        .from(packageBookingsTable)
        .where(
          and(
            eq(packageBookingsTable.gymId, staff.gymId),
            isBranchOverview ? undefined : eq(packageBookingsTable.enrolledByStaffId, targetStaff.id),
            inArray(packageBookingsTable.status, ["pending", "paid"]),
          ),
        )
        .orderBy(desc(packageBookingsTable.createdAt)),
      db
        .select({
          id: leadsTable.id,
          name: leadsTable.name,
          phone: leadsTable.phone,
          status: leadsTable.status,
          source: leadsTable.source,
          assignedTo: leadsTable.assignedTo,
          assignedStaffId: leadsTable.assignedStaffId,
          partnerEnquiry: leadsTable.partnerEnquiry,
          createdAt: leadsTable.createdAt,
        })
        .from(leadsTable)
        .where(eq(leadsTable.gymId, staff.gymId))
        .orderBy(desc(leadsTable.createdAt)),
      db
        .select({
          assignedTo: enquiryCallTasksTable.assignedTo,
          count: count(),
        })
        .from(enquiryCallTasksTable)
        .innerJoin(leadsTable, eq(enquiryCallTasksTable.leadId, leadsTable.id))
        .where(
          and(
            eq(leadsTable.gymId, staff.gymId),
            eq(enquiryCallTasksTable.status, "scheduled"),
            gt(enquiryCallTasksTable.scheduledAt, now),
            lt(enquiryCallTasksTable.scheduledAt, tomorrow),
          ),
        )
        .groupBy(enquiryCallTasksTable.assignedTo),
      db
        .select({ targetInr: staffSalesTargetsTable.targetInr })
        .from(staffSalesTargetsTable)
        .where(
          and(
            eq(staffSalesTargetsTable.staffId, targetStaff.id),
            eq(staffSalesTargetsTable.month, month),
          ),
        ),
      db
        .select({
          assignedTo: enquiryCallTasksTable.assignedTo,
          count: count(),
        })
        .from(enquiryCallTasksTable)
        .innerJoin(leadsTable, eq(enquiryCallTasksTable.leadId, leadsTable.id))
        .where(
          and(
            eq(leadsTable.gymId, staff.gymId),
            eq(enquiryCallTasksTable.status, "scheduled"),
            lte(enquiryCallTasksTable.scheduledAt, now),
          ),
        )
        .groupBy(enquiryCallTasksTable.assignedTo),
      pool.query<{ total: number }>(
        `SELECT COALESCE(SUM(paid_inr), 0)::float8 AS total
           FROM member_bills
          WHERE gym_id = $1
            AND ($2::int IS NULL OR created_by_staff_id = $2)
            AND paid_inr > 0
            AND created_at >= $3
            AND created_at < $4`,
        [staff.gymId, isBranchOverview ? null : targetStaff.id, monthStart, monthEnd],
      ),
      pool.query<{
        id: number;
        memberName: string;
        item: string;
        amountInr: number;
        paidAt: Date;
        paymentModes: Array<{ mode: string; amountInr: number }> | null;
      }>(
        `SELECT b.id,
                b.member_name AS "memberName",
                COALESCE(
                  (SELECT string_agg(i->>'description', ', ')
                     FROM jsonb_array_elements(b.items) i),
                  initcap(b.bill_type)
                ) AS item,
                b.paid_inr::float8 AS "amountInr",
                b.created_at AS "paidAt",
                b.payments AS "paymentModes"
           FROM member_bills b
          WHERE b.gym_id = $1
            AND ($2::int IS NULL OR b.created_by_staff_id = $2)
            AND b.paid_inr > 0
            AND b.created_at >= $3
            AND b.created_at < $4
          ORDER BY b.created_at DESC
          LIMIT 100`,
        [staff.gymId, isBranchOverview ? null : targetStaff.id, monthStart, monthEnd],
      ),
      db
        .select({ targetInr: branchSalesTargetsTable.targetInr })
        .from(branchSalesTargetsTable)
        .where(
          and(
            eq(branchSalesTargetsTable.gymId, staff.gymId),
            eq(branchSalesTargetsTable.month, month),
          ),
        ),
      canStaffOverview
        ? db
            .select({
              id: staffTable.id,
              name: staffTable.name,
              staffCategory: staffTable.staffCategory,
            })
            .from(staffTable)
            .where(and(eq(staffTable.gymId, staff.gymId), eq(staffTable.isActive, true)))
            .orderBy(asc(staffTable.name))
        : Promise.resolve([]),
    ]);

    const normalizedTargetName = targetStaff.name.trim().toLowerCase();
    const scopedLeads = isViewingOtherStaff
      ? branchLeads.filter(
          (lead) =>
            lead.assignedStaffId === targetStaff.id ||
            (lead.assignedTo || "").trim().toLowerCase() === normalizedTargetName,
        )
      : branchLeads;

    const callTaskAssigneeCounts = new Map<
      string,
      { assignedTo: string | null; due: number; missed: number }
    >();
    const addCallTaskCounts = (
      rows: { assignedTo: string; count: number }[],
      status: "due" | "missed",
    ) => {
      for (const row of rows) {
        const assignee = row.assignedTo.trim();
        const key = assignee || "";
        const current = callTaskAssigneeCounts.get(key) ?? {
          assignedTo: assignee || null,
          due: 0,
          missed: 0,
        };
        current[status] += Number(row.count);
        callTaskAssigneeCounts.set(key, current);
      }
    };
    addCallTaskCounts(dueCallRows, "due");
    addCallTaskCounts(missedCallRows, "missed");
    const callTaskAssignees = canManageEnquiries
      ? [...callTaskAssigneeCounts.values()].sort((a, b) => {
      if (a.assignedTo === null) return b.assignedTo === null ? 0 : 1;
      if (b.assignedTo === null) return -1;
      return a.assignedTo.localeCompare(b.assignedTo);
      })
      : [];
    const visibleCallTaskAssignees = isViewingOtherStaff
      ? callTaskAssignees.filter(
          (row) => (row.assignedTo ?? "").trim().toLowerCase() === normalizedTargetName,
        )
      : callTaskAssignees;
    const callTasksDue = visibleCallTaskAssignees.reduce((sum, row) => sum + row.due, 0);
    const callTasksMissed = visibleCallTaskAssignees.reduce((sum, row) => sum + row.missed, 0);

    // Club view includes imported membership history, matching the
    // /collections range endpoint so every Sales 360 total agrees.
    const importedMonthSales = isBranchOverview
      ? (await listImportedMembershipSalesForGyms([staff.gymId])).filter(
          (sale) => sale.saleDate.slice(0, 7) === month,
        )
      : [];
    const importedMonthTotal = importedMonthSales.reduce((sum, sale) => sum + (sale.amountInr || 0), 0);
    const collections = bookings
      .filter((row) => row.status === "paid" && row.paidAt && istMonth(row.paidAt) === month)
      .map((row) => ({
        id: row.id,
        memberName: row.memberName,
        packageName: row.packageName,
        amountInr: row.amountInr,
        paidAt: row.paidAt!.toISOString(),
      }));
    const pendingPayments = bookings.filter((row) => row.status === "pending");
    const activeLeadStatuses = new Set(["new", "contacted", "qualified"]);
    const followUps = canManageEnquiries ? scopedLeads
      .map((lead) => {
        const details = lead.partnerEnquiry;
        const followUpAt = details?.followUpAt ?? null;
        return {
          id: lead.id,
          memberName: lead.name,
          mobile: lead.phone,
          status: lead.status,
          followUpAt,
          callTag: details?.callTag ?? null,
          createdAt: lead.createdAt.toISOString(),
          source: lead.source,
        };
      })
      .filter(
        (lead) =>
          lead.followUpAt !== null &&
          activeLeadStatuses.has(lead.status) &&
          Number.isFinite(Date.parse(lead.followUpAt)),
      )
      .sort((a, b) => a.followUpAt!.localeCompare(b.followUpAt!)) : [];
    const dueCutoff = new Date(`${today}T23:59:59+05:30`).getTime();
    const dueFollowUps = followUps.filter(
      (lead) => Date.parse(lead.followUpAt!) <= dueCutoff,
    );
    const recentEnquiries = canManageEnquiries ? scopedLeads
      .filter((lead) => istMonth(lead.createdAt) === month)
      .slice(0, 8)
      .map((lead) => ({
        id: lead.id,
        memberName: lead.name,
        mobile: lead.phone,
        status: lead.status,
        createdAt: lead.createdAt.toISOString(),
      })) : [];

    const paidCollectionRows = collections.slice(0, 8);
    const recentDeskBills = deskBillRowsResult.rows.map((row) => ({
      ...row,
      amountInr: Number(row.amountInr),
      paidAt: row.paidAt.toISOString(),
      paymentModes: Array.isArray(row.paymentModes) ? row.paymentModes : [],
    }));
    const deskBillTotal = Number(deskBillTotalResult.rows[0]?.total ?? 0);
    const invoiceDeliveries = paidCollectionRows.length
      ? await pool.query<{
          package_booking_id: number;
          invoice_number: string;
          invoice_status: string;
          email_status: string;
          whatsapp_status: string;
        }>(
          `SELECT package_booking_id, invoice_number, invoice_status,
                  email_status, whatsapp_status
           FROM sales_invoice_deliveries
           WHERE package_booking_id = ANY($1::int[])`,
          [paidCollectionRows.map((row) => row.id)],
        )
      : { rows: [] };
    const invoiceDeliveryByBooking = new Map(
      invoiceDeliveries.rows.map((row) => [row.package_booking_id, row]),
    );

    res.json(GetStaffSalesDashboardResponse.parse({
      branchName: gym.name,
      month,
      viewingStaffId: targetStaff.id,
      viewingStaffName: targetStaff.name,
      branchStaff: branchStaffRows.map((row) => ({
        id: row.id,
        name: row.name,
        staffCategory: row.staffCategory ?? "",
      })),
      summary: {
        collectionsInr: Math.round(collections.reduce((sum, row) => sum + row.amountInr, 0) + importedMonthTotal + deskBillTotal),
        paidMemberships: collections.length + importedMonthSales.length,
        pendingPaymentsInr: pendingPayments.reduce((sum, row) => sum + row.amountInr, 0),
        pendingPayments: pendingPayments.length,
        // Target & incentive has its own switch; off = no target data at all.
        targetInr: hasStaffPermission(staff.permissions, "sales.target")
          ? staffTargets[0]?.targetInr ?? null
          : null,
        clubTargetInr: hasStaffPermission(staff.permissions, "sales.target")
          ? clubTargets[0]?.targetInr ?? null
          : null,
        renewalsDue: null,
        enquiries: canManageEnquiries
          ? scopedLeads.filter((lead) => istMonth(lead.createdAt) === month).length
          : 0,
        followUpsDue: dueFollowUps.length,
        callTasksDue,
        callTasksMissed,
      },
      recentCollections: paidCollectionRows.map((row) => {
        const delivery = invoiceDeliveryByBooking.get(row.id);
        return {
          ...row,
          invoiceNumber: delivery?.invoice_number || null,
          invoiceStatus: delivery?.invoice_status ?? "not_queued",
          emailDeliveryStatus: delivery?.email_status ?? "not_queued",
          whatsappDeliveryStatus: delivery?.whatsapp_status ?? "not_queued",
        };
      }),
      recentDeskBills,
      paymentCollections: await listPaymentCollections({
        gymId: staff.gymId,
        staffId: isBranchOverview ? null : targetStaff.id,
        limit: 10,
        showIncentive: hasStaffPermission(staff.permissions, "sales.target"),
      }),
      recentEnquiries,
      followUps: followUps.slice(0, 8),
      callTaskAssignees: visibleCallTaskAssignees,
    }));
  },
);

router.post(
  "/staff/dashboard/sales/invoices/:bookingId/retry",
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (!isSalesWorkspaceCategory(staff.staffCategory)) {
      res.status(403).json({ error: "This action is for Sales and branch manager accounts" });
      return;
    }
    if (!hasStaffPermission(staff.permissions, "crm.billing")) {
      res.status(403).json({ error: "Permission denied", required: "crm.billing" });
      return;
    }
    if (staff.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account" });
      return;
    }
    const params = RetryStaffSalesInvoiceParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const [booking] = await db
      .select({ id: packageBookingsTable.id })
      .from(packageBookingsTable)
      .where(
        and(
          eq(packageBookingsTable.id, params.data.bookingId),
          eq(packageBookingsTable.enrolledByStaffId, staff.id),
          eq(packageBookingsTable.gymId, staff.gymId),
          eq(packageBookingsTable.status, "paid"),
        ),
      );
    if (!booking) {
      res.status(404).json({ error: "Paid membership not found" });
      return;
    }
    await ensureSalesInvoiceDeliverySchema();
    await pool.query(
      `INSERT INTO sales_invoice_deliveries (package_booking_id)
       VALUES ($1)
       ON CONFLICT (package_booking_id) DO NOTHING`,
      [booking.id],
    );
    const { rows } = await pool.query<{
      invoice_status: string;
      email_status: string;
      whatsapp_status: string;
    }>(
      `SELECT invoice_status, email_status, whatsapp_status
       FROM sales_invoice_deliveries WHERE package_booking_id = $1`,
      [booking.id],
    );
    const delivery = rows[0];
    const canRetry =
      delivery?.invoice_status === "failed" ||
      ["failed", "needs_setup"].includes(delivery?.email_status ?? "") ||
      ["failed", "needs_setup"].includes(delivery?.whatsapp_status ?? "");
    if (!canRetry) {
      res.status(409).json({ error: "There is no failed invoice delivery to retry" });
      return;
    }
    await pool.query(
      `UPDATE sales_invoice_deliveries
       SET attempts = 0,
           invoice_status = CASE WHEN invoice_status = 'failed' THEN 'pending' ELSE invoice_status END,
           email_status = CASE WHEN email_status IN ('failed', 'needs_setup') THEN 'pending' ELSE email_status END,
           whatsapp_status = CASE WHEN whatsapp_status IN ('failed', 'needs_setup') THEN 'pending' ELSE whatsapp_status END,
           email_error = NULL, whatsapp_error = NULL,
           next_attempt_at = now(), lease_until = NULL, updated_at = now()
       WHERE package_booking_id = $1`,
      [booking.id],
    );
    void processSalesInvoiceDelivery(booking.id, requestOrigin(req)).catch((err: unknown) => {
      logger.error({ bookingId: booking.id, err }, "Could not retry Sales invoice delivery");
    });
    res.json(RetryStaffSalesInvoiceResponse.parse({ ok: true }));
  },
);

router.get(
  "/staff/dashboard/trainer",
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (staff.staffCategory !== "general_trainer" && staff.staffCategory !== "self_experts") {
      res.status(403).json({ error: "This dashboard is for General trainers" });
      return;
    }
    if (staff.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account" });
      return;
    }
    const [gym] = await db
      .select({ name: gymsTable.name })
      .from(gymsTable)
      .where(eq(gymsTable.id, staff.gymId));
    if (!gym) {
      res.status(403).json({ error: "The assigned branch is unavailable" });
      return;
    }
    const today = istDate(new Date());
    const month = today.slice(0, 7);
    const ptRows = await db
      .select({ id: ptMembershipsTable.id })
      .from(ptMembershipsTable)
      .where(
        and(
          eq(ptMembershipsTable.staffId, staff.id),
          eq(ptMembershipsTable.gymId, staff.gymId),
        ),
      );
    const attendance = ptRows.length
      ? await db
          .select({ date: ptAttendanceTable.date })
          .from(ptAttendanceTable)
          .where(
            and(
              inArray(
                ptAttendanceTable.membershipId,
                ptRows.map((row) => row.id),
              ),
              gte(ptAttendanceTable.date, `${month}-01`),
            ),
          )
      : [];

    res.json(GetStaffTrainerDashboardResponse.parse({
      branchName: gym.name,
      today,
      summary: {
        ptMembers: ptRows.length,
        ptSessionsToday: attendance.filter((row) => row.date === today).length,
        ptSessionsMonth: attendance.length,
      },
    }));
  },
);

router.post(
  "/staff/enrollments/download",
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (staff.gymId === null || !staff.gymName) {
      res.status(403).json({
        error: "A branch must be assigned to this staff account",
      });
      return;
    }

    await recordStaffRosterDownload({
      staffId: staff.id,
      staffName: staff.name,
      staffEmail: staff.email,
      gymId: staff.gymId,
      gymName: staff.gymName,
    });
    res.json({ ok: true });
  },
);

function toApiBooking(row: typeof packageBookingsTable.$inferSelect) {
  return {
    id: row.id,
    status: row.status,
    amountInr: row.amountInr,
    packageName: row.packageName,
    serviceName: row.serviceName,
    gymName: row.gymName,
    startDate: row.startDate,
    createdAt: row.createdAt.toISOString(),
  };
}

// The caller's own purchases, newest first (shown on the app Profile).
router.get(
  "/package-bookings/mine",
  requireUser,
  async (req: Request, res: Response): Promise<void> => {
    const rows = await db
      .select()
      .from(packageBookingsTable)
      .where(eq(packageBookingsTable.userId, req.userId!))
      .orderBy(desc(packageBookingsTable.createdAt))
      .limit(50);
    res.json(ListMyPackageBookingsResponse.parse(rows.map(toApiBooking)));
  },
);

// Status polling for whoever made the purchase: a signed-in member (owner
// check) or a guest presenting the purchase token they got at creation.
router.get(
  "/package-bookings/:bookingId",
  optionalUser,
  async (req: Request, res: Response): Promise<void> => {
    const params = GetPackageBookingParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const [row] = await db
      .select()
      .from(packageBookingsTable)
      .where(eq(packageBookingsTable.id, params.data.bookingId));
    if (!row) {
      res.status(404).json({ error: "Purchase not found" });
      return;
    }
    const token = typeof req.query.token === "string" ? req.query.token : "";
    const isOwner = req.userId !== undefined && row.userId === req.userId;
    // Money path: validate format first, then compare in constant time.
    const hasToken =
      /^[0-9a-f]{48}$/.test(token) &&
      token.length === row.token.length &&
      timingSafeEqual(Buffer.from(token), Buffer.from(row.token));
    if (!isOwner && !hasToken) {
      res.status(404).json({ error: "Purchase not found" });
      return;
    }
    res.json(GetPackageBookingResponse.parse(toApiBooking(row)));
  },
);

// ─── Payment redirect landings (opened by YoActiv's hosted page) ────────────

function landingHtml(ok: boolean): string {
  const title = ok ? "Payment successful" : "Payment failed";
  const msg = ok
    ? "Your membership package is active. You can close this page and return to the Iconic Fitness app."
    : "The payment didn't go through. You can close this page, return to the app and try again.";
  const accent = ok ? "#C7F000" : "#ff6b6b";
  // Try to bounce straight back into the app via its deep-link scheme; keep a
  // visible button as the fallback (the auto-attempt is a no-op if the scheme
  // isn't handled, e.g. on desktop browsers).
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="margin:0;font-family:system-ui,sans-serif;background:#0A0C08;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center">
<div style="padding:32px;max-width:360px"><div style="font-size:48px">${ok ? "✓" : "✕"}</div>
<h1 style="color:${accent};font-size:22px;margin:12px 0">${title}</h1>
<p style="color:#aaa;font-size:15px;line-height:1.5">${msg}</p>
<a href="iconic-app://" style="display:inline-block;margin-top:20px;padding:14px 28px;border-radius:999px;background:${accent};color:#0A0C08;font-weight:700;text-decoration:none">Back to the app</a></div>
<script>setTimeout(function(){window.location.href="iconic-app://";},600);</script></body></html>`;
}

router.get(
  "/pay/package/:token/:outcome",
  async (req: Request, res: Response): Promise<void> => {
    const token = String(req.params.token ?? "");
    const outcome = req.params.outcome === "success" ? "paid" : "failed";
    if (/^[0-9a-f]{48}$/.test(token)) {
      // Only move pending rows — a landing page reload can't flip a final state.
      const [flipped] = await db
        .update(packageBookingsTable)
        .set(
          outcome === "paid"
            ? { status: "paid", paidAt: new Date() }
            : { status: "failed" },
        )
        .where(
          and(
            eq(packageBookingsTable.token, token),
            eq(packageBookingsTable.status, "pending"),
          ),
        )
        .returning();
      if (flipped) {
        try {
          await updateRenewalCheckoutFromBooking(
            flipped.id,
            outcome,
            flipped.airpayTxnId,
          );
        } catch (err) {
          req.log.error(
            { bookingId: flipped.id, err },
            "Could not update renewal checkout status",
          );
        }
      }
      let paidBooking: (typeof packageBookingsTable.$inferSelect) | null =
        flipped ?? null;
      if (!paidBooking && outcome === "paid") {
        const [existingPaid] = await db
          .select()
          .from(packageBookingsTable)
          .where(eq(packageBookingsTable.token, token));
        paidBooking = existingPaid?.status === "paid" ? existingPaid : null;
      }
      if (paidBooking?.status === "paid") {
        void processSalesInvoiceDelivery(paidBooking.id, requestOrigin(req)).catch((err: unknown) => {
          logger.error(
            { bookingId: paidBooking!.id, err },
            "Could not queue Sales invoice delivery",
          );
        });
      }
      // Refer & Earn side effects run exactly once, on the pending→paid flip:
      // settle the points the buyer applied, then credit their referrer (if
      // this was the referred member's first paid purchase).
      if (flipped && outcome === "paid") {
        // The plan changed upstream — bust the 5-min YoActiv lookup cache so
        // the member's next /memberships/mine sees the new plan immediately.
        invalidateYoactivMemberCache(flipped.mobile);
        if (flipped.userId && flipped.redeemPointsInr > 0) {
          await debitWallet({
            userId: flipped.userId,
            amountInr: flipped.redeemPointsInr,
            label: `Points redeemed — ${flipped.packageName}`,
            refType: "package_redeem",
            refId: String(flipped.id),
          });
        }
        if (flipped.userId && flipped.iconicRewardPointsRedeemed > 0) {
          await settleIconicRewardsRedemption(
            flipped.userId,
            "package_booking",
            flipped.id,
          );
        }
        if (flipped.couponId > 0 && flipped.couponDiscountInr > 0) {
          await recordCouponRedemption({
            couponId: flipped.couponId,
            code: flipped.couponCode,
            kind: "package",
            bookingId: flipped.id,
            discountInr: flipped.couponDiscountInr,
            userId: flipped.userId,
            mobile: flipped.mobile,
          });
        }
        await creditReferralRewardOnce(
          flipped.userId,
          flipped.amountInr + flipped.redeemPointsInr,
        );
        await recordIconicRewardsMembershipPayment({
          userId: flipped.userId,
          bookingId: flipped.id,
          gymId: flipped.gymId,
          amountInr: flipped.amountInr,
          paidAt: flipped.paidAt ?? new Date(),
          paymentVerified: false,
        });
      } else if (flipped && outcome === "failed" && flipped.userId) {
        await releaseIconicRewardsRedemption(
          flipped.userId,
          "package_booking",
          flipped.id,
        );
      }
    }
    res.setHeader("Cache-Control", "no-store");
    res.status(200).send(landingHtml(outcome === "paid"));
  },
);

export default router;
