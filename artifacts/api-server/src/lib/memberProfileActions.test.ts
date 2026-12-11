import assert from "node:assert/strict";
import test from "node:test";
import { build, type Plugin } from "esbuild";

const harnessKey = Symbol.for("memberProfileActionsLibTest");
const state = {
  queries: [] as Array<{ sql: string; values: unknown[] }>,
  createRows: [] as Array<Record<string, unknown>>,
  appointmentRows: [] as Array<Record<string, unknown>>,
  advanceRows: [] as Array<Record<string, unknown>>,
  listRows: {
    calls: [{ id: 1, member_name: "Asha Member", outcome: "connected", note: "Renewal", created_at: new Date("2026-12-01T10:00:00Z") }],
    appointments: [{ id: 2, member_name: "Asha Member", appointment_type: "Consultation", scheduled_at: new Date("2026-12-05T04:30:00Z"), note: "", status: "scheduled", created_at: new Date("2026-12-01T10:00:00Z") }],
    advances: [{ id: 3, member_name: "Asha Member", amount_inr: "500.00", payment_mode: "UPI", reference: "UPI-1", note: "", created_at: new Date("2026-12-01T10:00:00Z") }],
    invoices: [{ id: 4, bill_type: "service", invoice_date: "2026-12-01", total_inr: "1000", paid_inr: "500", pending_inr: "500", created_at: new Date("2026-12-01T10:00:00Z") }],
  },
};
(globalThis as any)[harnessKey] = { state };

const plugin: Plugin = {
  name: "member-profile-actions-lib-test",
  setup(builder) {
    builder.onResolve({ filter: /^@workspace\/db$/ }, () => ({
      path: "@workspace/db", namespace: "member-profile-actions-test",
    }));
    builder.onLoad({ filter: /.*/, namespace: "member-profile-actions-test" }, () => ({
      contents: `
        const h = globalThis[Symbol.for("memberProfileActionsLibTest")];
        export const pool = {
          async query(sql, values = []) {
            h.state.queries.push({ sql, values });
            if (sql.includes("INSERT INTO member_profile_call_logs")) {
              return { rows: h.state.createRows.splice(0, 1) };
            }
            if (sql.includes("INSERT INTO member_profile_appointments")) {
              return { rows: h.state.appointmentRows.splice(0, 1) };
            }
            if (sql.includes("INSERT INTO member_profile_advance_payments")) {
              return { rows: h.state.advanceRows.splice(0, 1) };
            }
            if (sql.includes("FROM member_profile_call_logs")) return { rows: h.state.listRows.calls };
            if (sql.includes("FROM member_profile_appointments")) return { rows: h.state.listRows.appointments };
            if (sql.includes("FROM member_profile_advance_payments")) return { rows: h.state.listRows.advances };
            if (sql.includes("FROM member_bills")) return { rows: h.state.listRows.invoices };
            return { rows: [], rowCount: 1 };
          }
        };
      `,
      loader: "js",
    }));
    builder.onResolve({ filter: /^\.\/memberBills$/ }, () => ({
      path: "./memberBills", namespace: "member-profile-bills-test",
    }));
    builder.onLoad({ filter: /.*/, namespace: "member-profile-bills-test" }, () => ({
      contents: `export async function ensureMemberBillsTable() {}`,
      loader: "js",
    }));
  },
};
const built = await build({
  entryPoints: [new URL("./memberProfileActions.ts", import.meta.url).pathname],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [plugin],
});
const actions = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`);

const callRow = {
  id: 7, member_name: "Asha Member", outcome: "connected", note: "Discussed renewal",
  created_at: new Date("2026-12-01T10:00:00Z"),
};
const appointmentRow = {
  id: 8, member_name: "Asha Member", appointment_type: "Consultation",
  scheduled_at: new Date("2026-12-05T04:30:00Z"), note: "", status: "scheduled",
  created_at: new Date("2026-12-01T10:00:00Z"),
};
const advanceRow = {
  id: 9, member_name: "Asha Member", amount_inr: "250.00", payment_mode: "Cash",
  reference: "", note: "", created_at: new Date("2026-12-01T10:00:00Z"),
};

test("validates mobile, calendar date, and paise precision", () => {
  assert.equal(actions.memberProfileCallSchema.safeParse({
    gymId: 45, mobile: "+91 99162-32827", memberName: "Asha Member",
    outcome: "connected", note: "",
  }).success, true);
  assert.equal(actions.memberProfileCallSchema.safeParse({
    gymId: 45, mobile: "991", memberName: "Asha Member", outcome: "connected",
  }).success, false);
  assert.equal(actions.memberProfileAppointmentSchema.safeParse({
    gymId: 45, mobile: "9916232827", memberName: "Asha Member",
    appointmentType: "Consultation", scheduledDate: "2026-02-30",
    scheduledTime: "10:00",
  }).success, false);
  assert.equal(actions.memberProfileAdvancePaymentSchema.safeParse({
    gymId: 45, mobile: "9916232827", memberName: "Asha Member",
    amountInr: 10.001, paymentMode: "Cash",
  }).success, false);
});

test("lists separate calls, appointments, advance payments, and invoice balances", async () => {
  state.queries.length = 0;
  const rows = await actions.listMemberProfileActions(45, "9916232827");
  assert.equal(rows.calls[0].outcome, "connected");
  assert.equal(rows.appointments[0].appointmentType, "Consultation");
  assert.equal(rows.advancePayments[0].amountInr, 500);
  assert.equal(rows.invoices[0].status, "partial");
  assert.equal(state.queries.filter((query) => query.sql.includes("FROM member_profile_")).length, 3);
  assert.ok(state.queries.some((query) => query.sql.includes("CREATE TABLE IF NOT EXISTS member_profile_advance_payments")));
});

test("call records are saved independently from lead status", async () => {
  state.createRows = [callRow];
  const result = await actions.createMemberProfileCall({
    gymId: 45, mobile: "9916232827", memberName: "Asha Member",
    outcome: "connected", note: "Discussed renewal",
  }, 10);
  assert.equal(result.id, 7);
  assert.equal(result.note, "Discussed renewal");
  const query = [...state.queries].reverse().find((item) => item.sql.includes("INSERT INTO member_profile_call_logs"));
  assert.ok(query);
  assert.equal(query.sql.includes("UPDATE leads"), false);
});

test("appointment inserts convert branch local time using IST and only return inserted rows", async () => {
  state.appointmentRows = [appointmentRow];
  const result = await actions.createMemberProfileAppointment({
    gymId: 45, mobile: "9916232827", memberName: "Asha Member",
    appointmentType: "Consultation", scheduledDate: "2026-12-05",
    scheduledTime: "10:00", note: "",
  }, 10);
  const query = [...state.queries].reverse().find((item) => item.sql.includes("INSERT INTO member_profile_appointments"));
  assert.ok(query?.sql.includes("AT TIME ZONE 'Asia/Kolkata'"));
  assert.equal(result.scheduledAt, "2026-12-05T04:30:00.000Z");
  assert.deepEqual(query?.values, [45, "9916232827", "Asha Member", "Consultation", "2026-12-05", "10:00", "", 10]);

  state.appointmentRows = [];
  assert.equal(await actions.createMemberProfileAppointment({
    gymId: 45, mobile: "9916232827", memberName: "Asha Member",
    appointmentType: "Consultation", scheduledDate: "2026-12-05",
    scheduledTime: "10:00", note: "",
  }, 10), null);
});

test("advance payments are stored as their own record and do not update invoices", async () => {
  state.advanceRows = [advanceRow];
  const result = await actions.createMemberProfileAdvancePayment({
    gymId: 45, mobile: "9916232827", memberName: "Asha Member",
    amountInr: 250, paymentMode: "Cash", reference: "", note: "",
  }, 10);
  assert.equal(result.amountInr, 250);
  const query = [...state.queries].reverse().find((item) => item.sql.includes("INSERT INTO member_profile_advance_payments"));
  assert.ok(query);
  assert.equal(query.sql.includes("UPDATE member_bills"), false);
});

