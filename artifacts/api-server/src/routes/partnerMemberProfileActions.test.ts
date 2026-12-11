import assert from "node:assert/strict";
import test from "node:test";
import { build, type Plugin } from "esbuild";

type Handler = (req: any, res: any) => Promise<void>;
const harnessKey = Symbol.for("partnerMemberProfileActionsRouteTest");
const routes = new Map<string, Handler>();
const state = {
  ownedGymId: 45,
  partnerId: 10,
  ownershipChecks: [] as unknown[][],
  calls: 0,
  appointments: 0,
  advances: 0,
  listCalls: 0,
  appointmentUnavailable: false,
};
(globalThis as any)[harnessKey] = { routes, state };

const mocks: Record<string, string> = {
  express: `
    const h = globalThis[Symbol.for("partnerMemberProfileActionsRouteTest")];
    export function Router() {
      const router = {};
      for (const method of ["get", "post"]) {
        router[method] = (path, ...handlers) => {
          h.routes.set(method.toUpperCase() + " " + path, handlers.at(-1));
          return router;
        };
      }
      return router;
    }
  `,
  "@workspace/db": `
    const h = globalThis[Symbol.for("partnerMemberProfileActionsRouteTest")];
    export const pool = {
      async query(_sql, values = []) {
        h.state.ownershipChecks.push(values);
        return { rowCount: values[0] === h.state.ownedGymId && values[1] === h.state.partnerId ? 1 : 0, rows: [] };
      }
    };
  `,
  "../lib/partnerAuth": `
    export const requirePartner = (_req, _res, next) => next();
    export const requirePartnerOwner = (_req, _res, next) => next();
  `,
  "@workspace/api-zod": `
    const passthrough = { safeParse: value => ({ success: true, data: value }) };
    const record = { parse: value => value };
    export const ListPartnerMemberProfileActionsParams = passthrough;
    export const ListPartnerMemberProfileActionsQueryParams = passthrough;
    export const CreatePartnerMemberProfileCallBody = passthrough;
    export const CreatePartnerMemberProfileAppointmentBody = passthrough;
    export const CreatePartnerMemberProfileAdvancePaymentBody = passthrough;
    export const ListPartnerMemberProfileActionsResponse = {
      parse: value => value,
      shape: { calls: { element: record }, appointments: { element: record }, advancePayments: { element: record } }
    };
  `,
  "../lib/memberProfileActions": `
    const h = globalThis[Symbol.for("partnerMemberProfileActionsRouteTest")];
    const parsed = value => ({ success: true, data: { ...value, mobile: String(value.mobile ?? "").replace(/\\D/g, "").slice(-10) } });
    export const memberProfileCallSchema = { safeParse: parsed };
    export const memberProfileAppointmentSchema = { safeParse: parsed };
    export const memberProfileAdvancePaymentSchema = { safeParse: parsed };
    export async function listMemberProfileActions(gymId, mobile) {
      h.state.listCalls++;
      return { calls: [], appointments: [], advancePayments: [], invoices: [], gymId, mobile };
    }
     export async function createMemberProfileCall(input, actor) {
      h.state.calls++;
       return { id: h.state.calls, ...input, partnerId: actor.partnerId };
    }
     export async function createMemberProfileAppointment(input, actor) {
      h.state.appointments++;
       return h.state.appointmentUnavailable ? null : { id: h.state.appointments, ...input, partnerId: actor.partnerId };
    }
     export async function createMemberProfileAdvancePayment(input, actor) {
      h.state.advances++;
       return { id: h.state.advances, ...input, partnerId: actor.partnerId };
    }
  `,
};
const plugin: Plugin = {
  name: "partner-member-profile-actions-route-test",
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
  entryPoints: [new URL("./partnerMemberProfileActions.ts", import.meta.url).pathname],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [plugin],
});
await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

async function request(method: "GET" | "POST", path: string, partnerId: number, body?: unknown, query = {}) {
  const routeKey = [...routes.keys()].find((key) => {
    const [candidateMethod, candidatePath] = key.split(" ");
    if (candidateMethod !== method) return false;
    const expected = candidatePath!.split("/").filter(Boolean);
    const actual = path.split("/").filter(Boolean);
    return expected.length === actual.length && expected.every((part, index) => part.startsWith(":") || part === actual[index]);
  });
  assert.ok(routeKey, `Missing route: ${method} ${path}`);
  const expected = routeKey.split(" ")[1]!.split("/").filter(Boolean);
  const actual = path.split("/").filter(Boolean);
  const params = Object.fromEntries(expected.flatMap((part, index) => part.startsWith(":") ? [[part.slice(1), actual[index]]] : []));
  const result = { status: 200, body: undefined as any };
  await routes.get(routeKey)!({ params, query, session: { partnerId }, body }, {
    status(code: number) { result.status = code; return this; },
    json(value: unknown) { result.body = value; },
  });
  return result;
}

test("member action reads require branch ownership and normalize the mobile", async () => {
  state.ownedGymId = 45;
  state.partnerId = 10;
  state.listCalls = 0;
  const own = await request("GET", "/partner/member-profile-actions/45", 10, undefined, { mobile: "+91 99162-32827" });
  assert.equal(own.status, 200);
  assert.equal(own.body.mobile, "919916232827".slice(-10));
  assert.equal(state.listCalls, 1);
  const foreign = await request("GET", "/partner/member-profile-actions/46", 10, undefined, { mobile: "9916232827" });
  assert.equal(foreign.status, 403);
  assert.equal(state.listCalls, 1);
});

test("call and advance writes are attributed to the signed-in partner after ownership checks", async () => {
  state.calls = 0;
  state.advances = 0;
  const call = await request("POST", "/partner/member-profile-actions/calls", 10, {
    gymId: 45, mobile: "991-623-2827", memberName: "Asha Member",
    outcome: "connected", note: "Discussed renewal",
  });
  assert.equal(call.status, 201);
  assert.equal(call.body.partnerId, 10);
  assert.equal(call.body.mobile, "9916232827");
  const advance = await request("POST", "/partner/member-profile-actions/advance-payments", 10, {
    gymId: 45, mobile: "9916232827", memberName: "Asha Member",
    amountInr: 500, paymentMode: "UPI", reference: "UPI-1", note: "",
  });
  assert.equal(advance.status, 201);
  assert.equal(advance.body.partnerId, 10);
  const foreign = await request("POST", "/partner/member-profile-actions/advance-payments", 10, {
    gymId: 46, mobile: "9916232827", memberName: "Asha Member",
    amountInr: 500, paymentMode: "UPI", reference: "", note: "",
  });
  assert.equal(foreign.status, 403);
  assert.equal(state.advances, 1);
});

test("appointments report expired dates without creating a record", async () => {
  state.appointments = 0;
  state.appointmentUnavailable = true;
  const unavailable = await request("POST", "/partner/member-profile-actions/appointments", 10, {
    gymId: 45, mobile: "9916232827", memberName: "Asha Member",
    appointmentType: "Consultation", scheduledDate: "2026-12-01",
    scheduledTime: "10:00", note: "",
  });
  assert.equal(unavailable.status, 400);
  assert.equal(state.appointments, 1);
  state.appointmentUnavailable = false;
  const saved = await request("POST", "/partner/member-profile-actions/appointments", 10, {
    gymId: 45, mobile: "9916232827", memberName: "Asha Member",
    appointmentType: "Consultation", scheduledDate: "2026-12-05",
    scheduledTime: "10:00", note: "",
  });
  assert.equal(saved.status, 201);
});
