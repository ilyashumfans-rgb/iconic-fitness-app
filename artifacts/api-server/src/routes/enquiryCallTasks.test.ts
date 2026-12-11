import assert from "node:assert/strict";
import test from "node:test";
import { build, type Plugin } from "esbuild";

type Handler = (req: any, res: any, next: () => Promise<void>) => unknown;
type Task = {
  id: number;
  leadId: number;
  scheduledAt: Date;
  callType: string;
  status: string;
  assignedTo: string;
  outcome: string;
  notes: string;
  createdAt: Date;
  attemptedAt: Date | null;
  createdByRole?: string;
  createdById?: number;
  updatedAt: Date;
};
type Lead = {
  id: number;
  name: string;
  phone: string;
  status: string;
  assignedTo: string;
  assignedStaffId: number | null;
  gymId: number;
  gymName: string;
  source: string;
};

const harnessKey = Symbol.for("enquiryCallTasksRouteTest");
const routes = new Map<string, Handler[]>();
const tables = {
  enquiryCallTasksTable: {
    id: "tasks.id",
    leadId: "tasks.leadId",
    scheduledAt: "tasks.scheduledAt",
    callType: "tasks.callType",
    status: "tasks.status",
    assignedTo: "tasks.assignedTo",
    outcome: "tasks.outcome",
    notes: "tasks.notes",
    createdAt: "tasks.createdAt",
    attemptedAt: "tasks.attemptedAt",
    createdByRole: "tasks.createdByRole",
    createdById: "tasks.createdById",
    updatedAt: "tasks.updatedAt",
  },
  leadsTable: {
    id: "leads.id",
    name: "leads.name",
    phone: "leads.phone",
    email: "leads.email",
    status: "leads.status",
    assignedTo: "leads.assignedTo",
    assignedStaffId: "leads.assignedStaffId",
    gymId: "leads.gymId",
    gymName: "leads.gymName",
    source: "leads.source",
    message: "leads.message",
    partnerEnquiry: "leads.partnerEnquiry",
    createdAt: "leads.createdAt",
  },
  gymsTable: { id: "gyms.id", ownerPartnerId: "gyms.ownerPartnerId" },
  partnersTable: { id: "partners.id", name: "partners.name", status: "partners.status" },
  partnerStaffTable: {
    id: "partnerStaff.id",
    name: "partnerStaff.name",
    partnerId: "partnerStaff.partnerId",
    isActive: "partnerStaff.isActive",
    permissions: "partnerStaff.permissions",
  },
  staffTable: {
    id: "staff.id",
    name: "staff.name",
    isActive: "staff.isActive",
    gymId: "staff.gymId",
    staffCategory: "staff.staffCategory",
    permissions: "staff.permissions",
  },
};

const state: {
  tasks: Task[];
  leads: Lead[];
  gyms: Array<{ id: number; ownerPartnerId: number }>;
  partners: Array<{ id: number; name: string; status: string }>;
  partnerStaff: Array<{
    id: number;
    partnerId: number;
    name: string;
    isActive: boolean;
    permissions: string[];
  }>;
  staff: Array<{
    id: number;
    name: string;
    isActive: boolean;
    gymId: number | null;
    staffCategory: string | null;
    permissions: string[];
  }>;
  nextTaskId: number;
  concurrentStatus: string | null;
  concurrentTimestamp: Date | null;
} = {
  tasks: [],
  leads: [],
  gyms: [],
  partners: [],
  partnerStaff: [],
  staff: [],
  nextTaskId: 1,
  concurrentStatus: null,
  concurrentTimestamp: null,
};

function resetState() {
  const now = new Date("2026-11-24T12:00:00.000Z");
  state.tasks = [
    {
      id: 101,
      leadId: 1,
      scheduledAt: new Date(now.getTime() + 60_000),
      callType: "Follow up",
      status: "scheduled",
      assignedTo: "Sales One",
      outcome: "",
      notes: "",
      createdAt: now,
      updatedAt: now,
      attemptedAt: null,
    },
    {
      id: 202,
      leadId: 2,
      scheduledAt: new Date(now.getTime() + 120_000),
      callType: "Intro",
      status: "scheduled",
      assignedTo: "Sales Two",
      outcome: "",
      notes: "",
      createdAt: now,
      updatedAt: now,
      attemptedAt: null,
    },
    {
      id: 303,
      leadId: 3,
      scheduledAt: new Date(now.getTime() + 180_000),
      callType: "Check in",
      status: "scheduled",
      assignedTo: "Partner Team",
      outcome: "",
      notes: "",
      createdAt: now,
      updatedAt: now,
      attemptedAt: null,
    },
  ];
  state.leads = [
    {
      id: 1, name: "Branch Ten Lead", phone: "9000000001", status: "new",
      assignedTo: "Sales One", assignedStaffId: 5, gymId: 10, gymName: "Branch Ten", source: "web",
    },
    {
      id: 2, name: "Branch Twenty Lead", phone: "9000000002", status: "contacted",
      assignedTo: "Sales Two", assignedStaffId: 6, gymId: 20, gymName: "Branch Twenty", source: "web",
    },
    {
      id: 3, name: "Branch Eleven Lead", phone: "9000000003", status: "qualified",
      assignedTo: "Partner Team", assignedStaffId: null, gymId: 11, gymName: "Branch Eleven", source: "web",
    },
  ];
  state.gyms = [
    { id: 10, ownerPartnerId: 7 },
    { id: 11, ownerPartnerId: 7 },
    { id: 20, ownerPartnerId: 8 },
  ];
  state.partners = [
    { id: 7, name: "Partner Seven", status: "active" },
    { id: 8, name: "Partner Eight", status: "active" },
  ];
  state.partnerStaff = [
    { id: 70, partnerId: 7, name: "Partner Team", isActive: true, permissions: ["bookings"] },
    { id: 80, partnerId: 7, name: "Partner Team Without Bookings", isActive: true, permissions: [] },
  ];
  state.staff = [
    {
      id: 5, name: "Sales One", isActive: true, gymId: 10,
      staffCategory: "sales_experts", permissions: ["enquiry.manage", "enquiry_calls.manage"],
    },
    {
      id: 6, name: "Sales Two", isActive: true, gymId: 20,
      staffCategory: "sales_experts", permissions: ["enquiry.manage", "enquiry_calls.manage"],
    },
    {
      id: 7, name: "Sales Three", isActive: true, gymId: 10,
      staffCategory: "sales_experts", permissions: ["enquiry.manage", "enquiry_calls.manage"],
    },
  ];
  state.nextTaskId = 400;
  state.concurrentStatus = null;
  state.concurrentTimestamp = null;
}

const matches = (condition: any, row: Record<string, unknown>): boolean => {
  if (!condition) return true;
  if (condition.op === "and") return condition.conditions.every((item: any) => matches(item, row));
  if (condition.op === "eq") return row[condition.field] === condition.value;
  if (condition.op === "inArray") return condition.values.includes(row[condition.field]);
  throw new Error(`Unexpected query condition: ${condition.op}`);
};

function rowsFor(table: unknown): Array<Record<string, unknown>> {
  if (table === tables.enquiryCallTasksTable) return state.tasks as unknown as Array<Record<string, unknown>>;
  if (table === tables.leadsTable) return state.leads as unknown as Array<Record<string, unknown>>;
  if (table === tables.gymsTable) return state.gyms as unknown as Array<Record<string, unknown>>;
  if (table === tables.partnersTable) return state.partners as unknown as Array<Record<string, unknown>>;
  if (table === tables.partnerStaffTable) return state.partnerStaff as unknown as Array<Record<string, unknown>>;
  if (table === tables.staffTable) return state.staff as unknown as Array<Record<string, unknown>>;
  throw new Error("Unexpected selected table");
}

function tablePrefix(table: unknown): string {
  for (const [name, value] of Object.entries(tables)) {
    if (value === table) return name.replace("Table", "").replace("enquiryCallTasks", "tasks");
  }
  throw new Error("Unknown table");
}

const mockDb = {
  select(selection: Record<string, string>) {
    let source: unknown;
    let joinTable: unknown;
    let condition: any;
    let maximum = Infinity;
    const query = {
      from(table: unknown) { source = table; return query; },
      innerJoin(table: unknown) { joinTable = table; return query; },
      leftJoin(table: unknown) { joinTable = table; return query; },
      where(value: any) { condition = value; return query; },
      orderBy() { return query; },
      limit(count: number) { maximum = count; return query; },
      then(resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) {
        try {
          const baseRows = rowsFor(source);
          let combined = baseRows;
          if (joinTable) {
            const sourcePrefix = tablePrefix(source);
            const joinPrefix = tablePrefix(joinTable);
            combined = baseRows.flatMap((base) => {
              const related = rowsFor(joinTable).filter((candidate) =>
                source === tables.enquiryCallTasksTable
                  ? candidate.id === base.leadId
                  : candidate.id === base.gymId,
              );
              return related.map((candidate) => {
                const row: Record<string, unknown> = {};
                for (const [key, value] of Object.entries(base)) row[`${sourcePrefix}.${key}`] = value;
                for (const [key, value] of Object.entries(candidate)) row[`${joinPrefix}.${key}`] = value;
                return row;
              });
            });
          } else {
            const prefix = tablePrefix(source);
            combined = baseRows.map((base) => {
              const row: Record<string, unknown> = {};
              for (const [key, value] of Object.entries(base)) row[`${prefix}.${key}`] = value;
              return row;
            });
          }
          const result = combined
            .filter((row) => matches(condition, row))
            .slice(0, maximum)
            .map((row) => Object.fromEntries(
              Object.entries(selection).map(([key, field]) => [key, row[field]]),
            ));
          return Promise.resolve(result).then(resolve, reject);
        } catch (error) {
          return Promise.reject(error).then(resolve, reject);
        }
      },
    };
    return query;
  },
  insert(table: unknown) {
    assert.equal(table, tables.enquiryCallTasksTable);
    return {
      values(values: Partial<Task>) {
        return {
          async returning() {
            const inserted: Task = {
              id: state.nextTaskId++,
              leadId: values.leadId!,
              scheduledAt: values.scheduledAt!,
              callType: values.callType!,
              status: values.status ?? "scheduled",
              assignedTo: values.assignedTo!,
              outcome: values.outcome ?? "",
              notes: values.notes ?? "",
              createdAt: values.createdAt ?? new Date(),
              updatedAt: values.updatedAt ?? new Date(),
              attemptedAt: values.attemptedAt ?? null,
              createdByRole: values.createdByRole,
              createdById: values.createdById,
            };
            state.tasks.push(inserted);
            return [{ id: inserted.id }];
          },
        };
      },
    };
  },
  update(table: unknown) {
    assert.equal(table, tables.enquiryCallTasksTable);
    return {
      set(patch: Partial<Task>) {
        return {
          where(condition: any) {
            return {
              async returning(selection: Record<string, string>) {
                if (state.concurrentStatus) {
                  const target = state.tasks.find((task) => task.id === 101);
                  if (target) {
                    target.status = state.concurrentStatus;
                    target.updatedAt = state.concurrentTimestamp ?? new Date();
                    if (state.concurrentStatus === "scheduled" && state.concurrentTimestamp) {
                      target.scheduledAt = state.concurrentTimestamp;
                    }
                  }
                  state.concurrentStatus = null;
                  state.concurrentTimestamp = null;
                }
                const updated = state.tasks.filter((task) =>
                  matches(condition, {
                    "tasks.id": task.id,
                    "tasks.status": task.status,
                    "tasks.updatedAt": task.updatedAt,
                    "tasks.scheduledAt": task.scheduledAt,
                    "tasks.callType": task.callType,
                    "tasks.assignedTo": task.assignedTo,
                    "tasks.outcome": task.outcome,
                    "tasks.notes": task.notes,
                  }),
                );
                for (const task of updated) Object.assign(task, patch);
                return updated.map((task) => Object.fromEntries(
                  Object.entries(selection).map(([key, field]) => [key, (task as any)[field.split(".")[1]]]),
                ));
              },
            };
          },
        };
      },
    };
  },
};

(globalThis as any)[harnessKey] = { routes, state, tables, db: mockDb };

const mocks: Record<string, string> = {
  express: `
    const h = globalThis[Symbol.for("enquiryCallTasksRouteTest")];
    export function Router() {
      const router = {};
      for (const method of ["get", "post", "patch"]) {
        router[method] = (path, ...handlers) => {
          h.routes.set(method.toUpperCase() + " " + path, handlers);
          return router;
        };
      }
      return router;
    }
  `,
  "drizzle-orm": `
    export const eq = (field, value) => ({ op: "eq", field, value });
    export const and = (...conditions) => ({ op: "and", conditions: conditions.filter(Boolean) });
    export const inArray = (field, values) => ({ op: "inArray", field, values });
    export const asc = () => ({}), desc = () => ({});
    export const sql = Object.assign((strings, ...values) => ({ strings, values }), { join: () => ({}) });
  `,
  "@workspace/db": `
    const h = globalThis[Symbol.for("enquiryCallTasksRouteTest")];
    export const db = h.db;
    export const enquiryCallTasksTable = h.tables.enquiryCallTasksTable;
    export const leadsTable = h.tables.leadsTable;
    export const gymsTable = h.tables.gymsTable;
    export const partnersTable = h.tables.partnersTable;
    export const partnerStaffTable = h.tables.partnerStaffTable;
    export const staffTable = h.tables.staffTable;
  `,
  "@workspace/api-zod": `
    const passthrough = { parse: value => value };
    const body = { safeParse(value) {
      if (!value || typeof value !== "object") return { success: false, error: { message: "Invalid body" } };
      const parsed = { ...value };
      if (Object.hasOwn(parsed, "scheduledAt")) parsed.scheduledAt = new Date(parsed.scheduledAt);
      return { success: true, data: parsed };
    } };
    export const CreateEnquiryCallTaskBody = body;
    export const UpdateEnquiryCallTaskBody = body;
    export const GetEnquiryCallTasksResponse = passthrough;
    export const UpdateEnquiryCallTaskResponse = passthrough;
  `,
  "../lib/adminAuth": `
    export function requireAdmin(req, res, next) {
      if (!req.session?.adminId) { res.status(401).json({ error: "Unauthorized" }); return; }
      return next();
    }
  `,
  "../lib/staffAuth": `
    const h = globalThis[Symbol.for("enquiryCallTasksRouteTest")];
    export const hasStaffPermission = (permissions, permission) => permissions.includes(permission);
    export async function loadStaffOrUnauthorized(req, res) {
      const staff = h.state.staff.find(row => row.id === req.session?.staffId);
      if (!staff) { res.status(401).json({ error: "Unauthorized" }); return null; }
      return staff;
    }
    export async function requireStaff(req, res, next) {
      const staff = await loadStaffOrUnauthorized(req, res);
      if (staff) return next();
    }
  `,
  "../lib/partnerAuth": `
    export async function requirePartner(req, res, next) {
      if (!req.session?.partnerId) { res.status(401).json({ error: "Unauthorized" }); return; }
      return next();
    }
    export function requirePartnerPerm(permission) {
      return (req, res, next) => {
        if (req.session?.partnerStaffId &&
            !(req.session.partnerStaffPermissions || []).includes(permission)) {
          res.status(403).json({ error: "You do not have access to this section." });
          return;
        }
        return next();
      };
    }
  `,
};

const plugin: Plugin = {
  name: "enquiry-call-tasks-route-test",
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
  entryPoints: [new URL("./enquiryCallTasks.ts", import.meta.url).pathname],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [plugin],
});
await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

type Result = { status: number; body: any };
async function request(
  method: "GET" | "POST" | "PATCH",
  path: string,
  session: Record<string, unknown>,
  body?: unknown,
): Promise<Result> {
  const requestedSegments = path.split("/").filter(Boolean);
  const matchingRoute = [...routes.entries()].find(([key]) => {
    const [routeMethod, routePath] = key.split(" ");
    if (routeMethod !== method) return false;
    const routeSegments = routePath.split("/").filter(Boolean);
    return routeSegments.length === requestedSegments.length &&
      routeSegments.every((segment, index) =>
        segment.startsWith(":") || segment === requestedSegments[index],
      );
  });
  const handlers = matchingRoute?.[1];
  assert.ok(handlers, `Missing route: ${method} ${path}`);
  const result: Result = { status: 200, body: undefined };
  const routeSegments = matchingRoute![0].split(" ")[1].split("/").filter(Boolean);
  const params = Object.fromEntries(routeSegments.flatMap((segment, index) =>
    segment.startsWith(":") ? [[segment.slice(1), requestedSegments[index]]] : [],
  ));
  const req: any = {
    params,
    session,
    body,
  };
  const res = {
    status(code: number) { result.status = code; return this; },
    json(value: unknown) { result.body = value; return this; },
  };
  const run = async (index: number): Promise<void> => {
    if (index >= handlers.length) return;
    let continued = false;
    let continuation: Promise<void> | undefined;
    await handlers[index](req, res, async () => {
      continued = true;
      continuation = run(index + 1);
      await continuation;
    });
    if (continued && continuation) await continuation;
    // Middleware that does not call next() has completed the response.
    if (index === handlers.length - 1 && !continued) return;
  };
  await run(0);
  return result;
}

const admin = { adminId: 1, adminName: "Admin" };
const sales = { staffId: 5 };
const partnerOwner = { partnerId: 7 };
const partnerTeam = { partnerId: 7, partnerStaffId: 70, partnerStaffPermissions: ["bookings"] };
const partnerTeamWithoutBookings = {
  partnerId: 7,
  partnerStaffId: 80,
  partnerStaffPermissions: [],
};

function taskIds(response: Result): number[] {
  return response.body.rows.map((row: { id: number }) => row.id);
}

test("Admin can read and manage enquiry calls across branches", async () => {
  resetState();
  const listing = await request("GET", "/enquiry-call-tasks/admin", admin);
  assert.equal(listing.status, 200);
  assert.deepEqual(taskIds(listing), [101, 202, 303]);

  const created = await request("POST", "/enquiry-call-tasks/admin", admin, {
    leadId: 2,
    scheduledAt: "2026-11-25T12:00:00.000Z",
    callType: "Admin follow-up",
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.gymId, 20);

  const changed = await request("PATCH", "/enquiry-call-tasks/admin/202", admin, {
    action: "attempt",
    outcome: "connected",
  });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.status, "attempted");
});

test("Sales staff cannot read or change calls linked to another branch", async () => {
  resetState();
  const listing = await request("GET", "/enquiry-call-tasks/staff", sales);
  assert.equal(listing.status, 200);
  assert.deepEqual(taskIds(listing), [101]);

  const foreignCreate = await request("POST", "/enquiry-call-tasks/staff", sales, {
    leadId: 2,
    scheduledAt: "2026-11-25T12:00:00.000Z",
    callType: "Foreign follow-up",
  });
  assert.equal(foreignCreate.status, 404);

  for (const body of [
    { action: "attempt", outcome: "no_answer" },
    { action: "reschedule", scheduledAt: "2026-11-26T12:00:00.000Z" },
    { action: "cancel" },
  ]) {
    const response = await request("PATCH", "/enquiry-call-tasks/staff/202", sales, body);
    assert.equal(response.status, 404);
    assert.equal(state.tasks.find((task) => task.id === 202)?.status, "scheduled");
  }
});

test("a second staff member cannot schedule a call for another employee's assigned lead", async () => {
  resetState();
  const response = await request("POST", "/enquiry-call-tasks/staff", { staffId: 7 }, {
    leadId: 1,
    scheduledAt: "2026-11-25T12:00:00.000Z",
    callType: "Duplicate owner follow-up",
  });
  assert.equal(response.status, 409);
  assert.match(response.body.error, /already assigned to another staff member/i);
  assert.equal(state.tasks.some((task) => task.leadId === 1 && task.createdById === 7), false);
});

test("partner owners can access their owned branches but not another partner's tasks", async () => {
  resetState();
  const listing = await request("GET", "/enquiry-call-tasks/partner", partnerOwner);
  assert.equal(listing.status, 200);
  assert.deepEqual(taskIds(listing), [101, 303]);

  for (const body of [
    { action: "attempt", outcome: "no_answer" },
    { action: "reschedule", scheduledAt: "2026-11-26T12:00:00.000Z" },
    { action: "cancel" },
  ]) {
    const foreignChange = await request(
      "PATCH",
      "/enquiry-call-tasks/partner/202",
      partnerOwner,
      body,
    );
    assert.equal(foreignChange.status, 404);
    assert.equal(state.tasks.find((task) => task.id === 202)?.status, "scheduled");
  }
  const foreignCreate = await request("POST", "/enquiry-call-tasks/partner", partnerOwner, {
    leadId: 2,
    scheduledAt: "2026-11-25T12:00:00.000Z",
    callType: "Foreign follow-up",
  });
  assert.equal(foreignCreate.status, 404);

  const ownBranchCreate = await request("POST", "/enquiry-call-tasks/partner", partnerOwner, {
    leadId: 3,
    scheduledAt: "2026-11-25T12:00:00.000Z",
    callType: "Appointment",
    assignedTo: "Partner Team",
  });
  assert.equal(ownBranchCreate.status, 400);
  assert.match(ownBranchCreate.body.error, /appointment details/i);

  const appointment = await request("POST", "/enquiry-call-tasks/partner", partnerOwner, {
    leadId: 3,
    scheduledAt: "2026-11-25T12:00:00.000Z",
    callType: "Appointment",
    assignedTo: "Partner Team",
    notes: "Gym tour and membership options",
  });
  const nextFollowUp = await request("POST", "/enquiry-call-tasks/partner", partnerOwner, {
    leadId: 3,
    scheduledAt: "2026-11-26T12:00:00.000Z",
    callType: "Follow-up Call",
    assignedTo: "Partner Team",
    notes: "Call after the visit",
  });
  assert.equal(appointment.status, 201);
  assert.equal(appointment.body.gymId, 11);
  assert.equal(appointment.body.notes, "Gym tour and membership options");
  const emptyAppointmentReschedule = await request(
    "PATCH",
    `/enquiry-call-tasks/partner/${appointment.body.id}`,
    partnerOwner,
    {
      action: "reschedule",
      scheduledAt: "2026-11-27T12:00:00.000Z",
      notes: "",
    },
  );
  assert.equal(emptyAppointmentReschedule.status, 400);
  assert.match(emptyAppointmentReschedule.body.error, /appointment details/i);
  assert.equal(nextFollowUp.status, 201);
  assert.equal(nextFollowUp.body.notes, "Call after the visit");
  const ownRows = await request("GET", "/enquiry-call-tasks/partner", partnerOwner);
  const createdIds = new Set([appointment.body.id, nextFollowUp.body.id]);
  const leadFollowUps = ownRows.body.rows.filter((row: { id: number }) => createdIds.has(row.id));
  assert.deepEqual(leadFollowUps.map((row: { notes: string }) => row.notes), [
    "Gym tour and membership options",
    "Call after the visit",
  ]);
});

test("partner assignment choices exclude stale task labels and keep owner/team names valid", async () => {
  resetState();
  state.tasks[0]!.assignedTo = "Electronic City";
  const listing = await request("GET", "/enquiry-call-tasks/partner", partnerOwner);
  assert.equal(listing.status, 200);
  assert.equal(listing.body.assignees.includes("Electronic City"), false);
  assert.ok(listing.body.assignees.includes("Partner Seven"));

  const staleChoice = await request("POST", "/enquiry-call-tasks/partner", partnerOwner, {
    leadId: 3,
    scheduledAt: "2026-11-25T12:00:00.000Z",
    callType: "Follow-up",
    assignedTo: "Electronic City",
  });
  assert.equal(staleChoice.status, 400);

  const validChoice = await request("POST", "/enquiry-call-tasks/partner", partnerOwner, {
    leadId: 3,
    scheduledAt: "2026-11-25T12:00:00.000Z",
    callType: "Follow-up",
    assignedTo: "partner seven",
  });
  assert.equal(validChoice.status, 201);
  assert.equal(validChoice.body.assignedTo, "Partner Seven");
});

test("partner team members are branch-scoped and require bookings permission", async () => {
  resetState();
  const listing = await request("GET", "/enquiry-call-tasks/partner", partnerTeam);
  assert.equal(listing.status, 200);
  assert.deepEqual(taskIds(listing), [101, 303]);

  for (const body of [
    { action: "attempt", outcome: "connected" },
    { action: "reschedule", scheduledAt: "2026-11-26T12:00:00.000Z" },
    { action: "cancel" },
  ]) {
    const foreignChange = await request(
      "PATCH",
      "/enquiry-call-tasks/partner/202",
      partnerTeam,
      body,
    );
    assert.equal(foreignChange.status, 404);
    assert.equal(state.tasks.find((task) => task.id === 202)?.status, "scheduled");
  }
  const foreignCreate = await request("POST", "/enquiry-call-tasks/partner", partnerTeam, {
    leadId: 2,
    scheduledAt: "2026-11-25T12:00:00.000Z",
    callType: "Foreign follow-up",
  });
  assert.equal(foreignCreate.status, 404);

  const ownBranchCreate = await request("POST", "/enquiry-call-tasks/partner", partnerTeam, {
    leadId: 3,
    scheduledAt: "2026-11-25T12:00:00.000Z",
    callType: "Partner team follow-up",
  });
  assert.equal(ownBranchCreate.status, 201);

  for (const [method, path, body] of [
    ["GET", "/enquiry-call-tasks/partner", undefined],
    ["POST", "/enquiry-call-tasks/partner", {
      leadId: 1, scheduledAt: "2026-11-25T12:00:00.000Z", callType: "Follow up",
    }],
    ["PATCH", "/enquiry-call-tasks/partner/101", { action: "cancel" }],
  ] as const) {
    const denied = await request(method, path, partnerTeamWithoutBookings, body);
    assert.equal(denied.status, 403);
    assert.equal(state.tasks.find((task) => task.id === 101)?.status, "scheduled");
  }
});

test("attempting a call saves its result and notes", async () => {
  resetState();
  const response = await request("PATCH", "/enquiry-call-tasks/admin/101", admin, {
    action: "attempt",
    outcome: "no_answer",
    notes: "cfbcv",
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.status, "attempted");
  assert.equal(response.body.outcome, "no_answer");
  assert.equal(response.body.notes, "cfbcv");
});

test("attempt, reschedule, and cancel reject a call changed by a concurrent request", async () => {
  for (const [index, body] of ([
    [{ action: "attempt", outcome: "connected" }, "attempted"],
    [{ action: "reschedule", scheduledAt: "2026-11-26T12:00:00.000Z" }, "scheduled"],
    [{ action: "cancel" }, "cancelled"],
  ] as const).entries()) {
    resetState();
    state.concurrentStatus = body[1];
    state.concurrentTimestamp = new Date("2026-11-24T12:05:00.000Z");
    const response = await request("PATCH", "/enquiry-call-tasks/admin/101", admin, body[0]);
    assert.equal(response.status, 400, `action ${index} should observe the competing change`);
    assert.deepEqual(response.body, {
      error: "This call was already changed. Refresh the taskboard and try again.",
    });
    assert.equal(state.tasks.find((task) => task.id === 101)?.status, body[1]);
  }
});

test("Call-tasks-only staff can pick open enquiries from their own branch", async () => {
  resetState();
  state.staff.push({
    id: 9, name: "Calls Only", isActive: true, gymId: 10,
    staffCategory: "sales_experts", permissions: ["enquiry_calls.manage"],
  });
  const options = await request("GET", "/enquiry-call-tasks/staff/lead-options", { staffId: 9 });
  assert.equal(options.status, 200);
  assert.ok(options.body.length > 0);
  assert.ok(options.body.every((lead: { gymName: string }) => lead.gymName === "Branch Ten"));

  state.staff.push({
    id: 11, name: "No Calls", isActive: true, gymId: 10,
    staffCategory: "sales_experts", permissions: ["enquiry.manage"],
  });
  const denied = await request("GET", "/enquiry-call-tasks/staff/lead-options", { staffId: 11 });
  assert.equal(denied.status, 403);
});
