import assert from "node:assert/strict";
import test from "node:test";
import { build, type Plugin } from "esbuild";

type Condition =
  | { op: "eq"; field: string; value: unknown }
  | { op: "inArray"; field: string; values: unknown[] }
  | { op: "and"; conditions: Condition[] }
  | { op: "or"; conditions: Condition[] }
  | { op: "sql"; template: string[]; values: unknown[] };

type Lead = {
  id: number;
  gymId: number;
  assignedTo: string;
  assignedStaffId: number | null;
  assignedAt: Date | null;
  partnerEnquiry: { assignee?: string | null } | null;
};
type Staff = {
  id: number;
  name: string;
  email: string;
  isActive: boolean;
};
type PartnerStaff = { id: number; partnerId: number; name: string; isActive: boolean };
type Partner = { id: number; name: string };
type Notification = {
  recipientType: string;
  recipientId: number;
  title: string;
  body: string;
  link: string;
  batchId: string;
};
type AssignmentEvent = Record<string, unknown>;

const tables = {
  leadsTable: {
    id: "leads.id",
    gymId: "leads.gymId",
    assignedTo: "leads.assignedTo",
    assignedStaffId: "leads.assignedStaffId",
    assignedAt: "leads.assignedAt",
    partnerEnquiry: "leads.partnerEnquiry",
  },
  leadAssignmentEventsTable: {},
  staffTable: {
    id: "staff.id",
    name: "staff.name",
    email: "staff.email",
    isActive: "staff.isActive",
  },
  notificationsTable: {},
  partnerStaffTable: {
    id: "partnerStaff.id",
    partnerId: "partnerStaff.partnerId",
    name: "partnerStaff.name",
    isActive: "partnerStaff.isActive",
  },
  partnersTable: { id: "partners.id", name: "partners.name" },
};

const state: {
  leads: Lead[];
  staff: Staff[];
  partnerStaff: PartnerStaff[];
  partners: Partner[];
  notifications: Notification[];
  assignmentEvents: AssignmentEvent[];
} = {
  leads: [],
  staff: [],
  partnerStaff: [],
  partners: [],
  notifications: [],
  assignmentEvents: [],
};

const harnessKey = Symbol.for("leadAssignmentNotificationsTest");
const harness = { state, tables };
(globalThis as any)[harnessKey] = harness;

function matches(condition: Condition | undefined, row: Record<string, unknown>): boolean {
  if (!condition) return true;
  if (condition.op === "sql") {
    const [column, expected] = condition.values;
    const field =
      column === tables.staffTable.name ? "name" :
        column === tables.staffTable.email ? "email" : null;
    return !!field &&
      String(row[field] ?? "").trim().toLocaleLowerCase() ===
        String(expected).trim().toLocaleLowerCase();
  }
  if (condition.op === "eq") {
    return row[condition.field.split(".").at(-1)!] === condition.value;
  }
  if (condition.op === "inArray") {
    return condition.values.includes(row[condition.field.split(".").at(-1)!]);
  }
  if (condition.op === "and") return condition.conditions.every((item) => matches(item, row));
  if (condition.op === "or") return condition.conditions.some((item) => matches(item, row));
  return false;
}

const mocks: Record<string, string> = {
  "@workspace/db": `
    const h = globalThis[Symbol.for("leadAssignmentNotificationsTest")];
    export const leadsTable = h.tables.leadsTable;
    export const leadAssignmentEventsTable = h.tables.leadAssignmentEventsTable;
    export const staffTable = h.tables.staffTable;
    export const notificationsTable = h.tables.notificationsTable;
    export const partnerStaffTable = h.tables.partnerStaffTable;
    export const partnersTable = h.tables.partnersTable;
    function makeSelect() {
      let source;
      let condition;
      const query = {
        from(table) { source = table; return query; },
        where(value) { condition = value; return query; },
        for() { return query; },
        then(resolve, reject) {
          try {
            const rows = source === h.tables.leadsTable
              ? h.state.leads.map(row => ({
                  ...row,
                  partnerEnquiry: row.partnerEnquiry ? { ...row.partnerEnquiry } : null,
                })) :
              source === h.tables.staffTable ? h.state.staff :
                source === h.tables.partnerStaffTable ? h.state.partnerStaff :
                  source === h.tables.partnersTable ? h.state.partners : [];
            resolve(rows.filter(row => h.matches(condition, row)));
          } catch (error) { reject(error); }
        },
      };
      return query;
    }
    function makeUpdate() {
      let patch;
      let condition;
      const query = {
        set(value) { patch = value; return query; },
        where(value) { condition = value; return query; },
        returning() {
          const updated = h.state.leads.filter(row => h.matches(condition, row));
          for (const row of updated) Object.assign(row, patch);
          return Promise.resolve(updated);
        },
      };
      return query;
    }
    function insert(table) {
      return { values(value) {
        if (table === h.tables.notificationsTable) {
          const rows = Array.isArray(value) ? value : [value];
          h.state.notifications.push(...rows);
        }
        if (table === h.tables.leadAssignmentEventsTable) {
          const rows = Array.isArray(value) ? value : [value];
          h.state.assignmentEvents.push(...rows);
        }
        return Promise.resolve();
      }};
    }
    export const db = {
      select: makeSelect,
      update: makeUpdate,
      insert,
      async transaction(callback) {
        return callback({ select: makeSelect, update: makeUpdate, insert });
      },
    };
  `,
  "drizzle-orm": `
    export function eq(column, value) { return { op: "eq", field: column, value }; }
    export function inArray(column, values) { return { op: "inArray", field: column, values }; }
    function group(op, values) {
      const filtered = values.filter(Boolean);
      return filtered.length === 1 ? filtered[0] : { op, conditions: filtered };
    }
    export const and = (...values) => group("and", values);
    export const or = (...values) => group("or", values);
    export function sql(strings, ...values) {
      return { op: "sql", template: Array.from(strings), values };
    }
  `,
};

const plugin: Plugin = {
  name: "lead-assignment-notifications-test",
  setup(builder) {
    builder.onResolve({ filter: /.*/ }, (args) =>
      Object.hasOwn(mocks, args.path)
        ? { path: args.path, namespace: "lead-assignment-mock" }
        : undefined,
    );
    builder.onLoad({ filter: /.*/, namespace: "lead-assignment-mock" }, (args) => ({
      contents: mocks[args.path],
      loader: "js",
    }));
  },
};

(harness as any).matches = matches;

const bundled = await build({
  entryPoints: [new URL("./leadAssignmentNotifications.ts", import.meta.url).pathname],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [plugin],
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`;
const {
  notifyLeadAssignedOnCreation,
  notifyPartnerLeadAssignedOnCreation,
  staffLeadAssignmentCondition,
  transferPartnerLeadAssignment,
  updateLeadAndNotifyAssignment,
} = await import(moduleUrl) as {
  notifyLeadAssignedOnCreation: (leadId: number, staffId: number) => Promise<void>;
  notifyPartnerLeadAssignedOnCreation: (
    leadId: number,
    recipientType: "partner" | "partner_staff",
    recipientId: number,
  ) => Promise<void>;
  staffLeadAssignmentCondition: (staff: { name: string; email: string }) => Condition;
  transferPartnerLeadAssignment: (
    leadId: number,
    partnerId: number,
    gymIds: number[],
    assignee: string,
  ) => Promise<{ kind: string; row?: Lead }>;
  updateLeadAndNotifyAssignment: (
    leadId: number,
    patch: { assignedTo?: string; assignedStaffId?: number | null },
    scope?: Condition,
    onNotificationError?: (error: unknown) => void,
    actor?: { type: string; id?: number | null; name?: string },
  ) => Promise<Lead | null>;
};

function reset() {
  state.leads = [
    {
      id: 31,
      gymId: 10,
      assignedTo: "",
      assignedStaffId: null,
      assignedAt: null,
      partnerEnquiry: null,
    },
  ];
  state.staff = [
    { id: 4, name: "Central Rep", email: "central@example.test", isActive: true },
    { id: 5, name: "New Rep", email: "new@example.test", isActive: true },
    { id: 6, name: "Inactive Rep", email: "inactive@example.test", isActive: false },
  ];
  state.partnerStaff = [
    { id: 70, partnerId: 12, name: "Partner Teammate", isActive: true },
    { id: 71, partnerId: 13, name: "Other Partner", isActive: true },
    { id: 72, partnerId: 12, name: "Inactive Teammate", isActive: false },
  ];
  state.partners = [{ id: 12, name: "Partner Owner" }];
  state.notifications = [];
  state.assignmentEvents = [];
}

test("new central assignment, transfer, and repeated save alert only the new assignee", async () => {
  reset();

  await updateLeadAndNotifyAssignment(
    31,
    { assignedStaffId: 4 },
    undefined,
    undefined,
    { type: "admin", id: 1, name: "Operations Admin" },
  );
  const initialAssignmentAt = state.leads[0].assignedAt;
  await updateLeadAndNotifyAssignment(31, { assignedStaffId: 5 });
  const reassignmentAt = state.leads[0].assignedAt;
  await updateLeadAndNotifyAssignment(31, { assignedStaffId: 5 });

  assert.equal(state.leads[0].assignedTo, "New Rep");
  assert.ok(initialAssignmentAt instanceof Date);
  assert.ok(reassignmentAt instanceof Date);
  assert.notStrictEqual(reassignmentAt, initialAssignmentAt);
  assert.equal(state.leads[0].assignedAt, reassignmentAt);
  assert.deepEqual(
    state.assignmentEvents.map(({ eventType, fromAssigneeName, toAssigneeName }) => ({
      eventType,
      fromAssigneeName,
      toAssigneeName,
    })),
    [
      { eventType: "assigned", fromAssigneeName: null, toAssigneeName: "Central Rep" },
      { eventType: "reassigned", fromAssigneeName: "Central Rep", toAssigneeName: "New Rep" },
    ],
  );
  assert.deepEqual(
    {
      actorType: state.assignmentEvents[0]?.actorType,
      actorId: state.assignmentEvents[0]?.actorId,
      actorName: state.assignmentEvents[0]?.actorName,
    },
    { actorType: "admin", actorId: 1, actorName: "Operations Admin" },
  );
  assert.deepEqual(
    state.notifications.map(({ recipientType, recipientId, link }) => ({
      recipientType,
      recipientId,
      link,
    })),
    [
      { recipientType: "staff", recipientId: 4, link: "/staff/leads?leadId=31" },
      { recipientType: "staff", recipientId: 5, link: "/staff/leads?leadId=31" },
    ],
  );
});

test("unassigning clears the active assignment timestamp", async () => {
  reset();

  await updateLeadAndNotifyAssignment(31, { assignedTo: "Central Rep" });
  await updateLeadAndNotifyAssignment(31, { assignedTo: "" });

  assert.equal(state.leads[0].assignedAt, null);
  assert.deepEqual(
    state.assignmentEvents.map(({ eventType, fromAssigneeName, toAssigneeName }) => ({
      eventType,
      fromAssigneeName,
      toAssigneeName,
    })),
    [
      { eventType: "assigned", fromAssigneeName: null, toAssigneeName: "Central Rep" },
      { eventType: "unassigned", fromAssigneeName: "Central Rep", toAssigneeName: null },
    ],
  );
});

test("staff cannot reassign or release a lead after it has been assigned", async () => {
  reset();
  await updateLeadAndNotifyAssignment(
    31,
    { assignedStaffId: 4 },
    undefined,
    undefined,
    { type: "admin", id: 1, name: "Operations Admin" },
  );
  const assignedAt = state.leads[0]!.assignedAt;
  const staffActor = { type: "staff", id: 4, name: "Central Rep" };

  await assert.rejects(
    updateLeadAndNotifyAssignment(31, { assignedStaffId: 5 }, undefined, undefined, staffActor),
    /already assigned/i,
  );
  await assert.rejects(
    updateLeadAndNotifyAssignment(31, { assignedStaffId: null }, undefined, undefined, staffActor),
    /already assigned/i,
  );

  assert.equal(state.leads[0]!.assignedStaffId, 4);
  assert.equal(state.leads[0]!.assignedTo, "Central Rep");
  assert.equal(state.leads[0]!.assignedAt, assignedAt);
  assert.equal(state.assignmentEvents.length, 1);
});

test("lead creation alerts only an active central staff account", async () => {
  reset();

  await notifyLeadAssignedOnCreation(31, 4);
  await notifyLeadAssignedOnCreation(31, 6);

  assert.equal(state.notifications.length, 1);
  assert.equal(state.notifications[0].recipientType, "staff");
  assert.equal(state.notifications[0].recipientId, 4);
});

test("partner-team assignment alerts the selected partner staff account", async () => {
  reset();

  await notifyPartnerLeadAssignedOnCreation(31, "partner_staff", 70);

  assert.deepEqual(
    state.notifications.map(({ recipientType, recipientId, link }) => ({
      recipientType,
      recipientId,
      link,
    })),
    [{ recipientType: "partner_staff", recipientId: 70, link: "/partner/leads" }],
  );
});

test("partner lead transfers stay branch- and partner-scoped and notify once", async () => {
  reset();

  const first = await transferPartnerLeadAssignment(31, 12, [10], "staff:70");
  const firstAssignmentAt = first.row?.assignedAt;
  const repeated = await transferPartnerLeadAssignment(31, 12, [10], "staff:70");
  const repeatedAssignmentAt = repeated.row?.assignedAt;
  const reassigned = await transferPartnerLeadAssignment(31, 12, [10], "owner");
  const wrongBranch = await transferPartnerLeadAssignment(31, 12, [11], "owner");
  const otherPartner = await transferPartnerLeadAssignment(31, 12, [10], "staff:71");
  const inactive = await transferPartnerLeadAssignment(31, 12, [10], "staff:72");

  assert.equal(first.kind, "updated");
  assert.equal(repeated.kind, "updated");
  assert.equal(wrongBranch.kind, "not_found");
  assert.equal(otherPartner.kind, "assignee_unavailable");
  assert.equal(inactive.kind, "assignee_unavailable");
  assert.equal(reassigned.kind, "updated");
  assert.equal(state.leads[0].assignedTo, "Partner Owner");
  assert.equal(state.leads[0].partnerEnquiry?.assignee, "owner");
  assert.ok(firstAssignmentAt instanceof Date);
  assert.strictEqual(repeatedAssignmentAt, firstAssignmentAt);
  assert.notStrictEqual(reassigned.row?.assignedAt, firstAssignmentAt);
  assert.ok(state.leads[0].assignedAt instanceof Date);
  assert.deepEqual(
    state.assignmentEvents.map(({ eventType, fromAssigneeName, toAssigneeName }) => ({
      eventType,
      fromAssigneeName,
      toAssigneeName,
    })),
    [
      { eventType: "assigned", fromAssigneeName: null, toAssigneeName: "Partner Teammate" },
      { eventType: "reassigned", fromAssigneeName: "Partner Teammate", toAssigneeName: "Partner Owner" },
    ],
  );
  assert.deepEqual(
    state.notifications.map(({ recipientType, recipientId }) => ({
      recipientType,
      recipientId,
    })),
    [
      { recipientType: "partner_staff", recipientId: 70 },
      { recipientType: "partner", recipientId: 12 },
    ],
  );
});

test("partner owner receives a transfer notification only when ownership changes", async () => {
  reset();

  await transferPartnerLeadAssignment(31, 12, [10], "owner");
  await transferPartnerLeadAssignment(31, 12, [10], "owner");

  assert.equal(state.leads[0].assignedTo, "Partner Owner");
  assert.ok(state.leads[0].assignedAt instanceof Date);
  assert.deepEqual(
    state.notifications.map(({ recipientType, recipientId }) => ({
      recipientType,
      recipientId,
    })),
    [{ recipientType: "partner", recipientId: 12 }],
  );
});

test("staff notification links can query only leads assigned to that staff account", () => {
  const condition = staffLeadAssignmentCondition({
    name: "Central Rep",
    email: "central@example.test",
  });

  assert.equal(matches(condition, { assignedTo: "Central Rep" }), true);
  assert.equal(matches(condition, { assignedTo: "central@example.test" }), true);
  assert.equal(matches(condition, { assignedTo: "new@example.test" }), false);
});
