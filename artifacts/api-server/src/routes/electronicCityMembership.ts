import { randomBytes } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, eq } from "drizzle-orm";
import {
  db,
  gymsTable,
  membershipsTable,
  packageBookingsTable,
  pool,
} from "@workspace/db";
import {
  CreateElectronicCityMembershipBookingBody,
  CreateElectronicCityMembershipBookingResponse,
  GetElectronicCityMembershipPlansResponse,
} from "@workspace/api-zod";
import { optionalUser } from "../lib/currentUser";
import {
  ELECTRONIC_CITY_SLUG,
} from "../lib/electronicCityMembership";
import {
  parseElectronicCityAdminPlanId,
  toElectronicCityCheckoutPlan,
} from "../lib/electronicCityAdminPlans";
import { quoteCoupon } from "../lib/coupons";
import { airpayCheckoutForm, airpayConfigured } from "../lib/airpay";
import { autoPostHtml, publicOrigin } from "../lib/networkPayHandoff";
import { ensureSalesInvoiceDeliverySchema } from "../lib/salesInvoiceDelivery";
import {
  recordIconicRewardsMembershipPayment,
  releaseIconicRewardsRedemption,
  reserveIconicRewardsRedemption,
  settleIconicRewardsRedemption,
} from "../lib/iconicRewards";

const router: IRouter = Router();
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function todayInIndia(): string {
  return new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

router.get(
  "/electronic-city-membership/plans",
  async (_req: Request, res: Response): Promise<void> => {
    const [gym] = await db
      .select({
        id: gymsTable.id,
        name: gymsTable.name,
        city: gymsTable.city,
        area: gymsTable.area,
        address: gymsTable.address,
      })
      .from(gymsTable)
      .where(eq(gymsTable.slug, ELECTRONIC_CITY_SLUG));
    if (!gym) {
      res.status(503).json({ error: "Electronic City branch is unavailable" });
      return;
    }
    const adminPlans = await db
      .select()
      .from(membershipsTable)
      .orderBy(membershipsTable.priceInr);
    res.json(
      GetElectronicCityMembershipPlansResponse.parse({
        gymId: gym.id,
        gymName: gym.name.trim(),
        city: gym.city ?? "Bengaluru",
        area: gym.area ?? "Electronic City",
        address: gym.address ?? "",
        plans: adminPlans
          .filter((plan) => plan.billingPeriod !== "annual")
          .map(toElectronicCityCheckoutPlan),
      }),
    );
  },
);

router.post(
  "/electronic-city-membership/bookings",
  optionalUser,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = CreateElectronicCityMembershipBookingBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    if (!airpayConfigured()) {
      res.status(503).json({ error: "Payments are temporarily unavailable" });
      return;
    }

    const body = parsed.data;
    if ((body.iconicRewardPoints ?? 0) > 0 && !req.userId) {
      res.status(401).json({ error: "Sign in to use Iconic Rewards points" });
      return;
    }
    const membershipId = parseElectronicCityAdminPlanId(body.planId);
    const [adminPlan] = membershipId
      ? await db
          .select()
          .from(membershipsTable)
          .where(eq(membershipsTable.id, membershipId))
      : [];
    if (!adminPlan || adminPlan.billingPeriod === "annual" || adminPlan.priceInr < 1) {
      res.status(400).json({ error: "Please choose an available membership plan" });
      return;
    }
    const plan = toElectronicCityCheckoutPlan(adminPlan);

    const mobile = body.mobile.replace(/\D/g, "").slice(-10);
    if (!/^\d{10}$/.test(mobile)) {
      res.status(400).json({ error: "Please enter a valid 10-digit mobile number" });
      return;
    }
    if (!isValidDate(body.startDate) || body.startDate < todayInIndia()) {
      res.status(400).json({ error: "Choose today or a future start date" });
      return;
    }

    const [gym] = await db
      .select({
        id: gymsTable.id,
        name: gymsTable.name,
        address: gymsTable.address,
        city: gymsTable.city,
      })
      .from(gymsTable)
      .where(eq(gymsTable.slug, ELECTRONIC_CITY_SLUG));
    if (!gym) {
      res.status(503).json({ error: "Electronic City branch is unavailable" });
      return;
    }

    let couponId = 0;
    let couponCode = "";
    let couponDiscountInr = 0;
    if (body.couponCode?.trim()) {
      const quote = await quoteCoupon({
        code: body.couponCode,
        amountInr: plan.amountInr,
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
    const afterCouponInr = plan.amountInr - couponDiscountInr;
    if (afterCouponInr < 1) {
      res.status(400).json({ error: "The discount cannot make the purchase free" });
      return;
    }

    const token = randomBytes(24).toString("hex");
    const [booking] = await db
      .insert(packageBookingsTable)
      .values({
        token,
        userId: req.userId ?? null,
        gymId: gym.id,
        gymName: gym.name.trim(),
        branchId: 0,
        memberName: body.name.trim(),
        mobile,
        email: body.email.trim().toLowerCase(),
        gender: body.gender,
        billingAddress: gym.address.trim() || "Electronic City, Bengaluru, Karnataka",
        billingCity: gym.city.trim() || "Bengaluru",
        billingPincode: gym.address.match(/\b\d{6}\b/)?.[0] ?? "560100",
        packageName: adminPlan.name.trim(),
        serviceName: plan.serviceName,
        amountInr: afterCouponInr,
        couponId,
        couponCode,
        couponDiscountInr,
        startDate: body.startDate,
        durationDays: plan.durationDays,
        status: "pending",
      })
      .returning();
    let iconicRewardsPointsRedeemed = 0;
    let iconicRewardsDiscountInr = 0;
    let amountInr = afterCouponInr;
    if (req.userId && (body.iconicRewardPoints ?? 0) > 0) {
      const reservation = await reserveIconicRewardsRedemption({
        userId: req.userId,
        purchaseType: "package_booking",
        purchaseId: booking!.id,
        invoiceAfterDiscountsInr: afterCouponInr,
        requestedPoints: body.iconicRewardPoints!,
      });
      iconicRewardsPointsRedeemed = reservation.points;
      iconicRewardsDiscountInr = reservation.amountInr;
      amountInr = Math.max(1, afterCouponInr - iconicRewardsDiscountInr);
      await db
        .update(packageBookingsTable)
        .set({
          amountInr,
          iconicRewardPointsRedeemed: iconicRewardsPointsRedeemed,
          iconicRewardDiscountInr: iconicRewardsDiscountInr,
        })
        .where(eq(packageBookingsTable.id, booking!.id));
    }
    await ensureSalesInvoiceDeliverySchema();
    await pool.query(
      `INSERT INTO sales_invoice_deliveries (package_booking_id, public_origin)
       VALUES ($1, $2)
       ON CONFLICT (package_booking_id) DO UPDATE
         SET public_origin = EXCLUDED.public_origin`,
      [booking!.id, publicOrigin(req)],
    );

    res.json(
      CreateElectronicCityMembershipBookingResponse.parse({
        id: booking!.id,
        status: "pending",
        amountInr,
        iconicRewardsPointsRedeemed: iconicRewardsPointsRedeemed,
        iconicRewardsDiscountInr: iconicRewardsDiscountInr,
        paymentUrl: `${publicOrigin(req)}/api/pay/electronic-city/${token}/start`,
        token,
      }),
    );
  },
);

router.get(
  "/pay/electronic-city/:token/start",
  async (req: Request, res: Response): Promise<void> => {
    res.setHeader("Cache-Control", "no-store");
    const token = String(req.params.token ?? "");
    if (!/^[0-9a-f]{48}$/.test(token)) {
      res.status(404).send("Not found");
      return;
    }
    const [booking] = await db
      .select()
      .from(packageBookingsTable)
      .where(eq(packageBookingsTable.token, token));
    if (!booking) {
      res.status(404).send("Not found");
      return;
    }
    if (booking.status !== "pending") {
      res.status(410).send("This payment is no longer pending.");
      return;
    }
    if (!airpayConfigured()) {
      res.status(503).send("Payments are temporarily unavailable.");
      return;
    }

    if (!booking.airpayOrderRef) {
      const orderRef = `9${String(booking.id).padStart(8, "0")}${String(
        Date.now(),
      ).padStart(13, "0")}`;
      await db
        .update(packageBookingsTable)
        .set({ airpayOrderRef: orderRef })
        .where(
          and(
            eq(packageBookingsTable.token, token),
            eq(packageBookingsTable.airpayOrderRef, ""),
          ),
        );
    }
    const [freshBooking] = await db
      .select()
      .from(packageBookingsTable)
      .where(eq(packageBookingsTable.token, token));
    const orderRef = freshBooking?.airpayOrderRef ?? "";
    if (!freshBooking || !orderRef) {
      res.status(500).send("Could not prepare payment.");
      return;
    }

    const form = await airpayCheckoutForm({
      orderId: orderRef,
      amountInr: freshBooking.amountInr,
      buyerName: freshBooking.memberName,
      buyerEmail: freshBooking.email,
      buyerPhone: freshBooking.mobile,
      buyerAddress: freshBooking.billingAddress,
      buyerCity: freshBooking.billingCity,
      buyerPincode: freshBooking.billingPincode,
      successUrl: `${publicOrigin(req)}/api/pay/store/return`,
      failureUrl: `${publicOrigin(req)}/api/pay/store/return`,
    });
    if (!form) {
      res.status(502).send("Could not connect to Airpay. Please try again.");
      return;
    }
    res.status(200).type("html").send(autoPostHtml(form.action, form.fields));
  },
);

export default router;
