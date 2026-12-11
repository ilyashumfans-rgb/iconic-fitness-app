import { and, eq } from "drizzle-orm";
import { db, packageBookingsTable } from "@workspace/db";
import type { AirpayReturnResult } from "./airpay";
import { creditReferralRewardOnce } from "./referrals";
import { recordCouponRedemption } from "./coupons";
import { updateRenewalCheckoutFromBooking } from "./clientRenewalStore";
import { logger } from "./logger";
import { processSalesInvoiceDelivery } from "./salesInvoiceDelivery";
import {
  recordIconicRewardsMembershipPayment,
  releaseIconicRewardsRedemption,
  settleIconicRewardsRedemption,
} from "./iconicRewards";

export const ELECTRONIC_CITY_SLUG = "electronic-city";

export const ELECTRONIC_CITY_PLANS = [
  {
    id: "multiclub-15-months",
    name: "Multiclub Membership — 15 Months",
    serviceName: "Multiclub Membership",
    description: "Limited slot · Valid for 15 months · 7 days a week",
    durationDays: 450,
    amountInr: 10498,
    limitedSlot: true,
  },
  {
    id: "gym-6-months",
    name: "Gym Membership — 6 Months",
    serviceName: "Gym Membership",
    description: "Multiclub access · Valid for 6 months · 7 days a week",
    durationDays: 180,
    amountInr: 8999,
    limitedSlot: false,
  },
  {
    id: "gym-3-months",
    name: "Gym Membership — 3 Months",
    serviceName: "Gym Membership",
    description: "Multiclub access · Valid for 3 months · 7 days a week",
    durationDays: 90,
    amountInr: 7260,
    limitedSlot: false,
  },
  {
    id: "gym-1-month",
    name: "Gym Membership — 1 Month",
    serviceName: "Gym Membership",
    description: "Multiclub access · Valid for 1 month · 7 days a week",
    durationDays: 30,
    amountInr: 3540,
    limitedSlot: false,
  },
] as const;

/**
 * CRM (Sales / branch owner) view of the locally managed Electronic City plans,
 * shaped like YoActiv packages. IDs are negative so they can never collide with
 * a YoActiv variation id.
 */
export function electronicCityCrmPackages() {
  return ELECTRONIC_CITY_PLANS.map((plan, index) => ({
    id: -(index + 1),
    serviceName: plan.serviceName,
    name: plan.name,
    amountInr: plan.amountInr,
    sessions: null,
    duration: `${plan.durationDays} Days`,
    pt: false,
    description: plan.description,
    imageUrl: "",
  }));
}

export function electronicCityPlanByCrmId(id: number) {
  if (!Number.isInteger(id) || id >= 0) return null;
  return ELECTRONIC_CITY_PLANS[-id - 1] ?? null;
}

export type ElectronicCityPaymentOutcome = "paid" | "failed" | "rejected";

export async function settleElectronicCityMembershipPayment(
  result: AirpayReturnResult,
  publicOrigin = "",
): Promise<
  | { handled: false }
  | {
      handled: true;
      outcome: ElectronicCityPaymentOutcome;
      bookingId: number;
      amountInr: number;
      token: string;
    }
> {
  const matches = await db
    .select()
    .from(packageBookingsTable)
    .where(eq(packageBookingsTable.airpayOrderRef, result.orderId));

  if (matches.length === 0) return { handled: false };
  if (matches.length !== 1) {
    console.error(
      `[electronic-city] Airpay reference matched ${matches.length} bookings`,
    );
    return {
      handled: true,
      outcome: "rejected",
      bookingId: matches[0]!.id,
      amountInr: matches[0]!.amountInr,
      token: matches[0]!.token,
    };
  }

  const booking = matches[0]!;
  const merchantId = (process.env.AIRPAY_MERCHANT_ID ?? "").trim();
  if (
    result.ok &&
    (result.amountInr === null ||
      !Number.isFinite(result.amountInr) ||
      Math.round(result.amountInr * 100) !== booking.amountInr * 100 ||
      (merchantId !== "" &&
        (result.merchantId === null || result.merchantId !== merchantId)))
  ) {
    console.error(
      `[electronic-city] Airpay return rejected for booking #${booking.id}`,
    );
    return {
      handled: true,
      outcome: "rejected",
      bookingId: booking.id,
      amountInr: booking.amountInr,
      token: booking.token,
    };
  }

  const [flipped] = await db
    .update(packageBookingsTable)
    .set(
      result.ok
        ? {
            status: "paid",
            paidAt: new Date(),
            airpayTxnId: result.airpayTxnId,
          }
        : { status: "failed", airpayTxnId: result.airpayTxnId },
    )
    .where(
      and(
        eq(packageBookingsTable.airpayOrderRef, result.orderId),
        eq(packageBookingsTable.status, "pending"),
      ),
    )
    .returning();

  const [current] = flipped
    ? [flipped]
    : await db
        .select()
        .from(packageBookingsTable)
        .where(eq(packageBookingsTable.airpayOrderRef, result.orderId));

  if (!current) return { handled: false };

  if (flipped) {
    try {
      await updateRenewalCheckoutFromBooking(
        flipped.id,
        result.ok ? "paid" : "failed",
        result.airpayTxnId,
      );
    } catch (error) {
      logger.error(
        { bookingId: flipped.id, err: error },
        "Could not update Electronic City renewal status",
      );
    }
  }

  if (flipped?.status === "paid") {
    try {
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
        flipped.amountInr,
      );
      await recordIconicRewardsMembershipPayment({
        userId: flipped.userId,
        bookingId: flipped.id,
        gymId: flipped.gymId,
        amountInr: flipped.amountInr,
        paidAt: flipped.paidAt ?? new Date(),
        paymentVerified: true,
      });
    } catch (error) {
      console.error(
        `[electronic-city] Payment settlement side effect failed for booking #${flipped.id}:`,
        error,
      );
    }
    try {
      // CRM-added memberships send the same invoice email / WhatsApp as Sales.
      await processSalesInvoiceDelivery(flipped.id, publicOrigin);
    } catch (error) {
      console.error(
        `[electronic-city] Payment settlement side effect failed for booking #${flipped.id}:`,
        error,
      );
    }
  }
  if (flipped?.status === "failed" && flipped.userId) {
    await releaseIconicRewardsRedemption(
      flipped.userId,
      "package_booking",
      flipped.id,
    );
  }

  return {
    handled: true,
    outcome:
      current.status === "paid"
        ? "paid"
        : current.status === "failed"
          ? "failed"
          : "rejected",
    bookingId: current.id,
    amountInr: current.amountInr,
    token: current.token,
  };
}

export function electronicCityMembershipLandingHtml(
  outcome: ElectronicCityPaymentOutcome,
  bookingId: number,
): string {
  const paid = outcome === "paid";
  const title =
    outcome === "rejected"
      ? "Payment status could not be verified"
      : paid
        ? "Payment successful"
        : "Payment failed";
  const message =
    outcome === "rejected"
      ? "The payment response did not match this purchase. Please contact Iconic Fitness before trying again."
      : paid
        ? `Your Electronic City membership purchase was recorded. Reference #${bookingId}.`
        : `Payment for reference #${bookingId} was not completed. You can return to the membership page and try again.`;
  const accent = paid ? "#C7F000" : outcome === "failed" ? "#ff6b6b" : "#f2b84b";
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="margin:0;font-family:system-ui,sans-serif;background:#0A0C08;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center">
<main style="padding:32px;max-width:420px"><div style="font-size:48px">${paid ? "✓" : outcome === "failed" ? "✕" : "!"}</div>
<h1 style="color:${accent};font-size:22px;margin:12px 0">${title}</h1>
<p style="color:#aaa;font-size:15px;line-height:1.5">${message}</p>
<a href="/beamember" style="display:inline-block;margin-top:20px;padding:14px 28px;border-radius:999px;background:${accent};color:#0A0C08;font-weight:700;text-decoration:none">Return to membership page</a></main></body></html>`;
}
