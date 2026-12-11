import assert from "node:assert/strict";
import { test } from "node:test";
import { build, type Plugin } from "esbuild";

type Handler = (req: any, res: any, next?: () => void) => Promise<void> | void;
const routes = new Map<string, Handler[]>();
type Notification = {
  id: number;
  recipientType: string;
  recipientId: number;
  title: string;
  body: string;
  link: string;
  readAt: Date | null;
  createdAt: Date;
};
const state: {
  notifications: Notification[];
  partners: { id: number; kind: string }[];
  staff: { id: number; gymId: number | null }[];
} = { notifications: [], partners: [], staff: [] };
const harnessKey = Symbol.for("staffNotificationsRouteTest");
const notificationColumns = {
  id: "notifications.id",
  recipientType: "notifications.recipientType",
  recipientId: "notifications.recipientId",
  title: "notifications.title",
  readAt: "notifications.readAt",
  createdAt: "notifications.createdAt",
  batchId: "notifications.batchId",
  body: "notifications.body",
  link: "notifications.link",
  createdByAdminId: "notifications.createdByAdminId",
};

const mocks: Record<string, string> = {
  express: `
    const h = globalThis[Symbol.for("staffNotificationsRouteTest")];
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
  "drizzle-orm": `
    const field = column => String(column).split(".").at(-1);
    export const eq = (column, value) => row => row[field(column)] === value;
    export const isNull = column => row => row[field(column)] === null;
    export const isNotNull = column => row => row[field(column)] !== null;
    export const inArray = (column, values) => row => values.includes(row[field(column)]);
    export const notInArray = (column, values) => row => !values.includes(row[field(column)]);
    export const and = (...conditions) => row => conditions.every(condition => condition(row));
    export const or = (...conditions) => row => conditions.some(condition => condition(row));
    export const desc = value => value;
    export const sql = Object.assign((strings, ...values) => ({ strings, values }), {
      raw: value => value,
    });
  `,
  "@workspace/db": `
    const h = globalThis[Symbol.for("staffNotificationsRouteTest")];
    const columns = ${JSON.stringify(notificationColumns)};
    export const notificationsTable = columns;
    export const usersTable = { id: "users.id", hasMembership: "users.hasMembership", clerkUserId: "users.clerkUserId" };
    export const partnersTable = { id: "partners.id", kind: "partners.kind" };
    export const adminsTable = { id: "admins.id" };
    export const staffTable = { id: "staff.id", gymId: "staff.gymId" };
    export const db = {
      select() {
        let condition = () => true;
        let maximum = Infinity;
        let source = h.state.notifications;
        const query = {
          from(table) {
            if (table?.id === "partners.id") source = h.state.partners;
            else if (table?.id === "staff.id") source = h.state.staff;
            else source = h.state.notifications;
            return query;
          },
          where(value) { condition = value; return query; },
          orderBy() { return query; },
          limit(value) { maximum = value; return query; },
          then(resolve, reject) {
            try { resolve(source.filter(condition).slice(0, maximum).map(row => ({ ...row }))); }
            catch (error) { reject(error); }
          },
        };
        return query;
      },
      update() {
        let values = {};
        let condition = () => true;
        const query = {
          set(value) { values = value; return query; },
          where(value) { condition = value; return query; },
          then(resolve, reject) {
            try {
              for (const row of h.state.notifications) if (condition(row)) Object.assign(row, values);
              resolve([]);
            } catch (error) { reject(error); }
          },
        };
        return query;
      },
    };
  `,
  "../lib/adminAuth": `export const requireAdmin = (_req, _res, next) => next();`,
  "../lib/partnerAuth": `export const requirePartner = (_req, _res, next) => next();`,
  "../lib/staffAuth": `
    export const requireStaff = (req, res, next) => {
      if (![7, 8].includes(Number(req.session?.staffId))) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      next();
    };
  `,
  "../lib/currentUser": `export const requireUser = (_req, _res, next) => next();`,
  "../lib/renewalReminders": `export async function ensureRenewalReminders() {}`,
  "../lib/gtOnboarding": `export async function syncGtMemberNotifications() {}`,
  "../lib/memberServices": `export async function ensureMemberServiceReminders() {}`,
  "../lib/iconicRewards": `export async function ensureIconicRewardExpiryReminders() {}`,
  "../lib/enquiryCallMissedAlerts": `export async function ensureMissedEnquiryCallAlerts() {}`,
  "../lib/aiAutomations": `export async function maybeRunAutomations() {}`,
  "../lib/aiCallTrigger": `export function triggerAiCalls() {}`,
  "./assessment": `export async function ensureAssessmentReminder() {}`,
};
const plugin: Plugin = {
  name: "staff-notifications-route-test",
  setup(builder) {
    builder.onResolve({ filter: /.*/ }, (args) =>
      Object.hasOwn(mocks, args.path)
        ? { path: args.path, namespace: "route-mock" }
        : undefined,
    );
    builder.onLoad({ filter: /.*/, namespace: "route-mock" }, (args) => ({
      contents: mocks[args.path],
      loader: "js",
    }));
  },
};

(globalThis as any)[harnessKey] = { routes, state };
const bundled = await build({
  entryPoints: [new URL("./notifications.ts", import.meta.url).pathname],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [plugin],
});
await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`
);

function resetNotifications() {
  const createdAt = new Date("2026-11-27T12:00:00.000Z");
  state.partners = [{ id: 7, kind: "both" }];
  state.staff = [
    { id: 7, gymId: 11 },
    { id: 8, gymId: 22 },
  ];
  state.notifications = [
    { id: 101, recipientType: "staff", recipientId: 7, title: "Staff seven", body: "", link: "", readAt: null, createdAt },
    { id: 102, recipientType: "staff", recipientId: 8, title: "Staff eight", body: "", link: "", readAt: null, createdAt },
    { id: 103, recipientType: "admin", recipientId: 7, title: "Different recipient type", body: "", link: "", readAt: null, createdAt },
    { id: 104, recipientType: "staff", recipientId: 7, title: "New trial session request", body: "At branch 22", link: "/staff/leads?gymId=22", readAt: null, createdAt },
    { id: 105, recipientType: "staff", recipientId: 7, title: "New trial session request", body: "At branch 11", link: "/staff/leads?gymId=11", readAt: null, createdAt },
    { id: 106, recipientType: "staff", recipientId: 7, title: "New PT session request", body: "Legacy unscoped alert", link: "/staff/leads", readAt: null, createdAt },
    { id: 201, recipientType: "partner", recipientId: 7, title: "Partner owner", body: "", link: "", readAt: null, createdAt },
    { id: 202, recipientType: "partner_staff", recipientId: 70, title: "Partner staff seventy", body: "", link: "", readAt: null, createdAt },
    { id: 203, recipientType: "partner_staff", recipientId: 80, title: "Partner staff eighty", body: "", link: "", readAt: null, createdAt },
    { id: 204, recipientType: "vendor", recipientId: 7, title: "Vendor owner", body: "", link: "", readAt: null, createdAt },
  ];
}

function response() {
  return {
    statusCode: 200,
    body: undefined as any,
    status(code: number) { this.statusCode = code; return this; },
    json(body: unknown) { this.body = body; return this; },
  };
}

function staffRequest(staffId: number, params: Record<string, string> = {}) {
  return { session: { staffId }, params };
}

async function callRoute(
  key: string,
  req: any,
  res: ReturnType<typeof response>,
) {
  const handlers = routes.get(key);
  assert.ok(handlers, `Route not registered: ${key}`);

  const run = async (index: number): Promise<void> => {
    const handler = handlers[index];
    if (!handler) return;
    if (handler.length >= 3) {
      let nextRun: Promise<void> | undefined;
      await handler(req, res, () => {
        nextRun = run(index + 1);
      });
      await nextRun;
    } else {
      await handler(req, res);
    }
  };

  await run(0);
}

function partnerRequest(
  partnerId: number,
  partnerStaffId?: number,
  params: Record<string, string> = {},
) {
  return { session: { partnerId, partnerStaffId }, params };
}

test("partner owner feed returns only rows addressed to the partner account", async () => {
  resetNotifications();
  const res = response();
  await callRoute("GET /partner/notifications", partnerRequest(7), res);

  assert.deepEqual(res.body.map((row: Notification) => row.id), [201]);
});

test("partner staff feed returns only rows addressed to the signed-in staff account", async () => {
  resetNotifications();
  const res = response();
  await callRoute("GET /partner/notifications", partnerRequest(7, 70), res);

  assert.deepEqual(res.body.map((row: Notification) => row.id), [202]);
});

test("partner staff can mark their own notification read without changing another account's row", async () => {
  resetNotifications();
  const handler = (req: any, res: ReturnType<typeof response>) =>
    callRoute("POST /partner/notifications/:id/read", req, res);
  await handler(partnerRequest(7, 70, { id: "202" }), response());
  const foreignRes = response();
  await handler(partnerRequest(7, 70, { id: "203" }), foreignRes);

  assert.deepEqual(foreignRes.body, { ok: true });
  assert.ok(state.notifications.find((row) => row.id === 202)?.readAt);
  assert.equal(state.notifications.find((row) => row.id === 203)?.readAt, null);
  assert.equal(state.notifications.find((row) => row.id === 201)?.readAt, null);
});

test("foreign and missing partner staff notification IDs return the same result", async () => {
  resetNotifications();
  const handler = (req: any, res: ReturnType<typeof response>) =>
    callRoute("POST /partner/notifications/:id/read", req, res);
  const foreignRes = response();
  const missingRes = response();
  await handler(partnerRequest(7, 70, { id: "203" }), foreignRes);
  await handler(partnerRequest(7, 70, { id: "999" }), missingRes);

  assert.equal(foreignRes.statusCode, missingRes.statusCode);
  assert.deepEqual(foreignRes.body, missingRes.body);
  assert.equal(state.notifications.find((row) => row.id === 203)?.readAt, null);
});

test("partner staff read-all leaves partner-owner and other staff rows unchanged", async () => {
  resetNotifications();
  const res = response();
  await callRoute("POST /partner/notifications/read-all", partnerRequest(7, 70), res);

  assert.deepEqual(res.body, { ok: true });
  assert.ok(state.notifications.find((row) => row.id === 202)?.readAt);
  assert.equal(state.notifications.find((row) => row.id === 201)?.readAt, null);
  assert.equal(state.notifications.find((row) => row.id === 203)?.readAt, null);
  assert.equal(state.notifications.find((row) => row.id === 204)?.readAt, null);
});

test("staff notification feed and read endpoints reject missing or invalid sessions", async () => {
  resetNotifications();
  const endpoints = [
    ["GET /staff/notifications", {}],
    ["POST /staff/notifications/:id/read", { id: "101" }],
    ["POST /staff/notifications/read-all", {}],
  ] as const;

  for (const staffId of [undefined, 999]) {
    for (const [key, params] of endpoints) {
      const req = { session: staffId === undefined ? {} : { staffId }, params };
      const res = response();
      await callRoute(key, req, res);
      assert.equal(res.statusCode, 401, `${key} should reject staffId=${staffId}`);
      assert.deepEqual(res.body, { error: "Unauthorized" });
    }
  }

  assert.equal(state.notifications.find((row) => row.id === 101)?.readAt, null);
});

test("staff notification feed includes only branch-scoped requests for the signed-in staff account", async () => {
  resetNotifications();
  const res = response();
  await callRoute("GET /staff/notifications", staffRequest(7), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.map((row: Notification) => row.id), [101, 105]);
});

test("staff without an assigned branch does not see branch-specific request notifications", async () => {
  resetNotifications();
  state.staff[0]!.gymId = null;
  const res = response();
  await callRoute("GET /staff/notifications", staffRequest(7), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.map((row: Notification) => row.id), [101]);
});

test("marking one staff notification read cannot change another staff member's row", async () => {
  resetNotifications();
  const ownRes = response();
  await callRoute(
    "POST /staff/notifications/:id/read",
    staffRequest(7, { id: "101" }),
    ownRes,
  );
  assert.deepEqual(ownRes.body, { ok: true });

  const foreignRes = response();
  await callRoute(
    "POST /staff/notifications/:id/read",
    staffRequest(7, { id: "102" }),
    foreignRes,
  );
  assert.deepEqual(foreignRes.body, ownRes.body);
  assert.ok(state.notifications.find((row) => row.id === 101)?.readAt);
  assert.equal(state.notifications.find((row) => row.id === 102)?.readAt, null);
});

test("foreign and missing notification IDs return the same result without changing other rows", async () => {
  resetNotifications();
  const foreignRes = response();
  const missingRes = response();
  await callRoute(
    "POST /staff/notifications/:id/read",
    staffRequest(7, { id: "102" }),
    foreignRes,
  );
  await callRoute(
    "POST /staff/notifications/:id/read",
    staffRequest(7, { id: "999" }),
    missingRes,
  );

  assert.equal(foreignRes.statusCode, missingRes.statusCode);
  assert.deepEqual(foreignRes.body, missingRes.body);
  assert.equal(state.notifications.find((row) => row.id === 102)?.readAt, null);
});

test("staff cannot mark another branch's request notification as read", async () => {
  resetNotifications();
  const wrongBranchRes = response();
  await callRoute(
    "POST /staff/notifications/:id/read",
    staffRequest(7, { id: "104" }),
    wrongBranchRes,
  );
  const ownBranchRes = response();
  await callRoute(
    "POST /staff/notifications/:id/read",
    staffRequest(7, { id: "105" }),
    ownBranchRes,
  );

  assert.deepEqual(wrongBranchRes.body, { ok: true });
  assert.deepEqual(ownBranchRes.body, { ok: true });
  assert.equal(state.notifications.find((row) => row.id === 104)?.readAt, null);
  assert.ok(state.notifications.find((row) => row.id === 105)?.readAt);
});

test("marking all staff notifications read leaves other accounts and recipient types unchanged", async () => {
  resetNotifications();
  const res = response();
  await callRoute("POST /staff/notifications/read-all", staffRequest(7), res);

  assert.deepEqual(res.body, { ok: true });
  assert.ok(state.notifications.find((row) => row.id === 101)?.readAt);
  assert.equal(state.notifications.find((row) => row.id === 104)?.readAt, null);
  assert.ok(state.notifications.find((row) => row.id === 105)?.readAt);
  assert.equal(state.notifications.find((row) => row.id === 106)?.readAt, null);
  assert.equal(state.notifications.find((row) => row.id === 102)?.readAt, null);
  assert.equal(state.notifications.find((row) => row.id === 103)?.readAt, null);
});
