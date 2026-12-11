export type MemberDirectorySource = "members" | "pt";

/** A missing PT mapping must never fall back to ordinary membership records. */
export function memberDirectorySourceBranches(
  branch: { branchId: number; ptBranchId?: number | null },
  source: MemberDirectorySource,
): number[] {
  return source === "members"
    ? [branch.branchId]
    : branch.ptBranchId && branch.ptBranchId !== branch.branchId ? [branch.ptBranchId] : [];
}
