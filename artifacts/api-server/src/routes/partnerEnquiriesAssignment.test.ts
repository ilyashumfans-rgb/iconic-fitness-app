import assert from "node:assert/strict";
import test from "node:test";
import { build, type Plugin } from "esbuild";

type Handler = (req: any, res: any, next: () => Promise<void>) => unknown;
type Lead = Record<string, any> & { id: number };

const harnessKey = Symbol.for("partnerEnquiriesAssignmentRouteTest");
const routes = new Map<string, Handler[]>();
const tables = {
  enquiryCallTasksTable: { leadId: "tasks.leadId" },
  gymsTable: { id: "gyms.id", name: "gyms.name", ownerPartnerId: "gyms.ownerPartnerId" },
  leadsTable: {
    id: "leads.id",
    gymId: "leads.gymId",
    assignedAt: "leads.assignedAt",
    assignedTo: "leads.assignedTo",
    partnerEnquiry: "leads.partnerEnquiry",
  },
  partnersTable: { id: "partners.id", name: "partners.name" },
  partnerStaffTable: {
    id: "partnerStaff.id",
    name: "partnerStaff.name",
    partnerId: "partnerStaff.partnerId",
    isActive: "partnerStaff.isActive",
  },
};
const state: {
  leads: Lead[];
  createdValues: Record<string, any> | null;
  transferCall: { leadId: number; partnerId: number; gymIds: number[]; assignee: string } | null;
  assignmentEvents: Record<string, any>[];
} = { leads: [], createdValues: null, transferCall: null, assignmentEvents: [] };

function reset() {
  state.leads = [];
  state.createdValues = null;
  state.transferCall = null;
  state.assignmentEvents = [];
}

const db = {
  select() {
    let table: unknown;
    const query: any = {
      from(value: unknown) {
        table = value;
        return query;
      },
      where() {
        return query;
      },
      orderBy() {
        return query;
      },
      limit() {
        return query;
      },
      then(resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) {
        try {
          const rows =
            table === tables.gymsTable
              ? [{ id: 10, name: "North Branch" }]
              : table === tables.partnersTable
                ? [{ id: 12, name: "Partner Owner" }]
                : table === tables.leadsTable
                  ? state.leads
                  : [];
          resolve(rows);
        } catch (error) {
          reject(error);
        }
      },
    };
    return query;
  },
  insert(table: unknown) {
    return {
      values(values: Record<string, any>) {
        if (table === tables.leadsTable) state.createdValues = values;
        return {
          onConflictDoNothing() {
            return {
              async returning() {
                if (table === tables.leadsTable) {
                  state.leads.push({ ...values, id: 31 });
                  return [{ id: 31 }];
                }
                return [];
              },
            };
          },
        };
      },
    };
  },
  async transaction<T>(callback: (tx: any) => Promise<T>): Promise<T> {
    return callback(db);
  },
};

(globalThis as any)[harnessKey] = { routes, state, tables, db };

const mocks: Record<string, string> = {
  express: `
    const h = globalThis[Symbol.for("partnerEnquiriesAssignmentRouteTest")];
    export function Router() {
      const router = {};
      for (const method of ["get", "post", "put", "patch", "delete"]) {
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
    export const asc = () => ({}), desc = () => ({});
    export const eq = (field, value) => ({ op: "eq", field, value });
    export const inArray = (field, values) => ({ op: "inArray", field, values });
    export const or = (...conditions) => ({ op: "or", conditions });
    export const sql = (strings, ...values) => ({ op: "sql", strings: [...strings], values });
  `,
  "@workspace/db": `
    const h = globalThis[Symbol.for("partnerEnquiriesAssignmentRouteTest")];
    export const db = h.db;
    export const enquiryCallTasksTable = h.tables.enquiryCallTasksTable;
    export const gymsTable = h.tables.gymsTable;
    export const leadsTable = h.tables.leadsTable;
    export const partnersTable = h.tables.partnersTable;
    export const partnerStaffTable = h.tables.partnerStaffTable;
  `,
  "../lib/partnerAuth": `
    export const requirePartner = (_req, _res, next) => next();
    export const requirePartnerPerm = () => (_req, _res, next) => next();
  `,
  "../lib/partnerEnquiryInput": `
    export const partnerEnquiryInput = {
      safeParse(value) { return { success: true, data: value }; }
    };
  `,
  "../lib/leadAssignmentNotifications": `
    const h = globalThis[Symbol.for("partnerEnquiriesAssignmentRouteTest")];
    export async function insertLeadAssignmentEvent(_tx, event) {
      h.state.assignmentEvents.push(event);
    }
    export async function notifyPartnerLeadAssignedOnCreation() {}
    export async function transferPartnerLeadAssignment(leadId, partnerId, gymIds, assignee) {
      h.state.transferCall = { leadId, partnerId, gymIds, assignee };
      const row = {
        id: leadId,
        assignedTo: assignee === "owner" ? "Partner Owner" : "Partner Teammate",
        assignedAt: new Date("2026-11-18T12:00:00.000Z"),
        partnerEnquiry: { assignee },
      };
      return { kind: "updated", row };
    }
  `,
};

const plugin: Plugin = {
  name: "partner-enquiries-assignment-route-test",
  setup(builder) {
    builder.onResolve({ filter: /.*/ }, (args) =>
      Object.hasOwn(mocks, args.path)
        ? { path: args.path, namespace: "partner-enquiries-route-mock" }
        : undefined,
    );
    builder.onLoad(
      { filter: /.*/, namespace: "partner-enquiries-route-mock" },
      (args) => ({ contents: mocks[args.path], loader: "js" }),
    );
  },
};

const bundled = await build({
  entryPoints: [new URL("./partnerEnquiries.ts", import.meta.url).pathname],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [plugin],
});
await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

type Result = { status: number; body: any };
async function request(
  method: "POST" | "PUT",
  path: string,
  body: Record<string, any>,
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
  const req = {
    params,
    body,
    session: { partnerId: 12, partnerStaffId: null },
  };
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

const creationBody = (assignee: string | null) => ({
  requestId: "4e2b58fa-fb81-4f4a-9464-17b85475d871",
  duplicateConfirmed: true,
  gymId: 10,
  name: "Taylor Member",
  countryCode: "+91",
  phone: "9876543210",
  email: "",
  gender: "female",
  locality: "",
  enquiryDate: "2026-11-18",
  serviceName: "Membership",
  source: "Walk-in",
  enquiryType: "Walk-in",
  trialType: "none",
  assignee,
  followUpAt: null,
  callTag: null,
  message: "",
});

test("partner lead creation persists a timestamp only when an assignee is selected", async () => {
  reset();

  const assigned = await request("POST", "/partner/leads", creationBody("owner"));
  assert.equal(assigned.status, 201);
  assert.ok(state.createdValues?.assignedAt instanceof Date);
  assert.strictEqual(state.leads[0]?.assignedAt, state.createdValues?.assignedAt);
  assert.deepEqual(
    state.assignmentEvents.map(({ eventType, toAssigneeType, toAssigneeName }) => ({
      eventType,
      toAssigneeType,
      toAssigneeName,
    })),
    [{ eventType: "assigned", toAssigneeType: "partner", toAssigneeName: "Partner Owner" }],
  );

  reset();
  const unassigned = await request("POST", "/partner/leads", creationBody(null));
  assert.equal(unassigned.status, 201);
  assert.equal(state.createdValues?.assignedAt, null);
  assert.equal(state.leads[0]?.assignedAt, null);
});

test("partner transfer route delegates the selected assignee and returns its updated record", async () => {
  reset();

  const result = await request("PUT", "/partner/leads/31/assignee", { assignee: "owner" });

  assert.equal(result.status, 200);
  assert.deepEqual(state.transferCall, {
    leadId: 31,
    partnerId: 12,
    gymIds: [10],
    assignee: "owner",
  });
  assert.equal(result.body.assignedTo, "Partner Owner");
  assert.equal(result.body.partnerEnquiry.assignee, "owner");
});
