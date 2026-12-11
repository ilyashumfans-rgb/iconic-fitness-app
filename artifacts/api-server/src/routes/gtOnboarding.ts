import { Router, type Request, type Response, type NextFunction } from "express";
import {
  ListNewJoinerGtAssignmentsResponse, AssignNewJoinerGtBody,
  ApproveNewJoinerGtBody,
} from "@workspace/api-zod";
import { pool } from "@workspace/db";
import { requirePartner, requirePartnerOwner } from "../lib/partnerAuth";
import { loadStaffOrUnauthorized, hasStaffPermission } from "../lib/staffAuth";
import { ensureGtOnboardingSchema, gtOverview, gtOverviewForTrainer, changeGtAssignment, GtOnboardingError } from "../lib/gtOnboarding";
import { memberServiceInput, memberServiceAction, availabilityInput, memberServicesOverview, saveMemberService, actOnMemberService, saveStaffAvailability, staffOwnAppointments } from "../lib/memberServices";

const router = Router();
const wrap = (handler: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => { handler(req,res).catch(error => {
    if (error instanceof GtOnboardingError) res.status(error.status).json({ error: error.message });
    else next(error);
  }); };

async function staffScope(req: Request, res: Response, action: "list" | "assign" | "approve") {
  const staff = await loadStaffOrUnauthorized(req,res);
  if (!staff) return null;
  const canManageAll = hasStaffPermission(staff.permissions,"new_joiners.manage");
  const canHandOffOwn = staff.staffCategory === "general_trainer" || staff.staffCategory === "self_experts";
  if (!staff.gymId || (!canManageAll && !canHandOffOwn) || (action === "approve" && !canManageAll)) {
    res.status(403).json({ error: "New member joining access is required." });
    return null;
  }
  return { gyms: [staff.gymId], actor: `staff:${staff.id}`, staff, canManageAll, canHandOffOwn };
}

for (const portal of ["partner","staff"] as const) {
  const auth = portal === "partner" ? [requirePartner,requirePartnerOwner] : [];
  const handle = (action: "list" | "assign" | "approve") => wrap(async (req,res) => {
    const scope = portal === "staff" ? await staffScope(req,res,action) : {
      gyms: (await pool.query("SELECT id FROM gyms WHERE owner_partner_id=$1",[req.session.partnerId])).rows.map(row=>row.id),
      actor: `partner:${req.session.partnerId}`, canManageAll: true as const, canHandOffOwn: false as const,
    };
    if (!scope) return;
    await ensureGtOnboardingSchema();
    if (action !== "list") {
      const input = (action === "assign" ? AssignNewJoinerGtBody : ApproveNewJoinerGtBody).safeParse(req.body);
      if (!input.success) { res.status(400).json({ error: "Choose a valid member, trainer and assignment version." }); return; }
      const options = portal === "staff"
        ? {
            allowInitialAssignment: scope.canManageAll,
            handoffByStaffId: scope.canHandOffOwn ? scope.staff.id : undefined,
          }
        : undefined;
      await changeGtAssignment(scope.gyms,scope.actor,input.data,options);
    }
    const overview = portal === "staff" && !scope.canManageAll && scope.canHandOffOwn
      ? await gtOverviewForTrainer(scope.gyms,scope.staff.id)
      : await gtOverview(scope.gyms);
    res.json(ListNewJoinerGtAssignmentsResponse.parse(overview));
  });
  router.get(`/${portal}/new-joiners`,...auth,handle("list"));
  router.post(`/${portal}/new-joiners/assign`,...auth,handle("assign"));
  router.post(`/${portal}/new-joiners/approve`,...auth,handle("approve"));

  // Member Assignment CRM workflow: GT / PT / dietician / physio appointments + GX classes.
  const servicesScope = async (req: Request, res: Response) => {
    if (portal === "partner") {
      return {
        gyms: (await pool.query("SELECT id FROM gyms WHERE owner_partner_id=$1",[req.session.partnerId])).rows.map(row=>row.id as number),
        actor: `partner:${req.session.partnerId}`,
      };
    }
    const staff = await loadStaffOrUnauthorized(req,res);
    if (!staff) return null;
    if (!staff.gymId || !hasStaffPermission(staff.permissions,"new_joiners.manage")) {
      res.status(403).json({ error: "New member joining access is required." });
      return null;
    }
    return { gyms: [staff.gymId], actor: `staff:${staff.id}` };
  };
  router.get(`/${portal}/new-joiners/services`,...auth,wrap(async (req,res) => {
    const scope = await servicesScope(req,res);
    if (!scope) return;
    res.json(await memberServicesOverview(scope.gyms));
  }));
  router.post(`/${portal}/new-joiners/services`,...auth,wrap(async (req,res) => {
    const scope = await servicesScope(req,res);
    if (!scope) return;
    const input = memberServiceInput.safeParse(req.body);
    if (!input.success) { res.status(400).json({ error: "Choose a valid member, service, date and time." }); return; }
    await saveMemberService(scope.gyms,scope.actor,input.data);
    res.status(201).json(await memberServicesOverview(scope.gyms));
  }));
  router.post(`/${portal}/new-joiners/services/:id/action`,...auth,wrap(async (req,res) => {
    const scope = await servicesScope(req,res);
    if (!scope) return;
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) { res.status(400).json({ error: "Invalid appointment." }); return; }
    const input = memberServiceAction.safeParse(req.body);
    if (!input.success) { res.status(400).json({ error: input.error.issues[0]?.message ?? "Invalid appointment change." }); return; }
    await actOnMemberService({ gyms: scope.gyms },scope.actor,id,input.data);
    res.json(await memberServicesOverview(scope.gyms));
  }));
  router.put(`/${portal}/new-joiners/availability/:staffId`,...auth,wrap(async (req,res) => {
    const scope = await servicesScope(req,res);
    if (!scope) return;
    const staffId = Number(req.params.staffId);
    if (!Number.isSafeInteger(staffId) || staffId <= 0) { res.status(400).json({ error: "Invalid staff member." }); return; }
    const input = availabilityInput.safeParse(req.body);
    if (!input.success) { res.status(400).json({ error: "Enter valid working days, times (HH:MM) and slot length." }); return; }
    await saveStaffAvailability(scope.gyms,scope.actor,staffId,input.data.days);
    res.json(await memberServicesOverview(scope.gyms));
  }));
}
// The assigned employee's own appointments: view, confirm and complete.
router.get("/staff/my-appointments",wrap(async (req,res) => {
  const staff = await loadStaffOrUnauthorized(req,res);
  if (!staff) return;
  res.json(await staffOwnAppointments(staff.id));
}));
router.post("/staff/my-appointments/:id/action",wrap(async (req,res) => {
  const staff = await loadStaffOrUnauthorized(req,res);
  if (!staff) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) { res.status(400).json({ error: "Invalid appointment." }); return; }
  const input = memberServiceAction.safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: input.error.issues[0]?.message ?? "Invalid appointment change." }); return; }
  await actOnMemberService({ gyms: null, ownStaffId: staff.id },`staff:${staff.id}`,id,input.data);
  res.json(await staffOwnAppointments(staff.id));
}));
export default router;
