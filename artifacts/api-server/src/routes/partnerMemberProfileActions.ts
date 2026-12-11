import { Router, type IRouter, type Request, type Response } from "express";
import { pool } from "@workspace/db";
import {
  CreatePartnerMemberProfileAdvancePaymentBody,
  CreatePartnerMemberProfileAppointmentBody,
  CreatePartnerMemberProfileCallBody,
  ListPartnerMemberProfileActionsParams,
  ListPartnerMemberProfileActionsQueryParams,
  ListPartnerMemberProfileActionsResponse,
} from "@workspace/api-zod";
import { requirePartner, requirePartnerOwner } from "../lib/partnerAuth";
import {
  createMemberProfileAdvancePayment,
  createMemberProfileAppointment,
  createMemberProfileCall,
  listMemberProfileActions,
  memberProfileAdvancePaymentSchema,
  memberProfileAppointmentSchema,
  memberProfileCallSchema,
} from "../lib/memberProfileActions";

const router: IRouter = Router();

async function ownedGymId(req: Request, res: Response, raw: unknown): Promise<number | null> {
  const gymId = Number(raw);
  if (!Number.isSafeInteger(gymId) || gymId < 1) {
    res.status(400).json({ error: "Choose a valid branch." });
    return null;
  }
  const result = await pool.query(
    `SELECT 1 FROM gyms WHERE id = $1 AND owner_partner_id = $2`,
    [gymId, req.session.partnerId],
  );
  if (!result.rowCount) {
    res.status(403).json({ error: "Member actions are limited to your own branches." });
    return null;
  }
  return gymId;
}

function normalizedMobile(value: unknown): string {
  return typeof value === "string" ? value.replace(/\D/g, "").slice(-10) : "";
}

router.get(
  "/partner/member-profile-actions/:gymId",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    const path = ListPartnerMemberProfileActionsParams.safeParse(req.params);
    if (!path.success) {
      res.status(400).json({ error: path.error.issues[0]?.message ?? "Choose a valid branch." });
      return;
    }
    const query = ListPartnerMemberProfileActionsQueryParams.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: query.error.issues[0]?.message ?? "Enter a valid mobile number." });
      return;
    }
    const gymId = await ownedGymId(req, res, path.data.gymId);
    if (!gymId) return;
    const mobile = normalizedMobile(query.data.mobile);
    if (mobile.length !== 10) {
      res.status(400).json({ error: "Enter a valid 10-digit mobile number." });
      return;
    }
    const result = await listMemberProfileActions(gymId, mobile);
    res.json(ListPartnerMemberProfileActionsResponse.parse(result));
  },
);

router.post(
  "/partner/member-profile-actions/calls",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    const contract = CreatePartnerMemberProfileCallBody.safeParse(req.body);
    if (!contract.success) {
      res.status(400).json({ error: contract.error.issues[0]?.message ?? "Check the call details." });
      return;
    }
    const parsed = memberProfileCallSchema.safeParse(contract.data);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the call details." });
      return;
    }
    const gymId = await ownedGymId(req, res, parsed.data.gymId);
    if (!gymId) return;
    const row = await createMemberProfileCall(parsed.data, { partnerId: req.session.partnerId! });
    res.status(201).json(ListPartnerMemberProfileActionsResponse.shape.calls.element.parse(row));
  },
);

router.post(
  "/partner/member-profile-actions/appointments",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    const contract = CreatePartnerMemberProfileAppointmentBody.safeParse(req.body);
    if (!contract.success) {
      res.status(400).json({ error: contract.error.issues[0]?.message ?? "Check the appointment details." });
      return;
    }
    const parsed = memberProfileAppointmentSchema.safeParse(contract.data);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the appointment details." });
      return;
    }
    const gymId = await ownedGymId(req, res, parsed.data.gymId);
    if (!gymId) return;
    const row = await createMemberProfileAppointment(parsed.data, { partnerId: req.session.partnerId! });
    if (!row) {
      res.status(400).json({ error: "Choose a future appointment date and time." });
      return;
    }
    res.status(201).json(ListPartnerMemberProfileActionsResponse.shape.appointments.element.parse(row));
  },
);

router.post(
  "/partner/member-profile-actions/advance-payments",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    const contract = CreatePartnerMemberProfileAdvancePaymentBody.safeParse(req.body);
    if (!contract.success) {
      res.status(400).json({ error: contract.error.issues[0]?.message ?? "Check the payment details." });
      return;
    }
    const parsed = memberProfileAdvancePaymentSchema.safeParse(contract.data);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the payment details." });
      return;
    }
    const gymId = await ownedGymId(req, res, parsed.data.gymId);
    if (!gymId) return;
    const row = await createMemberProfileAdvancePayment(parsed.data, { partnerId: req.session.partnerId! });
    res.status(201).json(ListPartnerMemberProfileActionsResponse.shape.advancePayments.element.parse(row));
  },
);

export default router;
