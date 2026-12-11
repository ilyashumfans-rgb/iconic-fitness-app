import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import {
  ensureMemberBillsTable,
  insertMemberBill,
  updateMemberBill,
  type MemberBillInput,
} from "./memberBills";

test("CRM persists a distinct receipt for every positive payment, atomically with its bill", async () => {
  const client = await pool.connect();
  const originalQuery = pool.query;
  try {
    await client.query("BEGIN");
    const schema = `invoice_test_${randomUUID().replaceAll("-", "")}`;
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET LOCAL search_path TO "${schema}"`);
    // All objects and synthetic data live in this rolled-back schema.
    await client.query("CREATE TABLE gyms (id integer PRIMARY KEY, owner_partner_id integer)");
    await client.query("INSERT INTO gyms VALUES (3, 10)");
    pool.query = client.query.bind(client) as typeof pool.query;
    await ensureMemberBillsTable();
    const input: MemberBillInput = {
      billType: "service", invoiceDate: "2026-12-01", salesRep: "",
      memberName: "Synthetic receipt member", mobile: "9000000000",
      taxInclusive: true,
      items: [{
        packageId: 1, description: "Synthetic plan", serviceName: "Gym",
        duration: "1 month", startDate: "2026-12-01", expiryDate: "2026-12-31",
        sessions: null, quantity: 1, feeInr: 1000, discountValue: 0,
        discountType: "percent", taxRate: 0,
      }],
      payments: [], discountReason: "", customerNotes: "", internalNotes: "",
      employeeDiscountCode: "",
    };
    const created = await insertMemberBill(3, input.mobile, input, { partnerId: 10 }, "https://example.test");
    assert.ok(!("error" in created));
    const id = created.id;
    let events = await client.query("SELECT * FROM member_bill_payment_notices");
    assert.equal(events.rowCount, 0, "zero-payment creation sends nothing");

    const halfInput: MemberBillInput = { ...input, payments: [{ mode: "Cash", amountInr: 500 }] };
    const half = await updateMemberBill(id, { ownerPartnerId: 10 }, halfInput, "https://example.test");
    assert.ok(!("error" in half) && !("notFound" in half));
    assert.equal(half.paymentAmountInr, 500);
    assert.equal(half.paymentRevision, 1);

    const unchanged = await updateMemberBill(id, { ownerPartnerId: 10 }, halfInput, "https://example.test");
    assert.ok(!("error" in unchanged) && !("notFound" in unchanged));
    assert.equal(unchanged.paymentAmountInr, 0, "saving an unchanged payment is not a payment");

    const full = await updateMemberBill(id, { ownerPartnerId: 10 }, {
      ...input, payments: [{ mode: "Cash", amountInr: 1000 }],
    }, "https://example.test");
    assert.ok(!("error" in full) && !("notFound" in full));
    assert.equal(full.paymentAmountInr, 500, "receipt describes the increase, not cumulative payments");
    assert.equal(full.paymentRevision, 2);
    events = await client.query("SELECT * FROM member_bill_payment_notices ORDER BY payment_revision");
    assert.equal(events.rowCount, 2);
    assert.equal(Number(events.rows[0].snapshot.paid_inr), 500, "later payments cannot overwrite an unsent receipt");
    assert.equal(Number(events.rows[1].snapshot.paid_inr), 1000);
    assert.equal(events.rows[0].public_origin, "https://example.test");

    const upfront = await insertMemberBill(3, input.mobile, halfInput, { partnerId: 10 }, "https://example.test");
    assert.ok(!("error" in upfront));
    events = await client.query("SELECT * FROM member_bill_payment_notices WHERE bill_id = $1", [upfront.id]);
    assert.equal(events.rowCount, 1, "initial partial payments also queue a receipt");
    assert.equal(Number(events.rows[0].snapshot.last_payment_amount_inr), 500);
  } finally {
    pool.query = originalQuery;
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  }
});
