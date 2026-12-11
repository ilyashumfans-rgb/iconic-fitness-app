import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod/v4";
import { loadStaffOrUnauthorized, requireStaffPermission } from "../lib/staffAuth";
import { listPaymentCollections, setCollectionFinanceStatus } from "../lib/paymentCollections";

/**
 * Finance approvals: Finance staff review the paid collections of their
 * assigned branch and mark each one Approved (or back to Pending). Sales 360
 * shows the result as the Status column of Recent Payment Collections.
 */
const router: IRouter = Router();

router.get(
  "/staff/finance/collections",
  requireStaffPermission("finance.approvals"),
  async (req: Request, res: Response): Promise<void> => {
    const me = await loadStaffOrUnauthorized(req, res);
    if (!me) return;
    if (me.gymId === null) { res.status(403).json({ error: "A branch must be assigned to this staff account" }); return; }
    const status = req.query.status === "pending" || req.query.status === "approved" ? req.query.status : null;
    const rows = await listPaymentCollections({ gymId: me.gymId, staffId: null, status, limit: 200, showIncentive: true });
    res.json({ branchName: rows[0]?.branchName ?? me.gymName ?? "", rows });
  },
);

const decision = z.object({ status: z.enum(["approved", "pending"]) }).strict();

router.post(
  "/staff/finance/collections/:kind/:id",
  requireStaffPermission("finance.approvals"),
  async (req: Request, res: Response): Promise<void> => {
    const me = await loadStaffOrUnauthorized(req, res);
    if (!me) return;
    if (me.gymId === null) { res.status(403).json({ error: "A branch must be assigned to this staff account" }); return; }
    const kind = req.params.kind;
    const id = Number(req.params.id);
    const body = decision.safeParse(req.body);
    if ((kind !== "booking" && kind !== "bill") || !Number.isInteger(id) || id <= 0 || !body.success) {
      res.status(400).json({ error: "Invalid approval request" });
      return;
    }
    const ok = await setCollectionFinanceStatus({ gymId: me.gymId, kind, id, status: body.data.status, staffId: me.id, staffName: me.name });
    if (!ok) { res.status(404).json({ error: "Paid collection not found in your branch" }); return; }
    res.json({ ok: true });
  },
);

export default router;
