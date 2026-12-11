import type { Request, Response, NextFunction, RequestHandler } from "express";
import { eq } from "drizzle-orm";
import { db, gymsTable, staffTable } from "@workspace/db";
import {
  enforceStaffCategoryPermissionCeiling,
  getAssignedStaffCategoryKey,
  isRestrictedLegacyCategory,
} from "./staffCategoryPolicy";
import { STAFF_ACCESS_FEATURES } from "./accessCatalog";

export const STAFF_PERMISSIONS = STAFF_ACCESS_FEATURES.map((feature) => feature.key);

export type StaffPermission = (typeof STAFF_PERMISSIONS)[number];

const LEGACY_CRM_PERMISSIONS = [
  "crm.billing",
  "enquiry.manage",
  "enquiry_calls.manage",
  "clients.manage",
  "client_renewals.manage",
  "new_joiners.manage",
] as const;

/** Expand old all-CRM grants for editable admin controls without storing the legacy key. */
export function expandLegacyStaffPermissions(permissions: readonly string[]): string[] {
  const expanded = new Set(permissions.filter((permission) => permission !== "lead.manage"));
  if (permissions.includes("lead.manage")) {
    for (const permission of LEGACY_CRM_PERMISSIONS) expanded.add(permission);
  }
  return [...expanded];
}

/** Old records with lead.manage retain the same CRM access they had before the split. */
export function hasStaffPermission(
  permissions: readonly string[],
  permission: string,
): boolean {
  return permissions.includes(permission) ||
    (permissions.includes("lead.manage") &&
      (LEGACY_CRM_PERMISSIONS as readonly string[]).includes(permission));
}

export function isValidPermission(p: string): p is StaffPermission {
  return (STAFF_PERMISSIONS as readonly string[]).includes(p);
}

declare module "express-session" {
  interface SessionData {
    staffId?: number;
    staffEmail?: string;
    staffName?: string;
    staffPermissions?: string[];
    networkCoachPushToken?: string;
  }
}

function clearStaffSession(req: Request): void {
  delete req.session.staffId;
  delete req.session.staffEmail;
  delete req.session.staffName;
  delete req.session.staffPermissions;
}

export async function loadStaffOrUnauthorized(
  req: Request,
  res: Response,
): Promise<{
  id: number;
  email: string;
  name: string;
  permissions: string[];
  journeyGymIds: number[];
  journeyRole: string | null;
  gymId: number | null;
  gymName: string | null;
  staffCategory: string | null;
} | null> {
  const id = req.session.staffId;
  if (!id) {
    res.status(401).json({ error: "Unauthorized" });
    return null;
  }
  const [row] = await db
    .select({
      id: staffTable.id,
      email: staffTable.email,
      name: staffTable.name,
      isActive: staffTable.isActive,
      archivedAt: staffTable.archivedAt,
      permissions: staffTable.permissions,
      journeyGymIds: staffTable.journeyGymIds,
      journeyRole: staffTable.journeyRole,
      gymId: staffTable.gymId,
      gymName: gymsTable.name,
      staffCategory: staffTable.staffCategory,
    })
    .from(staffTable)
    .leftJoin(gymsTable, eq(staffTable.gymId, gymsTable.id))
    .where(eq(staffTable.id, id));
  if (!row) {
    clearStaffSession(req);
    res.status(401).json({ error: "Account no longer exists" });
    return null;
  }
  if (!row.isActive || row.archivedAt) {
    clearStaffSession(req);
    res.status(403).json({ error: "Your staff account has been deactivated." });
    return null;
  }
  const categoryKey = await getAssignedStaffCategoryKey(row.id);
  const permissions = enforceStaffCategoryPermissionCeiling(
    categoryKey,
    row.permissions ?? [],
  );
  if (isRestrictedLegacyCategory(categoryKey) && (row.permissions?.length ?? 0) > 0) {
    await db
      .update(staffTable)
      .set({ permissions: [] })
      .where(eq(staffTable.id, row.id));
  }
  // Keep session permissions in sync with both the staff record and its category.
  req.session.staffPermissions = permissions;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    permissions,
    journeyGymIds: row.journeyGymIds,
    journeyRole: row.journeyRole,
    gymId: row.gymId,
    gymName: row.gymName,
    staffCategory: row.staffCategory,
  };
}

export async function requireStaff(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return;
  next();
}

export function requireStaffPermission(perm: StaffPermission): RequestHandler {
  return async (req, res, next): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (!hasStaffPermission(staff.permissions, perm)) {
      res.status(403).json({ error: "Permission denied", required: perm });
      return;
    }
    next();
  };
}

