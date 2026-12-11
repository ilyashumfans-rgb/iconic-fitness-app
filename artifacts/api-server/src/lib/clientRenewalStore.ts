import type {
  ClientRenewalBranchOption,
  ClientRenewalBranchPerformance,
  ClientRenewalFollowup,
  ClientRenewalFollowupInputOutcome,
  ClientRenewalMembership,
  ClientRenewalRow,
  ClientRenewalSummary,
  ClientRenewalsResponse,
} from "@workspace/api-zod";
import { pool } from "@workspace/db";
import {
  dayDiff,
  istDateOf,
  pickCurrentTerm,
} from "./renewalPolicy";

export type RenewalGym = {
  id: number;
  name: string;
  slug: string;
  area: string;
  yoactivBranchId: number | null;
};

type RenewalTerm = {
  sourceBillId: string;
  membership: ClientRenewalMembership;
  origin: "yoactiv" | "package_booking";
  packageBookingId: number | null;
  paymentMode: string | null;
};

type RenewalClient = {
  key: string;
  gym: RenewalGym;
  memberId: number | null;
  name: string;
  mobile: string;
  email: string;
  terms: RenewalTerm[];
};

type FollowupRecord = ClientRenewalFollowup & {
  employeeId: number;
};

type CheckoutRecord = {
  id: number;
  gymId: number;
  clientKey: string;
  memberId: number | null;
  sourceBillId: string;
  sourceExpiryDate: string;
  packageBookingId: number | null;
  packageId: string;
  planName: string;
  durationDays: number;
  listedPriceInr: number;
  discountInr: number;
  amountInr: number;
  paymentMode: "yoactiv_hosted" | "airpay_hosted";
  paymentStatus: "creating" | "pending" | "paid" | "failed";
  paymentReference: string;
  paymentUrl: string;
  newStartDate: string;
  newExpiryDate: string;
  employeeName: string;
  createdAt: Date;
  paidAt: Date | null;
  bookingStatus: string | null;
};

type DirectoryDbRow = {
  gym_id: number;
  gym_name: string;
  gym_slug: string;
  gym_area: string | null;
  yoactiv_branch_id: number;
  member_id: number | string;
  name: string;
  mobile: string;
  email: string;
  memberships: unknown;
};

type PackageBookingDbRow = {
  id: number;
  gym_id: number;
  gym_name: string;
  branch_id: number;
  member_name: string;
  mobile: string;
  email: string;
  package_name: string;
  service_name: string;
  amount_inr: number;
  coupon_discount_inr: number;
  start_date: string;
  duration_days: number | null;
  status: string;
  paid_at: Date | string | null;
  created_at: Date | string;
  airpay_txn_id: string;
};

const ELECTRONIC_CITY_SLUG = "electronic-city";
const FOLLOWUP_OUTCOMES: ClientRenewalFollowupInputOutcome[] = [
  "called_interested",
  "called_not_interested",
  "will_renew_later",
  "payment_pending",
  "follow_up_required",
  "no_response",
  "renewed",
  "not_renewing",
];

function membershipArray(value: unknown): Record<string, unknown>[] {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value) as unknown;
    } catch {
      return [];
    }
  }
  return Array.isArray(parsed)
    ? parsed.filter((item): item is Record<string, unknown> =>
        !!item && typeof item === "object" && !Array.isArray(item),
      )
    : [];
}

function digits(value: unknown): string {
  return String(value ?? "").replace(/\D/g, "").slice(-10);
}

function isoDate(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value !== "string") return null;
  const candidate = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(candidate) &&
    Number.isFinite(Date.parse(`${candidate}T00:00:00Z`))
    ? candidate
    : null;
}

function safeNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function termFromYoactiv(value: Record<string, unknown>): RenewalTerm {
  const sourceBillId = String(value.billId ?? "").trim();
  return {
    sourceBillId,
    origin: "yoactiv",
    packageBookingId: null,
    paymentMode: sourceBillId ? "YoActiv imported" : null,
    membership: {
      sourceBillId,
      planName: String(value.planName ?? ""),
      serviceName: String(value.serviceName ?? ""),
      status: String(value.status ?? "Unknown"),
      startDate: isoDate(value.startDate),
      expiryDate: isoDate(value.expiryDate),
      amountInr: safeNumber(value.amountInr),
      discountInr: safeNumber(value.discountInr),
      invoiceDate: isoDate(value.invoiceDate),
      sessionsTotal: safeNumber(value.sessionsTotal),
      sessionsUsed: safeNumber(value.sessionsUsed),
    },
  };
}

function addClient(
  clients: Map<string, RenewalClient>,
  client: RenewalClient,
): RenewalClient {
  const key = `${client.gym.id}:${client.key}`;
  const existing = clients.get(key);
  if (existing) {
    if (!existing.name && client.name) existing.name = client.name;
    if (!existing.mobile && client.mobile) existing.mobile = client.mobile;
    if (!existing.email && client.email) existing.email = client.email;
    return existing;
  }
  clients.set(key, client);
  return client;
}

function termFromPackageBooking(row: PackageBookingDbRow): RenewalTerm | null {
  if (row.status !== "paid" || !row.start_date || !row.duration_days) return null;
  const startDate = isoDate(row.start_date);
  if (!startDate) return null;
  const end = new Date(`${startDate}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + row.duration_days - 1);
  const expiryDate = end.toISOString().slice(0, 10);
  const sourceBillId = row.gym_id && row.branch_id === 0
    ? `EC-${row.id}`
    : `PKG-${row.id}`;
  const paidDate = row.paid_at ? new Date(row.paid_at) : null;
  return {
    sourceBillId,
    origin: "package_booking",
    packageBookingId: row.id,
    paymentMode: row.branch_id === 0 ? "Airpay" : "YoActiv hosted",
    membership: {
      sourceBillId,
      planName: row.package_name,
      serviceName: row.service_name,
      status: expiryDate < istDateOf(new Date()) ? "expired" : "active",
      startDate,
      expiryDate,
      amountInr: Number(row.amount_inr),
      discountInr: Number(row.coupon_discount_inr),
      invoiceDate: paidDate ? istDateOf(paidDate) : isoDate(row.created_at),
      sessionsTotal: null,
      sessionsUsed: null,
    },
  };
}

function membershipIsRenewal(previous: RenewalTerm, next: RenewalTerm): boolean {
  const expiry = previous.membership.expiryDate;
  const start = next.membership.startDate;
  return Boolean(
    expiry &&
    start &&
    start > expiry &&
    next.membership.sourceBillId !== previous.membership.sourceBillId &&
    (next.origin === "package_booking" || next.membership.sourceBillId),
  );
}

function statusForTerm(
  term: RenewalTerm,
  today: string,
  renewed: boolean,
): ClientRenewalRow["renewalStatus"] {
  if (renewed) return "renewed";
  const expiry = term.membership.expiryDate;
  if (!expiry) return "missing_expiry";
  const remaining = dayDiff(today, expiry);
  if (remaining < 0) return "expired";
  if (remaining === 0) return "expiring_today";
  if (remaining <= 7) return "expiring_1_7";
  if (remaining <= 15) return "expiring_8_15";
  if (remaining <= 30) return "expiring_16_30";
  return "active";
}

function latestByCreated<T extends { createdAt: Date }>(items: T[]): T | null {
  return [...items].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null;
}

function normalizeCheckout(row: Record<string, unknown>): CheckoutRecord {
  const bookingStatus = row.booking_status == null
    ? null
    : String(row.booking_status);
  let paymentStatus = String(row.payment_status) as CheckoutRecord["paymentStatus"];
  if (bookingStatus === "paid") paymentStatus = "paid";
  else if (bookingStatus === "failed") paymentStatus = "failed";
  return {
    id: Number(row.id),
    gymId: Number(row.gym_id),
    clientKey: String(row.client_key),
    memberId: row.member_id == null ? null : Number(row.member_id),
    sourceBillId: String(row.source_bill_id),
    sourceExpiryDate: isoDate(row.source_expiry_date) ?? "",
    packageBookingId: row.package_booking_id == null
      ? null
      : Number(row.package_booking_id),
    packageId: String(row.package_id),
    planName: String(row.plan_name),
    durationDays: Number(row.duration_days),
    listedPriceInr: Number(row.listed_price_inr),
    discountInr: Number(row.discount_inr),
    amountInr: Number(row.amount_inr),
    paymentMode: String(row.payment_mode) as CheckoutRecord["paymentMode"],
    paymentStatus,
    paymentReference: String(row.payment_reference ?? ""),
    paymentUrl: String(row.payment_url ?? ""),
    newStartDate: isoDate(row.new_start_date) ?? "",
    newExpiryDate: isoDate(row.new_expiry_date) ?? "",
    employeeName: String(row.employee_name ?? ""),
    createdAt: row.created_at instanceof Date
      ? row.created_at
      : new Date(String(row.created_at)),
    paidAt: row.paid_at
      ? row.paid_at instanceof Date
        ? row.paid_at
        : new Date(String(row.paid_at))
      : null,
    bookingStatus,
  };
}

function normalizeFollowup(row: Record<string, unknown>): FollowupRecord {
  return {
    id: Number(row.id),
    gymId: Number(row.gym_id),
    clientKey: String(row.client_key),
    memberId: row.member_id == null ? null : Number(row.member_id),
    sourceBillId: String(row.source_bill_id ?? ""),
    outcome: String(row.outcome) as ClientRenewalFollowupInputOutcome,
    note: String(row.note ?? ""),
    nextFollowupAt: isoDate(row.next_followup_at),
    createdAt: row.created_at instanceof Date
      ? row.created_at
      : new Date(String(row.created_at)),
    employeeName: String(row.employee_name ?? ""),
    employeeId: Number(row.created_by_id),
  };
}

export async function listClientRenewalFollowups(input: {
  gymId: number;
  clientKey: string;
  sourceBillId?: string;
}): Promise<ClientRenewalFollowup[]> {
  const values: unknown[] = [input.gymId, input.clientKey];
  const sourceClause = input.sourceBillId !== undefined
    ? `AND source_bill_id = $${values.push(input.sourceBillId)}`
    : "";
  const result = await pool.query(
    `SELECT id, gym_id, client_key, member_id, source_bill_id, outcome, note,
            next_followup_at, created_at, employee_name, created_by_id
     FROM client_renewal_followups
     WHERE gym_id = $1 AND client_key = $2 ${sourceClause}
     ORDER BY created_at DESC, id DESC
     LIMIT 100`,
    values,
  );
  return result.rows.map((row) => {
    const item = normalizeFollowup(row);
    return {
      id: item.id,
      gymId: item.gymId,
      clientKey: item.clientKey,
      memberId: item.memberId,
      sourceBillId: item.sourceBillId,
      outcome: item.outcome,
      note: item.note,
      nextFollowupAt: item.nextFollowupAt,
      createdAt: item.createdAt,
      employeeName: item.employeeName,
    };
  });
}

export async function createClientRenewalFollowup(input: {
  gymId: number;
  clientKey: string;
  memberId: number | null;
  sourceBillId: string;
  outcome: ClientRenewalFollowupInputOutcome;
  note: string;
  nextFollowupAt: string | null;
  actorRole: string;
  actorId: number;
  employeeName: string;
}): Promise<ClientRenewalFollowup> {
  if (!FOLLOWUP_OUTCOMES.includes(input.outcome)) {
    throw new Error("Unsupported follow-up outcome");
  }
  const result = await pool.query(
    `INSERT INTO client_renewal_followups
       (gym_id, client_key, member_id, source_bill_id, outcome, note,
        next_followup_at, created_by_role, created_by_id, employee_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8, $9, $10)
     RETURNING id, gym_id, client_key, member_id, source_bill_id, outcome,
               note, next_followup_at, created_at, employee_name, created_by_id`,
    [
      input.gymId,
      input.clientKey,
      input.memberId,
      input.sourceBillId,
      input.outcome,
      input.note.trim(),
      input.nextFollowupAt,
      input.actorRole,
      input.actorId,
      input.employeeName,
    ],
  );
  const row = normalizeFollowup(result.rows[0]);
  return {
    id: row.id,
    gymId: row.gymId,
    clientKey: row.clientKey,
    memberId: row.memberId,
    sourceBillId: row.sourceBillId,
    outcome: row.outcome,
    note: row.note,
    nextFollowupAt: row.nextFollowupAt,
    createdAt: row.createdAt,
    employeeName: row.employeeName,
  };
}

export type RenewalCheckoutIntent = {
  id: number;
  packageBookingId: number | null;
  paymentStatus: CheckoutRecord["paymentStatus"];
  paymentUrl: string;
  paymentReference: string;
  createdAt: Date;
  planName: string;
  durationDays: number;
  newStartDate: string;
  newExpiryDate: string;
  listedPriceInr: number;
  discountInr: number;
  amountInr: number;
  paymentMode: CheckoutRecord["paymentMode"];
};

export async function prepareRenewalCheckout(input: {
  gymId: number;
  clientKey: string;
  memberId: number | null;
  sourceBillId: string;
  sourceExpiryDate: string;
  packageId: string;
  planName: string;
  durationDays: number;
  listedPriceInr: number;
  discountInr: number;
  amountInr: number;
  paymentMode: CheckoutRecord["paymentMode"];
  newStartDate: string;
  newExpiryDate: string;
  actorRole: string;
  actorId: number;
  employeeName: string;
  remarks: string;
}): Promise<{ intent: RenewalCheckoutIntent; reused: boolean }> {
  const key = [
    input.gymId,
    input.clientKey,
    input.sourceBillId,
    input.sourceExpiryDate,
  ].join(":");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [key],
    );
    const existing = await client.query(
      `SELECT r.*, b.status AS booking_status
       FROM client_renewal_checkouts r
       LEFT JOIN package_bookings b ON b.id = r.package_booking_id
       WHERE r.gym_id = $1 AND r.client_key = $2
         AND r.source_bill_id = $3 AND r.source_expiry_date = $4
         AND r.payment_status IN ('creating', 'pending', 'paid')
       ORDER BY r.id DESC
       LIMIT 1
       FOR UPDATE OF r`,
      [input.gymId, input.clientKey, input.sourceBillId, input.sourceExpiryDate],
    );
    const row = existing.rows[0];
    if (row) {
      const checkout = normalizeCheckout(row);
      if (checkout.paymentStatus === "paid") {
        await client.query("COMMIT");
        throw Object.assign(new Error("This membership has already been renewed."), {
          statusCode: 409,
        });
      }
      const age = Date.now() - checkout.createdAt.getTime();
      if (
        checkout.paymentStatus === "pending" &&
        age < 4 * 60 * 1000 &&
        checkout.paymentUrl
      ) {
        if (
          checkout.packageId !== input.packageId ||
          checkout.listedPriceInr !== input.listedPriceInr ||
          checkout.discountInr !== input.discountInr ||
          checkout.amountInr !== input.amountInr
        ) {
          await client.query("COMMIT");
          throw Object.assign(
            new Error("A different renewal checkout is already open for this membership."),
            { statusCode: 409 },
          );
        }
        await client.query("COMMIT");
        return {
          intent: {
            id: checkout.id,
            packageBookingId: checkout.packageBookingId,
            paymentStatus: checkout.paymentStatus,
            paymentUrl: checkout.paymentUrl,
            paymentReference: checkout.paymentReference,
            createdAt: checkout.createdAt,
            planName: checkout.planName,
            durationDays: checkout.durationDays,
            newStartDate: checkout.newStartDate,
            newExpiryDate: checkout.newExpiryDate,
            listedPriceInr: checkout.listedPriceInr,
            discountInr: checkout.discountInr,
            amountInr: checkout.amountInr,
            paymentMode: checkout.paymentMode,
          },
          reused: true,
        };
      }
      if (checkout.paymentStatus === "creating" && age < 2 * 60 * 1000) {
        await client.query("COMMIT");
        throw Object.assign(
          new Error("A renewal checkout is already being prepared."),
          { statusCode: 409 },
        );
      }
      if (checkout.packageBookingId && checkout.paymentStatus === "pending") {
        await client.query(
          `UPDATE package_bookings
           SET status = 'failed'
           WHERE id = $1 AND status = 'pending'`,
          [checkout.packageBookingId],
        );
      }
      await client.query(
        `UPDATE client_renewal_checkouts
         SET payment_status = 'failed', payment_url = '', updated_at = now()
         WHERE id = $1 AND payment_status IN ('creating', 'pending')`,
        [checkout.id],
      );
    }
    const inserted = await client.query(
      `INSERT INTO client_renewal_checkouts
         (gym_id, client_key, member_id, source_bill_id, source_expiry_date,
          package_id, plan_name, duration_days, listed_price_inr, discount_inr,
          amount_inr, payment_mode, payment_status, new_start_date, new_expiry_date,
          created_by_role, created_by_id, employee_name, remarks)
       VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8, $9, $10, $11, $12,
               'creating', $13::date, $14::date, $15, $16, $17, $18)
       RETURNING id, package_booking_id, payment_status, payment_url,
                 payment_reference, created_at, plan_name, duration_days,
                 new_start_date, new_expiry_date, listed_price_inr,
                 discount_inr, amount_inr, payment_mode`,
      [
        input.gymId,
        input.clientKey,
        input.memberId,
        input.sourceBillId,
        input.sourceExpiryDate,
        input.packageId,
        input.planName,
        input.durationDays,
        input.listedPriceInr,
        input.discountInr,
        input.amountInr,
        input.paymentMode,
        input.newStartDate,
        input.newExpiryDate,
        input.actorRole,
        input.actorId,
        input.employeeName,
        input.remarks.trim(),
      ],
    );
    await client.query("COMMIT");
    const insertedRow = inserted.rows[0]!;
    return {
      intent: {
        id: Number(insertedRow.id),
        packageBookingId: null,
        paymentStatus: "creating",
        paymentUrl: "",
        paymentReference: "",
        createdAt: insertedRow.created_at instanceof Date
          ? insertedRow.created_at
          : new Date(String(insertedRow.created_at)),
        planName: String(insertedRow.plan_name),
        durationDays: Number(insertedRow.duration_days),
        newStartDate: isoDate(insertedRow.new_start_date) ?? "",
        newExpiryDate: isoDate(insertedRow.new_expiry_date) ?? "",
        listedPriceInr: Number(insertedRow.listed_price_inr),
        discountInr: Number(insertedRow.discount_inr),
        amountInr: Number(insertedRow.amount_inr),
        paymentMode: String(insertedRow.payment_mode) as CheckoutRecord["paymentMode"],
      },
      reused: false,
    };
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The transaction may already have committed before a conflict was returned.
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function completeRenewalCheckout(input: {
  intentId: number;
  packageBookingId: number;
  paymentUrl: string;
}): Promise<void> {
  const result = await pool.query(
    `UPDATE client_renewal_checkouts
     SET package_booking_id = $2, payment_status = 'pending',
         payment_reference = $2::text, payment_url = $3, updated_at = now()
     WHERE id = $1 AND payment_status = 'creating'`,
    [input.intentId, input.packageBookingId, input.paymentUrl],
  );
  if ((result.rowCount ?? 0) !== 1) {
    throw new Error("Could not persist the renewal payment link.");
  }
}

export async function failRenewalCheckout(intentId: number): Promise<void> {
  await pool.query(
    `UPDATE client_renewal_checkouts
     SET payment_status = 'failed', payment_url = '', updated_at = now()
     WHERE id = $1 AND payment_status IN ('creating', 'pending')`,
    [intentId],
  );
}

export async function updateRenewalCheckoutFromBooking(
  packageBookingId: number,
  status: "paid" | "failed",
  paymentReference?: string,
): Promise<void> {
  await pool.query(
    `UPDATE client_renewal_checkouts
     SET payment_status = $2,
         payment_reference = CASE WHEN $3 <> '' THEN $3 ELSE payment_reference END,
         payment_url = '',
         paid_at = CASE WHEN $2 = 'paid' THEN COALESCE(paid_at, now()) ELSE paid_at END,
         updated_at = now()
     WHERE package_booking_id = $1
       AND payment_status IN ('creating', 'pending')`,
    [packageBookingId, status, paymentReference ?? ""],
  );
}

function membershipForPackageBooking(row: PackageBookingDbRow): RenewalTerm | null {
  return termFromPackageBooking(row);
}

function isSameTerm(a: RenewalTerm, b: RenewalTerm): boolean {
  return a.membership.startDate === b.membership.startDate &&
    a.membership.planName.trim().toLowerCase() ===
      b.membership.planName.trim().toLowerCase() &&
    a.membership.serviceName.trim().toLowerCase() ===
      b.membership.serviceName.trim().toLowerCase();
}

function buildRenewalRow(input: {
  client: RenewalClient;
  term: RenewalTerm;
  terms: RenewalTerm[];
  checkouts: CheckoutRecord[];
  followups: FollowupRecord[];
  today: string;
}): ClientRenewalRow {
  const { client, term, terms, checkouts, followups, today } = input;
  const membership = term.membership;
  const relatedCheckouts = checkouts.filter(
    (checkout) =>
      checkout.gymId === client.gym.id &&
      checkout.clientKey === client.key &&
      checkout.sourceBillId === term.sourceBillId &&
      checkout.sourceExpiryDate === membership.expiryDate,
  );
  const latestCheckout = latestByCreated(relatedCheckouts);
  const successorTerm = membership.expiryDate
    ? terms.find((candidate) =>
        candidate !== term &&
        membershipIsRenewal(term, candidate),
      )
    : undefined;
  const hasSuccessor = !!successorTerm;
  const renewed = latestCheckout?.paymentStatus === "paid" || hasSuccessor;
  const relatedFollowups = followups.filter(
    (followup) =>
      followup.gymId === client.gym.id &&
      followup.clientKey === client.key &&
      followup.sourceBillId === term.sourceBillId,
  );
  const latestFollowup = latestByCreated(relatedFollowups);
  const daysRemaining = membership.expiryDate
    ? dayDiff(today, membership.expiryDate)
    : null;
  const overdueFollowup = Boolean(
    latestFollowup?.nextFollowupAt &&
    latestFollowup.nextFollowupAt < today &&
    latestFollowup.outcome !== "renewed" &&
    latestFollowup.outcome !== "not_renewing" &&
    !renewed,
  );
  const paymentStatus = renewed
    ? "paid"
    : latestCheckout?.paymentStatus ?? "none";
  const paidSuccessorReference = successorTerm?.sourceBillId || null;
  const paymentReference = latestCheckout?.paymentStatus === "paid"
    ? latestCheckout.paymentReference ||
      latestCheckout.packageBookingId?.toString() ||
      paidSuccessorReference
    : paidSuccessorReference ||
      latestCheckout?.paymentReference ||
      latestCheckout?.packageBookingId?.toString() ||
      null;
  const paymentMode = hasSuccessor && latestCheckout?.paymentStatus !== "paid"
    ? successorTerm?.paymentMode ?? latestCheckout?.paymentMode ?? null
    : latestCheckout?.paymentMode ?? null;
  return {
    clientKey: client.key,
    gymId: client.gym.id,
    gymName: client.gym.name,
    yoactivBranchId: client.gym.yoactivBranchId,
    memberId: client.memberId,
    name: client.name,
    mobile: client.mobile,
    email: client.email,
    membership,
    membershipCount: client.terms.length,
    daysRemaining,
    renewalStatus: statusForTerm(term, today, renewed),
    previousMembershipAmount: membership.amountInr,
    assignedEmployee:
      latestCheckout?.employeeName ?? latestFollowup?.employeeName ?? null,
    lastFollowupAt: latestFollowup?.createdAt ?? null,
    nextFollowupAt: latestFollowup?.nextFollowupAt ?? null,
    lastFollowupOutcome: latestFollowup?.outcome ?? null,
    paymentStatus,
    paymentMode,
    paymentReference,
    paymentUrl:
      latestCheckout?.paymentStatus === "pending"
        ? latestCheckout.paymentUrl || null
        : null,
    overdueFollowup,
  };
}

function matchesBucket(row: ClientRenewalRow, status: string): boolean {
  if (!status || status === "all") return true;
  if (status === "overdue_followup") return row.overdueFollowup;
  return row.renewalStatus === status;
}

function matchesSearch(row: ClientRenewalRow, search: string): boolean {
  if (!search) return true;
  const value = search.toLowerCase();
  return [
    row.clientKey,
    row.memberId == null ? "" : String(row.memberId),
    row.name,
    row.mobile,
    row.email,
    row.gymName,
    row.membership.planName,
    row.membership.serviceName,
  ].some((field) => field.toLowerCase().includes(value));
}

function dueWithin30(row: ClientRenewalRow): boolean {
  return row.daysRemaining !== null && row.daysRemaining <= 30;
}

export async function buildClientRenewalsDashboard(input: {
  gyms: RenewalGym[];
  selectedGymId?: number;
  includeUnmappedSourceBranches?: boolean;
  search?: string;
  status?: string;
  view: "current" | "history";
  page: number;
  pageSize: number;
}): Promise<ClientRenewalsResponse> {
  const gymIds = input.gyms.map((gym) => gym.id);
  const today = istDateOf(new Date());
  const tomorrow = new Date(`${today}T00:00:00.000Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const tomorrowIso = tomorrow.toISOString().slice(0, 10);
  const weekAhead = new Date(`${today}T00:00:00.000Z`);
  weekAhead.setUTCDate(weekAhead.getUTCDate() + 7);
  const weekIso = weekAhead.toISOString().slice(0, 10);
  const fortnightAhead = new Date(`${today}T00:00:00.000Z`);
  fortnightAhead.setUTCDate(fortnightAhead.getUTCDate() + 15);
  const fortnightIso = fortnightAhead.toISOString().slice(0, 10);
  const monthAhead = new Date(`${today}T00:00:00.000Z`);
  monthAhead.setUTCDate(monthAhead.getUTCDate() + 30);
  const monthIso = monthAhead.toISOString().slice(0, 10);

  if (gymIds.length === 0) {
    return {
      rows: [],
      total: 0,
      totalAmountInr: 0,
      rowsWithoutAmount: 0,
      page: input.page,
      pageSize: input.pageSize,
      summary: emptySummary(),
      branches: [],
      branchPerformance: [],
      unmappedSourceBranches: [],
    };
  }

  const [
    gymCountResult,
    electronicCityCountResult,
    directoryResult,
    bookingResult,
    checkoutResult,
    followupResult,
  ] =
    await Promise.all([
      pool.query(
        `SELECT g.id AS gym_id, count(DISTINCT d.member_id)::int AS client_count
         FROM gyms g
         LEFT JOIN branch_member_directory d ON d.branch_id = g.yoactiv_branch_id
         WHERE g.id = ANY($1::integer[])
         GROUP BY g.id`,
        [gymIds],
      ),
      pool.query(
        `SELECT gym_id,
                count(DISTINCT right(regexp_replace(mobile, '\\D', '', 'g'), 10))::int AS client_count
         FROM package_bookings
         WHERE gym_id = $1 AND branch_id = 0 AND status = 'paid'
         GROUP BY gym_id`,
        [input.gyms.find((gym) => gym.slug === ELECTRONIC_CITY_SLUG)?.id ?? -1],
      ),
      pool.query<DirectoryDbRow>(
        `SELECT g.id AS gym_id, g.name AS gym_name, g.slug AS gym_slug,
                g.area AS gym_area, g.yoactiv_branch_id,
                d.member_id, d.name, d.mobile, d.email, d.memberships
         FROM branch_member_directory d
         INNER JOIN gyms g ON g.yoactiv_branch_id = d.branch_id
         WHERE g.id = ANY($1::integer[])
           AND jsonb_typeof(d.memberships) = 'array'
           AND jsonb_array_length(d.memberships) > 0`,
        [gymIds],
      ),
      pool.query<PackageBookingDbRow>(
        `SELECT id, gym_id, gym_name, branch_id, member_name, mobile, email,
                package_name, service_name, amount_inr, coupon_discount_inr,
                start_date, duration_days, status, paid_at, created_at, airpay_txn_id
         FROM package_bookings
         WHERE gym_id = ANY($1::integer[]) AND status = 'paid'
         ORDER BY created_at ASC, id ASC`,
        [gymIds],
      ),
      pool.query(
        `SELECT r.*, b.status AS booking_status
         FROM client_renewal_checkouts r
         LEFT JOIN package_bookings b ON b.id = r.package_booking_id
         WHERE r.gym_id = ANY($1::integer[])
         ORDER BY r.created_at DESC, r.id DESC`,
        [gymIds],
      ),
      pool.query(
        `SELECT id, gym_id, client_key, member_id, source_bill_id, outcome, note,
                next_followup_at, created_at, employee_name, created_by_id
         FROM client_renewal_followups
         WHERE gym_id = ANY($1::integer[])
         ORDER BY created_at DESC, id DESC`,
        [gymIds],
      ),
    ]);

  const unmappedSourceResult = input.includeUnmappedSourceBranches
    ? await pool.query(
        `SELECT d.branch_id,
                count(*)::int AS client_rows,
                coalesce(sum(jsonb_array_length(d.memberships))
                  FILTER (WHERE jsonb_typeof(d.memberships) = 'array'), 0)::int
                  AS membership_terms
         FROM branch_member_directory d
         LEFT JOIN gyms g ON g.yoactiv_branch_id = d.branch_id
         WHERE g.id IS NULL
         GROUP BY d.branch_id
         ORDER BY d.branch_id`,
      )
    : { rows: [] as Record<string, unknown>[] };
  const unmappedSourceBranches = unmappedSourceResult.rows.map((row) => ({
    branchId: Number(row.branch_id),
    clientRows: Number(row.client_rows),
    membershipTerms: Number(row.membership_terms),
  }));

  const clientCounts = new Map<number, number>(
    gymCountResult.rows.map((row) => [
      Number(row.gym_id),
      Number(row.client_count),
    ]),
  );
  for (const row of electronicCityCountResult.rows) {
    clientCounts.set(Number(row.gym_id), Number(row.client_count));
  }
  const gymById = new Map(input.gyms.map((gym) => [gym.id, gym]));
  const clients = new Map<string, RenewalClient>();
  const directoryByGymMobile = new Map<string, RenewalClient[]>();

  for (const row of directoryResult.rows) {
    const gym = gymById.get(Number(row.gym_id));
    if (!gym || !gym.yoactivBranchId) continue;
    const memberId = Number(row.member_id);
    if (!Number.isSafeInteger(memberId) || memberId <= 0) continue;
    const key = `directory:${memberId}`;
    const client = addClient(clients, {
      key,
      gym,
      memberId,
      name: row.name ?? "",
      mobile: row.mobile ?? "",
      email: row.email ?? "",
      terms: [],
    });
    const mobileDigits = digits(row.mobile);
    if (mobileDigits) {
      const phoneKey = `${gym.id}:${mobileDigits}`;
      const samePhone = directoryByGymMobile.get(phoneKey) ?? [];
      if (!samePhone.includes(client)) samePhone.push(client);
      directoryByGymMobile.set(phoneKey, samePhone);
    }
    const membershipItems = membershipArray(row.memberships)
      .map(termFromYoactiv)
      .filter((term) =>
        term.membership.planName ||
        term.membership.sourceBillId ||
        term.membership.startDate ||
        term.membership.expiryDate,
      );
    for (const term of membershipItems) {
      if (
        !term.membership.planName &&
        !term.membership.sourceBillId &&
        !term.membership.startDate &&
        !term.membership.expiryDate
      ) {
        continue;
      }
      if (!client.terms.some((existing) =>
        existing.sourceBillId === term.sourceBillId &&
        existing.membership.startDate === term.membership.startDate &&
        existing.membership.expiryDate === term.membership.expiryDate,
      )) {
        client.terms.push(term);
      }
    }
  }

  for (const row of bookingResult.rows) {
    const gym = gymById.get(Number(row.gym_id));
    if (!gym) continue;
    const mobile = digits(row.mobile);
    if (!mobile) continue;
    let client: RenewalClient | undefined;
    if (gym.slug === ELECTRONIC_CITY_SLUG) {
      client = addClient(clients, {
        key: `electronic_city:${mobile}`,
        gym,
        memberId: null,
        name: row.member_name ?? "",
        mobile: row.mobile ?? "",
        email: row.email ?? "",
        terms: [],
      });
    } else {
      const samePhone = directoryByGymMobile.get(`${gym.id}:${mobile}`) ?? [];
      if (samePhone.length === 1) client = samePhone[0];
    }
    if (!client) continue;
    const term = membershipForPackageBooking(row);
    if (!term) continue;
    if (client.terms.some((existing) => isSameTerm(existing, term))) continue;
    client.terms.push(term);
  }

  const checkouts = checkoutResult.rows.map(normalizeCheckout);
  const followups = followupResult.rows.map(normalizeFollowup);

  const allCurrentRows: ClientRenewalRow[] = [];
  const allHistoryRows: ClientRenewalRow[] = [];
  const currentByGroup = new Map<string, ClientRenewalRow>();
  for (const client of clients.values()) {
    client.terms.sort((a, b) =>
      (a.membership.startDate ?? "").localeCompare(b.membership.startDate ?? "") ||
      a.sourceBillId.localeCompare(b.sourceBillId),
    );
    if (client.terms.length === 0) continue;
    for (const term of client.terms) {
      const row = buildRenewalRow({
        client,
        term,
        terms: client.terms,
        checkouts,
        followups,
        today,
      });
      allHistoryRows.push(row);
    }
    const current = pickCurrentTerm(
      client.terms.map((term) => ({
        term,
        startDate: term.membership.startDate,
        endDate: term.membership.expiryDate,
      })),
      today,
    );
    if (!current) continue;
    const row = buildRenewalRow({
      client,
      term: current.term,
      terms: client.terms,
      checkouts,
      followups,
      today,
    });
    const groupKey = `${client.gym.id}:${client.key}`;
    allCurrentRows.push(row);
    currentByGroup.set(groupKey, row);
  }

  const currentRowsForSummary = allCurrentRows.filter((row) =>
    !input.selectedGymId || row.gymId === input.selectedGymId,
  );
  const filteredRowsBase = input.view === "history"
    ? allHistoryRows
    : allCurrentRows;
  const visibleRows = filteredRowsBase
    .filter((row) =>
      (!input.selectedGymId || row.gymId === input.selectedGymId) &&
      matchesBucket(row, input.status ?? "all") &&
      matchesSearch(row, input.search?.trim() ?? ""),
    )
    .sort((a, b) => {
      if (a.overdueFollowup !== b.overdueFollowup) {
        return a.overdueFollowup ? -1 : 1;
      }
      const aDays = a.daysRemaining ?? Number.MAX_SAFE_INTEGER;
      const bDays = b.daysRemaining ?? Number.MAX_SAFE_INTEGER;
      if (aDays !== bDays) return aDays - bDays;
      return a.name.localeCompare(b.name) || a.clientKey.localeCompare(b.clientKey);
    });

  const total = visibleRows.length;
  // Totals cover every row matching the filter (all pages), not just this page.
  const totalAmountInr = Math.round(
    visibleRows.reduce((sum, row) => sum + (row.membership.amountInr ?? 0), 0),
  );
  const rowsWithoutAmount = visibleRows.filter((row) => row.membership.amountInr == null).length;
  const start = (input.page - 1) * input.pageSize;
  const rows = visibleRows.slice(start, start + input.pageSize);
  const summaryRows = currentRowsForSummary;
  const revenueByGym = new Map<number, number>();
  const employeeByGym = new Map<number, Map<string, { renewals: number; revenueInr: number }>>();
  for (const [groupKey, row] of currentByGroup) {
    const gymId = row.gymId;
    const group = clients.get(groupKey);
    if (!group) continue;
    const terms = group.terms;
    let revenue = 0;
    for (let i = 1; i < terms.length; i += 1) {
      if (membershipIsRenewal(terms[i - 1]!, terms[i]!)) {
        revenue += terms[i]!.membership.amountInr ?? 0;
      }
    }
    const knownSourceStarts = new Set(
      terms.map((term) => term.membership.startDate).filter((date): date is string => !!date),
    );
    const unsyncedPaid = checkouts.filter(
      (checkout) =>
        checkout.gymId === gymId &&
        checkout.clientKey === row.clientKey &&
        checkout.paymentStatus === "paid" &&
        !knownSourceStarts.has(checkout.newStartDate),
    );
    revenue += unsyncedPaid.reduce((sum, checkout) => sum + checkout.amountInr, 0);
    revenueByGym.set(gymId, (revenueByGym.get(gymId) ?? 0) + revenue);
  }
  for (const checkout of checkouts) {
    if (checkout.paymentStatus !== "paid") continue;
    const employeeMap = employeeByGym.get(checkout.gymId) ?? new Map();
    const current = employeeMap.get(checkout.employeeName) ?? {
      renewals: 0,
      revenueInr: 0,
    };
    current.renewals += 1;
    current.revenueInr += checkout.amountInr;
    employeeMap.set(checkout.employeeName, current);
    employeeByGym.set(checkout.gymId, employeeMap);
  }

  const branchPerformance: ClientRenewalBranchPerformance[] = input.gyms.map((gym) => {
    const branchRows = allCurrentRows.filter((row) => row.gymId === gym.id);
    const branchDue = branchRows.filter((row) =>
      (dueWithin30(row) || row.renewalStatus === "expired") &&
      (row.renewalStatus !== "renewed" || dueWithin30(row)),
    );
    const successful = branchDue.filter((row) => row.renewalStatus === "renewed").length;
    const employeeMap = employeeByGym.get(gym.id) ?? new Map();
    return {
      gymId: gym.id,
      gymName: gym.name,
      totalDue: branchDue.length,
      successfulRenewals: successful,
      conversionPercent: branchDue.length
        ? Math.round((successful / branchDue.length) * 1000) / 10
        : 0,
      pendingRenewals: branchDue.filter((row) =>
        row.paymentStatus === "pending" || row.paymentStatus === "creating",
      ).length,
      expiredClients: branchRows.filter((row) =>
        row.daysRemaining !== null &&
        row.daysRemaining < 0 &&
        row.renewalStatus !== "renewed",
      ).length,
      revenueInr: revenueByGym.get(gym.id) ?? 0,
      employeePerformance: [...employeeMap.entries()].map(
        ([employeeName, values]) => ({
          employeeName,
          renewals: values.renewals,
          revenueInr: values.revenueInr,
        }),
      ).sort((a, b) => b.renewals - a.renewals || a.employeeName.localeCompare(b.employeeName)),
    };
  });

  const branches: ClientRenewalBranchOption[] = input.gyms.map((gym) => ({
    gymId: gym.id,
    gymName: gym.name,
    area: gym.area,
    yoactivBranchId: gym.yoactivBranchId,
    membershipDataAvailable:
      Boolean(gym.yoactivBranchId) || gym.slug === ELECTRONIC_CITY_SLUG,
    clientCount: clientCounts.get(gym.id) ?? 0,
  }));

  const summary = summarizeRows({
    rows: summaryRows,
    today,
    tomorrowIso,
    weekIso,
    fortnightIso,
    monthIso,
    revenue: [...revenueByGym.entries()]
      .filter(([gymId]) => !input.selectedGymId || gymId === input.selectedGymId)
      .reduce((sum, [, value]) => sum + value, 0),
    totalClients: branches
      .filter((branch) =>
        !input.selectedGymId || branch.gymId === input.selectedGymId,
      )
      .reduce((sum, branch) => sum + branch.clientCount, 0),
  });
  return {
    rows,
    total,
    totalAmountInr,
    rowsWithoutAmount,
    page: input.page,
    pageSize: input.pageSize,
    summary,
    branches,
    branchPerformance,
    unmappedSourceBranches,
  };
}

function emptySummary(): ClientRenewalSummary {
  return {
    totalClients: 0,
    activeMemberships: 0,
    dueToday: 0,
    dueTomorrow: 0,
    due7Days: 0,
    due15Days: 0,
    due30Days: 0,
    expiredMemberships: 0,
    recentlyExpired: 0,
    renewedClients: 0,
    pendingRenewalAmountInr: 0,
    totalRenewalRevenueInr: 0,
    overdueFollowups: 0,
    missingExpiryDates: 0,
  };
}

function summarizeRows(input: {
  rows: ClientRenewalRow[];
  today: string;
  tomorrowIso: string;
  weekIso: string;
  fortnightIso: string;
  monthIso: string;
  revenue: number;
  totalClients: number;
}): ClientRenewalSummary {
  const summary = emptySummary();
  summary.totalClients = input.totalClients;
  summary.totalRenewalRevenueInr = input.revenue;
  for (const row of input.rows) {
    const expiry = row.membership.expiryDate;
    const renewed = row.renewalStatus === "renewed";
    if (expiry === null) {
      summary.missingExpiryDates += 1;
    } else {
      const remaining = dayDiff(input.today, expiry);
      if (remaining >= 0 && row.membership.startDate && row.membership.startDate <= input.today) {
        summary.activeMemberships += 1;
      }
      if (!renewed && remaining === 0) summary.dueToday += 1;
      if (!renewed && expiry === input.tomorrowIso) summary.dueTomorrow += 1;
      if (!renewed && remaining >= 0 && expiry <= input.weekIso) summary.due7Days += 1;
      if (!renewed && remaining >= 0 && expiry <= input.fortnightIso) summary.due15Days += 1;
      if (!renewed && remaining >= 0 && expiry <= input.monthIso) summary.due30Days += 1;
      if (remaining < 0 && !renewed) {
        summary.expiredMemberships += 1;
        if (remaining >= -7) summary.recentlyExpired += 1;
      }
    }
    if (renewed) summary.renewedClients += 1;
    if (row.overdueFollowup) summary.overdueFollowups += 1;
    if (
      !renewed &&
      row.daysRemaining !== null &&
      row.daysRemaining <= 30 &&
      row.previousMembershipAmount !== null
    ) {
      summary.pendingRenewalAmountInr += row.previousMembershipAmount;
    }
  }
  summary.pendingRenewalAmountInr = Math.round(summary.pendingRenewalAmountInr);
  summary.totalRenewalRevenueInr = Math.round(summary.totalRenewalRevenueInr);
  return summary;
}

export async function findRenewalClient(input: {
  gym: RenewalGym;
  clientKey: string;
  sourceBillId?: string;
}): Promise<{
  clientKey: string;
  memberId: number | null;
  name: string;
  mobile: string;
  email: string;
  membership: ClientRenewalMembership;
  billing?: {
    gender: string;
    address: string;
    city: string;
    pincode: string;
  };
} | null> {
  const gym = input.gym;
  if (gym.slug === ELECTRONIC_CITY_SLUG) {
    const mobile = input.clientKey.startsWith("electronic_city:")
      ? digits(input.clientKey.slice("electronic_city:".length))
      : "";
    const bookingId = input.sourceBillId?.startsWith("EC-")
      ? Number(input.sourceBillId.slice(3))
      : NaN;
    if (!/^\d{10}$/.test(mobile) || !Number.isSafeInteger(bookingId)) return null;
    const result = await pool.query<PackageBookingDbRow & {
      gender: string;
      billing_address: string;
      billing_city: string;
      billing_pincode: string;
    }>(
      `SELECT id, gym_id, gym_name, branch_id, member_name, mobile, email,
              package_name, service_name, amount_inr, coupon_discount_inr,
              start_date, duration_days, status, paid_at, created_at,
              airpay_txn_id, gender, billing_address, billing_city, billing_pincode
       FROM package_bookings
       WHERE id = $1 AND gym_id = $2 AND branch_id = 0 AND status = 'paid'
         AND right(regexp_replace(mobile, '\\D', '', 'g'), 10) = $3`,
      [bookingId, gym.id, mobile],
    );
    const booking = result.rows[0];
    if (!booking) return null;
    const term = termFromPackageBooking(booking);
    if (!term) return null;
    return {
      clientKey: input.clientKey,
      memberId: null,
      name: booking.member_name,
      mobile: booking.mobile,
      email: booking.email,
      membership: term.membership,
      billing: {
        gender: booking.gender ?? "",
        address: booking.billing_address ?? "",
        city: booking.billing_city ?? "",
        pincode: booking.billing_pincode ?? "",
      },
    };
  }

  const match = /^directory:(\d+)$/.exec(input.clientKey);
  if (!match || !gym.yoactivBranchId) return null;
  const memberId = Number(match[1]);
  if (!Number.isSafeInteger(memberId) || memberId <= 0) return null;
  const result = await pool.query<{
    member_id: number | string;
    name: string;
    mobile: string;
    email: string;
    memberships: unknown;
  }>(
    `SELECT member_id, name, mobile, email, memberships
     FROM branch_member_directory
     WHERE branch_id = $1 AND member_id = $2`,
    [gym.yoactivBranchId, memberId],
  );
  const member = result.rows[0];
  if (!member) return null;
  const matchTerm = membershipArray(member.memberships)
    .map(termFromYoactiv)
    .find((term) =>
      term.sourceBillId === input.sourceBillId &&
      term.membership.planName,
    );
  if (!matchTerm) return null;
  return {
    clientKey: input.clientKey,
    memberId,
    name: member.name,
    mobile: member.mobile,
    email: member.email,
    membership: matchTerm.membership,
  };
}

export async function renewalClientExists(input: {
  gym: RenewalGym;
  clientKey: string;
}): Promise<boolean> {
  if (input.gym.slug === ELECTRONIC_CITY_SLUG) {
    const mobile = input.clientKey.startsWith("electronic_city:")
      ? digits(input.clientKey.slice("electronic_city:".length))
      : "";
    if (!/^\d{10}$/.test(mobile)) return false;
    const result = await pool.query(
      `SELECT 1 FROM package_bookings
       WHERE gym_id = $1 AND branch_id = 0 AND status = 'paid'
         AND right(regexp_replace(mobile, '\\D', '', 'g'), 10) = $2
       LIMIT 1`,
      [input.gym.id, mobile],
    );
    return (result.rowCount ?? 0) > 0;
  }
  const match = /^directory:(\d+)$/.exec(input.clientKey);
  if (!match || !input.gym.yoactivBranchId) return false;
  const memberId = Number(match[1]);
  if (!Number.isSafeInteger(memberId) || memberId <= 0) return false;
  const result = await pool.query(
    `SELECT 1 FROM branch_member_directory
     WHERE branch_id = $1 AND member_id = $2
     LIMIT 1`,
    [input.gym.yoactivBranchId, memberId],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function findPaidSuccessor(input: {
  gym: RenewalGym;
  clientKey: string;
  mobile: string;
  expiryDate: string;
}): Promise<boolean> {
  const phone = digits(input.mobile);
  if (!phone) return false;
  if (input.gym.yoactivBranchId) {
    const memberMatch = /^directory:(\d+)$/.exec(input.clientKey);
    if (!memberMatch) return false;
    const result = await pool.query<{ memberships: unknown }>(
      `SELECT memberships FROM branch_member_directory
       WHERE branch_id = $1 AND member_id = $2`,
      [input.gym.yoactivBranchId, Number(memberMatch[1])],
    );
    const terms = membershipArray(result.rows[0]?.memberships).map(termFromYoactiv);
    if (terms.some((term) =>
      term.membership.startDate &&
      term.membership.startDate > input.expiryDate &&
      term.membership.sourceBillId,
    )) return true;
  }
  const local = await pool.query(
    `SELECT 1 FROM package_bookings
     WHERE gym_id = $1 AND status = 'paid'
       AND start_date > $2
       AND right(regexp_replace(mobile, '\\D', '', 'g'), 10) = $3
     LIMIT 1`,
    [input.gym.id, input.expiryDate, phone],
  );
  if (local.rowCount) return true;
  const checkout = await pool.query(
    `SELECT 1 FROM client_renewal_checkouts
     WHERE gym_id = $1 AND client_key = $2
       AND source_expiry_date = $3 AND payment_status = 'paid'
     LIMIT 1`,
    [input.gym.id, input.clientKey, input.expiryDate],
  );
  return (checkout.rowCount ?? 0) > 0;
}

export function isSupportedFollowupOutcome(
  value: string,
): value is ClientRenewalFollowupInputOutcome {
  return FOLLOWUP_OUTCOMES.includes(value as ClientRenewalFollowupInputOutcome);
}
