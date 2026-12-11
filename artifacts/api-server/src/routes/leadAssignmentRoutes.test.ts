import assert from "node:assert/strict";
import test from "node:test";
import { build, type Plugin } from "esbuild";

type Handler = (req: any, res: any, next: () => Promise<void>) => unknown;
type Lead = {
  id: number;
  assignedTo: string;
  assignedStaffId: number | null;
  assignedAt: Date | null;
  status: string;
  notes: string;
};

const harnessKey = Symbol.for("leadAssignmentRoutesRouteTest");
const routes = new Map<string, Handler[]>();
const leadsTable = {
  id: "leads.id",
  assignedTo: "leads.assignedTo",
  assignedStaffId: "leads.assignedStaffId",
  assignedAt: "leads.assignedAt",
  partnerEnquiry: "leads.partnerEnquiry",
  status: "leads.status",
  notes: "leads.notes",
  updatedAt: "leads.updatedAt",
};
const leadAssignmentEventsTable = {};
const staffTable = {
  id: "staff.id",
  name: "staff.name",
  email: "staff.email",
  isActive: "staff.isActive",
};
const state: {
  lead: Lead;
  staff: { id: number; name: string; email: string }[];
  timestampSequence: number;
} = {
  lead: {
    id: 31,
    assignedTo: "",
    assignedStaffId: null,
    assignedAt: null,
    status: "new",
    notes: "",
  },
  staff: [
    { id: 4, name: "Central Rep", email: "central@example.test" },
    { id: 5, name: "New Rep", email: "new@example.test" },
  ],
  timestampSequence: 0,
};

function reset() {
  state.lead = {
    id: 31,
    assignedTo: "",
    assignedStaffId: null,
    assignedAt: null,
    status: "new",
    notes: "",
  };
  state.timestampSequence = 0;
}

const db = {
  select() {
    let table: unknown;
    const query: any = {
      from(value: unknown) { table = value; return query; },
      where() { return query; },
      then(resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) {
        try {
          resolve(table === staffTable ? state.staff : []);
        } catch (error) {
          reject(error);
        }
      },
    };
    return query;
  },
};

(globalThis as any)[harnessKey] = {
  routes,
  state,
  db,
  leadsTable,
  staffTable,
  leadAssignmentEventsTable,
};

const mocks: Record<string, string> = {
  express: `
    const h = globalThis[Symbol.for("leadAssignmentRoutesRouteTest")];
    export function Router() {
      const router = {};
      for (const method of ["get", "post", "patch", "delete"]) {
        router[method] = (path, ...handlers) => {
          h.routes.set(method.toUpperCase() + " " + path, handlers);
          return router;
        };
      }
      return router;
    }
  `,
  "drizzle-orm": `
    export const and = (...conditions) => ({ op: "and", conditions });
    export const asc = () => ({});
    export const desc = () => ({});
    export const eq = (field, value) => ({ op: "eq", field, value });
    export const inArray = (field, values) => ({ op: "inArray", field, values });
    export const isNull = field => ({ op: "isNull", field });
    export const or = (...conditions) => ({ op: "or", conditions });
    export const sql = (strings, ...values) => ({ op: "sql", strings: [...strings], values });
  `,
  "@workspace/db": `
    const h = globalThis[Symbol.for("leadAssignmentRoutesRouteTest")];
    export const db = h.db;
    export const leadsTable = h.leadsTable;
    export const leadAssignmentEventsTable = h.leadAssignmentEventsTable;
    export const staffTable = h.staffTable;
    export const adminsTable = {};
    export const gymsTable = {};
    export const notificationsTable = {};
    export const partnersTable = {};
    export const partnerDocumentsTable = {};
    export const amenitiesTable = {};
    export const blogPostsTable = {};
  `,
  "@workspace/api-zod": `
    export const ListStaffLeadAssigneesResponse = { parse: value => value };
  `,
  "@clerk/express": `
    export const getAuth = () => ({});
    export const clerkClient = {};
  `,
  "../lib/adminAuth": `
    export const requireAdmin = (_req, _res, next) => next();
    export const hashPassword = async value => value;
    export const verifyPassword = async () => true;
  `,
  "../lib/resolveGymSchedule": `export const resolveGymSchedule = async () => [];`,
  "../lib/trainerEnquiryLeads": `export const TRAINER_ENQUIRY_SOURCE = "trainer";`,
  "../lib/aiAutomations": `export const maybeRunAutomations = async () => {};`,
  "../lib/messaging": `
    export const sendLeadWelcome = async () => {};
    export const runNudgeSweep = async () => {};
  `,
  "../lib/memberAvatars": `
    export const avatarsByPhone = async () => new Map();
    export const pickAvatar = () => null;
  `,
  "../lib/leadAssignmentIdentity": `
    export const attachResolvedLeadAssignees = rows => rows;
    export const leadAssignmentScope = () => ({});
  `,
  "../lib/leadAssignmentNotifications": `
    const h = globalThis[Symbol.for("leadAssignmentRoutesRouteTest")];
    export class LeadAssignmentError extends Error {}
    export async function insertLeadAssignmentEvent() {}
    export async function notifyLeadAssignedOnCreation() {}
    export async function updateLeadAndNotifyAssignment(id, patch, _scope, _onError, actor) {
      const lead = h.state.lead;
      if (lead.id !== id) return null;
      const assignedStaffId = patch.assignedStaffId;
      if (actor?.type === "staff" &&
          (lead.assignedStaffId !== null && lead.assignedStaffId !== actor.id ||
           assignedStaffId !== undefined && assignedStaffId !== actor.id)) {
        throw new LeadAssignmentError("This lead is already assigned. Ask an administrator to change its owner.");
      }
      const requestedName = typeof assignedStaffId === "number"
        ? h.state.staff.find(person => person.id === assignedStaffId)?.name
        : patch.assignedTo;
      if (typeof requestedName === "string" && requestedName !== lead.assignedTo) {
        lead.assignedTo = requestedName;
        lead.assignedStaffId = typeof assignedStaffId === "number" ? assignedStaffId : null;
        lead.assignedAt = new Date(Date.UTC(2026, 10, 18, 12, 0, h.state.timestampSequence++));
      }
      Object.assign(lead, patch, {
        assignedTo: lead.assignedTo,
        assignedStaffId: lead.assignedStaffId,
        assignedAt: lead.assignedAt,
      });
      return { ...lead };
    }
  `,
  "../lib/privilegedSsoPasswordGate": `export const checkPrivilegedSsoPasswordGate = async () => true;`,
  "../lib/pushNotifications": `export const removePushToken = async () => {};`,
  "../lib/staffAuth": `
    export const STAFF_PERMISSIONS = {};
    export const loadStaffOrUnauthorized = async () => null;
    export const requireStaff = (_req, _res, next) => next();
    export const requireStaffPermission = () => (_req, _res, next) => next();
  `,
};

const plugin: Plugin = {
  name: "lead-assignment-routes-test",
  setup(builder) {
    builder.onResolve({ filter: /.*/ }, (args) =>
      Object.hasOwn(mocks, args.path)
        ? { path: args.path, namespace: "lead-assignment-route-mock" }
        : undefined,
    );
    builder.onLoad(
      { filter: /.*/, namespace: "lead-assignment-route-mock" },
      (args) => ({ contents: mocks[args.path], loader: "js" }),
    );
  },
};

for (const entry of ["./leads.ts", "./staff.ts"]) {
  const bundled = await build({
    entryPoints: [new URL(entry, import.meta.url).pathname],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
    plugins: [plugin],
  });
  await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0]!.text).toString("base64")}`);
}

type Result = { status: number; body: any };
async function request(
  method: "PATCH",
  path: string,
  session: Record<string, unknown>,
  body: unknown,
): Promise<Result> {
  const requestedSegments = path.split("/").filter(Boolean);
  const match = [...routes.entries()].find(([key]) => {
    const [routeMethod, routePath] = key.split(" ");
    const segments = routePath.split("/").filter(Boolean);
    return routeMethod === method &&
      segments.length === requestedSegments.length &&
      segments.every((segment, index) =>
        segment.startsWith(":") || segment === requestedSegments[index],
      );
  });
  assert.ok(match, `Missing route: ${method} ${path}`);
  const [routeKey, handlers] = match;
  const routeSegments = routeKey.split(" ")[1]!.split("/").filter(Boolean);
  const params = Object.fromEntries(routeSegments.flatMap((segment, index) =>
    segment.startsWith(":") ? [[segment.slice(1), requestedSegments[index]]] : [],
  ));
  const result: Result = { status: 200, body: undefined };
  const req = { params, body, session };
  const res = {
    status(code: number) { result.status = code; return this; },
    json(value: unknown) { result.body = value; return this; },
  };
  const run = async (index: number): Promise<void> => {
    if (index >= handlers.length) return;
    let continued = false;
    let continuation: Promise<void> | undefined;
    await handlers[index]!(req, res, async () => {
      continued = true;
      continuation = run(index + 1);
      await continuation;
    });
    if (continued && continuation) await continuation;
  };
  await run(0);
  return result;
}

test("admin lead assignment route persists first assignment and reassignment timestamps", async () => {
  reset();

  const first = await request("PATCH", "/admin/leads/31", { adminId: 1 }, { assignedStaffId: 4 });
  const firstAssignedAt = first.body.assignedAt;
  const reassigned = await request("PATCH", "/admin/leads/31", { adminId: 1 }, { assignedStaffId: 5 });

  assert.equal(first.status, 200);
  assert.equal(reassigned.status, 200);
  assert.ok(firstAssignedAt instanceof Date);
  assert.ok(reassigned.body.assignedAt instanceof Date);
  assert.notStrictEqual(reassigned.body.assignedAt, firstAssignedAt);
  assert.equal(reassigned.body.assignedStaffId, 5);
});

test("staff can keep its assigned lead but cannot transfer it to another employee", async () => {
  reset();

  const first = await request("PATCH", "/staff/leads/31", { staffId: 4 }, { assignedStaffId: 4 });
  const firstAssignedAt = first.body.assignedAt;
  const reassigned = await request("PATCH", "/staff/leads/31", { staffId: 4 }, { assignedStaffId: 5 });

  assert.equal(first.status, 200);
  assert.equal(reassigned.status, 400);
  assert.ok(firstAssignedAt instanceof Date);
  assert.match(reassigned.body.error, /already assigned/i);
  assert.equal(state.lead.assignedAt, firstAssignedAt);
  assert.equal(state.lead.assignedStaffId, 4);
});
