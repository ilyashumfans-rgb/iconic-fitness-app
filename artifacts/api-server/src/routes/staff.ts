import { Router, type IRouter, type Request, type Response } from "express";
import { getAuth, clerkClient } from "@clerk/express";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  db,
  staffTable,
  partnersTable,
  partnerDocumentsTable,
  amenitiesTable,
  gymsTable,
  blogPostsTable,
  leadsTable,
  pool,
} from "@workspace/db";
import {
  ListStaffLeadAssigneesResponse,
  RequestStaffWhatsappOtpBody,
  RequestStaffWhatsappOtpResponse,
  VerifyStaffWhatsappOtpBody,
  VerifyStaffWhatsappOtpResponse,
} from "@workspace/api-zod";
import { hashPassword, STAFF_SESSION_MAX_AGE_MS, verifyPassword } from "../lib/adminAuth";
import { STAFF_ACCESS_FEATURES } from "../lib/accessCatalog";
import { checkPrivilegedSsoPasswordGate } from "../lib/privilegedSsoPasswordGate";
import { removePushToken } from "../lib/pushNotifications";
import {
  STAFF_PERMISSIONS,
  loadStaffOrUnauthorized,
  requireStaff,
  requireStaffPermission,
} from "../lib/staffAuth";
import {
  LeadAssignmentError,
  updateLeadAndNotifyAssignment,
} from "../lib/leadAssignmentNotifications";
import { attachResolvedLeadAssignees } from "../lib/leadAssignmentIdentity";
import { OtpError } from "../lib/whatsappOtp";
import { createStaffWhatsappOtpService } from "../lib/staffWhatsappOtp";
import staffEnquiriesRouter from "./staffEnquiries";
import { listLeadMessages, logManualLeadMessage, parseManualMessage } from "../lib/leadManualMessages";

const router: IRouter = Router();
router.use(staffEnquiriesRouter);

const VALID_KINDS = new Set(["gym", "vendor", "both"]);
const VALID_PARTNER_STATUSES = new Set(["pending", "active", "suspended"]);

function staffWhatsappOtpService() {
  return createStaffWhatsappOtpService(async (phone, client) => {
    const matches = await client.query<{ id: number }>(
      `SELECT id FROM staff
       WHERE whatsapp_mobile=$1 AND is_active=true AND archived_at IS NULL
       LIMIT 2`,
      [phone],
    );
    return matches.rows.length === 1 ? Number(matches.rows[0]!.id) : null;
  }, pool);
}

function respondStaffOtpError(res: Response, error: unknown): void {
  if (error instanceof OtpError) {
    if (error.status === 429) res.setHeader("Retry-After", "60");
    res.status(error.status).json({ error: error.message });
    return;
  }
  res.status(503).json({
    error: "Sign-in is temporarily unavailable. Please request a new code and try again.",
  });
}

function leadAssignmentScope(staff: { id: number; name: string; email: string }) {
  return or(
    eq(leadsTable.assignedStaffId, staff.id),
    and(
      isNull(leadsTable.assignedStaffId),
      isNull(leadsTable.partnerEnquiry),
      sql`(SELECT count(DISTINCT s.id) FROM staff s
        WHERE lower(trim(s.name)) = lower(trim(${leadsTable.assignedTo}))
           OR lower(trim(s.email)) = lower(trim(${leadsTable.assignedTo}))) = 1`,
      sql`EXISTS (
        SELECT 1 FROM staff s
        WHERE s.id = ${staff.id}
          AND (lower(trim(s.name)) = lower(trim(${leadsTable.assignedTo}))
            OR lower(trim(s.email)) = lower(trim(${leadsTable.assignedTo})))
      )`,
    ),
  );
}

// ───────────────────────────── Auth ─────────────────────────────

router.post(
  "/staff/login",
  async (req: Request, res: Response): Promise<void> => {
    const { email, identifier, password } = (req.body ?? {}) as {
      email?: string;
      identifier?: string;
      password?: string;
    };
    const rawId = (identifier ?? email ?? "").toLowerCase().trim();
    if (!rawId || !password) {
      res.status(400).json({ error: "Email/username and password required" });
      return;
    }
    // Staff can sign in with either their email address or the username the
    // admin assigned to them.
    const [row] = await db
      .select()
      .from(staffTable)
      .where(
        rawId.includes("@")
          ? eq(staffTable.email, rawId)
          : eq(staffTable.username, rawId),
      );
    if (!row) {
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }
    if (!row.isActive || row.archivedAt) {
      res
        .status(403)
        .json({ error: "Your staff account has been deactivated." });
      return;
    }
    const ok = await verifyPassword(password, row.passwordHash);
    if (!ok) {
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }
    if (req.session.networkCoachPushToken) {
      await removePushToken(req.session.networkCoachPushToken);
      delete req.session.networkCoachPushToken;
    }
    req.session.staffId = row.id;
    req.session.cookie.maxAge = STAFF_SESSION_MAX_AGE_MS;
    req.session.staffEmail = row.email;
    req.session.staffName = row.name;
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    req.session.staffPermissions = staff.permissions;
    res.json({
      id: staff.id,
      email: staff.email,
      name: staff.name,
      permissions: staff.permissions,
      gymId: staff.gymId,
      staffCategory: staff.staffCategory,
    });
  },
);

router.post(
  "/staff/whatsapp/request",
  async (req: Request, res: Response): Promise<void> => {
    res.setHeader("Cache-Control", "no-store");
    const body = RequestStaffWhatsappOtpBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "Enter a valid 10-digit Indian mobile number." });
      return;
    }
    try {
      const result = await staffWhatsappOtpService().request(
        body.data.mobile,
        req.ip ?? req.socket.remoteAddress ?? "unknown",
      );
      res.json(RequestStaffWhatsappOtpResponse.parse(result));
    } catch (error) {
      respondStaffOtpError(res, error);
    }
  },
);

router.post(
  "/staff/whatsapp/verify",
  async (req: Request, res: Response): Promise<void> => {
    res.setHeader("Cache-Control", "no-store");
    const body = VerifyStaffWhatsappOtpBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "Enter the six-digit code." });
      return;
    }

    let verified: { staffId: number; phone: string };
    try {
      verified = await staffWhatsappOtpService().verify(
        body.data.challengeId,
        body.data.code,
      );
    } catch (error) {
      respondStaffOtpError(res, error);
      return;
    }

    const [row] = await db
      .select({
        id: staffTable.id,
        email: staffTable.email,
        name: staffTable.name,
        isActive: staffTable.isActive,
        archivedAt: staffTable.archivedAt,
        whatsappMobile: staffTable.whatsappMobile,
      })
      .from(staffTable)
      .where(
        and(
          eq(staffTable.id, verified.staffId),
          eq(staffTable.whatsappMobile, verified.phone),
        ),
      );
    if (!row) {
      res.status(401).json({
        error: "Code is invalid or expired. Please request a new code.",
      });
      return;
    }
    if (!row.isActive || row.archivedAt) {
      res.status(403).json({ error: "Your staff account has been deactivated." });
      return;
    }

    if (req.session.networkCoachPushToken) {
      await removePushToken(req.session.networkCoachPushToken);
      delete req.session.networkCoachPushToken;
    }
    req.session.staffId = row.id;
    req.session.cookie.maxAge = STAFF_SESSION_MAX_AGE_MS;
    req.session.staffEmail = row.email;
    req.session.staffName = row.name;
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    req.session.staffPermissions = staff.permissions;
    res.json(VerifyStaffWhatsappOtpResponse.parse({
      id: staff.id,
      email: staff.email,
      name: staff.name,
      permissions: staff.permissions,
      gymId: staff.gymId,
      staffCategory: staff.staffCategory,
    }));
  },
);

// Social (Clerk) sign-in for staff. Requires a verified Clerk session (the
// mobile app sends a Bearer token, web sends the __session cookie). The
// account's verified primary email must match an existing, active staff row —
// there is NO just-in-time provisioning: only accounts the admin created
// (e.g. trainer email IDs taken from the active members view) can get in.
router.post(
  ["/staff/sso-login", "/staff/google-login"],
  async (req: Request, res: Response): Promise<void> => {
    const auth = getAuth(req);
    const clerkUserId = auth?.userId;
    if (!clerkUserId) {
      res.status(401).json({ error: "Complete social sign-in first" });
      return;
    }
    const passwordGate =
      await checkPrivilegedSsoPasswordGate(clerkUserId);
    if (!passwordGate.allowed) {
      if (passwordGate.cause) {
        req.log?.error(
          { err: passwordGate.cause },
          "WhatsApp password gate lookup failed in staff sso-login",
        );
      }
      res.status(passwordGate.status).json({
        error: passwordGate.error,
        code: passwordGate.code,
      });
      return;
    }
    let email = "";
    let verified = false;
    try {
      const u = await clerkClient.users.getUser(clerkUserId);
      // Strictly the PRIMARY email — never fall back to a secondary address,
      // since staff matching is by email and secondaries may be unverified.
      const primary = u.emailAddresses.find(
        (e) => e.id === u.primaryEmailAddressId,
      );
      email = (primary?.emailAddress ?? "").toLowerCase().trim();
      verified = primary?.verification?.status === "verified";
    } catch (err) {
      req.log?.error({ err }, "Clerk user lookup failed in staff sso-login");
      res.status(502).json({ error: "Could not verify sign-in account" });
      return;
    }
    if (!email || !verified) {
      res.status(403).json({ error: "Primary email is not verified" });
      return;
    }
    const [row] = await db
      .select()
      .from(staffTable)
      .where(eq(staffTable.email, email));
    if (!row) {
      res.status(403).json({
        error:
          "This account isn't registered as staff. Ask the admin to add its verified email.",
      });
      return;
    }
    if (!row.isActive) {
      res
        .status(403)
        .json({ error: "Your staff account has been deactivated." });
      return;
    }
    if (req.session.networkCoachPushToken) {
      await removePushToken(req.session.networkCoachPushToken);
      delete req.session.networkCoachPushToken;
    }
    req.session.staffId = row.id;
    req.session.cookie.maxAge = STAFF_SESSION_MAX_AGE_MS;
    req.session.staffEmail = row.email;
    req.session.staffName = row.name;
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    req.session.staffPermissions = staff.permissions;
    res.json({
      id: staff.id,
      email: staff.email,
      name: staff.name,
      permissions: staff.permissions,
      gymId: staff.gymId,
      staffCategory: staff.staffCategory,
    });
  },
);

router.post(
  "/staff/logout",
  async (req: Request, res: Response): Promise<void> => {
    // Only clear staff session keys so a shared browser session that's also
    // signed into admin/partner/vendor portals isn't logged out of those.
    if (req.session.networkCoachPushToken) {
      await removePushToken(req.session.networkCoachPushToken);
      delete req.session.networkCoachPushToken;
    }
    delete req.session.staffId;
    delete req.session.staffEmail;
    delete req.session.staffName;
    delete req.session.staffPermissions;
    res.json({ ok: true });
  },
);

router.get(
  "/staff/me",
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    res.json(staff);
  },
);

router.get(
  "/staff/permissions",
  requireStaff,
  (_req: Request, res: Response): void => {
    res.json({ permissions: STAFF_PERMISSIONS });
  },
);

/** Labels and groups for the staff portal, straight from the access catalog. */
router.get(
  "/staff/access-catalog",
  requireStaff,
  (_req: Request, res: Response): void => {
    res.json({ features: STAFF_ACCESS_FEATURES });
  },
);

// ───────────────────────────── Partners (view) ─────────────────────────────

router.get(
  "/staff/partners",
  requireStaffPermission("partner.view"),
  async (_req: Request, res: Response): Promise<void> => {
    const rows = await db
      .select({
        id: partnersTable.id,
        name: partnersTable.name,
        email: partnersTable.email,
        phone: partnersTable.phone,
        status: partnersTable.status,
        city: partnersTable.city,
        kind: partnersTable.kind,
        notes: partnersTable.notes,
        createdAt: partnersTable.createdAt,
      })
      .from(partnersTable)
      .orderBy(desc(partnersTable.createdAt));
    res.json(rows);
  },
);

// ───────────────────────────── Partner Onboarding ─────────────────────────────

router.get(
  "/staff/amenities",
  requireStaffPermission("partner.onboard"),
  async (_req: Request, res: Response): Promise<void> => {
    const rows = await db
      .select()
      .from(amenitiesTable)
      .where(eq(amenitiesTable.isActive, true));
    res.json(rows);
  },
);

router.post(
  "/staff/partners",
  requireStaffPermission("partner.onboard"),
  async (req: Request, res: Response): Promise<void> => {
    const { name, email, phone, city, password, notes, kind, amenityIds } =
      (req.body ?? {}) as {
        name?: string;
        email?: string;
        phone?: string;
        city?: string;
        password?: string;
        notes?: string;
        kind?: string;
        amenityIds?: number[];
      };
    if (!name || !email || !phone || !city || !password) {
      res
        .status(400)
        .json({ error: "name, email, phone, city, password required" });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: "Password must be at least 6 chars" });
      return;
    }
    const partnerKind = kind && VALID_KINDS.has(kind) ? kind : "gym";
    const passwordHash = await hashPassword(password);

    const rawIds = Array.isArray(amenityIds)
      ? Array.from(new Set(amenityIds.map((n) => Number(n)).filter(Boolean)))
      : [];
    let pendingAmenityIds: number[] = [];
    if (rawIds.length > 0) {
      const valid = await db
        .select({ id: amenitiesTable.id })
        .from(amenitiesTable)
        .where(
          and(
            inArray(amenitiesTable.id, rawIds),
            eq(amenitiesTable.isActive, true),
          ),
        );
      pendingAmenityIds = valid.map((v) => v.id);
    }

    try {
      const [created] = await db
        .insert(partnersTable)
        .values({
          name,
          email: email.toLowerCase(),
          phone,
          city,
          notes: notes ?? "",
          kind: partnerKind,
          passwordHash,
          pendingAmenityIds,
          accessPermissions: [],
          accessPermissionsConfigured: true,
        })
        .returning();
      res.status(201).json({
        id: created.id,
        name: created.name,
        email: created.email,
        phone: created.phone,
        status: created.status,
        city: created.city,
        kind: created.kind,
        createdAt: created.createdAt,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to create partner";
      if (/unique|duplicate/i.test(msg)) {
        res.status(409).json({ error: "A partner with this email already exists" });
        return;
      }
      res.status(500).json({ error: msg });
    }
  },
);

// ───────────────────────────── Reset Partner Password ─────────────────────────────

router.post(
  "/staff/partners/:id/reset-password",
  requireStaffPermission("partner.assign_login"),
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: "Invalid partner id" });
      return;
    }
    const { password } = (req.body ?? {}) as { password?: string };
    if (!password || password.length < 6) {
      res.status(400).json({ error: "Password must be at least 6 chars" });
      return;
    }
    const passwordHash = await hashPassword(password);
    const [updated] = await db
      .update(partnersTable)
      .set({ passwordHash })
      .where(eq(partnersTable.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: "Partner not found" });
      return;
    }
    res.json({ ok: true });
  },
);

router.patch(
  "/staff/partners/:id",
  requireStaffPermission("partner.onboard"),
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: "Invalid partner id" });
      return;
    }
    const { name, phone, city, status } = (req.body ?? {}) as Record<
      string,
      string | undefined
    >;
    const patch: Record<string, string> = {};
    if (name !== undefined) patch.name = String(name);
    if (phone !== undefined) patch.phone = String(phone);
    if (city !== undefined) patch.city = String(city);
    if (status !== undefined) {
      if (!VALID_PARTNER_STATUSES.has(String(status))) {
        res.status(400).json({ error: "Invalid status" });
        return;
      }
      patch.status = String(status);
    }
    if (Object.keys(patch).length === 0) {
      res.status(400).json({ error: "No fields to update" });
      return;
    }
    const [updated] = await db
      .update(partnersTable)
      .set(patch)
      .where(eq(partnersTable.id, id))
      .returning({
        id: partnersTable.id,
        name: partnersTable.name,
        email: partnersTable.email,
        phone: partnersTable.phone,
        status: partnersTable.status,
        city: partnersTable.city,
        kind: partnersTable.kind,
        createdAt: partnersTable.createdAt,
      });
    if (!updated) {
      res.status(404).json({ error: "Partner not found" });
      return;
    }
    res.json(updated);
  },
);

// Sign in as a partner: opens the partner's session in the same browser.
// Staff and partner sessions are independent, so the staff member stays
// signed in to /staff after this call.
router.post(
  "/staff/partners/:id/impersonate",
  requireStaffPermission("partner.assign_login"),
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: "Invalid partner id" });
      return;
    }
    const [partner] = await db
      .select()
      .from(partnersTable)
      .where(eq(partnersTable.id, id));
    if (!partner) {
      res.status(404).json({ error: "Partner not found" });
      return;
    }
    if (partner.status === "suspended") {
      res.status(400).json({
        error: "Cannot sign in as a suspended partner. Reactivate first.",
      });
      return;
    }
    req.session.partnerId = partner.id;
    req.session.partnerEmail = partner.email;
    req.session.partnerName = partner.name;
    res.json({ ok: true, redirectTo: "/partner" });
  },
);

router.delete(
  "/staff/partners/:id",
  requireStaffPermission("partner.onboard"),
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: "Invalid partner id" });
      return;
    }
    await db.delete(partnersTable).where(eq(partnersTable.id, id));
    res.json({ ok: true });
  },
);

// ───────────────────────────── Partner Documents ─────────────────────────────

router.get(
  "/staff/partners/:id/documents",
  requireStaffPermission("partner.document_upload"),
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: "Invalid partner id" });
      return;
    }
    const [partner] = await db
      .select({ id: partnersTable.id, name: partnersTable.name })
      .from(partnersTable)
      .where(eq(partnersTable.id, id));
    if (!partner) {
      res.status(404).json({ error: "Partner not found" });
      return;
    }
    const docs = await db
      .select()
      .from(partnerDocumentsTable)
      .where(eq(partnerDocumentsTable.partnerId, id))
      .orderBy(desc(partnerDocumentsTable.uploadedAt));
    res.json({ partner, documents: docs });
  },
);

router.post(
  "/staff/partners/:id/documents",
  requireStaffPermission("partner.document_upload"),
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: "Invalid partner id" });
      return;
    }
    const { name, url, notes } = (req.body ?? {}) as {
      name?: string;
      url?: string;
      notes?: string;
    };
    if (!name || !url) {
      res.status(400).json({ error: "Document name and URL required" });
      return;
    }
    const [partner] = await db
      .select({ id: partnersTable.id })
      .from(partnersTable)
      .where(eq(partnersTable.id, id));
    if (!partner) {
      res.status(404).json({ error: "Partner not found" });
      return;
    }
    const [created] = await db
      .insert(partnerDocumentsTable)
      .values({
        partnerId: id,
        name,
        url,
        notes: notes ?? "",
        uploadedByKind: "staff",
        uploadedByEmail: req.session.staffEmail ?? "",
      })
      .returning();
    res.status(201).json(created);
  },
);

router.delete(
  "/staff/partners/:id/documents/:docId",
  requireStaffPermission("partner.document_upload"),
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    const docId = Number(req.params.docId);
    if (
      !Number.isFinite(id) ||
      id <= 0 ||
      !Number.isFinite(docId) ||
      docId <= 0
    ) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    await db
      .delete(partnerDocumentsTable)
      .where(
        and(
          eq(partnerDocumentsTable.id, docId),
          eq(partnerDocumentsTable.partnerId, id),
        ),
      );
    res.json({ ok: true });
  },
);

// ───────────────────────────── Gym Management ─────────────────────────────

// Resolves an incoming ownerPartnerId value to either null (unassigned),
// a validated existing partner id, or an error string.
async function resolveOwnerPartnerId(
  value: unknown,
): Promise<{ ok: true; value: number | null } | { ok: false; error: string }> {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    return { ok: false, error: "Invalid ownerPartnerId" };
  }
  const [partner] = await db
    .select({ id: partnersTable.id })
    .from(partnersTable)
    .where(eq(partnersTable.id, n))
    .limit(1);
  if (!partner) {
    return { ok: false, error: "Partner not found" };
  }
  return { ok: true, value: n };
}

// Lightweight partner list for the gym assignment dropdown, available to
// staff with gym.manage (who may not have partner.view).
router.get(
  "/staff/gym-partners",
  requireStaffPermission("gym.manage"),
  async (_req: Request, res: Response): Promise<void> => {
    const rows = await db
      .select({
        id: partnersTable.id,
        name: partnersTable.name,
        email: partnersTable.email,
        phone: partnersTable.phone,
        status: partnersTable.status,
        city: partnersTable.city,
        kind: partnersTable.kind,
        createdAt: partnersTable.createdAt,
      })
      .from(partnersTable)
      .orderBy(desc(partnersTable.createdAt));
    res.json(rows);
  },
);

router.get(
  "/staff/gyms",
  requireStaffPermission("gym.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const partnerIdParam = req.query.partnerId;
    let partnerId: number | undefined;
    if (typeof partnerIdParam === "string" && partnerIdParam.length > 0) {
      const n = Number(partnerIdParam);
      if (!Number.isFinite(n) || n <= 0) {
        res.status(400).json({ error: "Invalid partnerId" });
        return;
      }
      partnerId = n;
    }
    const baseQuery = db
      .select({
        id: gymsTable.id,
        name: gymsTable.name,
        slug: gymsTable.slug,
        city: gymsTable.city,
        area: gymsTable.area,
        address: gymsTable.address,
        heroImage: gymsTable.heroImage,
        logoUrl: gymsTable.logoUrl,
        priceFrom: gymsTable.priceFrom,
        payoutPerVisitInr: gymsTable.payoutPerVisitInr,
        payoutTaxPct: gymsTable.payoutTaxPct,
        openNow: gymsTable.openNow,
        rating: gymsTable.rating,
        lat: gymsTable.lat,
        lng: gymsTable.lng,
        isVerified: gymsTable.isVerified,
        ownerPartnerId: gymsTable.ownerPartnerId,
        partnerName: partnersTable.name,
      })
      .from(gymsTable)
      .leftJoin(partnersTable, eq(gymsTable.ownerPartnerId, partnersTable.id));
    const rows = await (partnerId !== undefined
      ? baseQuery.where(eq(gymsTable.ownerPartnerId, partnerId))
      : baseQuery
    ).orderBy(desc(gymsTable.id));
    res.json(rows);
  },
);

router.post(
  "/staff/gyms",
  requireStaffPermission("gym.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (!b.name || !b.city || !b.area) {
      res.status(400).json({ error: "name, city, area required" });
      return;
    }
    const slug =
      (b.slug as string | undefined) ??
      String(b.name)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
    const latNum = b.lat === undefined || b.lat === null || b.lat === "" ? undefined : Number(b.lat);
    const lngNum = b.lng === undefined || b.lng === null || b.lng === "" ? undefined : Number(b.lng);
    const owner = await resolveOwnerPartnerId(b.ownerPartnerId);
    if (!owner.ok) {
      res.status(400).json({ error: owner.error });
      return;
    }
    const [created] = await db
      .insert(gymsTable)
      .values({
        name: String(b.name),
        slug,
        city: String(b.city),
        area: String(b.area),
        address: String(b.address ?? ""),
        heroImage: String(
          b.heroImage ??
            "https://images.unsplash.com/photo-1534438327276-14e5300c3a48?w=1200",
        ),
        rating: 4.5,
        reviewsCount: 0,
        priceFrom: Number(b.priceFrom ?? 999),
        payoutPerVisitInr: Math.max(0, Math.round(Number(b.payoutPerVisitInr ?? 0)) || 0),
        payoutTaxPct: Math.min(100, Math.max(0, Math.round(Number(b.payoutTaxPct ?? 18)) || 0)),
        categories: ["gym"],
        amenities: [],
        distanceKm: 2.5,
        openNow: b.openNow === undefined ? true : Boolean(b.openNow),
        about: String(b.about ?? ""),
        gallery: [],
        hours: String(b.hours ?? "5am – 11pm"),
        lat: latNum !== undefined && Number.isFinite(latNum) ? latNum : 12.97,
        lng: lngNum !== undefined && Number.isFinite(lngNum) ? lngNum : 77.59,
        isVerified: Boolean(b.isVerified ?? false),
        ownerPartnerId:
          owner.value,
      })
      .returning();
    res.status(201).json(created);
  },
);

router.patch(
  "/staff/gyms/:id",
  requireStaffPermission("gym.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ error: "Invalid gym id" });
      return;
    }
    const b = (req.body ?? {}) as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    for (const k of [
      "name",
      "address",
      "area",
      "city",
      "about",
      "hours",
      "heroImage",
      "logoUrl",
    ]) {
      if (b[k] !== undefined) patch[k] = String(b[k]);
    }
    if (b.priceFrom !== undefined) patch.priceFrom = Number(b.priceFrom);
    if (b.payoutPerVisitInr !== undefined)
      patch.payoutPerVisitInr = Math.max(
        0,
        Math.round(Number(b.payoutPerVisitInr)) || 0,
      );
    if (b.payoutTaxPct !== undefined)
      patch.payoutTaxPct = Math.min(
        100,
        Math.max(0, Math.round(Number(b.payoutTaxPct)) || 0),
      );
    for (const k of ["lat", "lng"]) {
      if (b[k] !== undefined && b[k] !== null && b[k] !== "") {
        const n = Number(b[k]);
        if (Number.isFinite(n)) patch[k] = n;
      }
    }
    if (b.openNow !== undefined) patch.openNow = Boolean(b.openNow);
    if (b.isVerified !== undefined) patch.isVerified = Boolean(b.isVerified);
    if (b.ownerPartnerId !== undefined) {
      const owner = await resolveOwnerPartnerId(b.ownerPartnerId);
      if (!owner.ok) {
        res.status(400).json({ error: owner.error });
        return;
      }
      patch.ownerPartnerId = owner.value;
    }
    if (Object.keys(patch).length === 0) {
      res.status(400).json({ error: "No fields to update" });
      return;
    }
    const [updated] = await db
      .update(gymsTable)
      .set(patch)
      .where(eq(gymsTable.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: "Gym not found" });
      return;
    }
    res.json(updated);
  },
);

// ───────────────────────────── Leads (CRM) ─────────────────────────────

const VALID_LEAD_STATUS = new Set([
  "new",
  "contacted",
  "qualified",
  "converted",
  "lost",
]);

router.get(
  "/staff/leads/assignees",
  requireStaffPermission("enquiry.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const [staff] = await db
      .select({
        id: staffTable.id,
        name: staffTable.name,
        email: staffTable.email,
        isActive: staffTable.isActive,
      })
      .from(staffTable)
      .where(eq(staffTable.id, req.session.staffId!));
    res.json(ListStaffLeadAssigneesResponse.parse(staff ? [staff] : []));
  },
);

router.get(
  "/staff/leads",
  requireStaffPermission("enquiry.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const status =
      typeof req.query.status === "string" ? req.query.status : null;
    const [employee] = await db
      .select({ id: staffTable.id, name: staffTable.name, email: staffTable.email })
      .from(staffTable)
      .where(eq(staffTable.id, req.session.staffId!));
    if (!employee) {
      res.json([]);
      return;
    }
    const staffAccounts = await db
      .select({ id: staffTable.id, name: staffTable.name, email: staffTable.email })
      .from(staffTable);
    if (req.query.leadId !== undefined) {
      const rawLeadId = Array.isArray(req.query.leadId)
        ? req.query.leadId[0]
        : req.query.leadId;
      const leadId = Number(rawLeadId);
      if (!Number.isSafeInteger(leadId) || leadId <= 0) {
        res.status(400).json({ error: "Invalid lead id" });
        return;
      }
      const rows = await db
        .select()
        .from(leadsTable)
        .where(
          and(
            eq(leadsTable.id, leadId),
            leadAssignmentScope(employee),
            status && VALID_LEAD_STATUS.has(status)
              ? eq(leadsTable.status, status)
              : undefined,
          ),
        );
      res.json(attachResolvedLeadAssignees(rows, staffAccounts));
      return;
    }
    const rows = await db
      .select()
      .from(leadsTable)
      .where(
        and(
          leadAssignmentScope(employee),
          status && VALID_LEAD_STATUS.has(status)
            ? eq(leadsTable.status, status)
            : undefined,
        ),
      )
      .orderBy(desc(leadsTable.createdAt));
    res.json(attachResolvedLeadAssignees(rows, staffAccounts));
  },
);

// Manual message history + logging for an enquiry visible to this employee.
async function staffScopedLead(req: Request, res: Response) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid lead id" });
    return null;
  }
  const [employee] = await db
    .select({ id: staffTable.id, name: staffTable.name, email: staffTable.email })
    .from(staffTable)
    .where(eq(staffTable.id, req.session.staffId!));
  if (!employee) {
    res.status(404).json({ error: "Lead not found" });
    return null;
  }
  const [lead] = await db
    .select({ id: leadsTable.id, phone: leadsTable.phone, email: leadsTable.email })
    .from(leadsTable)
    .where(and(eq(leadsTable.id, id), leadAssignmentScope(employee)));
  if (!lead) {
    res.status(404).json({ error: "Lead not found" });
    return null;
  }
  return { lead, employee };
}

router.get(
  "/staff/leads/:id/messages",
  requireStaffPermission("enquiry.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const scoped = await staffScopedLead(req, res);
    if (!scoped) return;
    res.json(await listLeadMessages(scoped.lead.id));
  },
);

router.post(
  "/staff/leads/:id/messages",
  requireStaffPermission("enquiry.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const scoped = await staffScopedLead(req, res);
    if (!scoped) return;
    const parsed = parseManualMessage(req.body);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const to = parsed.channel === "email" ? scoped.lead.email : scoped.lead.phone;
    if (!to.trim()) {
      res.status(400).json({ error: parsed.channel === "email" ? "This enquiry has no email address." : "This enquiry has no phone number." });
      return;
    }
    res.status(201).json(await logManualLeadMessage({
      leadId: scoped.lead.id, to: to.trim(), channel: parsed.channel, text: parsed.text, sentBy: scoped.employee.name,
    }));
  },
);

router.patch(
  "/staff/leads/:id",
  requireStaffPermission("enquiry.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!id) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const b = (req.body ?? {}) as Record<string, unknown>;
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (typeof b.status === "string" && VALID_LEAD_STATUS.has(b.status)) {
      patch.status = b.status;
    }
    if (typeof b.assignedTo === "string") patch.assignedTo = b.assignedTo;
    if (b.assignedStaffId === null || Number.isSafeInteger(b.assignedStaffId)) {
      patch.assignedStaffId = b.assignedStaffId as number | null;
    } else if (Object.hasOwn(b, "assignedStaffId")) {
      res.status(400).json({ error: "Invalid employee assignment." });
      return;
    }
    if (typeof b.notes === "string") patch.notes = b.notes;
    const [staff] = await db
      .select({ id: staffTable.id, name: staffTable.name, email: staffTable.email })
      .from(staffTable)
      .where(eq(staffTable.id, req.session.staffId!));
    if (!staff) {
      res.status(404).json({ error: "Lead not found" });
      return;
    }
    let row;
    try {
      row = await updateLeadAndNotifyAssignment(
        id,
        patch as Partial<typeof leadsTable.$inferInsert>,
        leadAssignmentScope({ ...staff, id: req.session.staffId! }),
        (err) => req.log?.warn({ err, leadId: id }, "lead assignment notification failed"),
        { type: "staff", id: staff.id, name: staff.name },
      );
    } catch (error) {
      if (error instanceof LeadAssignmentError) {
        res.status(400).json({ error: error.message });
        return;
      }
      throw error;
    }
    if (!row) {
      res.status(404).json({ error: "Lead not found" });
      return;
    }
    res.json(row);
  },
);

router.delete(
  "/staff/leads/:id",
  requireStaffPermission("enquiry.manage"),
  // Staff may not delete or archive enquiries; only branch owners (partner portal) can.
  async (_req: Request, res: Response): Promise<void> => {
    res.status(403).json({ error: "Staff accounts cannot delete enquiries." });
  },
);

// ───────────────────────────── Blog posts ─────────────────────────────

function slugifyBlog(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

router.get(
  "/staff/blogs",
  requireStaffPermission("blog.manage"),
  async (_req: Request, res: Response): Promise<void> => {
    const rows = await db
      .select()
      .from(blogPostsTable)
      .orderBy(desc(blogPostsTable.createdAt));
    res.json(rows);
  },
);

router.post(
  "/staff/blogs",
  requireStaffPermission("blog.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const title = typeof b.title === "string" ? b.title.trim() : "";
    if (!title) {
      res.status(400).json({ error: "Title is required" });
      return;
    }
    const slugRaw =
      typeof b.slug === "string" && b.slug.trim()
        ? slugifyBlog(b.slug)
        : slugifyBlog(title);
    const slug = `${slugRaw}-${Math.random().toString(36).slice(2, 6)}`;
    const [row] = await db
      .insert(blogPostsTable)
      .values({
        slug,
        title,
        excerpt: typeof b.excerpt === "string" ? b.excerpt : "",
        content: typeof b.content === "string" ? b.content : "",
        coverImage: typeof b.coverImage === "string" ? b.coverImage : "",
        videoUrl: typeof b.videoUrl === "string" ? b.videoUrl : "",
        author:
          typeof b.author === "string" && b.author.trim()
            ? b.author
            : "GYMCO Team",
        category:
          typeof b.category === "string" && b.category.trim()
            ? b.category
            : "Fitness",
        isPublished: b.isPublished !== false,
      })
      .returning();
    res.status(201).json(row);
  },
);

router.patch(
  "/staff/blogs/:id",
  requireStaffPermission("blog.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!id) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const b = (req.body ?? {}) as Record<string, unknown>;
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    for (const k of [
      "title",
      "excerpt",
      "content",
      "coverImage",
      "videoUrl",
      "author",
      "category",
    ] as const) {
      if (typeof b[k] === "string") patch[k] = b[k];
    }
    if (typeof b.isPublished === "boolean") patch.isPublished = b.isPublished;
    const [row] = await db
      .update(blogPostsTable)
      .set(patch)
      .where(eq(blogPostsTable.id, id))
      .returning();
    if (!row) {
      res.status(404).json({ error: "Post not found" });
      return;
    }
    res.json(row);
  },
);

router.delete(
  "/staff/blogs/:id",
  requireStaffPermission("blog.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const id = Number(req.params.id);
    if (!id) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    await db.delete(blogPostsTable).where(eq(blogPostsTable.id, id));
    res.json({ ok: true });
  },
);

export default router;
