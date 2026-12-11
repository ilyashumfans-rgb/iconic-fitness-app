import type { Request, Response, NextFunction } from "express";
import { isStaffApiPath, staffRouteAccess } from "./accessCatalog";
import { hasStaffPermission, loadStaffOrUnauthorized } from "./staffAuth";
import { ensureStaffAccessCatalogMigration } from "./staffAccessMigration";

/**
 * Fail-closed gate for every /staff API path: each path must be registered in
 * STAFF_ROUTE_ACCESS, and a switched-off feature blocks its server data even if
 * an individual handler forgets its own permission check.
 */
export async function staffAccessGate(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!isStaffApiPath(req.path)) {
    next();
    return;
  }
  await ensureStaffAccessCatalogMigration();
  const rule = staffRouteAccess(req.path, req.method);
  if (!rule) {
    res.status(403).json({ error: "This staff feature is not registered for access control." });
    return;
  }
  if (rule.permission === null) {
    next();
    return;
  }
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return;
  const allowed = [rule.permission, ...(rule.anyPermissions ?? [])]
    .some((permission) => hasStaffPermission(staff.permissions, permission));
  if (!allowed) {
    res.status(403).json({ error: "Permission denied", required: rule.permission });
    return;
  }
  next();
}
