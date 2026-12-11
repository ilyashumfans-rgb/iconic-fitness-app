import { Router, type IRouter, type Request, type Response, type RequestHandler } from "express";
import { eq } from "drizzle-orm";
import {
  ListClientRenewalPlansResponse,
  CreateClientRenewalCheckoutBody,
  CreateClientRenewalFollowupBody,
  ExportClientRenewalsResponse,
  ListClientRenewalFollowupsResponse,
  ListClientRenewalFollowupsResponseItem,
  ListClientRenewalHistoryResponse,
  ListClientRenewalsResponse,
} from "@workspace/api-zod";
import type { ClientRenewalCheckout } from "@workspace/api-zod";
import { db, gymsTable } from "@workspace/db";
import { z } from "zod";
import { requireAdmin } from "../lib/adminAuth";
import { requirePartner, requirePartnerPerm } from "../lib/partnerAuth";
import { hasStaffPermission, loadStaffOrUnauthorized, requireStaffPermission } from "../lib/staffAuth";
import {
  applyPackagePref,
  isPackageVisible,
  packagePrefs,
} from "../lib/yoactivPackagePrefs";
import {
  fetchYoactivPackages,
  resolveBranchTarget,
  yoactivConfigured,
} from "../lib/yoactiv";
import { packageDurationDays } from "../lib/packageMembershipDates";
import {
  ELECTRONIC_CITY_PLANS,
  ELECTRONIC_CITY_SLUG,
} from "../lib/electronicCityMembership";
import {
  buildClientRenewalsDashboard,
  createClientRenewalFollowup,
  listClientRenewalFollowups,
  renewalClientExists,
  type RenewalGym,
} from "../lib/clientRenewalStore";
import {
  RenewalCheckoutError,
  startClientRenewalCheckout,
} from "../lib/clientRenewalCheckout";

const router: IRouter = Router();
const PORTALS = ["admin", "partner", "staff"] as const;
type Portal = (typeof PORTALS)[number];
type Actor = {
  role: Portal;
  id: number;
  name: string;
  staffId: number | null;
};
type RenewalScope = {
  gyms: RenewalGym[];
  selectedGymId?: number;
  actor: Actor;
};

const BUCKETS = new Set([
  "all",
  "active",
  "expiring_today",
  "expiring_1_7",
  "expiring_8_15",
  "expiring_16_30",
  "expired",
  "renewed",
  "missing_expiry",
  "overdue_followup",
]);
const checkoutResponseSchema = z.object({
  renewalId: z.number().int().positive(),
  packageBookingId: z.number().int().positive(),
  status: z.literal("pending"),
  planName: z.string(),
  durationDays: z.number().int().positive(),
  startDate: z.string(),
  expiryDate: z.string(),
  listedPriceInr: z.number().nonnegative(),
  discountInr: z.number().nonnegative(),
  amountInr: z.number().positive(),
  paymentMode: z.enum(["yoactiv_hosted", "airpay_hosted"]),
  paymentReference: z.string(),
  paymentUrl: z.string().url(),
});

function rawValue(value: unknown): string | undefined {
  const item = Array.isArray(value) ? value[0] : value;
  return typeof item === "string" ? item : undefined;
}

function positiveInteger(value: unknown): number | null {
  const raw = rawValue(value);
  if (raw === undefined || raw.trim() === "") return null;
  const number = Number(raw);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function readPositiveQuery(
  req: Request,
  res: Response,
  name: string,
  fallback: number,
  maximum: number,
): number | null {
  const raw = rawValue(req.query[name]);
  if (raw === undefined) return fallback;
  const value = positiveInteger(raw);
  if (value === null || value > maximum) {
    res.status(400).json({ error: `Invalid ${name}.` });
    return null;
  }
  return value;
}

function pathText(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function access(portal: Portal): RequestHandler[] {
  if (portal === "admin") return [requireAdmin];
  if (portal === "partner") {
    return [requirePartner, requirePartnerPerm("bookings")];
  }
  return [requireStaffPermission("client_renewals.manage")];
}

async function resolveRenewalScope(
  req: Request,
  res: Response,
  portal: Portal,
  requiredGymId?: number,
): Promise<RenewalScope | null> {
  const requestedGymRaw = rawValue(req.query.gymId);
  let selectedGymId: number | undefined;
  if (requestedGymRaw !== undefined) {
    selectedGymId = positiveInteger(requestedGymRaw) ?? undefined;
    if (!selectedGymId) {
      res.status(400).json({ error: "A valid gymId is required." });
      return null;
    }
  }
  if (requiredGymId !== undefined) selectedGymId = requiredGymId;

  let rows: Array<{
    id: number;
    name: string;
    slug: string;
    area: string | null;
    yoactivBranchId: number | null;
  }> = [];
  let actor: Actor;

  if (portal === "admin") {
    const adminId = req.session.adminId;
    if (!adminId) {
      res.status(401).json({ error: "Unauthorized" });
      return null;
    }
    rows = await db
      .select({
        id: gymsTable.id,
        name: gymsTable.name,
        slug: gymsTable.slug,
        area: gymsTable.area,
        yoactivBranchId: gymsTable.yoactivBranchId,
      })
      .from(gymsTable);
    actor = {
      role: portal,
      id: adminId,
      name: req.session.adminName || "Admin",
      staffId: null,
    };
  } else if (portal === "partner") {
    const partnerId = req.session.partnerId;
    if (!partnerId) {
      res.status(401).json({ error: "Unauthorized" });
      return null;
    }
    rows = await db
      .select({
        id: gymsTable.id,
        name: gymsTable.name,
        slug: gymsTable.slug,
        area: gymsTable.area,
        yoactivBranchId: gymsTable.yoactivBranchId,
      })
      .from(gymsTable)
      .where(eq(gymsTable.ownerPartnerId, partnerId));
    actor = {
      role: portal,
      id: partnerId,
      name: req.session.partnerName || "Partner",
      staffId: null,
    };
  } else {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return null;
    if (!hasStaffPermission(staff.permissions, "client_renewals.manage")) {
      res.status(403).json({ error: "Sales client access is not enabled for this account." });
      return null;
    }
    if (staff.gymId === null) {
      res.status(403).json({ error: "An admin must assign a branch first." });
      return null;
    }
    rows = await db
      .select({
        id: gymsTable.id,
        name: gymsTable.name,
        slug: gymsTable.slug,
        area: gymsTable.area,
        yoactivBranchId: gymsTable.yoactivBranchId,
      })
      .from(gymsTable)
      .where(eq(gymsTable.id, staff.gymId));
    actor = {
      role: portal,
      id: staff.id,
      name: staff.name,
      staffId: staff.id,
    };
  }

  const gyms: RenewalGym[] = rows.map((gym) => ({
    id: gym.id,
    name: gym.name.trim(),
    slug: gym.slug,
    area: gym.area?.trim() || gym.name.trim(),
    yoactivBranchId: gym.yoactivBranchId,
  }));
  if (selectedGymId !== undefined && !gyms.some((gym) => gym.id === selectedGymId)) {
    res.status(403).json({ error: "Not allowed to access this branch." });
    return null;
  }
  if (requiredGymId !== undefined && !gyms.some((gym) => gym.id === requiredGymId)) {
    res.status(403).json({ error: "Not allowed to access this branch." });
    return null;
  }
  return {
    gyms,
    selectedGymId,
    actor,
  };
}

function parseDateOnly(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  const date = value instanceof Date
    ? value.toISOString().slice(0, 10)
    : typeof value === "string"
      ? value
      : "";
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) ||
    new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
  ) {
    return undefined;
  }
  return date;
}

function memberIdFromClientKey(clientKey: string): number | null {
  const match = /^directory:(\d+)$/.exec(clientKey);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function reportQuery(
  req: Request,
  res: Response,
): {
  search: string;
  status: string;
  view: "current" | "history";
  page: number;
  pageSize: number;
} | null {
  const search = rawValue(req.query.search) ?? "";
  if (search.length > 120) {
    res.status(400).json({ error: "Search text is too long." });
    return null;
  }
  const status = rawValue(req.query.status) ?? "all";
  if (!BUCKETS.has(status)) {
    res.status(400).json({ error: "Invalid renewal status filter." });
    return null;
  }
  const view = rawValue(req.query.view) ?? "current";
  if (view !== "current" && view !== "history") {
    res.status(400).json({ error: "Invalid view." });
    return null;
  }
  const page = readPositiveQuery(req, res, "page", 1, 1_000_000);
  if (page === null) return null;
  const pageSize = readPositiveQuery(req, res, "pageSize", 50, 200);
  if (pageSize === null) return null;
  return { search, status, view, page, pageSize };
}

for (const portal of PORTALS) {
  const root = `/${portal}/client-renewals`;
  const middleware = access(portal);

  router.get(
    `${root}/:gymId/plans`,
    ...middleware,
    async (req: Request, res: Response): Promise<void> => {
      const gymId = positiveInteger(req.params.gymId);
      if (!gymId) {
        res.status(400).json({ error: "Invalid branch." });
        return;
      }
      const scope = await resolveRenewalScope(req, res, portal, gymId);
      if (!scope) return;
      const gym = scope.gyms.find((candidate) => candidate.id === gymId)!;
      if (gym.slug === ELECTRONIC_CITY_SLUG) {
        res.json(
          ListClientRenewalPlansResponse.parse(
            ELECTRONIC_CITY_PLANS.map((plan) => ({
              packageId: plan.id,
              name: plan.name,
              serviceName: plan.serviceName,
              listedPriceInr: plan.amountInr,
              durationDays: plan.durationDays,
            })),
          ),
        );
        return;
      }
      if (!gym.yoactivBranchId || !yoactivConfigured()) {
        res.status(409).json({ error: "Online membership plans aren't available for this branch." });
        return;
      }
      try {
        const target = await resolveBranchTarget(gym.yoactivBranchId);
        if (!target || target.branchId !== gym.yoactivBranchId) {
          res.status(409).json({ error: "Online membership plans aren't available for this branch." });
          return;
        }
        const [packages, preferences] = await Promise.all([
          fetchYoactivPackages(gym.yoactivBranchId),
          packagePrefs(gym.yoactivBranchId),
        ]);
        const plans = packages
          .filter((plan) =>
            !plan.pt &&
            isPackageVisible(plan.id, preferences) &&
            Number.isFinite(plan.amountInr) &&
            plan.amountInr > 0,
          )
          .map((rawPlan) => {
            const plan = applyPackagePref(rawPlan, preferences);
            return {
              packageId: String(plan.id),
              name: plan.name,
              serviceName: plan.serviceName,
              listedPriceInr: Math.round(plan.amountInr),
              durationDays: packageDurationDays(plan.duration) ?? 0,
            };
          })
          .filter((plan) => plan.durationDays > 0);
        res.json(ListClientRenewalPlansResponse.parse(plans));
      } catch (error) {
        req.log.error({ err: error, gymId }, "Could not load membership plans for renewal");
        res.status(502).json({ error: "Could not load membership plans right now." });
      }
    },
  );

  router.get(
    `${root}/export`,
    ...middleware,
    async (req: Request, res: Response): Promise<void> => {
      const scope = await resolveRenewalScope(req, res, portal);
      if (!scope) return;
      const filters = reportQuery(req, res);
      if (!filters) return;
      const result = await buildClientRenewalsDashboard({
        gyms: scope.gyms,
        selectedGymId: scope.selectedGymId,
        search: filters.search,
        status: filters.status,
        view: filters.view,
        page: 1,
        pageSize: 50_000,
      });
      res.json(ExportClientRenewalsResponse.parse(result.rows));
    },
  );

  router.get(
    root,
    ...middleware,
    async (req: Request, res: Response): Promise<void> => {
      const scope = await resolveRenewalScope(req, res, portal);
      if (!scope) return;
      const filters = reportQuery(req, res);
      if (!filters) return;
      const result = await buildClientRenewalsDashboard({
        gyms: scope.gyms,
        selectedGymId: scope.selectedGymId,
        includeUnmappedSourceBranches: portal === "admin",
        ...filters,
      });
      res.json(ListClientRenewalsResponse.parse(result));
    },
  );

  router.get(
    `${root}/:gymId/:clientKey/follow-ups`,
    ...middleware,
    async (req: Request, res: Response): Promise<void> => {
      const gymId = positiveInteger(req.params.gymId);
      const clientKey = pathText(req.params.clientKey);
      if (!gymId || !clientKey || clientKey.length > 180) {
        res.status(400).json({ error: "Invalid client or branch." });
        return;
      }
      const scope = await resolveRenewalScope(req, res, portal, gymId);
      if (!scope) return;
      const gym = scope.gyms.find((candidate) => candidate.id === gymId)!;
      if (!(await renewalClientExists({ gym, clientKey }))) {
        res.status(404).json({ error: "Client not found in this branch." });
        return;
      }
      const sourceBillId = rawValue(req.query.sourceBillId);
      if (sourceBillId !== undefined && sourceBillId.length > 120) {
        res.status(400).json({ error: "Invalid membership reference." });
        return;
      }
      const followups = await listClientRenewalFollowups({
        gymId,
        clientKey,
        sourceBillId,
      });
      res.json(ListClientRenewalFollowupsResponse.parse(followups));
    },
  );

  router.get(
    `${root}/:gymId/:clientKey/history`,
    ...middleware,
    async (req: Request, res: Response): Promise<void> => {
      const gymId = positiveInteger(req.params.gymId);
      const clientKey = pathText(req.params.clientKey);
      if (!gymId || !clientKey || clientKey.length > 180) {
        res.status(400).json({ error: "Invalid client or branch." });
        return;
      }
      const scope = await resolveRenewalScope(req, res, portal, gymId);
      if (!scope) return;
      const gym = scope.gyms.find((candidate) => candidate.id === gymId)!;
      if (!(await renewalClientExists({ gym, clientKey }))) {
        res.status(404).json({ error: "Client not found in this branch." });
        return;
      }
      const result = await buildClientRenewalsDashboard({
        gyms: [gym],
        selectedGymId: gymId,
        status: "all",
        view: "history",
        page: 1,
        pageSize: 50_000,
      });
      res.json(
        ListClientRenewalHistoryResponse.parse(
          result.rows.filter((row) => row.clientKey === clientKey),
        ),
      );
    },
  );

  router.post(
    `${root}/:gymId/:clientKey/follow-ups`,
    ...middleware,
    async (req: Request, res: Response): Promise<void> => {
      const gymId = positiveInteger(req.params.gymId);
      const clientKey = pathText(req.params.clientKey);
      if (!gymId || !clientKey || clientKey.length > 180) {
        res.status(400).json({ error: "Invalid client or branch." });
        return;
      }
      const scope = await resolveRenewalScope(req, res, portal, gymId);
      if (!scope) return;
      const gym = scope.gyms.find((candidate) => candidate.id === gymId)!;
      if (!(await renewalClientExists({ gym, clientKey }))) {
        res.status(404).json({ error: "Client not found in this branch." });
        return;
      }
      const sourceBillId = rawValue(req.query.sourceBillId) ?? "";
      if (sourceBillId.length > 120) {
        res.status(400).json({ error: "Invalid membership reference." });
        return;
      }
      const parsed = CreateClientRenewalFollowupBody.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.message });
        return;
      }
      const nextFollowupAt = parseDateOnly(parsed.data.nextFollowupAt);
      if (nextFollowupAt === undefined) {
        res.status(400).json({ error: "Enter a valid follow-up date." });
        return;
      }
      const created = await createClientRenewalFollowup({
        gymId,
        clientKey,
        memberId: memberIdFromClientKey(clientKey),
        sourceBillId,
        outcome: parsed.data.outcome,
        note: parsed.data.note,
        nextFollowupAt,
        actorRole: portal,
        actorId: scope.actor.id,
        employeeName: scope.actor.name,
      });
      res.status(201).json(
        ListClientRenewalFollowupsResponseItem.parse(created),
      );
    },
  );

  router.post(
    `${root}/:gymId/:clientKey/checkouts`,
    ...middleware,
    async (req: Request, res: Response): Promise<void> => {
      const gymId = positiveInteger(req.params.gymId);
      const clientKey = pathText(req.params.clientKey);
      if (!gymId || !clientKey || clientKey.length > 180) {
        res.status(400).json({ error: "Invalid client or branch." });
        return;
      }
      const scope = await resolveRenewalScope(req, res, portal, gymId);
      if (!scope) return;
      const sourceBillId = rawValue(req.query.sourceBillId);
      if (sourceBillId === undefined || sourceBillId.length > 120) {
        res.status(400).json({ error: "A valid membership reference is required." });
        return;
      }
      const parsed = CreateClientRenewalCheckoutBody.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.message });
        return;
      }
      const gym = scope.gyms.find((candidate) => candidate.id === gymId)!;
      try {
        const checkout = await startClientRenewalCheckout({
          req,
          gym,
          clientKey,
          sourceBillId,
          body: parsed.data,
          actor: scope.actor,
        });
        res.status(201).json(checkoutResponseSchema.parse(checkout) satisfies ClientRenewalCheckout);
      } catch (error) {
        if (error instanceof RenewalCheckoutError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        if (
          typeof error === "object" &&
          error !== null &&
          "statusCode" in error &&
          typeof error.statusCode === "number"
        ) {
          res.status(error.statusCode).json({
            error: error instanceof Error ? error.message : "Could not start the renewal.",
          });
          return;
        }
        req.log.error({ err: error }, "Could not create client renewal checkout");
        res.status(500).json({ error: "Could not start the renewal." });
      }
    },
  );
}

export default router;
