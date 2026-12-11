import { Router, type IRouter, type Request, type Response, type RequestHandler } from "express";
import { eq } from "drizzle-orm";
import {
  AddClientsToGroupBody,
  AddClientsToGroupResponse,
  CreateClientCallLogBody,
  CreateClientGroupBody,
  ListClientCallLogsResponse,
  ListClientCallLogsResponseItem,
  ListClientGroupsResponse,
  ListClientGroupsResponseItem,
  ListClientsResponse,
  UpdateClientStateBody,
  UpdateClientStateResponse,
} from "@workspace/api-zod";
import { db, gymsTable, pool } from "@workspace/db";
import { requireAdmin } from "../lib/adminAuth";
import { requirePartner, requirePartnerPerm } from "../lib/partnerAuth";
import { hasStaffPermission, loadStaffOrUnauthorized, requireStaffPermission } from "../lib/staffAuth";
import {
  addClientsToGroup,
  branchExists,
  clientExists,
  createClientCallLog,
  createClientGroup,
  getClientGroupKind,
  gymsForBranch,
  listClientCallLogs,
  listClientGroups,
  listClientsForBranch,
  partnerBranchGymMap,
  setClientState,
} from "../lib/clientsStore";

const router: IRouter = Router();
const PORTALS = ["admin", "partner", "staff"] as const;
type Portal = (typeof PORTALS)[number];

type ClientScope = {
  portal: Portal;
  branchId: number;
  gymIds: number[];
  actorId: number;
  actorName: string;
};

function queryNumber(value: unknown): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function pathValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

async function resolveScope(
  req: Request,
  res: Response,
  portal: Portal,
): Promise<ClientScope | null> {
  if (portal === "staff") {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return null;
    if (!hasStaffPermission(staff.permissions, "clients.manage")) {
      res.status(403).json({ error: "Sales client access is not enabled for this account." });
      return null;
    }
    if (!staff.gymId) {
      res.status(403).json({ error: "An admin must assign a branch first." });
      return null;
    }
    const [gym] = await db
      .select({ id: gymsTable.id, branchId: gymsTable.yoactivBranchId })
      .from(gymsTable)
      .where(eq(gymsTable.id, staff.gymId));
    if (!gym?.branchId) {
      res.status(403).json({ error: "This branch is not mapped to a member directory." });
      return null;
    }
    return {
      portal,
      branchId: gym.branchId,
      gymIds: [gym.id],
      actorId: staff.id,
      actorName: staff.name,
    };
  }

  const branchId = queryNumber(req.query.branchId);
  if (!branchId) {
    res.status(400).json({ error: "A valid branchId is required." });
    return null;
  }
  if (portal === "admin") {
    if (!(await branchExists(branchId))) {
      res.status(400).json({ error: "Unknown branch." });
      return null;
    }
    const actorId = req.session.adminId;
    if (!actorId) {
      res.status(401).json({ error: "Unauthorized" });
      return null;
    }
    return {
      portal,
      branchId,
      gymIds: await gymsForBranch(branchId),
      actorId,
      actorName: req.session.adminName || "Admin",
    };
  }

  const partnerId = req.session.partnerId;
  if (!partnerId) {
    res.status(401).json({ error: "Unauthorized" });
    return null;
  }
  const ownedBranches = await partnerBranchGymMap(partnerId);
  const gymIds = ownedBranches.get(branchId);
  if (!gymIds) {
    res.status(403).json({ error: "Not allowed to access this branch." });
    return null;
  }
  return {
    portal,
    branchId,
    gymIds,
    actorId: partnerId,
    actorName: req.session.partnerName || "Partner",
  };
}

function requirePortalAccess(portal: Portal): RequestHandler[] {
  if (portal === "admin") return [requireAdmin];
  if (portal === "partner") return [requirePartner, requirePartnerPerm("bookings")];
  return [requireStaffPermission("clients.manage")];
}

for (const portal of PORTALS) {
  const root = `/${portal}/clients`;
  const access = requirePortalAccess(portal);

  router.get(
    root,
    ...access,
    async (req: Request, res: Response): Promise<void> => {
      const scope = await resolveScope(req, res, portal);
      if (!scope) return;
      const includeDeleted = String(req.query.includeDeleted ?? "false") === "true";
      const clients = await listClientsForBranch(
        scope.branchId,
        scope.gymIds,
        includeDeleted,
      );
      res.json(ListClientsResponse.parse(clients));
    },
  );

  router.patch(
    `${root}/state/:clientKey`,
    ...access,
    async (req: Request, res: Response): Promise<void> => {
      const scope = await resolveScope(req, res, portal);
      if (!scope) return;
      const clientKey = pathValue(req.params.clientKey);
      if (!clientKey || clientKey.length > 180) {
        res.status(400).json({ error: "Invalid client key." });
        return;
      }
      const parsed = UpdateClientStateBody.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.message });
        return;
      }
      if (!(await clientExists(scope.branchId, scope.gymIds, clientKey))) {
        res.status(404).json({ error: "Client not found in this branch." });
        return;
      }
      const state = await setClientState({
        branchId: scope.branchId,
        clientKey,
        archived: parsed.data.archived,
        deleted: parsed.data.deleted,
        actorRole: portal,
        actorId: scope.actorId,
      });
      res.json(UpdateClientStateResponse.parse(state));
    },
  );

  router.get(
    `${root}/groups`,
    ...access,
    async (req: Request, res: Response): Promise<void> => {
      const scope = await resolveScope(req, res, portal);
      if (!scope) return;
      res.json(ListClientGroupsResponse.parse(await listClientGroups(scope.branchId)));
    },
  );

  router.post(
    `${root}/groups`,
    ...access,
    async (req: Request, res: Response): Promise<void> => {
      const scope = await resolveScope(req, res, portal);
      if (!scope) return;
      const parsed = CreateClientGroupBody.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.message });
        return;
      }
      try {
        const group = await createClientGroup({
          branchId: scope.branchId,
          name: parsed.data.name,
          kind: parsed.data.kind,
          actorRole: portal,
          actorId: scope.actorId,
        });
        res.status(201).json(ListClientGroupsResponseItem.parse(group));
      } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
          res.status(409).json({ error: "A group with this name already exists." });
          return;
        }
        throw error;
      }
    },
  );

  router.put(
    `${root}/groups/:groupId/members`,
    ...access,
    async (req: Request, res: Response): Promise<void> => {
      const scope = await resolveScope(req, res, portal);
      if (!scope) return;
      const groupId = queryNumber(req.params.groupId);
      if (!groupId) {
        res.status(400).json({ error: "Invalid group ID." });
        return;
      }
      const parsed = AddClientsToGroupBody.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.message });
        return;
      }
      const clients = await listClientsForBranch(scope.branchId, scope.gymIds, true);
      const known = new Set(clients.map((client) => client.clientKey));
      if (parsed.data.clientKeys.some((key) => !known.has(key))) {
        res.status(400).json({ error: "Every selected client must belong to this branch." });
        return;
      }
      const groupKind = await getClientGroupKind(scope.branchId, groupId);
      if (!groupKind) {
        res.status(404).json({ error: "Group not found in this branch." });
        return;
      }
      if (groupKind === "mailer") {
        const clientByKey = new Map(clients.map((client) => [client.clientKey, client]));
        const ineligible = parsed.data.clientKeys.some((key) => {
          const client = clientByKey.get(key);
          return !client?.email || client.profile?.emailConsent !== true;
        });
        if (ineligible) {
          res.status(400).json({
            error: "Mailer lists can only include clients with an email address and recorded email consent.",
          });
          return;
        }
      }
      const group = await addClientsToGroup({
        branchId: scope.branchId,
        groupId,
        clientKeys: [...new Set(parsed.data.clientKeys)],
      });
      if (!group) {
        res.status(404).json({ error: "Group not found in this branch." });
        return;
      }
      res.json(AddClientsToGroupResponse.parse(group));
    },
  );

  router.get(
    `${root}/:clientKey/calls`,
    ...access,
    async (req: Request, res: Response): Promise<void> => {
      const scope = await resolveScope(req, res, portal);
      if (!scope) return;
      const clientKey = pathValue(req.params.clientKey);
      if (!clientKey || clientKey.length > 180) {
        res.status(400).json({ error: "Invalid client key." });
        return;
      }
      if (!(await clientExists(scope.branchId, scope.gymIds, clientKey))) {
        res.status(404).json({ error: "Client not found in this branch." });
        return;
      }
      res.json(ListClientCallLogsResponse.parse(
        await listClientCallLogs(scope.branchId, clientKey),
      ));
    },
  );

  router.post(
    `${root}/:clientKey/calls`,
    ...access,
    async (req: Request, res: Response): Promise<void> => {
      const scope = await resolveScope(req, res, portal);
      if (!scope) return;
      const clientKey = pathValue(req.params.clientKey);
      if (!clientKey || clientKey.length > 180) {
        res.status(400).json({ error: "Invalid client key." });
        return;
      }
      const parsed = CreateClientCallLogBody.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.message });
        return;
      }
      if (!(await clientExists(scope.branchId, scope.gymIds, clientKey))) {
        res.status(404).json({ error: "Client not found in this branch." });
        return;
      }
      const log = await createClientCallLog({
        branchId: scope.branchId,
        clientKey,
        outcome: parsed.data.outcome,
        note: parsed.data.note,
        staffName: scope.actorName,
      });
      res.status(201).json(ListClientCallLogsResponseItem.parse(log));
    },
  );
}

export default router;
