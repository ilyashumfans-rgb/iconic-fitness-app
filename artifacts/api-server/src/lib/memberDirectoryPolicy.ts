import type { YoactivMembership } from "./yoactiv";

export type MembershipDirectoryImportRow = Partial<YoactivMembership> & {
  branchId: number;
  memberId: number;
  planName?: string;
};

export function canPartnerAccessMemberBranch(
  ownedBranchIds: readonly number[],
  requestedBranchId: number,
): boolean {
  return ownedBranchIds.includes(requestedBranchId);
}

export function mergeMemberDirectoryMemberships(
  current: YoactivMembership[],
  incoming: MembershipDirectoryImportRow[],
  branchId: number,
): YoactivMembership[] {
  const merged = [...current];
  const matchedIndexes = new Set<number>();
  for (const row of incoming) {
    const billId = row.billId?.trim();
    const exactBillIndex = billId
      ? merged.findIndex((item) => item.billId.trim().toLowerCase() === billId.toLowerCase())
      : -1;
    const candidateIndexes = merged.flatMap((item, index) => {
      if (matchedIndexes.has(index)) return [];
      if (row.planName?.trim() && item.planName !== row.planName.trim()) return [];
      if (row.serviceName?.trim() && item.serviceName !== row.serviceName.trim()) return [];
      return [index];
    });
    const dateMatchingIndexes = candidateIndexes.filter((index) => {
          const item = merged[index]!;
          return (!row.startDate || item.startDate === row.startDate) &&
            (!row.expiryDate || item.expiryDate === row.expiryDate);
        });
    const matchIndex = exactBillIndex >= 0
      ? exactBillIndex
      : dateMatchingIndexes[0] ?? candidateIndexes[0] ?? -1;
    const old = matchIndex >= 0 ? merged[matchIndex] : undefined;
    const membership: YoactivMembership = {
      branchId,
      branchName: row.branchName?.trim() || old?.branchName || "",
      serviceName: row.serviceName?.trim() || old?.serviceName || "",
      planName: row.planName?.trim() || old?.planName || "Membership",
      status: row.status || old?.status || "active",
      startDate: row.startDate || old?.startDate || null,
      expiryDate: row.expiryDate || old?.expiryDate || null,
      sessionsTotal: row.sessionsTotal ?? old?.sessionsTotal ?? null,
      sessionsUsed: row.sessionsUsed ?? old?.sessionsUsed ?? null,
      billId: billId || old?.billId || "",
      invoiceDate: row.invoiceDate || old?.invoiceDate || null,
      amountInr: row.amountInr ?? old?.amountInr ?? null,
      discountInr: row.discountInr ?? old?.discountInr ?? null,
    };
    if (matchIndex >= 0) {
      merged[matchIndex] = membership;
      matchedIndexes.add(matchIndex);
    } else {
      merged.push(membership);
      matchedIndexes.add(merged.length - 1);
    }
  }
  return merged;
}
