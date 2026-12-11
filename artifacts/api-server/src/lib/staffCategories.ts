export const STAFF_CATEGORY_OPTIONS = [
  { value: "club_manager", label: "CM — Club Manager" },
  { value: "assistant_club_manager", label: "ACM — Assistant Club Manager" },
  { value: "sales_experts", label: "SM — Sales Manager" },
  { value: "fitness_manager", label: "FM — Fitness Manager" },
  { value: "member_coordinator", label: "MC — Member Coordinator" },
  { value: "pt_trainer", label: "PT — Personal Trainer" },
  { value: "self_experts", label: "GT/PT — General Trainer / Personal Trainer" },
  { value: "general_trainer", label: "GT — General Trainer" },
  { value: "finance", label: "Finance" },
  { value: "technicians", label: "Technicians" },
  { value: "maintenance", label: "Housekeeping" },
  { value: "hr", label: "HR" },
  { value: "dietician", label: "Dietician" },
  { value: "physiotherapist", label: "Physiotherapist" },
] as const;

export type StaffCategory = (typeof STAFF_CATEGORY_OPTIONS)[number]["value"];

/**
 * Every staff category may use the Sales workspace (members, membership
 * billing, Sales 360, renewals). Access is decided only by each page's and
 * action's own Admin permission switch (owner decision, 2026-12-10).
 */
export const SALES_WORKSPACE_CATEGORIES: readonly string[] = STAFF_CATEGORY_OPTIONS.map((option) => option.value);
export const isSalesWorkspaceCategory = (_category: string | null | undefined) => true;

const LEGACY_CATEGORY_LABELS: Partial<Record<StaffCategory, string[]>> = {
  sales_experts: ["Sales experts", "Sales expert"],
  maintenance: ["Maintenance"],
  technicians: ["Technician"],
  pt_trainer: ["PT Trainer", "PT trainer"],
  general_trainer: ["General trainer"],
  self_experts: ["Self experts", "Self expert"],
};

export function canonicalStaffCategoryLabel(
  category: string,
  savedLabel: string | null | undefined,
): string | null {
  const option = STAFF_CATEGORY_OPTIONS.find((item) => item.value === category);
  if (!option) return savedLabel ?? null;
  if (!savedLabel || LEGACY_CATEGORY_LABELS[option.value]?.includes(savedLabel)) {
    return option.label;
  }
  return savedLabel;
}

const STAFF_CATEGORY_VALUES = new Set<string>(
  STAFF_CATEGORY_OPTIONS.map((option) => option.value),
);

export function isStaffCategory(value: unknown): value is StaffCategory {
  return typeof value === "string" && STAFF_CATEGORY_VALUES.has(value);
}

export function staffEnrollmentBranchMatches(
  staffGymId: number | null,
  requestedGymId: number,
): boolean {
  return staffGymId !== null && staffGymId === requestedGymId;
}

export function staffOwnsEnrollmentInBranch(
  staffId: number,
  staffGymId: number | null,
  ownerStaffId: number | null,
  recordGymId: number | null,
): boolean {
  return (
    staffGymId !== null &&
    ownerStaffId === staffId &&
    recordGymId === staffGymId
  );
}
