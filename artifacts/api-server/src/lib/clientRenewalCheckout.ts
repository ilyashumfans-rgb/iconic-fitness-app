import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Request } from "express";
import type {
  ClientRenewalCheckout,
  ClientRenewalCheckoutInput,
} from "@workspace/api-zod";
import { db, gymsTable, packageBookingsTable } from "@workspace/db";
import {
  applyPackagePref,
  isPackageVisible,
  packagePrefs,
} from "./yoactivPackagePrefs";
import {
  createYoactivPaymentUrl,
  fetchYoactivPackages,
  normalizeMobile,
  resolveBranchTarget,
  yoactivConfigured,
} from "./yoactiv";
import { quoteCoupon } from "./coupons";
import {
  ELECTRONIC_CITY_PLANS,
  ELECTRONIC_CITY_SLUG,
} from "./electronicCityMembership";
import { airpayConfigured } from "./airpay";
import { publicOrigin } from "./networkPayHandoff";
import {
  addDays,
  decideCheckout,
  istDateOf,
} from "./renewalPolicy";
import {
  completeRenewalCheckout,
  failRenewalCheckout,
  findPaidSuccessor,
  findRenewalClient,
  prepareRenewalCheckout,
  type RenewalGym,
} from "./clientRenewalStore";
import {
  membershipEndDate,
  packageDurationDays,
} from "./packageMembershipDates";

export type RenewalCheckoutActor = {
  role: "admin" | "partner" | "staff";
  id: number;
  name: string;
  staffId: number | null;
};

export class RenewalCheckoutError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "RenewalCheckoutError";
    this.statusCode = statusCode;
  }
}

function validIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function isElectronicCity(gym: RenewalGym): boolean {
  return gym.slug === ELECTRONIC_CITY_SLUG;
}

export async function startClientRenewalCheckout(input: {
  req: Request;
  gym: RenewalGym;
  clientKey: string;
  sourceBillId: string;
  body: ClientRenewalCheckoutInput;
  actor: RenewalCheckoutActor;
}): Promise<ClientRenewalCheckout> {
  const { req, gym, clientKey, sourceBillId, body, actor } = input;
  const client = await findRenewalClient({
    gym,
    clientKey,
    sourceBillId,
  });
  if (!client) {
    throw new RenewalCheckoutError(404, "Membership not found for this client.");
  }
  const expiryDate = client.membership.expiryDate;
  if (!expiryDate || !validIsoDate(expiryDate)) {
    throw new RenewalCheckoutError(
      409,
      "This membership has no verified expiry date and cannot be renewed online.",
    );
  }

  const electronicCity = isElectronicCity(gym);
  let planName = "";
  let serviceName = "";
  let listedPriceInr = 0;
  let durationDays = 0;
  let packageId = body.packageId;
  let selectedPackage: {
    id: number;
    name: string;
    serviceName: string;
    amountInr: number;
    duration: string;
  } | null = null;
  let target: { apiKey: string; branchId: number } | null = null;

  if (electronicCity) {
    const plan = ELECTRONIC_CITY_PLANS.find(
      (candidate) => candidate.id === body.packageId,
    );
    if (!plan) {
      throw new RenewalCheckoutError(400, "That Electronic City plan is no longer available.");
    }
    if (!airpayConfigured()) {
      throw new RenewalCheckoutError(503, "Payments are temporarily unavailable.");
    }
    planName = plan.name;
    serviceName = plan.serviceName;
    listedPriceInr = plan.amountInr;
    durationDays = plan.durationDays;
  } else {
    const numericPackageId = Number(body.packageId);
    if (!Number.isSafeInteger(numericPackageId) || numericPackageId <= 0) {
      throw new RenewalCheckoutError(400, "Please choose a valid membership plan.");
    }
    packageId = String(numericPackageId);
    if (!gym.yoactivBranchId || !yoactivConfigured()) {
      throw new RenewalCheckoutError(409, "Online payment isn't available for this branch yet.");
    }
    target = await resolveBranchTarget(gym.yoactivBranchId);
    if (!target || target.branchId !== gym.yoactivBranchId) {
      throw new RenewalCheckoutError(409, "Online payment isn't available for this branch yet.");
    }
    const [packages, preferences] = await Promise.all([
      fetchYoactivPackages(gym.yoactivBranchId),
      packagePrefs(gym.yoactivBranchId),
    ]);
    const rawPackage = packages.find(
      (candidate) =>
        candidate.id === numericPackageId &&
        !candidate.pt &&
        isPackageVisible(candidate.id, preferences),
    );
    if (!rawPackage) {
      throw new RenewalCheckoutError(400, "That membership plan is no longer available.");
    }
    const curatedPackage = applyPackagePref(rawPackage, preferences);
    selectedPackage = {
      id: curatedPackage.id,
      name: curatedPackage.name,
      serviceName: curatedPackage.serviceName,
      amountInr: curatedPackage.amountInr,
      duration: curatedPackage.duration,
    };
    planName = selectedPackage.name;
    serviceName = selectedPackage.serviceName;
    listedPriceInr = Math.round(selectedPackage.amountInr);
    const days = packageDurationDays(selectedPackage.duration);
    if (days === null) {
      throw new RenewalCheckoutError(
        409,
        "This plan has an unsupported duration and cannot be renewed online.",
      );
    }
    durationDays = days;
  }

  if (!Number.isSafeInteger(durationDays) || durationDays < 1 || durationDays > 3650) {
    throw new RenewalCheckoutError(409, "This plan has an invalid duration.");
  }

  const alreadyPaidForNextStart = await findPaidSuccessor({
    gym,
    clientKey,
    mobile: client.mobile,
    expiryDate,
  });
  const mode =
    client.membership.planName.trim().toLowerCase() === planName.trim().toLowerCase() &&
    client.membership.serviceName.trim().toLowerCase() === serviceName.trim().toLowerCase()
      ? "renew"
      : "upgrade";
  const checkoutDecision = decideCheckout({
    mode,
    expiry: expiryDate,
    today: istDateOf(new Date()),
    listedPriceInr,
    alreadyPaidForNextStart,
  });
  if (!checkoutDecision.ok) {
    throw new RenewalCheckoutError(checkoutDecision.status, checkoutDecision.error);
  }
  const startDate = checkoutDecision.startDate;
  const endDate = membershipEndDate(startDate, durationDays);
  if (!endDate) {
    throw new RenewalCheckoutError(409, "This plan's duration cannot be calculated.");
  }

  const mobile = normalizeMobile(client.mobile);
  if (!mobile) {
    throw new RenewalCheckoutError(409, "The client's mobile number is not valid for checkout.");
  }
  let couponId = 0;
  let couponCode = "";
  let discountInr = 0;
  if (body.couponCode?.trim()) {
    const quote = await quoteCoupon({
      code: body.couponCode,
      amountInr: listedPriceInr,
      kind: "package",
      userId: null,
      mobile,
    });
    if (!quote.ok) {
      throw new RenewalCheckoutError(400, quote.error ?? "Invalid coupon code.");
    }
    couponId = quote.couponId!;
    couponCode = quote.code!;
    discountInr = quote.discountInr!;
  }
  const amountInr = listedPriceInr - discountInr;
  if (amountInr < 1) {
    throw new RenewalCheckoutError(400, "The discount cannot make the renewal free.");
  }

  const paymentMode = electronicCity ? "airpay_hosted" : "yoactiv_hosted";
  const { intent, reused } = await prepareRenewalCheckout({
    gymId: gym.id,
    clientKey,
    memberId: client.memberId,
    sourceBillId,
    sourceExpiryDate: expiryDate,
    packageId,
    planName,
    durationDays,
    listedPriceInr,
    discountInr,
    amountInr,
    paymentMode,
    newStartDate: startDate,
    newExpiryDate: endDate,
    actorRole: actor.role,
    actorId: actor.id,
    employeeName: actor.name,
    remarks: body.remarks ?? "",
  });

  if (reused && intent.packageBookingId && intent.paymentUrl) {
    return checkoutResponse({
      intent,
      amountInr: intent.amountInr,
      paymentUrl: intent.paymentUrl,
    });
  }

  const token = randomBytes(24).toString("hex");
  const [gymRow] = await db
    .select({
      id: gymsTable.id,
      name: gymsTable.name,
    })
    .from(gymsTable)
    .where(eq(gymsTable.id, gym.id))
    .limit(1);
  if (!gymRow) {
    await failRenewalCheckout(intent.id);
    throw new RenewalCheckoutError(404, "Branch not found.");
  }

  if (electronicCity) {
    const billing = client.billing;
    if (
      !billing ||
      !["male", "female", "other"].includes(billing.gender) ||
      billing.address.trim().length < 4 ||
      billing.city.trim().length < 2 ||
      !/^\d{6}$/.test(billing.pincode)
    ) {
      await failRenewalCheckout(intent.id);
      throw new RenewalCheckoutError(
        409,
        "The saved billing details are incomplete. Update them before renewing this membership.",
      );
    }
  }

  let bookingId: number | null = null;
  try {
    const [booking] = await db
      .insert(packageBookingsTable)
      .values({
        token,
        userId: null,
        enrolledByStaffId: actor.staffId,
        gymId: gym.id,
        gymName: gymRow.name.trim(),
        branchId: target?.branchId ?? 0,
        memberName: client.name.trim(),
        mobile,
        email: client.email.trim().toLowerCase(),
        gender: client.billing?.gender ?? "",
        billingAddress: client.billing?.address ?? "",
        billingCity: client.billing?.city ?? "",
        billingPincode: client.billing?.pincode ?? "",
        packageName: planName,
        serviceName,
        amountInr,
        durationDays,
        couponId,
        couponCode,
        couponDiscountInr: discountInr,
        startDate,
        status: "pending",
      })
      .returning({ id: packageBookingsTable.id });
    bookingId = booking?.id ?? null;
    if (!bookingId) {
      throw new RenewalCheckoutError(500, "Could not create the renewal purchase.");
    }

    let paymentUrl: string | null = null;
    if (electronicCity) {
      paymentUrl = `${publicOrigin(req)}/api/pay/electronic-city/${token}/start`;
    } else {
      if (!target || !selectedPackage || client.memberId === null) {
        throw new RenewalCheckoutError(409, "The imported member record is not available for online renewal.");
      }
      paymentUrl = await createYoactivPaymentUrl({
        target,
        memberId: client.memberId,
        variationId: selectedPackage.id,
        amountInr,
        startDateIso: startDate,
        successUrl: `${publicOrigin(req)}/api/pay/package/${token}/success`,
        failedUrl: `${publicOrigin(req)}/api/pay/package/${token}/failed`,
      });
    }
    if (!paymentUrl) {
      throw new RenewalCheckoutError(502, "Could not start the payment. Please try again.");
    }
    await completeRenewalCheckout({
      intentId: intent.id,
      packageBookingId: bookingId,
      paymentUrl,
    });
    return checkoutResponse({
      intent: {
        ...intent,
        packageBookingId: bookingId,
        paymentReference: String(bookingId),
      },
      amountInr,
      paymentUrl,
    });
  } catch (error) {
    if (bookingId !== null) {
      await db
        .update(packageBookingsTable)
        .set({ status: "failed" })
        .where(eq(packageBookingsTable.id, bookingId));
    }
    await failRenewalCheckout(intent.id);
    if (error instanceof RenewalCheckoutError) throw error;
    throw new RenewalCheckoutError(502, "Could not start the payment. Please try again.");
  }
}

function checkoutResponse(input: {
  intent: {
    id: number;
    packageBookingId: number | null;
    planName: string;
    durationDays: number;
    newStartDate: string;
    newExpiryDate: string;
    listedPriceInr: number;
    discountInr: number;
    amountInr: number;
    paymentMode: "yoactiv_hosted" | "airpay_hosted";
    paymentReference: string;
  };
  amountInr: number;
  paymentUrl: string;
}): ClientRenewalCheckout {
  if (input.intent.packageBookingId === null) {
    throw new RenewalCheckoutError(500, "The payment record was not linked.");
  }
  return {
    renewalId: input.intent.id,
    packageBookingId: input.intent.packageBookingId,
    status: "pending",
    planName: input.intent.planName,
    durationDays: input.intent.durationDays,
    startDate: input.intent.newStartDate,
    expiryDate: input.intent.newExpiryDate,
    listedPriceInr: input.intent.listedPriceInr,
    discountInr: input.intent.discountInr,
    amountInr: input.amountInr,
    paymentMode: input.intent.paymentMode,
    paymentReference: String(input.intent.packageBookingId),
    paymentUrl: input.paymentUrl,
  };
}

export function nextRenewalStartDate(expiryDate: string): string {
  return addDays(expiryDate, 1);
}
