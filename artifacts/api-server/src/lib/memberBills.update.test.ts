import assert from "node:assert/strict";
import test from "node:test";
import { build, type Plugin } from "esbuild";

const harnessKey = Symbol.for("memberBillsUpdateTest");
const state = {
  existing: {
    gymId: 3,
    paidInr: 5000,
    paymentRevision: 1,
    invoiceRevision: 1,
    employeeDiscountId: null as number | null,
    employeeDiscountCode: "",
    employeeName: null as string | null,
    linkedCode: null as string | null,
    discountType: null as "percent" | "flat" | null,
    discountValue: null as number | null,
    trainerBookingId: null as number | null,
  } as Record<string, unknown> | null,
  ptBooking: null as Record<string, unknown> | null,
  nextBillId: 55,
  queries: [] as Array<{ sql: string; values: unknown[] }>,
};
const pool = {
  async query(sql: string, values: unknown[] = []) {
    state.queries.push({ sql, values });
    if (sql.includes("FROM trainer_bookings")) {
      return { rows: state.ptBooking ? [state.ptBooking] : [] };
    }
    if (sql.startsWith("INSERT INTO member_bills")) {
      return { rows: [{ id: state.nextBillId }] };
    }
    if (sql.includes("SELECT id FROM member_bills WHERE trainer_booking_id")) {
      return { rows: [{ id: state.nextBillId }] };
    }
    if (sql.includes('SELECT b.gym_id AS "gymId"')) {
      return { rows: state.existing ? [state.existing] : [] };
    }
    if (sql.includes("UPDATE member_bills b")) {
      return {
        rows: [{
          id: values[0],
          customerNotesStatus: "pending",
          paymentRevision: 2,
          paymentAmountInr: 5000,
          invoiceRevision: 2,
          invoiceChanged: true,
        }],
      };
    }
    return { rows: [] };
  },
};
(globalThis as any)[harnessKey] = { pool };

const plugin: Plugin = {
  name: "member-bills-update-test",
  setup(builder) {
    builder.onResolve({ filter: /^@workspace\/db$/ }, () => ({
      path: "@workspace/db",
      namespace: "member-bills-test",
    }));
    builder.onLoad({ filter: /.*/, namespace: "member-bills-test" }, () => ({
      contents: `
        const h = globalThis[Symbol.for("memberBillsUpdateTest")];
        export const pool = h.pool;
      `,
      loader: "js",
    }));
  },
};
const built = await build({
  entryPoints: [new URL("./memberBills.ts", import.meta.url).pathname],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [plugin],
});
const { ensureTrainerBookingMemberBill, updateMemberBill } = await import(
  `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`
);

function bill(overrides: Record<string, unknown> = {}) {
  return {
    billType: "service",
    invoiceDate: "2026-11-30",
    salesRep: "Team Member",
    memberName: "Updated Member",
    mobile: "9916232827",
    taxInclusive: true,
    items: [{
      packageId: 1,
      description: "Multiclub Membership",
      serviceName: "Membership",
      duration: "15 months",
      startDate: "2026-11-30",
      expiryDate: "2028-02-29",
      sessions: null,
      quantity: 1,
      feeInr: 10500,
      discountValue: 0,
      discountType: "percent",
      taxRate: 5,
    }],
    payments: [{ mode: "Cash", amountInr: 10000 }],
    discountReason: "",
    customerNotes: "Updated customer note",
    internalNotes: "Corrected at branch",
    employeeDiscountCode: "",
    ...overrides,
  };
}

test("updates partner-owned member bills and recalculates totals", async () => {
  state.existing = {
    gymId: 3,
    paidInr: 5000,
    paymentRevision: 1,
    invoiceRevision: 1,
    employeeDiscountId: null,
    employeeDiscountCode: "",
    employeeName: null,
    linkedCode: null,
    discountType: null,
    discountValue: null,
    trainerBookingId: null,
  };
  state.queries.length = 0;

  const result = await updateMemberBill(22, { ownerPartnerId: 10 }, bill() as any);
  assert.equal("notFound" in result, false);
  assert.equal("error" in result, false);
  if ("error" in result || "notFound" in result) return;
  assert.equal(result.id, 22);
  assert.equal(result.totalInr, 10500);
  assert.equal(result.paidInr, 10000);
  assert.equal(result.pendingInr, 500);
  assert.equal(result.customerNotesStatus, "pending");
  assert.equal(result.paymentAmountInr, 5000);
  assert.equal(result.paymentRevision, 2);
  assert.equal(result.invoiceRevision, 2);
  assert.equal(result.invoiceChanged, true);

  const update = state.queries.find((query) => query.sql.includes("UPDATE member_bills b"));
  assert.ok(update);
  assert.match(update.sql, /INSERT INTO member_bill_update_notices/);
  assert.match(update.sql, /b\.total_inr IS DISTINCT FROM \$15/);
  assert.match(update.sql, /WHERE b\.invoice_revision > \$25 AND b\.paid_inr <= \$23/);
  assert.match(update.sql, /AND b\.invoice_revision = \$25/);
  assert.deepEqual(update.values.slice(0, 2), [22, 10]);
  assert.match(update.sql, /g\.owner_partner_id = \$2/);
  assert.equal(update.values[24], 1);
  assert.equal(JSON.parse(String(update.values[8]))[0].description, "Multiclub Membership");
  assert.deepEqual(JSON.parse(String(update.values[9])), [{ mode: "Cash", amountInr: 10000 }]);
});

test("rejects payment edits above the recalculated invoice total", async () => {
  state.existing = {
    gymId: 3,
    invoiceRevision: 1,
    employeeDiscountId: null,
    employeeDiscountCode: "",
    employeeName: null,
    linkedCode: null,
    discountType: null,
    discountValue: null,
    trainerBookingId: null,
  };
  state.queries.length = 0;

  const result = await updateMemberBill(22, { ownerPartnerId: 10 }, bill({
    items: [{
      packageId: 1, description: "Short plan", serviceName: "", duration: "1 month",
      startDate: "2026-11-30", expiryDate: "2026-12-29", sessions: null, quantity: 1,
      feeInr: 100, discountValue: 0, discountType: "percent", taxRate: 5,
    }],
    payments: [{ mode: "Online", amountInr: 200 }],
  }) as any);
  assert.deepEqual(result, { error: "Payments cannot be more than the total due." });
  assert.equal(state.queries.some((query) => query.sql.includes("UPDATE member_bills b")), false);
});

test("does not update a bill outside the partner's owned branches", async () => {
  state.existing = null;
  state.queries.length = 0;
  const result = await updateMemberBill(22, { ownerPartnerId: 99 }, bill() as any);
  assert.deepEqual(result, { notFound: true });
  assert.equal(state.queries.some((query) => query.sql.includes("UPDATE member_bills b")), false);
});

test("updates staff member bills using the assigned gym as scope", async () => {
  state.existing = {
    gymId: 3,
    paidInr: 5000,
    paymentRevision: 1,
    invoiceRevision: 1,
    employeeDiscountId: null,
    employeeDiscountCode: "",
    employeeName: null,
    linkedCode: null,
    discountType: null,
    discountValue: null,
    trainerBookingId: null,
  };
  state.queries.length = 0;

  const result = await updateMemberBill(22, { gymId: 3 }, bill() as any);
  assert.equal("notFound" in result, false);
  const lookup = state.queries.find((query) => query.sql.includes('SELECT b.gym_id AS "gymId"'));
  const update = state.queries.find((query) => query.sql.includes("UPDATE member_bills b"));
  assert.ok(lookup);
  assert.ok(update);
  assert.match(lookup.sql, /g\.id = \$2/);
  assert.match(update.sql, /g\.id = \$2/);
  assert.deepEqual(update.values.slice(0, 2), [22, 3]);
});

test("does not allow desk edits to an online PT invoice", async () => {
  state.existing = {
    gymId: 3,
    paidInr: 39000,
    paymentRevision: 1,
    invoiceRevision: 1,
    employeeDiscountId: null,
    employeeDiscountCode: "",
    employeeName: null,
    linkedCode: null,
    discountType: null,
    discountValue: null,
    trainerBookingId: 71,
  };
  state.queries.length = 0;

  const result = await updateMemberBill(55, { gymId: 3 }, bill() as any);
  assert.deepEqual(result, {
    error: "Online PT invoices cannot be edited from the desk billing form.",
  });
  assert.equal(state.queries.some((query) => query.sql.includes("UPDATE member_bills b")), false);
});

test("creates one standard PT invoice with online and wallet payments", async () => {
  state.ptBooking = {
    id: 71,
    gym_id: 3,
    mobile: "9916232827",
    member_name: "PT Member",
    package_name: "PT 1 Month",
    service_name: "Personal Training",
    amount_inr: 38000,
    coupon_code: "PT1000",
    coupon_discount_inr: 1000,
    points_redeemed_inr: 1000,
    sessions: 12,
    duration_days: 30,
    preferred_date: "2026-12-01",
    paid_at: new Date("2026-12-01T10:00:00.000Z"),
    created_at: new Date("2026-12-01T09:00:00.000Z"),
  };
  state.nextBillId = 55;
  state.queries.length = 0;

  const billId = await ensureTrainerBookingMemberBill(71, "https://gym.example", true);
  assert.equal(billId, 55);
  const insert = state.queries.find((query) => query.sql.startsWith("INSERT INTO member_bills"));
  assert.ok(insert);
  const line = JSON.parse(String(insert.values[4]))[0];
  assert.equal(line.serviceName, "Personal Training");
  assert.equal(line.description, "PT 1 Month");
  assert.equal(line.totalInr, 39000);
  assert.equal(line.discountInr, 1000);
  assert.deepEqual(JSON.parse(String(insert.values[5])), [
    { mode: "Online", amountInr: 38000 },
    { mode: "Wallet", amountInr: 1000 },
  ]);
  assert.match(insert.sql, /\$7 \+ \$8, \$8, 0, 0, \$7, \$7/);
  assert.equal(insert.values[6], 39000);
  assert.equal(insert.values[7], 1000);
  assert.equal(insert.values[9], 71);
  assert.ok(state.queries.some((query) =>
    query.sql.includes("INSERT INTO member_bill_payment_notices"),
  ));
});
