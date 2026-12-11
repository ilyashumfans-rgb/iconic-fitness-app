import assert from "node:assert/strict";
import { test } from "node:test";
import { build, type Plugin } from "esbuild";

type Handler = (req: any, res: any) => Promise<void>;
const routes = new Map<string, Handler>();
const state = {
  staff: [
    { id: 7, gymId: 3, name: "Ilyas", permissions: ["crm.billing", "member.personal_info.edit"] },
    { id: 8, gymId: null, name: "Other Staff", permissions: ["crm.billing"] },
  ],
  profiles: [
    { gymId: 3, mobile: "9876543210", profile: { name: "Branch Three Member" } },
    { gymId: 4, mobile: "9876543210", profile: { name: "Other Branch Member" } },
  ] as Array<{ gymId: number; mobile: string; profile: unknown }>,
  queries: [] as Array<{ text: string; values: unknown[] }>,
  ensured: 0,
  lastBillInput: null as Record<string, unknown> | null,
  lastBillUpdate: null as { id: number; scope: unknown; input: Record<string, unknown> } | null,
  lastBillDelivery: null as Record<string, unknown> | null,
  outstandingBills: [
    { ownerPartnerId: 12, pendingInr: 250, items: [{ serviceName: "Gym", totalInr: 1000 }] },
    { ownerPartnerId: 12, pendingInr: 400, items: [{ serviceName: "PT", totalInr: 2000 }] },
    { ownerPartnerId: 99, pendingInr: 9999, items: [{ serviceName: "Gym", totalInr: 9999 }] },
  ],
  ptOnlineRows: [] as Array<Record<string, unknown>>,
  deleteBill: null as { id: number; ownerPartnerId: number; paidInr: number; pendingInr: number } | null,
};
const harnessKey = Symbol.for("staffMemberProfilesRouteTest");

function matches(row: { gymId: number; mobile: string }, values: unknown[]) {
  return row.gymId === values[0] && row.mobile === values[1];
}

const mocks: Record<string, string> = {
  express: `
    const h = globalThis[Symbol.for("staffMemberProfilesRouteTest")];
    export function Router() {
      const router = {};
      for (const method of ["get", "put", "post", "patch", "delete"]) {
        router[method] = (path, ...handlers) => {
          h.routes.set(method.toUpperCase() + " " + path, handlers.at(-1));
          return router;
        };
      }
      return router;
    }
  `,
  "@workspace/db": `
    const h = globalThis[Symbol.for("staffMemberProfilesRouteTest")];
    export const pool = {
      async query(text, values = []) {
        h.state.queries.push({ text, values });
        if (text.includes('b.pending_inr::float8 AS "pendingInr"')) {
          return { rows: h.state.outstandingBills.filter(row => row.ownerPartnerId === values[0]) };
        }
        if (text.includes("FROM trainer_bookings t")) {
          return { rows: h.state.ptOnlineRows };
        }
        if (text.includes("SELECT 1 FROM gyms")) {
          return { rows: [{ ok: 1 }], rowCount: 1 };
        }
        if (text.includes("SELECT profile")) {
          return { rows: h.state.profiles.filter(row => row.gymId === values[0] && row.mobile === values[1]) };
        }
        if (text.includes("SELECT DISTINCT name FROM trainers")) {
          return { rows: [{ name: "Branch Trainer" }] };
        }
        if (text.includes("SELECT name, address FROM gyms")) {
          return { rows: [{ name: "Branch Three", address: "Main Road" }] };
        }
        if (text.includes("INSERT INTO sales_member_profiles")) {
          const profile = JSON.parse(values[2]);
          const existing = h.state.profiles.find(row => row.gymId === values[0] && row.mobile === values[1]);
          if (existing && text.includes("profile = sales_member_profiles.profile ||")) {
            existing.profile = { ...existing.profile, ...JSON.parse(values[4]) };
          }
          else if (existing) existing.profile = profile;
          else h.state.profiles.push({ gymId: values[0], mobile: values[1], profile });
          return { rows: [] };
        }
        return { rows: [] };
      },
      async connect() {
        return {
          async query(text, values = []) {
            h.state.queries.push({ text, values });
            if (text.includes("FROM member_bills b") && text.includes("FOR UPDATE OF b")) {
              const bill = h.state.deleteBill;
              return {
                rows: bill && bill.id === values[0] && bill.ownerPartnerId === values[1]
                  ? [{ id: bill.id, paid_inr: bill.paidInr, pending_inr: bill.pendingInr, trainer_booking_id: null }]
                  : [],
              };
            }
            return { rows: [], rowCount: 1 };
          },
          release() {},
        };
      }
    };
  `,
  "../lib/salesMemberProfiles": `
    const h = globalThis[Symbol.for("staffMemberProfilesRouteTest")];
    export async function ensureSalesMemberProfilesTable() { h.state.ensured++; }
  `,
  "../lib/memberBills": `
    const h = globalThis[Symbol.for("staffMemberProfilesRouteTest")];
    export const MEMBER_BILL_LIST_COLUMNS = "*";
    export const memberBillInputSchema = {
      safeParse(value) { return { success: true, data: value }; },
    };
    export async function ensureMemberBillsTable() {}
    export async function backfillPaidTrainerBookingMemberBills() {}
    export async function findEmployeeDiscount() { return null; }
    export function billDateRange() { return { from: "", to: "" }; }
    export async function insertMemberBill(_gymId, _mobile, input) {
      h.state.lastBillInput = input;
      return { id: 99, paymentRevision: 1, paymentAmountInr: 0 };
    }
    export async function loadMemberBillDetail() { return null; }
    export async function updateMemberBill(id, scope, input) {
      h.state.lastBillUpdate = { id, scope, input };
      return {
        id,
        totalInr: 1000,
        paidInr: 0,
        pendingInr: 1000,
        paymentRevision: 1,
        paymentAmountInr: 0,
        invoiceRevision: 2,
        invoiceChanged: true,
      };
    }
  `,
  "../lib/memberBillDelivery": `
    const h = globalThis[Symbol.for("staffMemberProfilesRouteTest")];
    export async function sendMemberBillInvoice(input) {
      h.state.lastBillDelivery = input;
      return { status: "sent", error: null };
    }
    export async function sendMemberBillUpdateNotice() {
      return { status: "sent", error: null };
    }
  `,
  "../lib/invoiceDocument": `
    export async function getInvoicePdfByToken() { return null; }
  `,
  "../lib/partnerAuth": `
    export function requirePartner(_req, _res, next) { next(); }
    export function requirePartnerOwner(_req, _res, next) { next(); }
    export function requirePartnerPerm(_permission) { return (_req, _res, next) => next(); }
  `,
  "../lib/staffAuth": `
    const h = globalThis[Symbol.for("staffMemberProfilesRouteTest")];
    export async function loadStaffOrUnauthorized(req, res) {
      const staff = h.state.staff.find(row => row.id === req.session?.staffId);
      if (!staff) { res.status(401).json({ error: "Unauthorized" }); return null; }
      return staff;
    }
    export function hasStaffPermission(permissions, permission) {
      return permissions.includes(permission);
    }
    export function requireStaffPermission(_permission) {
      return (_req, _res, next) => next();
    }
  `,
};
const plugin: Plugin = {
  name: "staff-member-profiles-route-test",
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
const harness = {
  routes,
  state,
};
(globalThis as any)[harnessKey] = harness;
const bundled = await build({
  entryPoints: [new URL("./staffMemberProfiles.ts", import.meta.url).pathname],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [plugin],
});
await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

function response() {
  return {
    statusCode: 200,
    body: undefined as any,
    status(code: number) { this.statusCode = code; return this; },
    json(body: unknown) { this.body = body; return this; },
  };
}

function profileBody() {
  return {
    name: "New Member",
    countryCode: "+91",
    mobile: "9876543210",
    email: "",
    gender: "Female",
    dateOfBirth: "",
    age: "",
    address: "",
    locality: "",
    emergencyName: "",
    emergencyCountryCode: "+91",
    emergencyNumber: "",
    emergencyRelationship: "",
    leadSource: "Walk-in",
    salesRep: "",
    memberManager: "",
    generalTrainer: "",
    personalTrainer: "",
    attendanceId: "",
    rfIdCard: "",
    clubId: "",
    gstNo: "",
    country: "India",
    state: "Karnataka",
    occupation: "",
    employer: "",
    industry: "",
    designation: "",
    workEmail: "",
    workPhone: "",
    workAddress: "",
    heightCm: "",
    weightKg: "",
    fitnessGoal: "",
    experienceLevel: "",
    activityLevel: "",
    medicalConditions: "",
    movementLimitations: "",
    fitnessNotes: "",
    sms: false,
    mail: false,
    pushNotification: false,
    whatsapp: false,
    serviceCard: {
      packageId: 5,
      packageName: "Monthly",
      serviceName: "Gym",
      amountInr: 1000,
      duration: "30 days",
      startDate: "2026-11-19",
    },
  };
}

test("member profile reads are limited to the signed-in staff branch", async () => {
  const handler = routes.get("GET /staff/member-profiles/:mobile")!;
  const res = response();
  await handler(
    { session: { staffId: 7 }, params: { mobile: "+91 9876543210" } },
    res,
  );
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { profile: { name: "Branch Three Member" } });
  assert.deepEqual(state.queries.at(-1)?.values, [3, "9876543210"]);
});

test("staff with member-directory access can read its branch profile without billing access", async () => {
  const staff = state.staff[0]!;
  const previousPermissions = staff.permissions;
  const previousEnsured = state.ensured;
  staff.permissions = ["clients.manage"];
  try {
    const res = response();
    await routes.get("GET /staff/member-profiles/:mobile")!(
      { session: { staffId: 7 }, params: { mobile: "9876543210" } },
      res,
    );
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { profile: { name: "Branch Three Member" } });
    assert.deepEqual(state.queries.at(-1)?.values, [3, "9876543210"]);
  } finally {
    staff.permissions = previousPermissions;
    state.ensured = previousEnsured;
  }
});

test("staff member-profile options show only the signed-in staff name", async () => {
  const res = response();
  await routes.get("GET /staff/member-profile-options")!(
    { session: { staffId: 7 } },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.team, ["Ilyas"]);
  assert.deepEqual(res.body.trainers, ["Branch Trainer"]);
  assert.equal(JSON.stringify(res.body).includes("Other Staff"), false);
  assert.equal(state.queries.some((query) => query.text.includes("SELECT name FROM staff")), false);
});

test("staff without a branch cannot save or read member profiles", async () => {
  const getRes = response();
  await routes.get("GET /staff/member-profiles/:mobile")!(
    { session: { staffId: 8 }, params: { mobile: "9876543210" } },
    getRes,
  );
  assert.equal(getRes.statusCode, 403);

  const putRes = response();
  await routes.get("PUT /staff/member-profiles")!(
    { session: { staffId: 8 }, body: { mobile: "9876543210", profile: profileBody() } },
    putRes,
  );
  assert.equal(putRes.statusCode, 403);
});

test("member profile save rejects mismatched phone numbers", async () => {
  const body = profileBody();
  body.mobile = "9000000000";
  const res = response();
  await routes.get("PUT /staff/member-profiles")!(
    { session: { staffId: 7 }, body: { mobile: "9876543210", profile: body } },
    res,
  );
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /does not match/);
});

test("member profiles save with branch and staff ownership", async () => {
  const profile = profileBody();
  profile.salesRep = "Another Rep";
  const res = response();
  await routes.get("PUT /staff/member-profiles")!(
    { session: { staffId: 7 }, body: { mobile: "+91 9876543210", profile } },
    res,
  );
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, savedIn: "gymco" });
  const write = [...state.queries].reverse().find((query) => query.text.includes("INSERT INTO sales_member_profiles"));
  assert.deepEqual(write?.values.slice(0, 2), [3, "9876543210"]);
  assert.equal(JSON.parse(String(write?.values[2])).salesRep, "Ilyas");
  assert.equal(write?.values[3], 7);
  assert.equal(state.ensured, 2);
});

test("staff without Personal Information access cannot change a saved profile", async () => {
  const staff = state.staff[0]!;
  const previousPermissions = staff.permissions;
  staff.permissions = ["crm.billing"];
  const profile = profileBody();
  profile.name = "Changed Name";
  const res = response();
  await routes.get("PUT /staff/member-profiles")!(
    { session: { staffId: 7 }, body: { mobile: "9876543210", profile } },
    res,
  );
  staff.permissions = previousPermissions;
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.required, "member.personal_info.edit");
});

test("staff member bills always use the signed-in staff member as Sales Rep", async () => {
  state.lastBillInput = null;
  const res = response();
  await routes.get("POST /staff/member-bills")!(
    {
      session: { staffId: 7 },
      protocol: "https",
      get: () => "gymco.test",
      body: { mobile: "9876543210", salesRep: "Another Rep" },
    },
    res,
  );

  assert.equal(res.statusCode, 201);
  assert.equal((state.lastBillInput as any)?.salesRep, "Ilyas");
});

test("staff can edit invoices only through their assigned branch", async () => {
  state.lastBillUpdate = null;
  const res = response();
  const body = {
    billType: "service",
    invoiceDate: "2026-12-05",
    salesRep: "Ilyas",
    memberName: "Branch Three Member",
    mobile: "9876543210",
    taxInclusive: true,
    items: [{
      packageId: 5,
      description: "Monthly membership",
      serviceName: "Gym",
      duration: "30 days",
      startDate: "2026-12-05",
      expiryDate: "2027-01-03",
      sessions: null,
      quantity: 1,
      feeInr: 1000,
      discountValue: 0,
      discountType: "percent",
      taxRate: 0,
    }],
    payments: [],
    discountReason: "",
    customerNotes: "",
    internalNotes: "",
    employeeDiscountCode: "",
  };
  await routes.get("PUT /staff/member-bills/:id")!(
    {
      session: { staffId: 7 },
      params: { id: "44" },
      protocol: "https",
      get: () => "gymco.test",
      body,
    },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.id, 44);
  const savedUpdate = state.lastBillUpdate as unknown as {
    scope: unknown;
    input: Record<string, unknown>;
  };
  assert.deepEqual(savedUpdate.scope, { gymId: 3 });
  assert.equal(savedUpdate.input.mobile, "9876543210");
});

test("staff invoice resend is restricted to the assigned branch", async () => {
  state.lastBillDelivery = null;
  const res = response();
  await routes.get("POST /staff/member-bills/:id/deliver/:channel")!(
    {
      session: { staffId: 7 },
      params: { id: "44", channel: "whatsapp" },
      protocol: "https",
      get: () => "gymco.test",
    },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { status: "sent", error: null });
  assert.deepEqual(state.lastBillDelivery, {
    billId: 44,
    channel: "whatsapp",
    scope: { gymId: 3 },
    publicOrigin: "https://gymco.test",
  });
});

test("partner profile updates merge only supplied fields into existing data", async () => {
  state.profiles.push({
    gymId: 3,
    mobile: "9999999998",
    profile: { name: "Existing Member", address: "Saved address" },
  });
  const res = response();
  await routes.get("PATCH /partner/member-profiles")!(
    {
      session: { partnerId: 12, partnerPermissions: ["member.profile.edit", "member.personal_info.edit"] },
      body: { gymId: 3, mobile: "9999999998", profile: { gender: "Female" } },
    },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, savedIn: "gymco" });
  const saved = state.profiles.find(row => row.gymId === 3 && row.mobile === "9999999998")!;
  assert.deepEqual(saved.profile, { name: "Existing Member", address: "Saved address", gender: "Female" });
});

test("partner profile editing cannot change Personal Information without its separate right", async () => {
  const res = response();
  await routes.get("PATCH /partner/member-profiles")!(
    {
      session: { partnerId: 12, partnerPermissions: ["member.profile.edit"] },
      body: { gymId: 3, mobile: "9999999998", profile: { name: "Changed Member" } },
    },
    res,
  );

  assert.equal(res.statusCode, 403);
  assert.equal(res.body.required, "member.personal_info.edit");
});

test("the Personal Information right works without professional-profile editing access", async () => {
  state.profiles.push({
    gymId: 3,
    mobile: "9999999997",
    profile: { name: "Original Member" },
  });
  const res = response();
  await routes.get("PATCH /partner/member-profiles")!(
    {
      session: { partnerId: 12, partnerPermissions: ["member.personal_info.edit"] },
      body: { gymId: 3, mobile: "9999999997", profile: { name: "Updated Member" } },
    },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(
    (state.profiles.find((row) => row.mobile === "9999999997")!.profile as Record<string, unknown>).name,
    "Updated Member",
  );
});

test("pending dashboard dues read all saved bill balances only within the partner's branches", async () => {
  const res = response();
  await routes.get("GET /partner/dashboard/pending-bill-balances")!(
    { session: { partnerId: 12 }, query: {} }, res,
  );
  assert.deepEqual(res.body, {
    membership: { amountInr: 250, billCount: 1 },
    pt: { amountInr: 400, billCount: 1 },
  });
  const query = [...state.queries].reverse().find(row => row.text.includes('b.pending_inr::float8 AS "pendingInr"'))!;
  assert.match(query.text, /g.owner_partner_id = \$1/);
  assert.match(query.text, /b.pending_inr > 0/);
  assert.doesNotMatch(query.text, /LIMIT|BETWEEN|package_bookings|trainer_bookings/i);
  assert.deepEqual(query.values, [12]);
});

test("partner can delete an outstanding branch bill but not a paid bill", async () => {
  state.queries.length = 0;
  state.deleteBill = { id: 71, ownerPartnerId: 12, paidInr: 300, pendingInr: 700 };
  const pendingRes = response();
  await routes.get("DELETE /partner/member-bills/:id")!(
    { session: { partnerId: 12 }, params: { id: "71" } },
    pendingRes,
  );
  assert.equal(pendingRes.statusCode, 200);
  assert.deepEqual(pendingRes.body, { ok: true });
  assert.ok(state.queries.some(({ text }) => text.includes("DELETE FROM member_bills")));

  state.queries.length = 0;
  state.deleteBill = { id: 72, ownerPartnerId: 12, paidInr: 1000, pendingInr: 0 };
  const paidRes = response();
  await routes.get("DELETE /partner/member-bills/:id")!(
    { session: { partnerId: 12 }, params: { id: "72" } },
    paidRes,
  );
  assert.equal(paidRes.statusCode, 409);
  assert.equal(state.queries.some(({ text }) => text.includes("DELETE FROM member_bills")), false);
});

test("staff PT purchases are limited to the assigned branch and validated", async () => {
  state.ptOnlineRows = [{
    id: 71,
    gymId: 3,
    gymName: "Branch Three",
    memberName: "Asha Member",
    mobile: "9876543210",
    packageName: "PT 10 Sessions",
    serviceName: "Personal Training",
    amountInr: 5000,
    sessions: 10,
    durationDays: 30,
    preferredDate: "2026-12-09",
    status: "paid",
    createdAt: "2026-12-01T10:00:00.000Z",
    paidAt: "2026-12-01T10:30:00.000Z",
    memberBillId: 90,
  }];
  state.queries.length = 0;

  const res = response();
  await routes.get("GET /staff/member-bills/pt-online")!(
    { session: { staffId: 7 } },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body[0].memberBillId, 90);
  const query = state.queries.find(({ text }) => text.includes("FROM trainer_bookings t"));
  assert.deepEqual(query?.values, [3]);
});

test("partner PT purchases are limited to owned branches and validated", async () => {
  state.ptOnlineRows = [{
    id: 72,
    gymId: 4,
    gymName: "Owned Branch",
    memberName: "Ravi Member",
    mobile: "9876543211",
    packageName: "PT 12 Sessions",
    serviceName: "Personal Training",
    amountInr: 6000,
    sessions: 12,
    durationDays: 30,
    preferredDate: "2026-12-09",
    status: "pending",
    createdAt: "2026-12-02T10:00:00.000Z",
    paidAt: null,
    memberBillId: null,
  }];
  state.queries.length = 0;

  const res = response();
  await routes.get("GET /partner/member-bills/pt-online")!(
    { session: { partnerId: 12 } },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body[0].status, "pending");
  assert.equal(res.body[0].memberBillId, null);
  const query = state.queries.find(({ text }) => text.includes("FROM trainer_bookings t"));
  assert.deepEqual(query?.values, [12]);
  assert.match(query?.text ?? "", /g\.owner_partner_id = \$1/);
});

test("partner profile updates create a branch-scoped profile and reject mismatched mobile", async () => {
  const res = response();
  await routes.get("PATCH /partner/member-profiles")!(
    {
      session: { partnerId: 12, partnerPermissions: ["member.profile.edit", "member.personal_info.edit"] },
      body: {
        gymId: 3,
        mobile: "9000000001",
        profile: { mobile: "9000000002", fitnessGoal: "Build strength" },
      },
    },
    res,
  );
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /does not match/);

  const savedRes = response();
  await routes.get("PATCH /partner/member-profiles")!(
    {
      session: { partnerId: 12, partnerPermissions: ["member.profile.edit", "member.personal_info.edit"] },
      body: {
        gymId: 3,
        mobile: "9000000001",
        profile: {
          name: "New Member",
          email: "new@example.com",
          membershipNumber: "MEM-1001",
          fitnessGoal: "Build strength",
        },
      },
    },
    savedRes,
  );
  assert.equal(savedRes.statusCode, 200);
  const saved = state.profiles.find(row => row.gymId === 3 && row.mobile === "9000000001")!;
  const profile = saved.profile as Record<string, unknown>;
  assert.equal(profile.name, "New Member");
  assert.equal(profile.mobile, "9000000001");
  assert.equal(profile.membershipNumber, "MEM-1001");
  assert.equal(profile.fitnessGoal, "Build strength");
  assert.deepEqual(profile.injuries, []);
});
