import type { Request, Response, NextFunction } from "express";
import { eq } from "drizzle-orm";
import { db, partnersTable, partnerStaffTable } from "@workspace/db";
import {
  PARTNER_ACCESS_FEATURES,
  PARTNER_ROUTE_ACCESS,
  cleanPartnerPermissions,
  partnerRouteAccess,
  EXISTING_PARTNER_OWNER_DEFAULTS,
} from "./accessCatalog";

declare module "express-session" {
  interface SessionData {
    partnerId?: number;
    partnerEmail?: string;
    partnerName?: string;
    // Set only when the signed-in account is a partner-created sub-account
    // (team member). When present, the session acts on behalf of `partnerId`
    // (the parent partner) but is limited to `partnerStaffPermissions`.
    partnerStaffId?: number;
    partnerStaffPermissions?: string[];
    partnerPermissions?: string[];
  }
}

// Retain the exported name used by older partner UI modules while deriving it
// from the same catalog used by Admin and the API access gate.
export const PARTNER_STAFF_PERMISSIONS = PARTNER_ACCESS_FEATURES
  .filter((feature) => feature.partnerTeamAssignable)
  .map((feature) => feature.key);

const PARTNER_TEAM_FEATURES = PARTNER_ACCESS_FEATURES.filter(
  (feature) => feature.partnerTeamAssignable,
);

async function effectiveOwnerPermissions(partner: {
  id: number;
  kind: string;
  accessPermissions: string[] | null;
  accessPermissionsConfigured: boolean;
}): Promise<string[]> {
  if (partner.accessPermissionsConfigured) {
    return cleanPartnerPermissions(partner.accessPermissions);
  }
  const defaults = partner.kind === "vendor"
    ? []
    : [...EXISTING_PARTNER_OWNER_DEFAULTS];
  const [updated] = await db
    .update(partnersTable)
    .set({
      accessPermissions: defaults,
      accessPermissionsConfigured: true,
    })
    .where(eq(partnersTable.id, partner.id))
    .returning({ accessPermissions: partnersTable.accessPermissions });
  return cleanPartnerPermissions(updated?.accessPermissions ?? defaults);
}

async function effectiveTeamPermissions(
  staff: {
    id: number;
    permissions: string[] | null;
    adminPermissions: string[] | null;
    adminPermissionsConfigured: boolean;
  },
  ownerPermissions: readonly string[],
): Promise<string[]> {
  let assigned = staff.permissions ?? [];
  let adminAllowed = cleanPartnerPermissions(staff.adminPermissions, PARTNER_TEAM_FEATURES);
  if (!staff.adminPermissionsConfigured) {
    // The old partner portal showed the basic dashboard to every signed-in
    // team account, regardless of its section grants.
    assigned = cleanPartnerPermissions(
      [...assigned, "dashboard.view"],
      PARTNER_TEAM_FEATURES,
    );
    adminAllowed = cleanPartnerPermissions(ownerPermissions, PARTNER_TEAM_FEATURES);
    await db
      .update(partnerStaffTable)
      .set({
        permissions: assigned,
        adminPermissions: adminAllowed,
        adminPermissionsConfigured: true,
      })
      .where(eq(partnerStaffTable.id, staff.id));
  }
  const allowed = new Set(adminAllowed);
  const ownerAllowed = new Set(ownerPermissions);
  return cleanPartnerPermissions(
    assigned.filter((permission) => allowed.has(permission) && ownerAllowed.has(permission)),
    PARTNER_TEAM_FEATURES,
  );
}

export function clearPartnerSession(req: Request): void {
  delete req.session.partnerId;
  delete req.session.partnerEmail;
  delete req.session.partnerName;
  delete req.session.partnerStaffId;
  delete req.session.partnerStaffPermissions;
  delete req.session.partnerPermissions;
}

export async function requirePartner(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const id = req.session.partnerId;
  if (!id) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const [partner] = await db
    .select({
      id: partnersTable.id,
      status: partnersTable.status,
      kind: partnersTable.kind,
      accessPermissions: partnersTable.accessPermissions,
      accessPermissionsConfigured: partnersTable.accessPermissionsConfigured,
    })
    .from(partnersTable)
    .where(eq(partnersTable.id, id));
  if (!partner) {
    clearPartnerSession(req);
    res.status(401).json({ error: "Account no longer exists" });
    return;
  }
  if (partner.status === "suspended") {
    clearPartnerSession(req);
    res.status(403).json({
      error: "Your partner account has been suspended. Contact GYMCO support.",
    });
    return;
  }
  const ownerPermissions = await effectiveOwnerPermissions(partner);
  // For team-member sessions, revalidate the sub-account on every request so
  // that disabling the account, deleting it, or changing its permissions takes
  // effect immediately (permissions are sourced from the DB, not the session).
  if (req.session.partnerStaffId) {
    const [staff] = await db
      .select({
        id: partnerStaffTable.id,
        partnerId: partnerStaffTable.partnerId,
        isActive: partnerStaffTable.isActive,
        permissions: partnerStaffTable.permissions,
        adminPermissions: partnerStaffTable.adminPermissions,
        adminPermissionsConfigured: partnerStaffTable.adminPermissionsConfigured,
      })
      .from(partnerStaffTable)
      .where(eq(partnerStaffTable.id, req.session.partnerStaffId));
    if (!staff || !staff.isActive || staff.partnerId !== id) {
      clearPartnerSession(req);
      res.status(401).json({ error: "Your access has been revoked." });
      return;
    }
    req.session.partnerStaffPermissions = await effectiveTeamPermissions(
      staff,
      ownerPermissions,
    );
  }
  req.session.partnerPermissions = ownerPermissions;
  next();
}

const PARTNER_AUTH_PATHS = new Set([
  "/partner/login",
  "/partner/qr-login",
  "/partner/logout",
]);

function routeIsOpen(path: string, method: string): boolean {
  return PARTNER_AUTH_PATHS.has(path) || (path === "/partner/me" && method === "GET");
}

function vendorStoreRouteIsAllowed(path: string, method: string): boolean {
  const verb = method.toUpperCase();
  if (path === "/partner/products") return verb === "GET" || verb === "POST";
  if (/^\/partner\/products\/[^/]+\/?$/.test(path)) {
    return verb === "PATCH" || verb === "DELETE";
  }
  if (path === "/partner/orders") return verb === "GET";
  if (/^\/partner\/orders\/[^/]+\/?$/.test(path)) return verb === "PATCH";
  if (path === "/partner/store-stats") return verb === "GET";
  return false;
}

/**
 * Protects partner routes across all mounted route modules. Unknown partner
 * API paths fail closed so a newly added route cannot silently bypass Admin
 * access settings.
 */
export async function partnerAccessGate(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!req.path.startsWith("/partner")) {
    next();
    return;
  }
  if (routeIsOpen(req.path, req.method)) {
    next();
    return;
  }

  const partnerId = req.session.partnerId;
  if (!partnerId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const rule = partnerRouteAccess(req.path, req.method);
  if (!rule) {
    res.status(403).json({ error: "This partner feature is not registered for access control." });
    return;
  }
  if (rule.ownerOnly && req.session.partnerStaffId) {
    res.status(403).json({ error: "Only the partner account owner can do this." });
    return;
  }

  const [partner] = await db
    .select({
      id: partnersTable.id,
      status: partnersTable.status,
      kind: partnersTable.kind,
      accessPermissions: partnersTable.accessPermissions,
      accessPermissionsConfigured: partnersTable.accessPermissionsConfigured,
    })
    .from(partnersTable)
    .where(eq(partnersTable.id, partnerId));
  if (!partner) {
    clearPartnerSession(req);
    res.status(401).json({ error: "Account no longer exists" });
    return;
  }
  if (partner.status === "suspended") {
    clearPartnerSession(req);
    res.status(403).json({ error: "Your partner account has been suspended." });
    return;
  }
  if (partner.kind === "vendor") {
    if (req.session.partnerStaffId) {
      res.status(403).json({ error: "Only the vendor account owner can manage store products and orders." });
      return;
    }
    if (rule.permission === "products" && vendorStoreRouteIsAllowed(req.path, req.method)) {
      next();
      return;
    }
    if (
      req.path === "/partner/change-password" &&
      req.method.toUpperCase() === "POST" &&
      rule.ownerOnly
    ) {
      next();
      return;
    }
    res.status(403).json({ error: "Not a gym partner account" });
    return;
  }

  const ownerPermissions = await effectiveOwnerPermissions(partner);
  let granted: string[];
  if (req.session.partnerStaffId) {
    const [staff] = await db
      .select({
        id: partnerStaffTable.id,
        partnerId: partnerStaffTable.partnerId,
        isActive: partnerStaffTable.isActive,
        permissions: partnerStaffTable.permissions,
        adminPermissions: partnerStaffTable.adminPermissions,
        adminPermissionsConfigured: partnerStaffTable.adminPermissionsConfigured,
      })
      .from(partnerStaffTable)
      .where(eq(partnerStaffTable.id, req.session.partnerStaffId));
    if (!staff || !staff.isActive || staff.partnerId !== partnerId) {
      clearPartnerSession(req);
      res.status(401).json({ error: "Your access has been revoked." });
      return;
    }
    granted = await effectiveTeamPermissions(staff, ownerPermissions);
    req.session.partnerStaffPermissions = granted;
  } else {
    granted = ownerPermissions;
    req.session.partnerPermissions = granted;
  }

  const allowedByAny = rule.anyPermissions?.some((permission) =>
    granted.includes(permission),
  ) ?? false;
  if (!granted.includes(rule.permission) && !allowedByAny) {
    res.status(403).json({
      error: "You do not have access to this section.",
      required: rule.anyPermissions
        ? [rule.permission, ...rule.anyPermissions]
        : rule.permission,
    });
    return;
  }
  next();
}

// Keep the catalog import referenced here so callers can discover the full
// partner route map from this authorization module during audits and tests.
export const PARTNER_ACCESS_ROUTE_COUNT = PARTNER_ROUTE_ACCESS.length;

// Owner-only guard: blocks partner-created team members. Used for managing the
// team itself and editing the brand account (profile + password).
export function requirePartnerOwner(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (req.session.partnerStaffId) {
    res.status(403).json({
      error: "Only the partner account owner can do this.",
    });
    return;
  }
  next();
}

// Permission guard for operational areas. Owner and team grants are both
// Admin-managed and are refreshed by requirePartner on every request.
export function requirePartnerPerm(perm: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const perms = req.session.partnerStaffId
      ? req.session.partnerStaffPermissions ?? []
      : req.session.partnerPermissions ?? [];
    if (perms.includes(perm)) {
      next();
      return;
    }
    res.status(403).json({
      error: "You do not have access to this section.",
    });
  };
}
