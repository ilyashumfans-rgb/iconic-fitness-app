import assert from "node:assert/strict";
import { test } from "node:test";
import { build, type Plugin } from "esbuild";

type Staff = {
  id: number;
  email: string;
  name: string;
  gymId: number | null;
  gymName?: string | null;
  staffCategory: string | null;
  permissions: string[];
  isActive?: boolean;
  archivedAt?: Date | null;
};
type Enrollment = {
  id: number;
  enrolledByStaffId?: number | null;
  incentiveStaffId?: number | null;
  staffId?: number;
  serviceName?: string;
  name?: string;
  memberName: string;
  mobile: string;
  gymId: number;
  gymName: string;
  packageName: string;
  amountInr?: number;
  amountPaidInr?: number;
  status?: string;
  paymentStatus?: string;
  paidAt?: Date | null;
  startDate: string;
  durationDays?: number | null;
  endDate?: string | null;
  createdAt: Date;
  ownerPartnerId?: number | null;
};
type Condition = (row: Record<string, unknown>) => boolean;
type Handler = (req: any, res: any) => Promise<void>;
type Result = { status: number; body: any };

const harnessKey = Symbol.for("packageBookingsEnrollmentRouteTest");
const routes = new Map<string, Handler>();
const packageBookingsTable = {
  id: "id",
  enrolledByStaffId: "enrolledByStaffId",
  incentiveStaffId: "incentiveStaffId",
  memberName: "memberName",
  mobile: "mobile",
  gymId: "gymId",
  gymName: "gymName",
  packageName: "packageName",
  serviceName: "serviceName",
  amountInr: "amountInr",
  status: "status",
  paidAt: "paidAt",
  startDate: "startDate",
  durationDays: "durationDays",
  createdAt: "createdAt",
};
const ptMembershipsTable = {
  id: "id",
  staffId: "staffId",
  memberName: "memberName",
  mobile: "mobile",
  gymId: "gymId",
  gymName: "gymName",
  packageName: "packageName",
  amountPaidInr: "amountPaidInr",
  paymentStatus: "paymentStatus",
  startDate: "startDate",
  endDate: "endDate",
  createdAt: "createdAt",
};
const gymsTable = {
  id: "id",
  name: "name",
  slug: "slug",
  yoactivBranchId: "yoactivBranchId",
  ownerPartnerId: "ownerPartnerId",
};
const membershipsTable = {
  id: "id",
  name: "name",
  tagline: "tagline",
  billingPeriod: "billingPeriod",
  priceInr: "priceInr",
  imageUrl: "imageUrl",
  crmGymIds: "crmGymIds",
};
const ptAttendanceTable = { membershipId: "membershipId", date: "date" };
const enquiryCallTasksTable = {
  leadId: "leadId",
  status: "status",
  scheduledAt: "scheduledAt",
};
const staffTable = {
  id: "id",
  email: "email",
  name: "name",
  gymId: "gymId",
  staffCategory: "staffCategory",
  isActive: "isActive",
  archivedAt: "archivedAt",
};
const staffSalesTargetsTable = {
  staffId: "staffId",
  month: "month",
  targetInr: "targetInr",
};
const branchSalesTargetsTable = {
  gymId: "gymId",
  month: "month",
  targetInr: "targetInr",
};
const partnersTable = { id: "id", status: "status" };
const partnerStaffTable = { id: "id", partnerId: "partnerId", isActive: "isActive", permissions: "permissions" };
const tables = {
  packageBookingsTable,
  ptMembershipsTable,
  staffTable,
  staffSalesTargetsTable,
  branchSalesTargetsTable,
  gymsTable,
  membershipsTable,
  ptAttendanceTable,
  enquiryCallTasksTable,
  partnersTable,
  partnerStaffTable,
};
const state = {
  staff: [] as Staff[],
  gyms: [] as Array<{ id: number; name: string; slug?: string; yoactivBranchId?: string; ownerPartnerId?: number | null }>,
  memberships: [] as Array<Record<string, any>>,
  packageBookings: [] as Enrollment[],
  staffSalesTargets: [] as Array<{ staffId: number; month: string; targetInr: number }>,
  ptMemberships: [] as Enrollment[],
  insertedPackageBookings: [] as Record<string, unknown>[],
  ptAttendance: [] as Array<{ membershipId: number; date: string }>,
  enrollmentReads: 0,
  rosterDownloads: [] as Record<string, unknown>[],
  trainerDashboardDataReads: 0,
  memberBillRows: [] as Array<{
    id: number;
    memberName: string;
    item: string;
    amountInr: number;
    paidAt: Date;
    paymentModes: Array<{ mode: string; amountInr: number }>;
  }>,
  memberBillTotal: 0,
  memberBillQueryValues: [] as unknown[][],
  importedMembershipSales: [] as Array<{
    gymId: number;
    memberName: string;
    packageName: string;
    amountInr: number;
    saleDate: string;
    at: string;
  }>,
};

function rowsFor(table: unknown, condition: Condition): any[] {
  let rows: any[];
  if (table === staffTable) rows = state.staff;
  else if (table === gymsTable) rows = state.gyms;
  else if (table === membershipsTable) rows = state.memberships;
  else if (table === packageBookingsTable) rows = state.packageBookings;
  else if (table === staffSalesTargetsTable) rows = state.staffSalesTargets;
  else if (table === ptMembershipsTable) rows = state.ptMemberships;
  else if (table === ptAttendanceTable) rows = state.ptAttendance;
  else rows = [];
  if (table === packageBookingsTable || table === ptMembershipsTable) {
    state.enrollmentReads++;
  }
  if (table === ptMembershipsTable || table === ptAttendanceTable) {
    state.trainerDashboardDataReads++;
  }
  return rows.filter((row) =>
    condition(row as unknown as Record<string, unknown>),
  );
}

const db = {
  select: (selection?: Record<string, string>) => ({
    from(table: unknown) {
      let condition: Condition = () => true;
      const result = () =>
        rowsFor(table, condition).map((row) =>
          selection
            ? Object.fromEntries(
                Object.entries(selection).map(([key, field]) => [
                  key,
                  (row as unknown as Record<string, unknown>)[field],
                ]),
              )
            : row,
        );
      const query = {
        leftJoin() {
          return query;
        },
        innerJoin() {
          return query;
        },
        where(next: Condition) {
          condition = next;
          return query;
        },
        groupBy() {
          return query;
        },
        orderBy() {
          return query;
        },
        limit() {
          return query;
        },
        then: (
          resolve: (value: unknown) => unknown,
          reject: (error: unknown) => unknown,
        ) => Promise.resolve().then(result).then(resolve, reject),
      };
      return query;
    },
  }),
  insert(table: unknown) {
    return {
      values(values: Record<string, unknown>) {
        if (table === packageBookingsTable) {
          state.insertedPackageBookings.push(values);
        }
        return {
          returning: async () => [{ ...values, id: 100 }],
        };
      },
    };
  },
  update(table: unknown) {
    return {
      set(values: Record<string, unknown>) {
        return {
          where(condition: Condition) {
            return {
              returning: async (selection?: Record<string, string>) => {
                const [row] = rowsFor(table, condition);
                if (!row) return [];
                Object.assign(row, values);
                return selection
                  ? [Object.fromEntries(
                      Object.entries(selection).map(([key, field]) => [
                        key,
                        (row as unknown as Record<string, unknown>)[field],
                      ]),
                    )]
                  : [row];
              },
            };
          },
        };
      },
    };
  },
};

(globalThis as any)[harnessKey] = {
  routes,
  state,
  db,
  tables,
};

const mocks: Record<string, string> = {
  express: `
    const h = globalThis[Symbol.for("packageBookingsEnrollmentRouteTest")];
    export function Router() {
      const router = {};
      for (const method of ["get", "post", "put", "delete", "patch"]) {
        router[method] = (path, ...handlers) => {
          h.routes.set(method.toUpperCase() + " " + path, handlers.at(-1));
          return router;
        };
      }
      return router;
    }
  `,
  "@workspace/db": `
    const h = globalThis[Symbol.for("packageBookingsEnrollmentRouteTest")];
    export const db = h.db;
    export const { packageBookingsTable, ptMembershipsTable, staffTable, staffSalesTargetsTable, branchSalesTargetsTable, gymsTable, membershipsTable, ptAttendanceTable, enquiryCallTasksTable, partnersTable, partnerStaffTable } = h.tables;
    export const pool = { query: async (text, values = []) => {
      if (String(text).includes("FROM member_bills")) {
        h.state.memberBillQueryValues.push(values);
        return {
          rows: String(text).includes("SUM(paid_inr)")
            ? [{ total: h.state.memberBillTotal }]
            : h.state.memberBillRows,
          rowCount: 0,
        };
      }
      return { rows: [], rowCount: 0 };
    } };
    export const usersTable = {}, leadsTable = {};
  `,
  "drizzle-orm": `
    export const eq = (field, value) => row => row[field] === value;
    export const and = (...conditions) => row => conditions.filter(Boolean).every(condition => condition(row));
    export const inArray = (field, values) => row => values.includes(row[field]);
    export const gte = (field, value) => row => row[field] >= value;
    export const gt = (field, value) => row => row[field] > value;
    export const lt = (field, value) => row => row[field] < value;
    export const lte = (field, value) => row => row[field] <= value;
    export const isNull = field => row => row[field] == null;
    export const count = () => "count";
    export const asc = () => undefined;
    export const desc = () => undefined;
  `,
  "@workspace/api-zod": `
    const identity = { parse: value => value, safeParse: value => ({ success: true, data: value }) };
    export const ListMembershipPackagesQueryParams = identity;
    export const ListMembershipPackagesResponse = identity;
    export const CreatePackageBookingBody = identity;
    export const CreatePackageBookingResponse = identity;
    export const GetPackageBookingParams = identity;
    export const GetPackageBookingResponse = identity;
    export const ListMyPackageBookingsResponse = identity;
    export const ListPartnerPackageBookingsResponse = identity;
    export const ListStaffEnrollmentsResponse = identity;
    export const GetStaffSalesDashboardResponse = identity;
    export const GetStaffTrainerDashboardResponse = identity;
    export const RetryStaffSalesInvoiceParams = identity;
    export const RetryStaffSalesInvoiceResponse = identity;
    export const GetPartnerPackageBookingInvoiceDocumentParams = {
      safeParse: value => ({ success: true, data: { bookingId: Number(value.bookingId) } })
    };
    export const GetPartnerPackageBookingInvoiceDocumentResponse = identity;
    export const DeliverPartnerOnlineInvoiceParams = {
      safeParse: value => ({ success: true, data: { bookingId: Number(value.bookingId) } })
    };
    export const DeliverPartnerOnlineInvoiceBody = identity;
    export const DeliverPartnerOnlineInvoiceResponse = identity;
    export const AssignPartnerPackageBookingIncentiveStaffParams = {
      safeParse: value => ({ success: true, data: { bookingId: Number(value.bookingId) } })
    };
    export const AssignPartnerPackageBookingIncentiveStaffBody = identity;
    export const AssignPartnerPackageBookingIncentiveStaffResponse = identity;
  `,
  "../lib/currentUser": `
    export const optionalUser = (_req, _res, next) => next();
    export const requireUser = (_req, _res, next) => next();
  `,
  "../lib/microCache": `export const microCache = () => (_req, _res, next) => next();`,
  "../lib/logger": `
    export const logger = { error: () => {}, warn: () => {}, info: () => {} };
  `,
  "../lib/staffAuth": `
    const h = globalThis[Symbol.for("packageBookingsEnrollmentRouteTest")];
    export function hasStaffPermission(permissions, permission) {
      return permissions.includes(permission) ||
        (permissions.includes("lead.manage") &&
          ["crm.billing", "enquiry.manage", "clients.manage", "client_renewals.manage"].includes(permission));
    }
    export async function loadStaffOrUnauthorized(req, res) {
      const staff = h.state.staff.find(row => row.id === req.session?.staffId);
      if (!staff) {
        res.status(401).json({ error: "Unauthorized" });
        return null;
      }
      return {
        ...staff,
        gymName: staff.gymId === null ? null : "Branch " + staff.gymId,
      };
    }
  `,
  "../lib/staffRosterAudit": `
    const h = globalThis[Symbol.for("packageBookingsEnrollmentRouteTest")];
    export async function recordStaffRosterDownload(input) {
      h.state.rosterDownloads.push(input);
    }
  `,
  "../lib/salesInvoiceDelivery": `
    export const ensureSalesInvoiceDeliverySchema = async () => {};
    export const createPaidSalesInvoiceDocumentUrl = async () => "https://example.test/invoice.pdf";
    export const processSalesInvoiceDelivery = async () => {};
    export const deliverPaidSalesInvoice = async () => ({ status: "sent" });
  `,
  "../lib/memberBills": `export const ensureMemberBillsTable = async () => {};`,
  "../lib/memberDirectoryStore": `
    const h = globalThis[Symbol.for("packageBookingsEnrollmentRouteTest")];
    export async function listImportedMembershipSalesForGyms(gymIds) {
      return h.state.importedMembershipSales.filter(row => gymIds.includes(row.gymId));
    }
  `,
  "../lib/referrals": `
    export const creditReferralRewardOnce = async () => {};
    export const debitWallet = async () => {};
    export const walletBalance = async () => 0;
  `,
  "../lib/iconicRewards": `
    export const recordIconicRewardsMembershipPayment = async () => {};
    export const releaseIconicRewardsRedemption = async () => {};
    export const reserveIconicRewardsRedemption = async () => ({ points: 0, amountInr: 0 });
    export const settleIconicRewardsRedemption = async () => {};
  `,
  "../lib/yoactivPackagePrefs": `
    export const applyPackagePref = value => value;
    export const isPackageVisible = () => true;
    export const packagePrefs = async () => new Map();
  `,
  "../lib/yoactiv": `
    export const createYoactivPaymentUrl = async () => "https://payments.example.test/pay";
    export const ensureYoactivMemberId = async () => "member-1";
    export const fetchYoactivPackages = async () => [{
      id: 101, pt: false, amountInr: 1000, name: "Monthly membership",
      serviceName: "Gym", duration: "30 days"
    }];
    export const invalidateYoactivMemberCache = () => {};
    export const normalizeMobile = mobile => mobile;
    export const resolveBranchTarget = async branchId => branchId ? { branchId } : null;
    export const yoactivConfigured = () => true;
  `,
  "../lib/electronicCityMembership": `
    export const ELECTRONIC_CITY_SLUG = "electronic-city";
    export const electronicCityCrmPackages = () => [];
    export const electronicCityPlanByCrmId = () => null;
  `,
  "../lib/airpay": `export const airpayConfigured = () => true;`,
  "../lib/salesMemberProfiles": `export const ensureSalesMemberProfilesTable = async () => {};`,
  "../lib/coupons": `
    export const quoteCoupon = async () => ({ ok: false });
    export const recordCouponRedemption = async () => {};
  `,
};

const plugin: Plugin = {
  name: "package-bookings-enrollment-test-boundaries",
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
const bundled = await build({
  entryPoints: [new URL("./packageBookings.ts", import.meta.url).pathname],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [plugin],
});
await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`
);

const enrollmentHandler = routes.get("GET /staff/enrollments")!;
const branchPackageBookingsHandler = routes.get("GET /staff/package-bookings")!;
const createBookingHandler = routes.get("POST /package-bookings")!;
const crmPackagesHandler = routes.get("GET /crm/membership-packages")!;
const downloadHandler = routes.get("POST /staff/enrollments/download")!;
const trainerDashboardHandler = routes.get("GET /staff/dashboard/trainer")!;
const salesDashboardHandler = routes.get("GET /staff/dashboard/sales")!;
const salesCollectionsHandler = routes.get("GET /staff/dashboard/sales/collections")!;
const retrySalesInvoiceHandler = routes.get("POST /staff/dashboard/sales/invoices/:bookingId/retry")!;
const partnerInvoiceDocumentHandler = routes.get("GET /partner/package-bookings/:bookingId/invoice-document")!;
const assignIncentiveStaffHandler = routes.get("PUT /partner/package-bookings/:bookingId/incentive-staff")!;

function staff(
  id: number,
  gymId: number | null,
  staffCategory = "sales_experts",
  permissions = ["crm.billing", "sales.dashboard", "sales.target"],
): Staff {
  return {
    id,
    email: `staff-${id}@example.test`,
    name: `Staff ${id}`,
    gymId,
    staffCategory,
    permissions,
    isActive: true,
    archivedAt: null,
  };
}
function packageBooking(
  id: number,
  staffId: number | null,
  gymId: number,
  status = "paid",
  durationDays: number | null = 30,
): Enrollment {
  return {
    id,
    enrolledByStaffId: staffId,
    incentiveStaffId: null,
    memberName: `Member ${id}`,
    mobile: `90000000${String(id).padStart(2, "0")}`,
    gymId,
    gymName: `Branch ${gymId}`,
    packageName: `Package ${id}`,
    serviceName: "Membership",
    amountInr: 1000,
    status,
    startDate: "2026-11-18",
    durationDays,
    createdAt: new Date(`2026-11-${String(id).padStart(2, "0")}T10:00:00.000Z`),
  };
}
function ptMembership(id: number, staffId: number, gymId: number): Enrollment {
  return {
    id,
    staffId,
    memberName: `PT Member ${id}`,
    mobile: `91111111${String(id).padStart(2, "0")}`,
    gymId,
    gymName: `Branch ${gymId}`,
    packageName: `PT Package ${id}`,
    amountPaidInr: 2000,
    paymentStatus: "paid",
    startDate: "2026-11-18",
    endDate: "2026-12-17",
    createdAt: new Date(`2026-11-${String(id).padStart(2, "0")}T11:00:00.000Z`),
  };
}
async function invoke(
  handler: Handler,
  staffId?: number,
  body: Record<string, unknown> = {},
): Promise<Result> {
  const result: Result = { status: 200, body: undefined };
  await handler(
    { session: staffId === undefined ? {} : { staffId }, body, query: {} },
    {
      status(code: number) {
        result.status = code;
        return this;
      },
      json(responseBody: unknown) {
        result.body = responseBody;
        return this;
      },
    },
  );
  return result;
}

async function invokeWithQuery(
  handler: Handler,
  staffId: number,
  query: Record<string, unknown>,
): Promise<Result> {
  const result: Result = { status: 200, body: undefined };
  await handler(
    { session: { staffId }, query, body: {} },
    {
      status(code: number) {
        result.status = code;
        return this;
      },
      json(responseBody: unknown) {
        result.body = responseBody;
        return this;
      },
    },
  );
  return result;
}

test("staff billing can view online purchases from every checkout source in its assigned branch", async () => {
  state.staff = [staff(7, 3)];
  state.packageBookings = [
    { ...packageBooking(22, 8, 3), name: "Branch Sales Expert" },
    { ...packageBooking(23, null, 3), name: "Online Checkout" },
    packageBooking(24, 8, 4),
  ];

  const result = await invoke(branchPackageBookingsHandler, 7);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.map((row: { id: number }) => row.id), [22, 23]);
  assert.equal(result.body[0].createdAt, state.packageBookings[0]?.createdAt.toISOString());
});

test("staff without billing permission cannot list branch-wide online purchases", async () => {
  state.staff = [staff(7, 3, "sales_experts", ["sales.dashboard"])];
  state.packageBookings = [packageBooking(22, 8, 3)];

  const result = await invoke(branchPackageBookingsHandler, 7);
  assert.equal(result.status, 403);
});

async function assignIncentiveStaffRequest(
  bookingId: number,
  staffId: number | null,
  partnerId = 10,
): Promise<Result> {
  const result: Result = { status: 200, body: undefined };
  await assignIncentiveStaffHandler(
    {
      session: { partnerId },
      params: { bookingId: String(bookingId) },
      body: { staffId },
    },
    {
      status(code: number) {
        result.status = code;
        return this;
      },
      json(responseBody: unknown) {
        result.body = responseBody;
        return this;
      },
    },
  );
  return result;
}

async function partnerInvoiceDocumentRequest(
  bookingId: number,
  ownerPartnerId: number | null,
  status = "paid",
  deliveryChannel?: "email" | "whatsapp",
): Promise<Result> {
  const result: Result = { status: 200, body: undefined };
  state.packageBookings = [{
    ...packageBooking(bookingId, null, 3, status),
    ownerPartnerId,
  }];
  const handler = deliveryChannel
    ? routes.get("POST /partner/package-bookings/:bookingId/invoice-delivery")!
    : partnerInvoiceDocumentHandler;
  await handler(
    {
      session: { partnerId: 10 },
      params: { bookingId: String(bookingId) },
      body: { channel: deliveryChannel },
      protocol: "https",
      get: () => "example.test",
    },
    {
      status(code: number) {
        result.status = code;
        return this;
      },
      json(responseBody: unknown) {
        result.body = responseBody;
        return this;
      },
    },
  );
  return result;
}

async function createBookingRequest(
  sessionStaffId: number,
  body: Record<string, unknown>,
): Promise<Result> {
  const result: Result = { status: 200, body: undefined };
  await createBookingHandler(
    {
      session: { staffId: sessionStaffId },
      body,
      get: () => "example.test",
    },
    {
      status(code: number) {
        result.status = code;
        return this;
      },
      json(body: unknown) {
        result.body = body;
        return this;
      },
    },
  );
  return result;
}

async function crmPackagesRequest(sessionStaffId: number, gymId: number): Promise<Result> {
  const result: Result = { status: 200, body: undefined };
  await crmPackagesHandler(
    { session: { staffId: sessionStaffId }, query: { gymId: String(gymId) } },
    {
      status(code: number) {
        result.status = code;
        return this;
      },
      json(body: unknown) {
        result.body = body;
        return this;
      },
    },
  );
  return result;
}

test("CRM package list includes only local plans assigned to that branch", async () => {
  state.staff = [staff(7, 3)];
  state.gyms = [{ id: 3, name: "Branch 3", slug: "branch-3", yoactivBranchId: "branch-3" }];
  state.memberships = [
    {
      id: 5,
      name: "Branch 3 Plan",
      tagline: "Local plan",
      billingPeriod: "quarterly",
      priceInr: 2300,
      imageUrl: "/plan.webp",
      crmGymIds: [3],
    },
    {
      id: 6,
      name: "Branch 4 Plan",
      tagline: "",
      billingPeriod: "annual",
      priceInr: 9000,
      imageUrl: "",
      crmGymIds: [4],
    },
  ];

  const response = await crmPackagesRequest(7, 3);
  assert.equal(response.status, 200);
  assert.deepEqual(
    response.body.map((pkg: { id: number }) => pkg.id),
    [101, -1_000_005],
  );
  assert.deepEqual(response.body[1], {
    id: -1_000_005,
    serviceName: "Membership Plan",
    name: "Branch 3 Plan",
    amountInr: 2300,
    sessions: null,
    duration: "3 Months",
    pt: false,
    description: "Local plan",
    imageUrl: "/plan.webp",
  });
});

test("CRM can list assigned local plans for a branch without YoActiv mapping", async () => {
  state.staff = [staff(7, 3)];
  state.gyms = [{ id: 3, name: "Branch 3", slug: "branch-3" }];
  state.memberships = [
    {
      id: 5,
      name: "Local Plan",
      tagline: "",
      billingPeriod: "monthly",
      priceInr: 1200,
      imageUrl: "",
      crmGymIds: [3],
    },
  ];

  const response = await crmPackagesRequest(7, 3);
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.map((pkg: { name: string }) => pkg.name), ["Local Plan"]);
});

test("CRM preserves custom PT sessions and one-time fee duration for local plans", async () => {
  state.staff = [staff(7, 3)];
  state.gyms = [{ id: 3, name: "Branch 3", slug: "branch-3" }];
  state.memberships = [
    {
      id: 5,
      name: "Personal Training - 1 Month - 12 Sessions",
      tagline: "",
      billingPeriod: "monthly",
      priceInr: 40000,
      imageUrl: "",
      crmGymIds: [3],
      packageType: "personal_training",
      serviceName: "Personal Training",
      durationLabel: "1 Month",
      sessionCount: 12,
    },
    {
      id: 6,
      name: "Transfer Fee",
      tagline: "",
      billingPeriod: "monthly",
      priceInr: 3000,
      imageUrl: "",
      crmGymIds: [3],
      packageType: "one_time_fee",
      serviceName: "Transfer Fee",
      durationLabel: "One-time",
      sessionCount: null,
    },
  ];

  const response = await crmPackagesRequest(7, 3);
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, [
    {
      id: -1_000_005,
      serviceName: "Personal Training",
      name: "Personal Training - 1 Month - 12 Sessions",
      amountInr: 40000,
      sessions: 12,
      duration: "1 Month",
      pt: true,
      description: "",
      imageUrl: "",
    },
    {
      id: -1_000_006,
      serviceName: "Transfer Fee",
      name: "Transfer Fee",
      amountInr: 3000,
      sessions: null,
      duration: "One-time",
      pt: false,
      description: "",
      imageUrl: "",
    },
  ]);
});

function staffBookingBody(gymId: number): Record<string, unknown> {
  return {
    gymId,
    packageId: 101,
    name: "Member Example",
    mobile: "9000000000",
    startDate: "2026-11-18",
    staffEnrollment: true,
  };
}

function trainerStaff(id: number, gymId: number | null): Staff {
  return staff(id, gymId, "general_trainer", ["pt.manage"]);
}

function todayInIndia(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

test("enrollments stay limited to the signed-in staff member and assigned branch", async () => {
  state.staff = [staff(7, 3), staff(8, 3)];
  state.packageBookings = [
    packageBooking(1, 7, 3),
    packageBooking(2, 8, 3),
    packageBooking(3, 7, 4),
    packageBooking(4, null, 3),
    packageBooking(5, 7, 3, "failed"),
    packageBooking(6, 7, 3, "paid", null),
  ];
  state.ptMemberships = [
    ptMembership(11, 7, 3),
    ptMembership(12, 8, 3),
    ptMembership(13, 7, 4),
  ];
  state.enrollmentReads = 0;

  const response = await invoke(enrollmentHandler, 7);
  assert.equal(response.status, 200);
  assert.deepEqual(
    response.body.map((row: { id: number; kind: string }) => [row.kind, row.id]),
    [["pt", 11], ["gym", 6], ["gym", 1]],
  );
  assert.equal(
    response.body.find((row: { id: number }) => row.id === 1).endDate,
    "2026-12-17",
  );
  assert.equal(
    response.body.find((row: { id: number }) => row.id === 6).endDate,
    null,
  );
  assert.equal(state.enrollmentReads, 2);
});

test("staff enrollment records the signed-in staff member as owner", async () => {
  state.staff = [staff(7, 3), staff(8, 3)];
  state.gyms = [{ id: 3, name: "Branch 3", yoactivBranchId: "branch-3" }];
  state.insertedPackageBookings = [];
  const body = staffBookingBody(3);
  body.enrolledByStaffId = 8;

  const response = await createBookingRequest(7, body);

  assert.equal(response.status, 200);
  assert.equal(state.insertedPackageBookings.length, 1);
  assert.equal(state.insertedPackageBookings[0].enrolledByStaffId, 7);
  assert.equal(state.insertedPackageBookings[0].gymId, 3);
});

test("staff enrollment targeting another branch is rejected before enrollment creation", async () => {
  state.staff = [staff(7, 3)];
  state.gyms = [{ id: 4, name: "Branch 4", yoactivBranchId: "branch-4" }];
  state.insertedPackageBookings = [];

  assert.deepEqual(await createBookingRequest(7, staffBookingBody(4)), {
    status: 403,
    body: { error: "Enrollments are limited to your assigned branch" },
  });
  assert.equal(state.insertedPackageBookings.length, 0);
});

test("staff membership enrollment requires Sales category and CRM billing permission", async () => {
  state.staff = [staff(7, 3, "sales_experts", [])];
  state.gyms = [{ id: 3, name: "Branch 3", yoactivBranchId: "branch-3" }];
  state.insertedPackageBookings = [];

  assert.deepEqual(await createBookingRequest(7, staffBookingBody(3)), {
    status: 403,
    body: { error: "Permission denied", required: "crm.billing" },
  });
  assert.deepEqual(await invoke(salesDashboardHandler, 7), {
    status: 403,
    body: { error: "Permission denied", required: "sales.dashboard" },
  });
  assert.deepEqual(await invoke(retrySalesInvoiceHandler, 7), {
    status: 403,
    body: { error: "Permission denied", required: "crm.billing" },
  });
  assert.deepEqual(await crmPackagesRequest(7, 3), {
    status: 403,
    body: { error: "Permission denied", required: "crm.billing" },
  });
  assert.equal(state.insertedPackageBookings.length, 0);

  // Sales 360 is its own switch: on without Billing still loads the dashboard.
  state.staff = [staff(7, 3, "sales_experts", ["sales.dashboard"])];
  assert.notEqual((await invoke(salesDashboardHandler, 7)).status, 403,
    "sales.dashboard alone must open Sales 360 data");

  state.staff = [staff(8, 3, "maintenance", ["lead.manage"])];
  assert.deepEqual(await createBookingRequest(8, staffBookingBody(3)), {
    status: 403,
    body: { error: "Staff membership sales are limited to Sales and branch manager accounts" },
  });
  assert.deepEqual(await crmPackagesRequest(8, 3), {
    status: 403,
    body: { error: "Staff membership sales are limited to Sales and branch manager accounts" },
  });
  assert.equal(state.insertedPackageBookings.length, 0);
});

test("sales dashboard returns only the signed-in staff member's target for this month", async () => {
  const month = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 7);
  const priorMonth = month === "2026-01" ? "2025-12" : `${month.slice(0, 5)}${String(Number(month.slice(5)) - 1).padStart(2, "0")}`;
  state.staff = [staff(7, 3)];
  state.gyms = [{ id: 3, name: "Branch 3" }];
  state.packageBookings = [{
    ...packageBooking(1, 7, 3),
    paidAt: new Date(`${month}-02T12:00:00+05:30`),
  }];
  state.staffSalesTargets = [
    { staffId: 7, month, targetInr: 35_000 },
    { staffId: 8, month, targetInr: 90_000 },
    { staffId: 7, month: priorMonth, targetInr: 12_000 },
  ];

  const response = await invoke(salesDashboardHandler, 7);

  assert.equal(response.status, 200);
  assert.equal(response.body.month, month);
  assert.equal(response.body.summary.targetInr, 35_000);
});

test("sales dashboard includes paid desk bills created by this staff member in their branch", async () => {
  const month = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 7);
  const paidAt = new Date(`${month}-05T10:30:00+05:30`);
  state.staff = [staff(7, 3)];
  state.gyms = [{ id: 3, name: "Branch 3" }];
  state.packageBookings = [];
  state.memberBillRows = [{
    id: 88,
    memberName: "Member 88",
    item: "Gym Membership · 6 Months",
    amountInr: 8_999,
    paidAt,
    paymentModes: [{ mode: "Cash", amountInr: 8_999 }],
  }];
  state.memberBillTotal = 8_999;
  state.memberBillQueryValues = [];

  const response = await invoke(salesDashboardHandler, 7);

  assert.equal(response.status, 200);
  assert.equal(response.body.summary.collectionsInr, 8_999);
  assert.deepEqual(response.body.recentDeskBills, [{
    id: 88,
    memberName: "Member 88",
    item: "Gym Membership · 6 Months",
    amountInr: 8_999,
    paidAt: paidAt.toISOString(),
    paymentModes: [{ mode: "Cash", amountInr: 8_999 }],
  }]);
  assert.equal(state.memberBillQueryValues.length, 2);
  for (const values of state.memberBillQueryValues) {
    assert.deepEqual(values.slice(0, 2), [3, 7], "desk bills are scoped to assigned gym and signed-in bill creator");
  }
});

test("branch managers see imported branch memberships in Sales 360 without widening Sales staff scope", async () => {
  const today = todayInIndia();
  const from = `${today.slice(0, 7)}-01`;
  state.staff = [staff(7, 3, "club_manager")];
  state.packageBookings = [];
  state.memberBillRows = [];
  state.importedMembershipSales = [{
    gymId: 3,
    memberName: "Imported Member",
    packageName: "Annual Membership",
    amountInr: 24_000,
    saleDate: today,
    at: `${today}T12:00:00+05:30`,
  }];

  const branchResult = await invokeWithQuery(salesCollectionsHandler, 7, { from, to: today });
  assert.equal(branchResult.status, 200);
  assert.deepEqual(branchResult.body.collections, [{
    id: -1,
    memberName: "Imported Member",
    packageName: "Annual Membership",
    amountInr: 24_000,
    paidAt: new Date(`${today}T12:00:00+05:30`).toISOString(),
  }]);

  state.staff = [staff(8, 3, "sales_experts")];
  const salesResult = await invokeWithQuery(salesCollectionsHandler, 8, { from, to: today });
  assert.equal(salesResult.status, 200);
  assert.deepEqual(salesResult.body.collections, []);
});

test("staff without an assigned branch cannot read enrollments or log a download", async () => {
  state.staff = [staff(7, null)];
  state.packageBookings = [packageBooking(1, 7, 3)];
  state.ptMemberships = [ptMembership(11, 7, 3)];
  state.enrollmentReads = 0;
  state.rosterDownloads = [];

  assert.deepEqual(await invoke(enrollmentHandler, 7), {
    status: 403,
    body: { error: "A branch must be assigned to this staff account" },
  });
  assert.deepEqual(await invoke(downloadHandler, 7), {
    status: 403,
    body: { error: "A branch must be assigned to this staff account" },
  });
  assert.equal(state.enrollmentReads, 0);
  assert.deepEqual(state.rosterDownloads, []);
});

test("roster download audit ignores browser identity and branch values", async () => {
  state.staff = [staff(7, 3)];
  state.rosterDownloads = [];
  const response = await invoke(downloadHandler, 7, {
    staffId: 999,
    gymId: 888,
    staffName: "Forged name",
  });
  assert.deepEqual(response, { status: 200, body: { ok: true } });
  assert.deepEqual(state.rosterDownloads, [
    {
      staffId: 7,
      staffName: "Staff 7",
      staffEmail: "staff-7@example.test",
      gymId: 3,
      gymName: "Branch 3",
    },
  ]);
});
test("a session for an unassigned staff account cannot retrieve enrollments", async () => {
  state.staff = [staff(7, 3)];
  state.packageBookings = [packageBooking(1, 7, 3)];
  state.ptMemberships = [ptMembership(11, 7, 3)];
  state.enrollmentReads = 0;

  assert.deepEqual(await invoke(enrollmentHandler, 999), {
    status: 401,
    body: { error: "Unauthorized" },
  });
  assert.equal(state.enrollmentReads, 0);
});

test("trainer dashboard totals include only memberships and attendance from the assigned branch", async () => {
  const today = todayInIndia();
  const dayInMonth = today.slice(8);
  const otherDay = dayInMonth === "01" ? "02" : "01";
  const sameMonthOtherDay = `${today.slice(0, 7)}-${otherDay}`;
  state.staff = [trainerStaff(7, 3), trainerStaff(8, 3)];
  state.gyms = [{ id: 3, name: "Branch 3" }, { id: 4, name: "Branch 4" }];
  state.ptMemberships = [
    ptMembership(11, 7, 3),
    ptMembership(12, 8, 3),
    ptMembership(13, 7, 4),
  ];
  state.ptAttendance = [
    { membershipId: 11, date: today },
    { membershipId: 11, date: sameMonthOtherDay },
    { membershipId: 12, date: today },
    { membershipId: 13, date: today },
    { membershipId: 999, date: today },
  ];
  state.trainerDashboardDataReads = 0;

  const response = await invoke(trainerDashboardHandler, 7);

  assert.equal(response.status, 200);
  assert.equal(response.body.branchName, "Branch 3");
  assert.deepEqual(response.body.summary, {
    ptMembers: 1,
    ptSessionsToday: 1,
    ptSessionsMonth: 2,
  });
  assert.equal(state.trainerDashboardDataReads, 2);
});

test("trainer dashboard returns no data when the staff member has no assigned branch", async () => {
  state.staff = [trainerStaff(7, null)];
  state.ptMemberships = [ptMembership(11, 7, 3)];
  state.ptAttendance = [{ membershipId: 11, date: todayInIndia() }];
  state.trainerDashboardDataReads = 0;

  assert.deepEqual(await invoke(trainerDashboardHandler, 7), {
    status: 403,
    body: { error: "A branch must be assigned to this staff account" },
  });
  assert.equal(state.trainerDashboardDataReads, 0);
});

test("trainer dashboard returns no data when the assigned branch no longer exists", async () => {
  state.staff = [trainerStaff(7, 3)];
  state.gyms = [{ id: 4, name: "Branch 4" }];
  state.ptMemberships = [ptMembership(11, 7, 3)];
  state.ptAttendance = [{ membershipId: 11, date: todayInIndia() }];
  state.trainerDashboardDataReads = 0;

  assert.deepEqual(await invoke(trainerDashboardHandler, 7), {
    status: 403,
    body: { error: "The assigned branch is unavailable" },
  });
  assert.equal(state.trainerDashboardDataReads, 0);
});

test("partner owner assigns incentive credit without making a member purchase staff-owned", async () => {
  state.gyms = [
    { id: 3, name: "Branch 3", ownerPartnerId: 10 },
    { id: 4, name: "Branch 4", ownerPartnerId: 20 },
  ];
  state.staff = [staff(7, 3), staff(8, 4), staff(9, 3, "maintenance")];
  state.packageBookings = [packageBooking(50, null, 3, "paid")];

  assert.deepEqual(await assignIncentiveStaffRequest(50, 7), {
    status: 200,
    body: { ok: true, incentiveStaffId: 7 },
  });
  assert.equal(state.packageBookings[0].incentiveStaffId, 7);
  assert.equal(state.packageBookings[0].enrolledByStaffId, null);
  assert.equal(state.packageBookings[0].status, "paid");
  assert.equal(state.packageBookings[0].amountInr, 1000);
});

test("online invoice PDF links require a paid purchase in the signed-in owner's branch", async () => {
  assert.deepEqual(await partnerInvoiceDocumentRequest(80, 10), {
    status: 200,
    body: { url: "https://example.test/invoice.pdf" },
  });
  assert.equal((await partnerInvoiceDocumentRequest(80, 20)).status, 404);
  assert.equal((await partnerInvoiceDocumentRequest(80, 10, "pending")).status, 404);
});

test("online invoice delivery is restricted to paid purchases in the owner's branch", async () => {
  for (const channel of ["email", "whatsapp"] as const) {
    assert.deepEqual(await partnerInvoiceDocumentRequest(80, 10, "paid", channel), {
      status: 200,
      body: { status: "sent" },
    });
    assert.equal((await partnerInvoiceDocumentRequest(80, 20, "paid", channel)).status, 404);
    assert.equal((await partnerInvoiceDocumentRequest(80, 10, "pending", channel)).status, 404);
  }
});

test("incentive assignment rejects unowned branches, unpaid purchases, and ineligible staff", async () => {
  state.gyms = [{ id: 3, name: "Branch 3", ownerPartnerId: 10 }];
  state.staff = [
    staff(7, 3),
    staff(8, 4),
    staff(9, 3, "maintenance"),
    { ...staff(10, 3), isActive: false },
  ];
  state.packageBookings = [
    packageBooking(50, null, 3, "paid"),
    packageBooking(51, null, 3, "pending"),
    packageBooking(52, null, 4, "paid"),
  ];

  assert.equal((await assignIncentiveStaffRequest(50, 8)).status, 400);
  assert.equal((await assignIncentiveStaffRequest(50, 9)).status, 400);
  assert.equal((await assignIncentiveStaffRequest(50, 10)).status, 400);
  assert.equal((await assignIncentiveStaffRequest(51, 7)).status, 409);
  assert.equal((await assignIncentiveStaffRequest(52, 7)).status, 404);
});
