import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import {
  CreateStaffEnquiryBody, FindStaffEnquiryDuplicatesBody, GetStaffEnquiryOptionsResponse,
  CreateStaffEnquiryResponse, FindStaffEnquiryDuplicatesResponse,
} from "@workspace/api-zod";

type Row = Record<string, any>;
const key = Symbol.for("staffEnquiryRoutesTest");
const routes = new Map<string, (req: any, res: any) => Promise<void>>();
const names = ["leads", "staff", "gyms", "enquiryCallTasks", "leadAssignmentEvents"];
const tables = Object.fromEntries(names.map((name) => [`${name}Table`, new Proxy({ name }, {
  get(target, prop) { return prop === "_table" ? target.name : `${target.name}.${String(prop)}`; },
})]));
let owner: Row | null;
let records: Record<string, Row[]>;
let locks: number;
let notifications: unknown[];
let failTasks: boolean;

function reset() {
  owner = { id: 11, name: "Test Employee", gymId: 7, gymName: "Test Branch", permissions: ["enquiry.manage"] };
  records = {
    staff: [
      { id: 11, name: "Test Employee", gymId: 7, isActive: true, archivedAt: null },
      { id: 12, name: "Branch Colleague", gymId: 7, isActive: true, archivedAt: null },
      { id: 21, name: "Other Branch", gymId: 8, isActive: true, archivedAt: null },
      { id: 22, name: "Archived", gymId: 7, isActive: true, archivedAt: new Date() },
    ],
    gyms: [{ id: 7, city: "Test City" }], leads: [], enquiryCallTasks: [], leadAssignmentEvents: [],
  };
  locks = 0; notifications = []; failTasks = false;
}
function field(row: Row, column: string) { return row[column.split(".")[1]]; }
function matches(row: Row, expr: any): boolean {
  if (!expr) return true;
  if (expr.op === "and") return expr.args.every((x: any) => matches(row, x));
  if (expr.op === "or") return expr.args.some((x: any) => matches(row, x));
  if (expr.op === "eq") return field(row, expr.args[0]) === expr.args[1];
  if (expr.op === "null") return field(row, expr.args[0]) == null;
  const [column, ...values] = expr.args;
  if (expr.text.includes("requestId")) return row.partnerEnquiry?.requestId === values[0];
  if (expr.text.includes("regexp_replace")) return values.includes(String(field(row, column)).replace(/\D/g, ""));
  if (expr.text.includes("lower(trim(")) return String(field(row, column)).trim().toLowerCase() === values[0];
  throw new Error(`Unexpected SQL: ${expr.text}`);
}
const db = {
  select(projection?: Row) {
    let table: any, condition: any;
    const query: any = {
      from(t: any) { table = t; return query; },
      where(c: any) { condition = c; return query; },
      orderBy() { return query; }, limit() { return query; },
      then(resolve: any, reject: any) {
        try {
          resolve(records[table._table].filter((row) => matches(row, condition)).map((row) =>
            projection ? Object.fromEntries(Object.entries(projection).map(([k, v]) => [k, field(row, v)])) : row));
        } catch (error) { reject(error); }
      },
    };
    return query;
  },
  insert(table: any) {
    return { values(values: Row) {
      if (table._table === "enquiryCallTasks" && failTasks) throw new Error("task write failed");
      const row = { id: records[table._table].length + 100, createdAt: new Date(), ...values };
      records[table._table].push(row);
      return { returning: async () => [{ id: row.id }] };
    } };
  },
  async execute() { locks++; },
  async transaction(fn: (tx: any) => Promise<unknown>) {
    const snapshot = structuredClone(records);
    try { return await fn(db); } catch (error) { records = snapshot; throw error; }
  },
};
(globalThis as any)[key] = {
  routes, tables, db,
  schemas: { CreateStaffEnquiryBody, FindStaffEnquiryDuplicatesBody, GetStaffEnquiryOptionsResponse,
    CreateStaffEnquiryResponse, FindStaffEnquiryDuplicatesResponse },
  load: (res: any) => {
    if (!owner) { res.status(401).json({ error: "Unauthorized" }); return null; }
    return owner;
  },
  event: async (tx: any, event: Row) => { await tx.insert(tables.leadAssignmentEventsTable).values(event); },
  notify: async (...args: unknown[]) => { notifications.push(args); },
};
const h = 'globalThis[Symbol.for("staffEnquiryRoutesTest")]';
const mocks: Record<string, string> = {
  express: `export const Router = () => ({
    get: (path, handler) => ${h}.routes.set("GET " + path, handler),
    post: (path, handler) => ${h}.routes.set("POST " + path, handler),
  });`,
  "drizzle-orm": `
    export const and = (...args) => ({op:"and",args}), or = (...args) => ({op:"or",args});
    export const eq = (...args) => ({op:"eq",args}), isNull = (...args) => ({op:"null",args});
    export const asc = () => null, desc = () => null;
    export const sql = (parts,...args) => ({op:"sql",text:parts.join(""),args});`,
  "@workspace/db": `export const db = ${h}.db;
    ${Object.keys(tables).map((name) => `export const ${name} = ${h}.tables.${name};`).join("\n")}`,
  "@workspace/api-zod": Object.keys((globalThis as any)[key].schemas)
    .map((name) => `export const ${name} = ${h}.schemas.${name};`).join("\n"),
  "../lib/staffAuth": `export const loadStaffOrUnauthorized = async (_req,res) => ${h}.load(res);
    export const hasStaffPermission = (permissions,p) => permissions.includes(p) || permissions.includes("lead.manage");`,
  "../lib/leadAssignmentNotifications": `export const insertLeadAssignmentEvent = ${h}.event;
    export const insertAssignmentNotification = ${h}.notify;`,
};
const built = await build({
  entryPoints: [new URL("./staffEnquiries.ts", import.meta.url).pathname],
  bundle: true, write: false, platform: "node", format: "esm",
  plugins: [{ name: "staff-enquiry-test", setup(builder) {
    builder.onResolve({ filter: /.*/ }, (args) => mocks[args.path] ? { path: args.path, namespace: "test-mock" } : undefined);
    builder.onLoad({ filter: /.*/, namespace: "test-mock" }, (args) => ({ contents: mocks[args.path], loader: "js" }));
  } }],
});
await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`);

const draft = () => ({
  requestId: "72c495d0-50f0-4cf7-9c19-efc568e32ac3", gymId: 7,
  name: "Sample Enquiry", countryCode: "+91", phone: "9000000000", email: "",
  gender: "female", locality: "Test Locality", enquiryDate: "2026-12-05",
  serviceName: "Membership", source: "Walk-in", enquiryType: "Walk-in", trialType: "none",
  assignee: null, followUpAt: null, callTag: "warm", message: "Test enquiry",
});
async function request(method: string, path: string, body?: Row) {
  let status = 200, result: any;
  const handler = routes.get(`${method} ${path}`);
  assert.ok(handler, path);
  const res: any = { status(value: number) { status = value; return res; }, json(value: any) { result = value; } };
  await handler({ body, log: { warn() {} } }, res);
  return { status, body: result };
}
test("enquiry options require a signed-in employee, enquiry access and a branch", async () => {
  reset(); owner = null;
  assert.equal((await request("GET", "/staff/leads/options")).status, 401);
  reset(); owner!.permissions = [];
  assert.equal((await request("GET", "/staff/leads/options")).status, 403);
  reset(); owner!.gymId = null;
  assert.equal((await request("GET", "/staff/leads/options")).status, 403);
});
test("options expose only the signed-in employee and assigned branch", async () => {
  reset();
  const result = await request("GET", "/staff/leads/options");
  assert.deepEqual(result.body.branches, [{ id: 7, name: "Test Branch" }]);
  assert.deepEqual(result.body.staff, [{ value: "staff:11", name: "Test Employee" }]);
});
test("save creates an employee-owned manual enquiry, audit event and follow-up atomically", async () => {
  reset();
  const result = await request("POST", "/staff/leads", {
    ...draft(), followUpAt: "2026-12-06T10:00:00+05:30", trialType: "class",
  });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  assert.equal(records.leads[0].assignedStaffId, 11);
  assert.equal(records.leads[0].assignedTo, "Test Employee");
  assert.equal(records.leads[0].kind, "general");
  assert.equal(records.leads[0].partnerEnquiry.assignee, "employee:11");
  assert.equal(records.enquiryCallTasks.length, 1);
  assert.equal(records.leadAssignmentEvents[0].actorId, 11);
  assert.equal(locks, 1);
});
test("lost-response retries do not duplicate enquiries, follow-ups or events", async () => {
  reset();
  const body = { ...draft(), assignee: "staff:11", followUpAt: "2026-12-06T10:00:00+05:30" };
  const first = await request("POST", "/staff/leads", body);
  const repeat = await request("POST", "/staff/leads", body);
  assert.equal(repeat.status, 200);
  assert.deepEqual(repeat.body, first.body);
  assert.equal(records.leads.length, 1);
  assert.equal(records.enquiryCallTasks.length, 1);
  assert.equal(records.leadAssignmentEvents.length, 1);
  assert.equal((await request("POST", "/staff/leads", { ...body, name: "Changed Draft" })).status, 409);
});
test("branch and assignee tampering fail without writing records", async () => {
  reset();
  assert.equal((await request("POST", "/staff/leads", { ...draft(), gymId: 8 })).status, 403);
  assert.equal((await request("POST", "/staff/leads", { ...draft(), assignee: "owner" })).status, 403);
  assert.equal((await request("POST", "/staff/leads", { ...draft(), assignee: "staff:12" })).status, 403);
  assert.equal((await request("POST", "/staff/leads", { ...draft(), assignee: "staff:21" })).status, 403);
  assert.equal((await request("POST", "/staff/leads", { ...draft(), assignee: "staff:22" })).status, 403);
  assert.equal(records.leads.length, 0);
});
test("staff cannot assign a new enquiry to a colleague", async () => {
  reset();
  const body = { ...draft(), assignee: "staff:12" };
  assert.equal((await request("POST", "/staff/leads", body)).status, 403);
  assert.equal(records.leads.length, 0);
  assert.equal(notifications.length, 0);
});
test("duplicate lookups preserve employee and branch visibility", async () => {
  reset();
  await request("POST", "/staff/leads", draft());
  records.leads.push({ ...records.leads[0], id: 200, gymId: 8 });
  records.leads.push({ ...records.leads[0], id: 201, assignedStaffId: 12 });
  const contact = { gymId: 7, countryCode: "+91", phone: "9000000000", email: "" };
  const matches = await request("POST", "/staff/leads/duplicates", contact);
  assert.equal(matches.body.length, 1);
  assert.equal((await request("POST", "/staff/leads/duplicates", { ...contact, gymId: 8 })).status, 403);
  assert.equal((await request("POST", "/staff/leads", { ...draft(), requestId: "ff28d2e4-21d2-4b3f-a55b-9eebfd193073" })).status, 409);
});
test("invalid required fields and impossible dates do not save", async () => {
  reset();
  for (const invalid of [{ name: "" }, { phone: "1" }, { enquiryDate: "2026-02-30" }, { followUpAt: "not-a-date" }]) {
    assert.equal((await request("POST", "/staff/leads", { ...draft(), ...invalid })).status, 400);
  }
  assert.equal(records.leads.length, 0);
});
test("a failed follow-up write rolls back the lead and assignment", async () => {
  reset(); failTasks = true;
  await assert.rejects(() => request("POST", "/staff/leads", {
    ...draft(), assignee: "staff:11", followUpAt: "2026-12-06T10:00:00+05:30",
  }), /task write failed/);
  assert.equal(records.leads.length, 0);
  assert.equal(records.leadAssignmentEvents.length, 0);
});
