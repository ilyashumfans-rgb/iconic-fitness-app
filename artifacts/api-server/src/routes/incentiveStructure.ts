import { Router, type IRouter, type Request, type Response } from "express";
import { requireAdmin } from "../lib/adminAuth";
import { getIncentiveStructure, incentiveStructureSchema, saveIncentiveStructure } from "../lib/incentiveSlabs";

/** Admin "Incentives Lab": the Sales incentive slab structure used by staff dashboards. */
const router: IRouter = Router();

router.get("/admin/incentive-structure", requireAdmin, async (_req: Request, res: Response): Promise<void> => {
  res.json(await getIncentiveStructure());
});

router.put("/admin/incentive-structure", requireAdmin, async (req: Request, res: Response): Promise<void> => {
  const body = incentiveStructureSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Enter valid percentages (GST 0–40%, slab rates 0–50%)." });
    return;
  }
  await saveIncentiveStructure(body.data, `admin:${req.session.adminId}`);
  res.json(await getIncentiveStructure());
});

export default router;
