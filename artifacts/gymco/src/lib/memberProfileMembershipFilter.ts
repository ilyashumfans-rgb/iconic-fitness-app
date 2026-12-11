import type { YoactivMemberDetail } from "./adminApi";

export type ServiceCardFilter = "all" | "active" | "expired";
type Membership = YoactivMemberDetail["memberships"][number];

export function matchesServiceCardFilter(
  membership: Membership,
  filter: ServiceCardFilter,
  todayIst: string,
): boolean {
  if (filter === "all") return true;

  const status = membership.status.trim().toLowerCase();
  if (status === "active" || status === "current") return filter === "active";
  if (status === "expired") return filter === "expired";

  if (!["paid", "part-paid", "recorded"].includes(status)) return false;

  const expiryDate = membership.expiryDate;
  if (!expiryDate || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
    // Local paid records may not have validity dates. Keep them visible under
    // Active rather than hiding a paid membership from the member record.
    return filter === "active";
  }

  return filter === "expired" ? expiryDate < todayIst : expiryDate >= todayIst;
}
