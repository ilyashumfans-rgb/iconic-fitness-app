import { Router } from "express";
import { adminsTable, db } from "@workspace/db";
import {
  GetAi360OperationalPilotStatusResponse,
  SetAi360OperationalPilotControlBody,
  SetAi360OperationalPilotControlParams,
} from "@workspace/api-zod";
import { eq } from "drizzle-orm";
import { requireSuperAdmin } from "../lib/adminAuth";
import {
  Ai360OperationalPilotBlockedError,
  getAi360OperationalPilotStatus,
  setAi360OperationalPilotControl,
} from "../lib/ai360OperationalPilotStore";

const router = Router();
const loadAdminRole = async (id: number) => {
  const [row] = await db.select({ role: adminsTable.role }).from(adminsTable).where(eq(adminsTable.id, id)).limit(1);
  return row?.role;
};
const mdOnly = requireSuperAdmin(loadAdminRole);

router.get("/admin/ai360/operational-pilot", mdOnly, async (req, res): Promise<void> => {
  try {
    res.json(GetAi360OperationalPilotStatusResponse.parse(await getAi360OperationalPilotStatus()));
  } catch (error) {
    req.log.warn({ err: error }, "Could not read AI 360 operational pilot status");
    res.status(503).json({ error: "The operational pilot database schema is not ready." });
  }
});

router.patch(
  "/admin/ai360/operational-pilot/branches/:gymId/control",
  mdOnly,
  async (req, res): Promise<void> => {
    const params = SetAi360OperationalPilotControlParams.safeParse({
      gymId: Number(Array.isArray(req.params.gymId) ? req.params.gymId[0] : req.params.gymId),
    });
    const body = SetAi360OperationalPilotControlBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ error: "Provide a valid pilot branch and control state." });
      return;
    }
    try {
      const status = await setAi360OperationalPilotControl({
        gymId: params.data.gymId,
        ...body.data,
        actorAdminId: req.session.adminId ?? null,
      });
      res.json(GetAi360OperationalPilotStatusResponse.parse(status));
    } catch (error) {
      if (error instanceof Ai360OperationalPilotBlockedError) {
        res.status(409).json({ error: error.message });
        return;
      }
      if (error instanceof Error && /Only Brookefield|branch identity/.test(error.message)) {
        res.status(404).json({ error: error.message });
        return;
      }
      req.log.error({ err: error }, "Could not update AI 360 operational pilot controls");
      res.status(503).json({ error: "The operational pilot control could not be saved." });
    }
  },
);

export default router;
