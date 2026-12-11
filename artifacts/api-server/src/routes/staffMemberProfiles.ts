import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { pool } from "@workspace/db";
import {
  GetPartnerPendingBillBalancesResponse,
  ListPartnerPtOnlineMemberPaymentsResponse,
  ListStaffPtOnlineMemberPaymentsResponse,
} from "@workspace/api-zod";
import { pendingBillBalances, type OutstandingBill } from "../lib/pendingBillBalances";
import { ensureSalesMemberProfilesTable } from "../lib/salesMemberProfiles";
import { hasStaffPermission, loadStaffOrUnauthorized, requireStaffPermission } from "../lib/staffAuth";
import { requirePartner, requirePartnerOwner, requirePartnerPerm } from "../lib/partnerAuth";
import {
  MEMBER_BILL_LIST_COLUMNS,
  backfillPaidTrainerBookingMemberBills,
  billDateRange,
  ensureMemberBillsTable,
  findEmployeeDiscount,
  insertMemberBill,
  loadMemberBillDetail,
  memberBillInputSchema,
  updateMemberBill,
  type MemberBillInput,
} from "../lib/memberBills";
import {
  UpdatePartnerMemberBillBody,
  UpdatePartnerMemberBillParams,
  UpdatePartnerMemberBillResponse,
} from "@workspace/api-zod";
import {
  sendMemberBillUpdateNotice,
  sendMemberBillInvoice,
  type GymFilter,
} from "../lib/memberBillDelivery";
import { getInvoicePdfByToken } from "../lib/invoiceDocument";

const router: IRouter = Router();

function queueMemberBillPaymentDelivery(
  req: Request,
  billId: number,
  scope: GymFilter,
  paymentRevision: number,
  paymentAmountInr: number,
): void {
  if (paymentAmountInr <= 0) return;
  const publicOrigin = `${req.protocol}://${req.get("host")}`;
  for (const channel of ["email", "whatsapp"] as const) {
    void sendMemberBillInvoice({
      billId,
      channel,
      scope,
      publicOrigin,
      paymentRevision,
      paymentAmountInr,
    }).then((result) => {
      if (result.status === "failed" || result.status === "needs_setup") {
        req.log.warn(
          { billId, channel, error: result.error },
          "Automatic member payment notice was not delivered",
        );
      }
    }).catch((error: unknown) => {
      req.log.warn({ billId, channel, err: error }, "Automatic member payment notice failed");
    });
  }
}

function queueMemberBillUpdateDelivery(
  req: Request,
  billId: number,
  scope: GymFilter,
  invoiceRevision: number,
): void {
  const publicOrigin = `${req.protocol}://${req.get("host")}`;
  for (const channel of ["email", "sms"] as const) {
    void sendMemberBillUpdateNotice({
      billId,
      channel,
      scope,
      publicOrigin,
      invoiceRevision,
    }).then((result) => {
      if (result.status === "failed" || result.status === "needs_setup") {
        req.log.warn(
          { billId, channel, error: result.error },
          "Automatic revised invoice notice was not delivered",
        );
      }
    }).catch((error: unknown) => {
      req.log.warn({ billId, channel, err: error }, "Automatic revised invoice notice failed");
    });
  }
}

const profileSchema = z.object({
  name: z.string().trim().min(2).max(120),
  membershipNumber: z.string().max(120).optional().default(""),
  countryCode: z.string().trim().min(1).max(8),
  mobile: z.string().trim().min(1).max(20),
  email: z.string().trim().max(254).refine((value) => !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), "Enter a valid email address."),
  workEmail: z.string().max(254).refine((value) => !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), "Enter a valid work email address."),
  gender: z.string().trim().min(1).max(30),
  dateOfBirth: z.string().max(10),
  age: z.string().max(3),
  address: z.string().max(500),
  locality: z.string().max(120),
  emergencyName: z.string().max(120),
  emergencyCountryCode: z.string().max(8),
  emergencyNumber: z.string().max(20),
  emergencyRelationship: z.string().max(80),
  leadSource: z.string().trim().min(1).max(120),
  salesRep: z.string().max(120),
  memberManager: z.string().max(120),
  generalTrainer: z.string().max(120),
  personalTrainer: z.string().max(120),
  attendanceId: z.string().max(120),
  rfIdCard: z.string().max(120),
  clubId: z.string().max(120),
  gstNo: z.string().max(30),
  country: z.string().trim().min(1).max(100),
  state: z.string().trim().min(1).max(100),
  occupation: z.string().max(120),
  employer: z.string().max(160),
  industry: z.string().max(120),
  designation: z.string().max(120),
  workPhone: z.string().max(20),
  workAddress: z.string().max(500),
  heightCm: z.string().max(8),
  weightKg: z.string().max(8),
  fitnessGoal: z.string().max(160),
  experienceLevel: z.string().max(80),
  activityLevel: z.string().max(80),
  medicalConditions: z.string().max(1000),
  movementLimitations: z.string().max(1000),
  fitnessNotes: z.string().max(1000),
  sms: z.boolean(),
  mail: z.boolean(),
  pushNotification: z.boolean(),
  whatsapp: z.boolean(),
  photoUrl: z
    .string()
    .max(300)
    .refine((value) => !value || /^\/api\/storage\/db-images\/[A-Za-z0-9-]+$/.test(value), "Invalid member photo.")
    .optional()
    .default(""),
  mailerList: z.string().max(120).optional().default(""),
  injuries: z.array(z.string().trim().min(1).max(80)).max(60).optional().default([]),
  serviceCard: z.object({
    // Electronic City plans use negative ids (local catalog); YoActiv ids are positive.
    packageId: z.number().int().refine((value) => value !== 0, "Choose a membership plan."),
    packageName: z.string().max(160),
    serviceName: z.string().max(160),
    amountInr: z.number().nonnegative(),
    duration: z.string().max(80),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
});

const profilePatchSchema = profileSchema.extend({
  name: z.string().trim().max(120),
  countryCode: z.string().trim().max(8),
  mobile: z.string().trim().max(20),
  gender: z.string().trim().max(30),
  leadSource: z.string().trim().max(120),
  country: z.string().trim().max(100),
  state: z.string().trim().max(100),
}).partial();

const STAFF_PERSONAL_PROFILE_KEYS = [
  "name", "membershipNumber", "countryCode", "mobile", "email", "gender",
  "dateOfBirth", "age", "address", "locality", "emergencyName",
  "emergencyCountryCode", "emergencyNumber", "emergencyRelationship",
  "leadSource", "memberManager", "generalTrainer", "personalTrainer",
  "attendanceId", "rfIdCard", "clubId", "gstNo", "country", "state",
  "sms", "mail", "pushNotification", "whatsapp", "photoUrl", "mailerList",
] as const;

const PARTNER_PERSONAL_PROFILE_KEYS = [
  ...STAFF_PERSONAL_PROFILE_KEYS,
  "salesRep",
] as const;

function emptyMemberProfile(mobile: string) {
  return {
    name: "",
    membershipNumber: "",
    countryCode: "+91",
    mobile,
    email: "",
    gender: "",
    dateOfBirth: "",
    age: "",
    address: "",
    locality: "",
    emergencyName: "",
    emergencyCountryCode: "+91",
    emergencyNumber: "",
    emergencyRelationship: "",
    leadSource: "",
    salesRep: "",
    memberManager: "",
    generalTrainer: "",
    personalTrainer: "",
    attendanceId: "",
    rfIdCard: "",
    clubId: "",
    gstNo: "",
    country: "",
    state: "",
    occupation: "",
    employer: "",
    industry: "",
    designation: "",
    workEmail: "",
    workPhone: "",
    workAddress: "",
    heightCm: "",
    weightKg: "",
    fitnessGoal: "",
    experienceLevel: "",
    activityLevel: "",
    medicalConditions: "",
    movementLimitations: "",
    fitnessNotes: "",
    sms: true,
    mail: true,
    pushNotification: true,
    whatsapp: true,
    photoUrl: "",
    mailerList: "",
    injuries: [] as string[],
  };
}

const normalizeMobile = (value: string) => value.replace(/\D/g, "").slice(-10);

// A short-lived signed URL lets W4U fetch the exact PDF attachment without
// exposing the invoice through the normal staff or partner API routes.
router.get(
  "/member-bills/invoice-document",
  async (req: Request, res: Response): Promise<void> => {
    const token = typeof req.query.token === "string" ? req.query.token : "";
    const pdf = token ? await getInvoicePdfByToken(token) : null;
    if (!pdf) {
      res.status(404).end();
      return;
    }
    res
      .status(200)
      .type("application/pdf")
      .set("Cache-Control", "private, no-store")
      .set("X-Content-Type-Options", "nosniff")
      .set("Content-Disposition", "inline; filename=\"invoice.pdf\"")
      .send(pdf);
  },
);

// Owner dropdowns can use the active branch team; staff logins receive only
// their own name for Sales Rep / Member Manager. Trainer choices stay branch-scoped.
async function memberProfileOptions(gymId: number, teamNames?: string[]): Promise<{
  team: string[];
  trainers: string[];
  branch: { name: string; address: string } | null;
}> {
  const [team, trainers, branch] = await Promise.all([
    teamNames
      ? Promise.resolve({ rows: teamNames.map((name) => ({ name })) })
      : pool.query<{ name: string }>(
          `SELECT name FROM staff WHERE gym_id = $1 AND is_active = true
           UNION
           SELECT p.name FROM partners p JOIN gyms g ON g.owner_partner_id = p.id WHERE g.id = $1
           UNION
           SELECT ps.name FROM partner_staff ps JOIN gyms g ON g.owner_partner_id = ps.partner_id
            WHERE g.id = $1 AND ps.is_active = true`,
          [gymId],
        ),
    pool.query<{ name: string }>(`SELECT DISTINCT name FROM trainers WHERE gym_id = $1`, [gymId]),
    pool.query<{ name: string; address: string }>(`SELECT name, address FROM gyms WHERE id = $1`, [gymId]),
  ]);
  const clean = (rows: { name: string }[]) =>
    [...new Set(rows.map((row) => row.name.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return { team: clean(team.rows), trainers: clean(trainers.rows), branch: branch.rows[0] ?? null };
}

router.get(
  "/staff/member-profile-options",
  requireStaffPermission("crm.billing"),
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (!staff.gymId) {
      res.status(403).json({ error: "An admin must assign a branch first." });
      return;
    }
    res.json(
      await memberProfileOptions(
        staff.gymId,
        staff.name.trim() ? [staff.name.trim()] : [],
      ),
    );
  },
);

router.get(
  "/staff/member-profiles/:mobile",
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (
      !hasStaffPermission(staff.permissions, "crm.billing") &&
      !hasStaffPermission(staff.permissions, "clients.manage")
    ) {
      res.status(403).json({ error: "Member profile access is not enabled for this account." });
      return;
    }
    if (!staff.gymId) {
      res.status(403).json({ error: "An admin must assign a branch first." });
      return;
    }
    const mobile = normalizeMobile(String(req.params.mobile ?? ""));
    if (mobile.length !== 10) {
      res.status(400).json({ error: "Enter a valid 10-digit mobile number." });
      return;
    }
    await ensureSalesMemberProfilesTable();
    const result = await pool.query<{ profile: unknown }>(
      `SELECT profile FROM sales_member_profiles WHERE gym_id = $1 AND mobile = $2`,
      [staff.gymId, mobile],
    );
    res.json({ profile: result.rows[0]?.profile ?? null });
  },
);

router.put(
  "/staff/member-profiles",
  requireStaffPermission("crm.billing"),
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (!staff.gymId) {
      res.status(403).json({ error: "An admin must assign a branch first." });
      return;
    }
    const parsed = z.object({
      mobile: z.string().trim().max(20),
      profile: profileSchema,
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const mobile = normalizeMobile(parsed.data.mobile);
    if (mobile.length !== 10 || mobile !== normalizeMobile(parsed.data.profile.mobile)) {
      res.status(400).json({ error: "Profile mobile number does not match." });
      return;
    }

    await ensureSalesMemberProfilesTable();
    if (!hasStaffPermission(staff.permissions, "member.personal_info.edit")) {
      const existingResult = await pool.query<{ profile: unknown }>(
        `SELECT profile FROM sales_member_profiles WHERE gym_id = $1 AND mobile = $2`,
        [staff.gymId, mobile],
      );
      const existing = existingResult.rows[0]?.profile;
      if (existing && typeof existing === "object" && !Array.isArray(existing)) {
        const previous = existing as Record<string, unknown>;
        const incoming = parsed.data.profile as unknown as Record<string, unknown>;
        const defaults = emptyMemberProfile(mobile) as unknown as Record<string, unknown>;
        const changed = STAFF_PERSONAL_PROFILE_KEYS.some((key) =>
          JSON.stringify(previous[key] ?? defaults[key]) !==
          JSON.stringify(incoming[key] ?? defaults[key]),
        );
        if (changed) {
          res.status(403).json({
            error: "Personal Information editing is not enabled for this staff account.",
            required: "member.personal_info.edit",
          });
          return;
        }
      }
    }
    await pool.query(
      `INSERT INTO sales_member_profiles (gym_id, mobile, profile, updated_by_staff_id)
       VALUES ($1, $2, $3::jsonb, $4)
       ON CONFLICT (gym_id, mobile)
       DO UPDATE SET profile = EXCLUDED.profile,
                     updated_by_staff_id = EXCLUDED.updated_by_staff_id,
                     updated_by_partner_id = NULL,
                     updated_at = now()`,
      [
        staff.gymId,
        mobile,
        JSON.stringify({ ...parsed.data.profile, salesRep: staff.name.trim() }),
        staff.id,
      ],
    );
    res.json({ ok: true, savedIn: "gymco" });
  },
);

// Partner owners use the same branch member profile, limited to their own branches.
async function ownedGymId(req: Request, res: Response, raw: unknown): Promise<number | null> {
  const gymId = Number(raw);
  if (!Number.isInteger(gymId) || gymId <= 0) {
    res.status(400).json({ error: "Choose a branch." });
    return null;
  }
  const result = await pool.query(
    `SELECT 1 FROM gyms WHERE id = $1 AND owner_partner_id = $2`,
    [gymId, req.session.partnerId],
  );
  if (!result.rowCount) {
    res.status(403).json({ error: "Member profiles are limited to your own branches." });
    return null;
  }
  return gymId;
}

function partnerHasPermission(req: Request, permission: string): boolean {
  const permissions = req.session.partnerStaffId
    ? req.session.partnerStaffPermissions ?? []
    : req.session.partnerPermissions ?? [];
  return permissions.includes(permission);
}

function personalProfileChanged(
  previousValue: unknown,
  nextValue: Record<string, unknown>,
  mobile: string,
): boolean {
  const previous = previousValue && typeof previousValue === "object" && !Array.isArray(previousValue)
    ? previousValue as Record<string, unknown>
    : {};
  const defaults = emptyMemberProfile(mobile) as unknown as Record<string, unknown>;
  return PARTNER_PERSONAL_PROFILE_KEYS.some((key) =>
    JSON.stringify(previous[key] ?? defaults[key]) !==
    JSON.stringify(nextValue[key] ?? defaults[key]),
  );
}

router.get(
  "/partner/member-profile-options/:gymId",
  requirePartner,
  requirePartnerPerm("members.view"),
  async (req: Request, res: Response): Promise<void> => {
    const gymId = await ownedGymId(req, res, req.params.gymId);
    if (!gymId) return;
    res.json(await memberProfileOptions(gymId));
  },
);

router.get(
  "/partner/member-profiles/:gymId/:mobile",
  requirePartner,
  requirePartnerPerm("members.view"),
  async (req: Request, res: Response): Promise<void> => {
    const gymId = await ownedGymId(req, res, req.params.gymId);
    if (!gymId) return;
    const mobile = normalizeMobile(String(req.params.mobile ?? ""));
    if (mobile.length !== 10) {
      res.status(400).json({ error: "Enter a valid 10-digit mobile number." });
      return;
    }
    await ensureSalesMemberProfilesTable();
    const result = await pool.query<{ profile: unknown }>(
      `SELECT profile FROM sales_member_profiles WHERE gym_id = $1 AND mobile = $2`,
      [gymId, mobile],
    );
    res.json({ profile: result.rows[0]?.profile ?? null });
  },
);

router.put(
  "/partner/member-profiles",
  requirePartner,
  requirePartnerPerm("member.profile.edit"),
  async (req: Request, res: Response): Promise<void> => {
    const parsed = z.object({
      gymId: z.number().int().positive(),
      mobile: z.string().trim().max(20),
      profile: profileSchema,
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const gymId = await ownedGymId(req, res, parsed.data.gymId);
    if (!gymId) return;
    const mobile = normalizeMobile(parsed.data.mobile);
    if (mobile.length !== 10 || mobile !== normalizeMobile(parsed.data.profile.mobile)) {
      res.status(400).json({ error: "Profile mobile number does not match." });
      return;
    }
    await ensureSalesMemberProfilesTable();
    const existingResult = await pool.query<{ profile: unknown }>(
      `SELECT profile FROM sales_member_profiles WHERE gym_id = $1 AND mobile = $2`,
      [gymId, mobile],
    );
    const existingProfile = existingResult.rows[0]?.profile;
    if (
      existingProfile &&
      !partnerHasPermission(req, "member.personal_info.edit") &&
      personalProfileChanged(
        existingProfile,
        parsed.data.profile as unknown as Record<string, unknown>,
        mobile,
      )
    ) {
      res.status(403).json({
        error: "Personal Information editing is not enabled for this partner account.",
        required: "member.personal_info.edit",
      });
      return;
    }
    await pool.query(
      `INSERT INTO sales_member_profiles (gym_id, mobile, profile, updated_by_staff_id, updated_by_partner_id)
       VALUES ($1, $2, $3::jsonb, NULL, $4)
       ON CONFLICT (gym_id, mobile)
       DO UPDATE SET profile = EXCLUDED.profile,
                     updated_by_staff_id = NULL,
                     updated_by_partner_id = EXCLUDED.updated_by_partner_id,
                     updated_at = now()`,
      [gymId, mobile, JSON.stringify(parsed.data.profile), req.session.partnerId],
    );
    res.json({ ok: true, savedIn: "gymco" });
  },
);

router.patch(
  "/partner/member-profiles",
  requirePartner,
  async (req: Request, res: Response): Promise<void> => {
    const parsed = z.object({
      gymId: z.number().int().positive(),
      mobile: z.string().trim().max(20),
      profile: profilePatchSchema,
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }
    const gymId = await ownedGymId(req, res, parsed.data.gymId);
    if (!gymId) return;
    const mobile = normalizeMobile(parsed.data.mobile);
    const profileMobile = parsed.data.profile.mobile;
    if (
      mobile.length !== 10 ||
      (profileMobile !== undefined && normalizeMobile(profileMobile) !== mobile)
    ) {
      res.status(400).json({ error: "Profile mobile number does not match." });
      return;
    }
    await ensureSalesMemberProfilesTable();
    const patch = parsed.data.profile;
    const patchKeys = Object.keys(patch);
    const hasPersonalChanges = patchKeys.some((key) =>
      (PARTNER_PERSONAL_PROFILE_KEYS as readonly string[]).includes(key),
    );
    const hasOtherProfileChanges = patchKeys.some((key) =>
      !(PARTNER_PERSONAL_PROFILE_KEYS as readonly string[]).includes(key),
    );
    if (hasPersonalChanges && !partnerHasPermission(req, "member.personal_info.edit")) {
      res.status(403).json({
        error: "Personal Information editing is not enabled for this partner account.",
        required: "member.personal_info.edit",
      });
      return;
    }
    if (hasOtherProfileChanges && !partnerHasPermission(req, "member.profile.edit")) {
      res.status(403).json({
        error: "Professional and fitness profile editing is not enabled for this partner account.",
        required: "member.profile.edit",
      });
      return;
    }
    await pool.query(
      `INSERT INTO sales_member_profiles (gym_id, mobile, profile, updated_by_staff_id, updated_by_partner_id)
       VALUES ($1, $2, $3::jsonb, NULL, $4)
       ON CONFLICT (gym_id, mobile)
       DO UPDATE SET profile = sales_member_profiles.profile || $5::jsonb,
                     updated_by_staff_id = NULL,
                     updated_by_partner_id = EXCLUDED.updated_by_partner_id,
                     updated_at = now()`,
      [
        gymId,
        mobile,
        JSON.stringify({ ...emptyMemberProfile(mobile), ...patch }),
        req.session.partnerId,
        JSON.stringify(patch),
      ],
    );
    res.json({ ok: true, savedIn: "gymco" });
  },
);


async function saveBill(
  req: Request,
  res: Response,
  gymId: number,
  body: unknown,
  createdBy: { staffId?: number; partnerId?: number },
  scope: GymFilter,
  staffSalesRep?: string,
): Promise<void> {
  const parsed = memberBillInputSchema.safeParse(body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the bill details." });
    return;
  }
  const input: MemberBillInput = {
    ...parsed.data,
    ...(staffSalesRep ? { salesRep: staffSalesRep } : {}),
  };
  const mobile = normalizeMobile(input.mobile);
  if (mobile.length !== 10) {
    res.status(400).json({ error: "Enter a valid 10-digit mobile number." });
    return;
  }
  const result = await insertMemberBill(
    gymId, mobile, { ...input, mobile }, createdBy,
    `${req.protocol}://${req.get("host")}`,
  );
  if ("error" in result) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.status(201).json(result);
  queueMemberBillPaymentDelivery(
    req,
    result.id,
    scope,
    result.paymentRevision,
    result.paymentAmountInr,
  );
}

router.post(
  "/staff/member-bills",
  requireStaffPermission("crm.billing"),
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (!staff.gymId) {
      res.status(403).json({ error: "An admin must assign a branch first." });
      return;
    }
    await saveBill(
      req,
      res,
      staff.gymId,
      req.body,
      { staffId: staff.id },
      { gymId: staff.gymId },
      staff.name.trim(),
    );
  },
);

router.post(
  "/partner/member-bills",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    const gymId = await ownedGymId(req, res, (req.body ?? {}).gymId);
    if (!gymId) return;
    await saveBill(
      req,
      res,
      gymId,
      req.body,
      { partnerId: req.session.partnerId! },
      { ownerPartnerId: req.session.partnerId! },
    );
  },
);

// Employee discount lookup for the bill step (staff and branch owners).
async function sendEmployeeDiscount(res: Response, rawCode: unknown): Promise<void> {
  const code = String(rawCode ?? "").trim();
  const found = code ? await findEmployeeDiscount(code) : null;
  if (!found) {
    res.status(404).json({ error: "This employee discount code is not valid." });
    return;
  }
  res.json({
    code: found.code,
    employeeName: found.employeeName,
    discountType: found.discountType,
    discountValue: found.discountValue,
  });
}

router.get(
  "/staff/employee-discounts/:code",
  requireStaffPermission("crm.billing"),
  async (req: Request, res: Response): Promise<void> => {
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return;
  await sendEmployeeDiscount(res, req.params.code);
  },
);

router.get(
  "/partner/employee-discounts/:code",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    await sendEmployeeDiscount(res, req.params.code);
  },
);

// Recent desk bills with the admin approval state of their customer notes.
router.get(
  "/staff/member-bills",
  requireStaffPermission("crm.billing"),
  async (req: Request, res: Response): Promise<void> => {
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return;
  if (!staff.gymId) {
    res.json([]);
    return;
  }
  await ensureMemberBillsTable();
  const range = billDateRange(req.query);
  const result = await pool.query(
    `SELECT ${MEMBER_BILL_LIST_COLUMNS} FROM member_bills b LEFT JOIN gyms g ON g.id = b.gym_id
     WHERE b.gym_id = $1 AND b.invoice_date BETWEEN $2 AND $3 ORDER BY b.id DESC LIMIT 1000`,
    [staff.gymId, range.from, range.to],
  );
  res.json(result.rows);
  },
);

router.get(
  "/staff/member-bills/pt-online",
  requireStaffPermission("crm.billing"),
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (!staff.gymId) {
      res.json([]);
      return;
    }
    await ensureMemberBillsTable();
    await backfillPaidTrainerBookingMemberBills({ gymId: staff.gymId });
    const result = await pool.query(
      `SELECT t.id, t.gym_id AS "gymId", t.gym_name AS "gymName",
              t.member_name AS "memberName", t.mobile, t.package_name AS "packageName",
              t.service_name AS "serviceName", t.amount_inr::float8 AS "amountInr",
              t.sessions, t.duration_days AS "durationDays",
              t.preferred_date AS "preferredDate", t.status,
              to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
              CASE WHEN t.paid_at IS NULL THEN NULL
                   ELSE to_char(t.paid_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
              END AS "paidAt",
              b.id AS "memberBillId"
         FROM trainer_bookings t
         LEFT JOIN member_bills b ON b.trainer_booking_id = t.id
        WHERE t.gym_id = $1 AND t.status IN ('pending', 'paid')
        ORDER BY COALESCE(t.paid_at, t.created_at) DESC, t.id DESC
        LIMIT 1000`,
      [staff.gymId],
    );
    res.json(ListStaffPtOnlineMemberPaymentsResponse.parse(result.rows));
  },
);

router.get(
  "/partner/dashboard/desk-bill-collections",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    const day = z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine((value) => {
        const parsed = new Date(`${value}T00:00:00Z`);
        return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
      });
    const parsed = z.object({ from: day, to: day }).safeParse({
      from: req.query.from,
      to: req.query.to,
    });
    if (!parsed.success || parsed.data.from > parsed.data.to) {
      res.status(400).json({ error: "Choose a valid collection date range." });
      return;
    }

    await ensureMemberBillsTable();
    const result = await pool.query(
      `SELECT b.id, b.gym_id AS "gymId", g.name AS "gymName",
              b.member_name AS "memberName", b.mobile, b.bill_type AS "billType",
              COALESCE((SELECT string_agg(i->>'description', ', ')
                        FROM jsonb_array_elements(b.items) i), '') AS item,
              b.paid_inr::float8 AS amount, b.created_at AS "createdAt",
              b.payments AS "paymentModes"
       FROM member_bills b
       JOIN gyms g ON g.id = b.gym_id
       WHERE g.owner_partner_id = $1
         AND b.paid_inr > 0
         AND b.created_at >= (($2::date)::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND b.created_at < ((($3::date + 1)::timestamp) AT TIME ZONE 'Asia/Kolkata')
       ORDER BY b.created_at DESC
       LIMIT 1000`,
      [req.session.partnerId, parsed.data.from, parsed.data.to],
    );
    res.json(result.rows);
  },
);

router.get(
  "/partner/dashboard/pending-bill-balances",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    await ensureMemberBillsTable();
    const bills = await pool.query<OutstandingBill>(
      `SELECT b.pending_inr::float8 AS "pendingInr", b.items
         FROM member_bills b
         JOIN gyms g ON g.id = b.gym_id
        WHERE g.owner_partner_id = $1 AND b.pending_inr > 0`,
      [req.session.partnerId],
    );
    res.json(GetPartnerPendingBillBalancesResponse.parse(pendingBillBalances(bills.rows)));
  },
);

router.get(
  "/partner/member-bills",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    await ensureMemberBillsTable();
    const range = billDateRange(req.query);
    const result = await pool.query(
      `SELECT ${MEMBER_BILL_LIST_COLUMNS} FROM member_bills b JOIN gyms g ON g.id = b.gym_id
       WHERE g.owner_partner_id = $1 AND b.invoice_date BETWEEN $2 AND $3 ORDER BY b.id DESC LIMIT 1000`,
      [req.session.partnerId, range.from, range.to],
    );
    res.json(result.rows);
  },
);

router.get(
  "/partner/member-bills/pt-online",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    await backfillPaidTrainerBookingMemberBills({
      ownerPartnerId: req.session.partnerId!,
    });
    const result = await pool.query(
      `SELECT t.id, t.gym_id AS "gymId", t.gym_name AS "gymName",
              t.member_name AS "memberName", t.mobile, t.package_name AS "packageName",
              t.service_name AS "serviceName", t.amount_inr::float8 AS "amountInr",
              t.sessions, t.duration_days AS "durationDays",
              t.preferred_date AS "preferredDate", t.status,
              to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
              CASE WHEN t.paid_at IS NULL THEN NULL
                   ELSE to_char(t.paid_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
              END AS "paidAt",
              b.id AS "memberBillId"
         FROM trainer_bookings t
         JOIN gyms g ON g.id = t.gym_id
         LEFT JOIN member_bills b ON b.trainer_booking_id = t.id
        WHERE g.owner_partner_id = $1 AND t.status IN ('pending', 'paid')
        ORDER BY COALESCE(t.paid_at, t.created_at) DESC, t.id DESC
        LIMIT 1000`,
      [req.session.partnerId],
    );
    res.json(ListPartnerPtOnlineMemberPaymentsResponse.parse(result.rows));
  },
);

router.get(
  "/staff/member-bills/:id",
  requireStaffPermission("crm.billing"),
  async (req: Request, res: Response): Promise<void> => {
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return;
  const id = Number(req.params.id);
  const bill = staff.gymId && Number.isInteger(id) && id > 0 ? await loadMemberBillDetail(id, { gymId: staff.gymId }) : null;
  if (!bill) {
    res.status(404).json({ error: "Bill not found." });
    return;
  }
  res.json(bill);
  },
);

router.put(
  "/staff/member-bills/:id",
  requireStaffPermission("crm.billing"),
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (staff.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account." });
      return;
    }
    const params = UpdatePartnerMemberBillParams.safeParse(req.params);
    const contractBody = UpdatePartnerMemberBillBody.safeParse(req.body);
    if (!params.success || !contractBody.success) {
      res.status(400).json({ error: "Check the invoice details." });
      return;
    }
    const parsed = memberBillInputSchema.safeParse(contractBody.data);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the invoice details." });
      return;
    }
    const mobile = normalizeMobile(parsed.data.mobile);
    if (mobile.length !== 10) {
      res.status(400).json({ error: "Enter a valid 10-digit mobile number." });
      return;
    }
    const updated = await updateMemberBill(
      params.data.id,
      { gymId: staff.gymId },
      { ...parsed.data, mobile },
      `${req.protocol}://${req.get("host")}`,
    );
    if ("notFound" in updated) {
      res.status(404).json({ error: "Invoice not found." });
      return;
    }
    if ("error" in updated) {
      res.status(400).json({ error: updated.error });
      return;
    }
    res.json(UpdatePartnerMemberBillResponse.parse(updated));
    queueMemberBillPaymentDelivery(
      req,
      updated.id,
      { gymId: staff.gymId },
      updated.paymentRevision,
      updated.paymentAmountInr,
    );
    if (updated.invoiceChanged && updated.paymentAmountInr <= 0) {
      queueMemberBillUpdateDelivery(req, updated.id, { gymId: staff.gymId }, updated.invoiceRevision);
    }
  },
);

router.post(
  "/staff/member-bills/:id/deliver/:channel",
  requireStaffPermission("crm.billing"),
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (staff.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account." });
      return;
    }
    const id = Number(req.params.id);
    const channel = z.enum(["email", "whatsapp"]).safeParse(req.params.channel);
    if (!Number.isSafeInteger(id) || id < 1 || !channel.success) {
      res.status(400).json({ error: "Choose a valid invoice and delivery channel." });
      return;
    }
    try {
      const result = await sendMemberBillInvoice({
        billId: id,
        channel: channel.data,
        scope: { gymId: staff.gymId },
        publicOrigin: `${req.protocol}://${req.get("host")}`,
      });
      res.json(result);
    } catch {
      res.status(404).json({ error: "Invoice not found at your assigned branch." });
    }
  },
);

router.get(
  "/partner/member-bills/:id",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    const bill = Number.isInteger(id) && id > 0
      ? await loadMemberBillDetail(id, { ownerPartnerId: req.session.partnerId! })
      : null;
    if (!bill) {
      res.status(404).json({ error: "Bill not found." });
      return;
    }
    res.json(bill);
  },
);

router.post(
  "/partner/member-bills/:id/deliver/:channel",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    const channel = z.enum(["email", "whatsapp"]).safeParse(req.params.channel);
    if (!Number.isSafeInteger(id) || id < 1 || !channel.success) {
      res.status(400).json({ error: "Choose a valid invoice and delivery channel." });
      return;
    }
    try {
      const result = await sendMemberBillInvoice({
        billId: id,
        channel: channel.data,
        scope: { ownerPartnerId: req.session.partnerId! },
        publicOrigin: `${req.protocol}://${req.get("host")}`,
      });
      res.json(result);
    } catch {
      res.status(404).json({ error: "Bill not found or unavailable to this branch." });
    }
  },
);

router.put(
  "/partner/member-bills/:id",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    const params = UpdatePartnerMemberBillParams.safeParse(req.params);
    const contractBody = UpdatePartnerMemberBillBody.safeParse(req.body);
    if (!params.success || !contractBody.success) {
      res.status(400).json({ error: "Check the invoice details." });
      return;
    }
    const parsed = memberBillInputSchema.safeParse(contractBody.data);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the invoice details." });
      return;
    }
    const mobile = normalizeMobile(parsed.data.mobile);
    if (mobile.length !== 10) {
      res.status(400).json({ error: "Enter a valid 10-digit mobile number." });
      return;
    }
    const updated = await updateMemberBill(
      params.data.id,
      { ownerPartnerId: req.session.partnerId! },
      { ...parsed.data, mobile },
      `${req.protocol}://${req.get("host")}`,
    );
    if ("notFound" in updated) {
      res.status(404).json({ error: "Invoice not found." });
      return;
    }
    if ("error" in updated) {
      res.status(400).json({ error: updated.error });
      return;
    }
    res.json(UpdatePartnerMemberBillResponse.parse(updated));
    queueMemberBillPaymentDelivery(
      req,
      updated.id,
      { ownerPartnerId: req.session.partnerId! },
      updated.paymentRevision,
      updated.paymentAmountInr,
    );
    if (updated.invoiceChanged && updated.paymentAmountInr <= 0) {
      queueMemberBillUpdateDelivery(
        req,
        updated.id,
        { ownerPartnerId: req.session.partnerId! },
        updated.invoiceRevision,
      );
    }
  },
);

router.delete(
  "/partner/member-bills/:id",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
      res.status(400).json({ error: "Choose a valid bill." });
      return;
    }
    await ensureMemberBillsTable();
    const tx = await pool.connect();
    try {
      await tx.query("BEGIN");
      const { rows } = await tx.query<{
        id: number;
        paid_inr: number;
        pending_inr: number;
        trainer_booking_id: number | null;
      }>(
        `SELECT b.id, b.paid_inr, b.pending_inr, b.trainer_booking_id
           FROM member_bills b
           JOIN gyms g ON g.id = b.gym_id
          WHERE b.id = $1 AND g.owner_partner_id = $2
          FOR UPDATE OF b`,
        [id, req.session.partnerId],
      );
      const bill = rows[0];
      if (!bill) {
        await tx.query("ROLLBACK");
        res.status(404).json({ error: "Bill not found in an owned branch." });
        return;
      }
      if (bill.trainer_booking_id !== null) {
        await tx.query("ROLLBACK");
        res.status(409).json({ error: "Online PT invoices cannot be deleted from the desk billing screen." });
        return;
      }
      if (Number(bill.pending_inr) <= 0 && Number(bill.paid_inr) > 0) {
        await tx.query("ROLLBACK");
        res.status(409).json({ error: "Paid bills cannot be deleted." });
        return;
      }
      await tx.query("DELETE FROM member_bill_payment_notices WHERE bill_id = $1", [id]);
      await tx.query("DELETE FROM member_bill_update_notices WHERE bill_id = $1", [id]);
      await tx.query("DELETE FROM member_bills WHERE id = $1", [id]);
      await tx.query("COMMIT");
      res.json({ ok: true });
    } catch (error) {
      await tx.query("ROLLBACK");
      throw error;
    } finally {
      tx.release();
    }
  },
);

export default router;
