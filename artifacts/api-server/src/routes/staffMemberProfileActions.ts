import { Router, type IRouter, type Request, type Response } from "express";
import {
  CreateStaffMemberProfileAdvancePaymentBody,
  CreateStaffMemberProfileAppointmentBody,
  CreateStaffMemberProfileCallBody,
  ListStaffMemberProfileActionsQueryParams,
  ListStaffMemberProfileActionsResponse,
} from "@workspace/api-zod";
import {
  createMemberProfileAdvancePayment,
  createMemberProfileAppointment,
  createMemberProfileCall,
  listMemberProfileActions,
  memberProfileAdvancePaymentSchema,
  memberProfileAppointmentSchema,
  memberProfileCallSchema,
} from "../lib/memberProfileActions";
import { hasStaffPermission, loadStaffOrUnauthorized, requireStaffPermission } from "../lib/staffAuth";

const router: IRouter = Router();

type StaffWithAssignedBranch = NonNullable<Awaited<ReturnType<typeof loadStaffOrUnauthorized>>> & {
  gymId: number;
};

async function assignedStaff(req: Request, res: Response): Promise<StaffWithAssignedBranch | null> {
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return null;
  if (staff.gymId === null) {
    res.status(403).json({ error: "An admin must assign a branch first." });
    return null;
  }
  return { ...staff, gymId: staff.gymId };
}

function ensureAssignedGym(req: Request, res: Response, bodyGymId: number, assignedGymId: number): boolean {
  if (bodyGymId !== assignedGymId) {
    res.status(403).json({ error: "Member actions are limited to your assigned branch." });
    return false;
  }
  return true;
}

function normalizedMobile(value: unknown): string {
  return typeof value === "string" ? value.replace(/\D/g, "").slice(-10) : "";
}

router.get(
  "/staff/member-profile-actions",
  requireStaffPermission("clients.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const staff = await assignedStaff(req, res);
    if (!staff) return;
    const query = ListStaffMemberProfileActionsQueryParams.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: query.error.issues[0]?.message ?? "Enter a valid mobile number." });
      return;
    }
    const mobile = normalizedMobile(query.data.mobile);
    if (mobile.length !== 10) {
      res.status(400).json({ error: "Enter a valid 10-digit mobile number." });
      return;
    }
    const canReadBilling = hasStaffPermission(staff.permissions, "crm.billing");
    const result = await listMemberProfileActions(staff.gymId, mobile, canReadBilling);
    const visibleResult = canReadBilling
      ? result
      : { ...result, advancePayments: [], invoices: [] };
    res.json(ListStaffMemberProfileActionsResponse.parse(visibleResult));
  },
);

router.post(
  "/staff/member-profile-actions/calls",
  requireStaffPermission("clients.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const staff = await assignedStaff(req, res);
    if (!staff) return;
    const contract = CreateStaffMemberProfileCallBody.safeParse(req.body);
    if (!contract.success) {
      res.status(400).json({ error: contract.error.issues[0]?.message ?? "Check the call details." });
      return;
    }
    const parsed = memberProfileCallSchema.safeParse(contract.data);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the call details." });
      return;
    }
    if (!ensureAssignedGym(req, res, parsed.data.gymId, staff.gymId)) return;
    const row = await createMemberProfileCall(parsed.data, { staffId: staff.id });
    res.status(201).json(ListStaffMemberProfileActionsResponse.shape.calls.element.parse(row));
  },
);

router.post(
  "/staff/member-profile-actions/appointments",
  requireStaffPermission("clients.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const staff = await assignedStaff(req, res);
    if (!staff) return;
    const contract = CreateStaffMemberProfileAppointmentBody.safeParse(req.body);
    if (!contract.success) {
      res.status(400).json({ error: contract.error.issues[0]?.message ?? "Check the appointment details." });
      return;
    }
    const parsed = memberProfileAppointmentSchema.safeParse(contract.data);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the appointment details." });
      return;
    }
    if (!ensureAssignedGym(req, res, parsed.data.gymId, staff.gymId)) return;
    const row = await createMemberProfileAppointment(parsed.data, { staffId: staff.id });
    if (!row) {
      res.status(400).json({ error: "Choose a future appointment date and time." });
      return;
    }
    res.status(201).json(ListStaffMemberProfileActionsResponse.shape.appointments.element.parse(row));
  },
);

router.post(
  "/staff/member-profile-actions/advance-payments",
  requireStaffPermission("crm.billing"),
  async (req: Request, res: Response): Promise<void> => {
    const staff = await assignedStaff(req, res);
    if (!staff) return;
    const contract = CreateStaffMemberProfileAdvancePaymentBody.safeParse(req.body);
    if (!contract.success) {
      res.status(400).json({ error: contract.error.issues[0]?.message ?? "Check the payment details." });
      return;
    }
    const parsed = memberProfileAdvancePaymentSchema.safeParse(contract.data);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the payment details." });
      return;
    }
    if (!ensureAssignedGym(req, res, parsed.data.gymId, staff.gymId)) return;
    const row = await createMemberProfileAdvancePayment(parsed.data, { staffId: staff.id });
    res.status(201).json(ListStaffMemberProfileActionsResponse.shape.advancePayments.element.parse(row));
  },
);

export default router;
