export type LeadAssigneeIdentity = {
  id: number;
  name: string;
  email: string;
};

export type LeadWithAssignee = {
  assignedTo: string;
  assignedStaffId: number | null;
  partnerEnquiry?: unknown;
};

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase();
}

/**
 * Resolves old name/email assignments only when they identify one staff
 * account. Duplicate names intentionally remain unresolved.
 */
export function resolveLegacyLeadAssigneeId(
  assignedTo: string,
  staff: LeadAssigneeIdentity[],
): number | null {
  const value = normalize(assignedTo);
  if (!value) return null;

  const matches = new Set(
    staff
      .filter(
        (person) =>
          normalize(person.name) === value || normalize(person.email) === value,
      )
      .map((person) => person.id),
  );
  return matches.size === 1 ? [...matches][0] : null;
}

export function attachResolvedLeadAssignees<
  T extends LeadWithAssignee,
>(rows: T[], staff: LeadAssigneeIdentity[]): (T & {
  assignedStaffId: number | null;
})[] {
  return rows.map((row) => ({
    ...row,
    assignedStaffId:
      row.assignedStaffId ??
      (row.partnerEnquiry == null
        ? resolveLegacyLeadAssigneeId(row.assignedTo, staff)
        : null),
  }));
}
