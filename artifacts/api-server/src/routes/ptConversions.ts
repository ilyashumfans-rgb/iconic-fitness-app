import { Router, type Request, type Response, type NextFunction } from "express";
import { loadStaffOrUnauthorized, hasStaffPermission, requireStaffPermission } from "../lib/staffAuth";
import { GtOnboardingError } from "../lib/gtOnboarding";
import {
  ptConversionInput, ptConversionDecline, ptConversionComplete,
  listBranchConversions, listTrainerConversions, createPtConversion, cancelPtConversion,
  acceptPtConversion, declinePtConversion, completePtConversion,
} from "../lib/ptConversions";

/** "Converted to PT" handoff: branch desk → PT trainer → accept → bill → check-ins. */
const router = Router();
const wrap = (handler: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch((error) => {
      if (error instanceof GtOnboardingError) res.status(error.status).json({ error: error.message });
      else next(error);
    });
  };
const parseId = (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) { res.status(400).json({ error: "Invalid PT conversion." }); return null; }
  return id;
};
async function desk(req: Request, res: Response) {
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return null;
  if (!staff.gymId || !hasStaffPermission(staff.permissions, "new_joiners.manage")) {
    res.status(403).json({ error: "New member joining access is required." });
    return null;
  }
  return { gyms: [staff.gymId], actor: `staff:${staff.id}` };
}
async function trainer(req: Request, res: Response) {
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return null;
  if (staff.gymId === null) { res.status(403).json({ error: "A branch must be assigned to this staff account" }); return null; }
  return { id: staff.id, name: staff.name, gymId: staff.gymId };
}

router.get("/staff/new-joiners/pt-conversions", wrap(async (req, res) => {
  const scope = await desk(req, res);
  if (!scope) return;
  res.json({ rows: await listBranchConversions(scope.gyms) });
}));
router.post("/staff/new-joiners/pt-conversions", wrap(async (req, res) => {
  const scope = await desk(req, res);
  if (!scope) return;
  const input = ptConversionInput.safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: "Choose a member and a PT trainer." }); return; }
  await createPtConversion(scope.gyms, scope.actor, input.data);
  res.status(201).json({ rows: await listBranchConversions(scope.gyms) });
}));
router.post("/staff/new-joiners/pt-conversions/:id/cancel", wrap(async (req, res) => {
  const scope = await desk(req, res);
  if (!scope) return;
  const id = parseId(req, res);
  if (id === null) return;
  await cancelPtConversion(scope.gyms, id);
  res.json({ rows: await listBranchConversions(scope.gyms) });
}));

router.get("/staff/pt/conversions", requireStaffPermission("pt.manage"), wrap(async (req, res) => {
  const me = await trainer(req, res);
  if (!me) return;
  res.json({ rows: await listTrainerConversions(me.id, me.gymId) });
}));
router.post("/staff/pt/conversions/:id/accept", requireStaffPermission("pt.manage"), wrap(async (req, res) => {
  const me = await trainer(req, res);
  if (!me) return;
  const id = parseId(req, res);
  if (id === null) return;
  await acceptPtConversion(id, me);
  res.json({ rows: await listTrainerConversions(me.id, me.gymId) });
}));
router.post("/staff/pt/conversions/:id/decline", requireStaffPermission("pt.manage"), wrap(async (req, res) => {
  const me = await trainer(req, res);
  if (!me) return;
  const id = parseId(req, res);
  if (id === null) return;
  const input = ptConversionDecline.safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: input.error.issues[0]?.message ?? "Enter a reason." }); return; }
  await declinePtConversion(id, me, input.data.reason);
  res.json({ rows: await listTrainerConversions(me.id, me.gymId) });
}));
router.post("/staff/pt/conversions/:id/complete", requireStaffPermission("pt.manage"), wrap(async (req, res) => {
  const me = await trainer(req, res);
  if (!me) return;
  const id = parseId(req, res);
  if (id === null) return;
  const input = ptConversionComplete.safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: input.error.issues[0]?.message ?? "Check the PT package details." }); return; }
  await completePtConversion(id, me, input.data);
  res.json({ rows: await listTrainerConversions(me.id, me.gymId) });
}));

export default router;
