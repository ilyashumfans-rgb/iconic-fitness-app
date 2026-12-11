import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Pool } from "pg";
import { build, type Plugin } from "esbuild";

const skip = !process.env.DATABASE_URL || process.env.NODE_ENV === "production";
const harnessKey = "staffMemberProfileActionsDatabaseTest";

test("staff member actions persist attribution and remain branch- and permission-scoped", {
  skip,
}, async () => {
  const schema = `staff_profile_actions_${randomUUID().replaceAll("-", "")}`;
  const admin = new Pool({ connectionString: process.env.DATABASE_URL });
  const database = new Pool({
    connectionString: process.env.DATABASE_URL,
    options: `-c search_path=${schema}`,
  });
  const routes = new Map<string, Array<(req: any, res: any, next?: () => void) => unknown>>();
  const state: {
    staff: { id: number; gymId: number; permissions: string[] } | null;
  } = {
    staff: { id: 501, gymId: 45, permissions: ["clients.manage", "crm.billing"] },
  };

  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    await database.query(`
      CREATE TABLE member_bills (
        id serial PRIMARY KEY,
        gym_id integer NOT NULL,
        mobile text NOT NULL,
        member_name text NOT NULL,
        bill_type text NOT NULL,
        invoice_date text NOT NULL,
        total_inr numeric(12,2) NOT NULL,
        paid_inr numeric(12,2) NOT NULL,
        pending_inr numeric(12,2) NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    (globalThis as any)[Symbol.for(harnessKey)] = { database, routes, state };
    const mocks: Record<string, string> = {
      express: `
        const h = globalThis[Symbol.for("${harnessKey}")];
        export function Router() {
          const router = {};
          for (const method of ["get", "post"]) {
            router[method] = (path, ...handlers) => {
              h.routes.set(method.toUpperCase() + " " + path, handlers);
              return router;
            };
          }
          return router;
        }
      `,
      "@workspace/db": `
        const h = globalThis[Symbol.for("${harnessKey}")];
        export const pool = h.database;
      `,
      "@workspace/api-zod": `
        const passthrough = { safeParse: value => ({ success: true, data: value }) };
        const record = { parse: value => value };
        export const ListStaffMemberProfileActionsQueryParams = passthrough;
        export const CreateStaffMemberProfileCallBody = passthrough;
        export const CreateStaffMemberProfileAppointmentBody = passthrough;
        export const CreateStaffMemberProfileAdvancePaymentBody = passthrough;
        export const ListStaffMemberProfileActionsResponse = {
          parse: value => value,
          shape: {
            calls: { element: record },
            appointments: { element: record },
            advancePayments: { element: record },
          },
        };
      `,
      "../lib/staffAuth": `
        const h = globalThis[Symbol.for("${harnessKey}")];
        export async function loadStaffOrUnauthorized(_req, res) {
          if (!h.state.staff) {
            res.status(401).json({ error: "Unauthorized" });
            return null;
          }
          return h.state.staff;
        }
        export const hasStaffPermission = (permissions, permission) => permissions.includes(permission);
        export const requireStaffPermission = permission => (_req, res, next) => {
          if (!h.state.staff?.permissions.includes(permission)) {
            res.status(403).json({ error: "Permission denied" });
            return;
          }
          next();
        };
      `,
      "./memberBills": `
        export async function ensureMemberBillsTable() {}
      `,
    };
    const plugin: Plugin = {
      name: "staff-member-profile-actions-database-test",
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, (args) =>
          Object.hasOwn(mocks, args.path) ? { path: args.path, namespace: "staff-actions-db-test" } : undefined,
        );
        builder.onLoad({ filter: /.*/, namespace: "staff-actions-db-test" }, (args) => ({
          contents: mocks[args.path],
          loader: "js",
        }));
      },
    };
    const bundled = await build({
      entryPoints: [new URL("./staffMemberProfileActions.ts", import.meta.url).pathname],
      bundle: true,
      format: "esm",
      platform: "node",
      write: false,
      plugins: [plugin],
    });
    await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

    async function request(method: "GET" | "POST", path: string, body?: unknown, query = {}) {
      const handlers = routes.get(`${method} ${path}`);
      assert.ok(handlers, `Missing route: ${method} ${path}`);
      const result = { status: 200, body: undefined as any };
      const req = { params: {}, query, body, session: { staffId: state.staff?.id } };
      const res = {
        status(code: number) { result.status = code; return this; },
        json(value: unknown) { result.body = value; },
      };
      for (const handler of handlers.slice(0, -1)) {
        let advanced = false;
        handler(req, res, () => { advanced = true; });
        if (!advanced) return result;
      }
      await handlers.at(-1)!(req, res);
      return result;
    }

    const mobile = "9916232827";
    const call = await request("POST", "/staff/member-profile-actions/calls", {
      gymId: 45, mobile, memberName: "Asha Member", outcome: "connected", note: "Called",
    });
    assert.equal(call.status, 201);
    const appointment = await request("POST", "/staff/member-profile-actions/appointments", {
      gymId: 45, mobile, memberName: "Asha Member", appointmentType: "Consultation",
      scheduledDate: "2099-12-05", scheduledTime: "10:00", note: "Upcoming",
    });
    assert.equal(appointment.status, 201);
    const advance = await request("POST", "/staff/member-profile-actions/advance-payments", {
      gymId: 45, mobile, memberName: "Asha Member", amountInr: 500,
      paymentMode: "UPI", reference: "UPI-501", note: "Advance",
    });
    assert.equal(advance.status, 201);

    for (const table of [
      "member_profile_call_logs",
      "member_profile_appointments",
      "member_profile_advance_payments",
    ]) {
      const saved = (await database.query(
        `SELECT gym_id, created_by_partner_id, created_by_staff_id FROM ${table} WHERE mobile = $1`,
        [mobile],
      )).rows[0];
      assert.deepEqual(saved, {
        gym_id: 45,
        created_by_partner_id: null,
        created_by_staff_id: 501,
      }, `${table} should save the authenticated staff ID in its own attribution column`);
    }

    await database.query(`
      INSERT INTO member_profile_call_logs
        (gym_id, mobile, member_name, outcome, created_by_partner_id)
      VALUES (46, $1, 'Other Branch Member', 'callback', 900)
    `, [mobile]);
    await database.query(`
      INSERT INTO member_profile_appointments
        (gym_id, mobile, member_name, appointment_type, scheduled_at, created_by_partner_id)
      VALUES (46, $1, 'Other Branch Member', 'Consultation', now() + interval '1 day', 900)
    `, [mobile]);
    await database.query(`
      INSERT INTO member_profile_advance_payments
        (gym_id, mobile, member_name, amount_inr, payment_mode, created_by_partner_id)
      VALUES (46, $1, 'Other Branch Member', 750, 'Cash', 900)
    `, [mobile]);
    await database.query(`
      INSERT INTO member_bills
        (gym_id, mobile, member_name, bill_type, invoice_date, total_inr, paid_inr, pending_inr)
      VALUES
        (45, $1, 'Asha Member', 'branch-45', '2099-12-05', 1000, 500, 500),
        (46, $1, 'Other Branch Member', 'branch-46', '2099-12-05', 900, 0, 900)
    `, [mobile]);

    const wrongBranchCreate = await request("POST", "/staff/member-profile-actions/calls", {
      gymId: 46, mobile, memberName: "Other Branch Member", outcome: "connected", note: "",
    });
    assert.equal(wrongBranchCreate.status, 403);
    const wrongBranchAppointment = await request("POST", "/staff/member-profile-actions/appointments", {
      gymId: 46, mobile, memberName: "Other Branch Member", appointmentType: "Consultation",
      scheduledDate: "2099-12-05", scheduledTime: "10:00", note: "",
    });
    assert.equal(wrongBranchAppointment.status, 403);
    const wrongBranchAdvance = await request("POST", "/staff/member-profile-actions/advance-payments", {
      gymId: 46, mobile, memberName: "Other Branch Member", amountInr: 500,
      paymentMode: "UPI", reference: "", note: "",
    });
    assert.equal(wrongBranchAdvance.status, 403);
    for (const table of [
      "member_profile_call_logs",
      "member_profile_appointments",
      "member_profile_advance_payments",
    ]) {
      const count = (await database.query(`SELECT count(*)::int AS count FROM ${table} WHERE gym_id = 46 AND mobile = $1`, [mobile])).rows[0].count;
      assert.equal(count, 1, `${table} should not accept a cross-branch staff write`);
    }

    const ownBranchHistory = await request("GET", "/staff/member-profile-actions", undefined, { mobile });
    assert.equal(ownBranchHistory.status, 200);
    assert.deepEqual(ownBranchHistory.body.calls.map((row: any) => row.memberName), ["Asha Member"]);
    assert.deepEqual(ownBranchHistory.body.appointments.map((row: any) => row.memberName), ["Asha Member"]);
    assert.deepEqual(ownBranchHistory.body.advancePayments.map((row: any) => row.memberName), ["Asha Member"]);
    assert.deepEqual(ownBranchHistory.body.invoices.map((row: any) => row.billType), ["branch-45"]);

    state.staff = { id: 502, gymId: 46, permissions: ["clients.manage", "crm.billing"] };
    const otherBranchHistory = await request("GET", "/staff/member-profile-actions", undefined, { mobile });
    assert.deepEqual(otherBranchHistory.body.calls.map((row: any) => row.memberName), ["Other Branch Member"]);
    assert.deepEqual(otherBranchHistory.body.appointments.map((row: any) => row.memberName), ["Other Branch Member"]);
    assert.deepEqual(otherBranchHistory.body.advancePayments.map((row: any) => row.memberName), ["Other Branch Member"]);
    assert.deepEqual(otherBranchHistory.body.invoices.map((row: any) => row.billType), ["branch-46"]);

    state.staff.permissions = ["clients.manage"];
    const nonBillingHistory = await request("GET", "/staff/member-profile-actions", undefined, { mobile });
    assert.deepEqual(nonBillingHistory.body.advancePayments, []);
    assert.deepEqual(nonBillingHistory.body.invoices, []);
  } finally {
    delete (globalThis as any)[Symbol.for(harnessKey)];
    await database.end();
    try {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await admin.end();
    }
  }
});
