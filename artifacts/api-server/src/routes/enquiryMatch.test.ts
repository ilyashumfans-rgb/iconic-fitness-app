import assert from "node:assert/strict";
import { test } from "node:test";
import { build, type Plugin } from "esbuild";

type Handler = (req: any, res: any) => Promise<void>;
const routes = new Map<string, ((...args: any[]) => unknown)[]>();
const state = {
  query: "",
  values: [] as unknown[],
  queryHistory: [] as Array<{ text: string; values: unknown[] }>,
  rows: [] as Array<{
    name: string;
    email: string;
    countryCode: string;
    gender: "Male" | "Female" | null;
    locality: string;
    salesRep: string;
  }>,
  lookupRows: [] as Array<{
    kind: "member" | "enquiry";
    name: string;
    branchName: string;
    followedBy: string;
    gymId: number | null;
    leadId: number | null;
    yoactivBranchId: number | null;
  }>,
  scopedRows: [] as Array<{
    kind: "member" | "enquiry";
    name: string;
    branchName: string;
    followedBy: string;
    gymId: number | null;
    leadId: number | null;
    yoactivBranchId: number | null;
  }>,
  gym: null as { id: number; name: string; yoactivBranchId: number | null } | null,
  staff: null as { id: number; gymId: number | null } | null,
  yoactivMember: null as null | {
    name: string;
    memberships: Array<{ branchId: number; branchName: string }>;
  },
  yoactivUnavailable: false,
  requiredPartnerPermission: "",
  requiredStaffPermission: "",
};

const harnessKey = Symbol.for("enquiryMatchRouteTest");
const mocks: Record<string, string> = {
  express: `
    const h = globalThis[Symbol.for("enquiryMatchRouteTest")];
    export function Router() {
      return {
        post(path, ...handlers) {
          h.routes.set("POST " + path, handlers);
          return this;
        },
      };
    }
  `,
  "@workspace/db": `
    const h = globalThis[Symbol.for("enquiryMatchRouteTest")];
    export const pool = {
      async query(text, values) {
        h.state.query = text;
        h.state.values = values;
        h.state.queryHistory.push({ text, values });
        return {
          rows: text.includes("FROM gyms")
            ? text.includes("yoactiv_branch_id = ANY")
              ? [{ id: 7, branchId: 42 }]
              : (h.state.gym ? [h.state.gym] : [])
            : text.includes("WITH candidates AS")
              ? h.state.scopedRows
              : text.includes("WITH profile_candidates")
                ? h.state.lookupRows
                : h.state.rows,
        };
      },
    };
  `,
  "@workspace/api-zod": `
    const mobileBody = {
      safeParse(value) {
        return value && /^[0-9]{10}$/.test(value.mobile)
          ? { success: true, data: value }
          : { success: false };
      },
    };
    export const MatchStaffEnquiryByMobileBody = {
      ...mobileBody,
    };
    export const MatchStaffEnquiryByMobileResponse = { parse: value => value };
    export const LookupPartnerMemberAcrossBranchesBody = { ...mobileBody };
    export const LookupPartnerMemberAcrossBranchesResponse = { parse: value => value };
  `,
  "../lib/partnerAuth": `
    const h = globalThis[Symbol.for("enquiryMatchRouteTest")];
    const pass = (_req, _res, next) => next();
    export const requirePartner = pass;
    export const requirePartnerOwner = pass;
    export const requirePartnerPerm = permission => {
      h.state.requiredPartnerPermission = permission;
      return pass;
    };
  `,
  "../lib/staffAuth": `
    const h = globalThis[Symbol.for("enquiryMatchRouteTest")];
    export const requireStaffPermission = permission => {
      h.state.requiredStaffPermission = permission;
      return (_req, _res, next) => next();
    };
    export async function loadStaffOrUnauthorized() {
      return h.state.staff;
    }
  `,
  "../lib/memberBills": `
    export const ensureMemberBillsTable = async () => {};
  `,
  "../lib/salesMemberProfiles": `
    export const ensureSalesMemberProfilesTable = async () => {};
  `,
  "../lib/yoactiv": `
    const h = globalThis[Symbol.for("enquiryMatchRouteTest")];
    export async function fetchYoactivMemberByMobile() {
      if (h.state.yoactivUnavailable) throw new Error("upstream unavailable");
      return h.state.yoactivMember;
    }
  `,
};

const plugin: Plugin = {
  name: "enquiry-match-route-test",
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
  entryPoints: [new URL("./enquiryMatch.ts", import.meta.url).pathname],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [plugin],
});
await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0]!.text).toString("base64")}`);

function response() {
  return {
    statusCode: 200,
    body: undefined as any,
    status(code: number) { this.statusCode = code; return this; },
    json(body: unknown) { this.body = body; return this; },
  };
}

function reset() {
  state.query = "";
  state.values = [];
  state.queryHistory = [];
  state.rows = [{
    name: "Asha Rao",
    email: "asha@example.com",
    countryCode: "+91",
    gender: "Female",
    locality: "Indiranagar",
    salesRep: "Sales Expert",
  }];
  state.lookupRows = [
    {
      kind: "member",
      name: "Asha Rao",
      branchName: "Indiranagar",
      followedBy: "Sales Expert",
      gymId: 7,
      leadId: null,
      yoactivBranchId: 42,
    },
    {
      kind: "enquiry",
      name: "Asha Rao",
      branchName: "Koramangala",
      followedBy: "Branch Sales",
      gymId: 9,
      leadId: 91,
      yoactivBranchId: 43,
    },
  ];
  state.scopedRows = [
    {
      kind: "member",
      name: "Asha Rao",
      branchName: "Indiranagar",
      followedBy: "Sales Expert",
      gymId: 7,
      leadId: null,
      yoactivBranchId: null,
    },
    {
      kind: "enquiry",
      name: "Asha Rao",
      branchName: "Indiranagar",
      followedBy: "Sales Expert",
      gymId: 7,
      leadId: 73,
      yoactivBranchId: null,
    },
  ];
  state.gym = { id: 7, name: "Indiranagar", yoactivBranchId: 42 };
  state.staff = { id: 12, gymId: 7 };
  state.yoactivMember = {
    name: "Asha Rao",
    memberships: [
      { branchId: 42, branchName: "YoActiv Indiranagar" },
      { branchId: 44, branchName: "Electronic City" },
    ],
  };
  state.yoactivUnavailable = false;
}

test("staff enquiry match searches by mobile across branches and returns only form fields", async () => {
  reset();
  const handlers = routes.get("POST /staff/enquiry-match")!;
  assert.equal(handlers.length, 2);
  const res = response();
  await (handlers.at(-1) as Handler)({ body: { mobile: "9876543210" } }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.match, state.rows[0]);
  assert.deepEqual(state.values, ["9876543210"]);
  assert.match(state.query, /FROM leads l/);
  assert.match(state.query, /ORDER BY l\.created_at DESC/);
  assert.doesNotMatch(state.query, /l\.gym_id\s*=/);
});

test("partner enquiry match has owner-only access middleware", async () => {
  const handlers = routes.get("POST /partner/enquiry-match")!;
  assert.equal(handlers.length, 3);
});

test("partner mobile lookup searches member and enquiry records across branches with minimal fields", async () => {
  reset();
  assert.equal(state.requiredPartnerPermission, "members.view");
  const handlers = routes.get("POST /partner/member-lookup")!;
  assert.equal(handlers.length, 3);
  const res = response();
  await (handlers.at(-1) as Handler)({ body: { mobile: "9876543210" } }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.matches, [
    {
      kind: "member",
      name: "Asha Rao",
      branchName: "Indiranagar",
      followedBy: "Sales Expert",
      gymId: 7,
      leadId: null,
    },
    {
      kind: "member",
      name: "Asha Rao",
      branchName: "Electronic City",
      followedBy: "Not assigned",
      gymId: null,
      leadId: null,
    },
    {
      kind: "enquiry",
      name: "Asha Rao",
      branchName: "Koramangala",
      followedBy: "Branch Sales",
      gymId: 9,
      leadId: 91,
    },
  ]);
  assert.equal(res.body.yoactivLookupUnavailable, false);
  const lookupQuery = state.queryHistory.find(({ text }) => text.includes("WITH profile_candidates"));
  assert.deepEqual(lookupQuery?.values, ["9876543210"]);
  assert.match(lookupQuery?.text ?? "", /FROM sales_member_profiles/);
  assert.match(lookupQuery?.text ?? "", /FROM member_bills/);
  assert.match(lookupQuery?.text ?? "", /FROM package_bookings/);
  assert.match(lookupQuery?.text ?? "", /FROM leads l/);
  assert.doesNotMatch(lookupQuery?.text ?? "", /owner_partner_id\s*=/);
  assert.doesNotMatch(lookupQuery?.text ?? "", /email/i);
});

test("invalid mobile numbers are rejected without querying leads", async () => {
  reset();
  const res = response();
  await (routes.get("POST /staff/enquiry-match")!.at(-1) as Handler)(
    { body: { mobile: "123" } },
    res,
  );

  assert.equal(res.statusCode, 400);
  assert.deepEqual(state.values, []);
});

test("partner mobile lookup rejects invalid numbers without querying", async () => {
  reset();
  const res = response();
  await (routes.get("POST /partner/member-lookup")!.at(-1) as Handler)(
    { body: { mobile: "123" } },
    res,
  );

  assert.equal(res.statusCode, 400);
  assert.deepEqual(state.values, []);
});

test("partner mobile lookup marks results partial when the live directory is unavailable", async () => {
  reset();
  state.yoactivUnavailable = true;
  const res = response();
  await (routes.get("POST /partner/member-lookup")!.at(-1) as Handler)(
    { body: { mobile: "9876543210" } },
    res,
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.yoactivLookupUnavailable, true);
  assert.deepEqual(
    res.body.matches.map(({ kind, branchName }: { kind: string; branchName: string }) => ({ kind, branchName })),
    [
      { kind: "member", branchName: "Indiranagar" },
      { kind: "enquiry", branchName: "Koramangala" },
    ],
  );
});

test("staff mobile lookup returns only its assigned branch member and enquiry", async () => {
  reset();
  assert.equal(state.requiredStaffPermission, "clients.manage");
  const handlers = routes.get("POST /staff/member-lookup")!;
  assert.equal(handlers.length, 2);
  const res = response();
  await (handlers.at(-1) as Handler)({ body: { mobile: "9876543210" } }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(
    res.body.matches.map(({ kind, name, branchName }: { kind: string; name: string; branchName: string }) => ({ kind, name, branchName })),
    [
      { kind: "member", name: "Asha Rao", branchName: "Indiranagar" },
      { kind: "enquiry", name: "Asha Rao", branchName: "Indiranagar" },
    ],
  );
  assert.equal(res.body.matches[0].gymId, 7);
  assert.equal(res.body.matches[1].leadId, 73);
  assert.equal(res.body.yoactivLookupUnavailable, false);
  assert.deepEqual(state.values, ["9876543210", 7, "Indiranagar"]);
  assert.match(state.query, /p\.gym_id = \$2/);
  assert.match(state.query, /b\.gym_id = \$2/);
  assert.match(state.query, /l\.gym_id = \$2/);
  assert.doesNotMatch(state.query, /owner_partner_id\s*=/);
});

test("staff mobile lookup rejects users without an assigned branch", async () => {
  reset();
  state.staff = { id: 12, gymId: null };
  const res = response();
  await (routes.get("POST /staff/member-lookup")!.at(-1) as Handler)(
    { body: { mobile: "9876543210" } },
    res,
  );

  assert.equal(res.statusCode, 403);
  assert.deepEqual(state.values, []);
});
