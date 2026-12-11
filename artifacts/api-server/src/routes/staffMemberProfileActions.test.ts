import assert from "node:assert/strict";
import test from "node:test";
import { build, type Plugin } from "esbuild";

type Handler = (req: any, res: any, next?: () => void) => Promise<void> | void;
const harnessKey = Symbol.for("staffMemberProfileActionsRouteTest");
const routes = new Map<string, Handler[]>();
const state = {
  staff: { id: 21, gymId: 45, name: "Sales User", permissions: ["clients.manage", "crm.billing"] },
  listCalls: [] as unknown[][],
  created: [] as { kind: string; actor: unknown; input: any }[],
};
(globalThis as any)[harnessKey] = { routes, state };

const mocks: Record<string, string> = {
  express: `
    const h = globalThis[Symbol.for("staffMemberProfileActionsRouteTest")];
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
    const h = globalThis[Symbol.for("staffMemberProfileActionsRouteTest")];
    export async function loadStaffOrUnauthorized(_req, res) {
      if (!h.state.staff) { res.status(401).json({ error: "Unauthorized" }); return null; }
      return h.state.staff;
    }
    export const hasStaffPermission = (permissions, permission) => permissions.includes(permission);
    export const requireStaffPermission = permission => (req, res, next) => {
      if (!h.state.staff?.permissions.includes(permission)) { res.status(403).json({ error: "Permission denied" }); return; }
      next();
    };
  `,
  "../lib/memberProfileActions": `
    const h = globalThis[Symbol.for("staffMemberProfileActionsRouteTest")];
    const parsed = value => ({ success: true, data: { ...value, mobile: String(value.mobile ?? "").replace(/\\D/g, "").slice(-10) } });
    export const memberProfileCallSchema = { safeParse: parsed };
    export const memberProfileAppointmentSchema = { safeParse: parsed };
    export const memberProfileAdvancePaymentSchema = { safeParse: parsed };
    export async function listMemberProfileActions(gymId, mobile, includeFinancialRecords = true) {
      h.state.listCalls.push([gymId, mobile, includeFinancialRecords]);
      return {
        calls: [], appointments: [],
        advancePayments: includeFinancialRecords ? [{ id: 1 }] : [],
        invoices: includeFinancialRecords ? [{ id: 2 }] : [],
      };
    }
    export async function createMemberProfileCall(input, actor) {
      h.state.created.push({ kind: "call", actor, input });
      return { id: 1, ...input };
    }
    export async function createMemberProfileAppointment(input, actor) {
      h.state.created.push({ kind: "appointment", actor, input });
      return { id: 2, ...input, scheduledAt: "2026-12-09T04:30:00.000Z", status: "scheduled", createdAt: "2026-12-05T04:30:00.000Z" };
    }
    export async function createMemberProfileAdvancePayment(input, actor) {
      h.state.created.push({ kind: "advance", actor, input });
      return { id: 3, ...input, createdAt: "2026-12-05T04:30:00.000Z" };
    }
  `,
};

const plugin: Plugin = {
  name: "staff-member-profile-actions-route-test",
  setup(builder) {
    builder.onResolve({ filter: /.*/ }, (args) =>
      Object.hasOwn(mocks, args.path) ? { path: args.path, namespace: "route-mock" } : undefined,
    );
    builder.onLoad({ filter: /.*/, namespace: "route-mock" }, (args) => ({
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
  const req = { params: {}, query, body, session: { staffId: state.staff.id } };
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

test("staff action history is normalized and pinned to the assigned branch", async () => {
  state.listCalls = [];
  const result = await request("GET", "/staff/member-profile-actions", undefined, { mobile: "+91 99162-32827" });
  assert.equal(result.status, 200);
  assert.deepEqual(state.listCalls.at(-1), [45, "9916232827", true]);
  assert.deepEqual(result.body.advancePayments, [{ id: 1 }]);

  state.staff.permissions = ["clients.manage"];
  const withoutBilling = await request("GET", "/staff/member-profile-actions", undefined, { mobile: "9916232827" });
  assert.deepEqual(state.listCalls.at(-1), [45, "9916232827", false]);
  assert.deepEqual(withoutBilling.body.advancePayments, []);
  assert.deepEqual(withoutBilling.body.invoices, []);
  state.staff.permissions = ["clients.manage", "crm.billing"];
});

test("staff calls and appointments use the assigned branch and staff identity", async () => {
  state.created = [];
  const body = {
    gymId: 45, mobile: "991-623-2827", memberName: "Asha Member",
    outcome: "connected", note: "Discussed renewal",
  };
  const call = await request("POST", "/staff/member-profile-actions/calls", body);
  assert.equal(call.status, 201);
  assert.deepEqual(state.created.at(-1)?.actor, { staffId: 21 });
  assert.equal(state.created.at(-1)?.input.mobile, "9916232827");

  const wrongBranch = await request("POST", "/staff/member-profile-actions/calls", { ...body, gymId: 46 });
  assert.equal(wrongBranch.status, 403);
  assert.equal(state.created.length, 1);

  const appointment = await request("POST", "/staff/member-profile-actions/appointments", {
    gymId: 45, mobile: "9916232827", memberName: "Asha Member",
    appointmentType: "Consultation", scheduledDate: "2026-12-09",
    scheduledTime: "10:00", note: "",
  });
  assert.equal(appointment.status, 201);
  assert.deepEqual(state.created.at(-1)?.actor, { staffId: 21 });
});

test("advance payments require billing permission and save a staff attribution", async () => {
  state.created = [];
  state.staff.permissions = ["clients.manage"];
  const denied = await request("POST", "/staff/member-profile-actions/advance-payments", {
    gymId: 45, mobile: "9916232827", memberName: "Asha Member",
    amountInr: 500, paymentMode: "UPI", reference: "", note: "",
  });
  assert.equal(denied.status, 403);
  assert.equal(state.created.length, 0);

  state.staff.permissions = ["clients.manage", "crm.billing"];
  const saved = await request("POST", "/staff/member-profile-actions/advance-payments", {
    gymId: 45, mobile: "9916232827", memberName: "Asha Member",
    amountInr: 500, paymentMode: "UPI", reference: "", note: "",
  });
  assert.equal(saved.status, 201);
  assert.deepEqual(state.created.at(-1)?.actor, { staffId: 21 });
});
