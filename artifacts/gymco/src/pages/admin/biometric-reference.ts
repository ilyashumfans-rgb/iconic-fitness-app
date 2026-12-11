/**
 * Transcribed from the owner-supplied YoActive Device List screenshot.
 * Reference inventory only: NOT provisioned hardware or current connectivity.
 * Preserve source strings, including apparently placeholder serials/dates.
 * Verify against hardware before registration. Never use this as ingestion data.
 */
export const BIOMETRIC_REFERENCE_SOURCE_DATE = "11 Nov 2026";

export interface BiometricReferenceRow {
  branchName: string;
  name: string;
  serialNumber: string;
  /** Source display string; timezone was not specified in the screenshot. */
  pingAt: string;
  status: "online" | "offline";
}

export const BIOMETRIC_REFERENCE_ROWS: BiometricReferenceRow[] = [
  { branchName: "Iconic Fitness - 1st Block Koramangala", name: "Gym Floor", serialNumber: "NCB1234567890", pingAt: "01-01-2017 12:00 AM", status: "offline" },
  { branchName: "Iconic Fitness - HSR Layout", name: "Gym Entry", serialNumber: "NCD8253500627", pingAt: "11-11-2026 01:20 PM", status: "online" },
  { branchName: "Iconic Fitness - HSR Layout", name: "Gym Exit", serialNumber: "NCD8253500701", pingAt: "11-11-2026 01:20 PM", status: "online" },
  { branchName: "Iconic Fitness - BTM Layout", name: "Gym Floor", serialNumber: "NCD8250300379", pingAt: "13-06-2026 05:42 PM", status: "offline" },
  { branchName: "Iconic Fitness - 4th Block Koramangala", name: "Gym Entry", serialNumber: "NCD8250300264", pingAt: "11-11-2026 01:20 PM", status: "online" },
  { branchName: "Iconic Fitness - 4th Block Koramangala", name: "Gym Exit", serialNumber: "NCD8250300272", pingAt: "11-11-2026 01:20 PM", status: "online" },
  { branchName: "Iconic Fitness - Seegehalli", name: "Gym Floor", serialNumber: "NCD8252900707", pingAt: "11-11-2026 01:20 PM", status: "online" },
  { branchName: "Iconic Fitness - 5th Block Koramangala", name: "Gym Floor", serialNumber: "NCD8253502670", pingAt: "11-11-2026 01:20 PM", status: "online" },
  { branchName: "Iconic Fitness - Kasavanahalli", name: "Gym Floor-1", serialNumber: "BJ2C182060279", pingAt: "11-11-2026 01:20 PM", status: "online" },
  { branchName: "Iconic Fitness - Kasavanahalli", name: "Gym Floor-2", serialNumber: "CUB7250200064", pingAt: "11-11-2026 01:20 PM", status: "online" },
  { branchName: "Iconic Fitness - BTM 1st Stage", name: "Gym Entry", serialNumber: "TBS2255201299", pingAt: "11-11-2026 01:20 PM", status: "online" },
  { branchName: "Iconic Fitness - BTM 1st Stage", name: "Gym Exit", serialNumber: "TBS2254900710", pingAt: "11-11-2026 01:20 PM", status: "online" },
  { branchName: "Iconic Fitness - 7th Block Koramangala", name: "Gym Floor", serialNumber: "CUB7244600572", pingAt: "21-07-2026 02:12 AM", status: "offline" },
  { branchName: "Iconic Fitness - HSR Layout Sector 7", name: "Gym Floor", serialNumber: "NCB3234567890", pingAt: "01-01-2017 12:00 AM", status: "offline" },
  { branchName: "Iconic Fitness - JP Nagar 7th Phase", name: "Gym Entry", serialNumber: "NCD8253502561", pingAt: "11-11-2026 01:20 PM", status: "online" },
  { branchName: "Iconic Fitness - JP Nagar 7th Phase", name: "Gym Exit", serialNumber: "NCD8253502562", pingAt: "11-11-2026 01:20 PM", status: "online" },
  { branchName: "Iconic Fitness - Bellandur", name: "Gym Floor", serialNumber: "NCD323456789", pingAt: "01-01-2017 12:00 AM", status: "offline" },
  { branchName: "Iconic Fitness - Indiranagar", name: "Gym Floor", serialNumber: "NCD423456789", pingAt: "01-01-2017 12:00 AM", status: "offline" },
  { branchName: "Iconic Fitness - Bellandur Centro", name: "Gym Floor", serialNumber: "NCD523456789", pingAt: "01-01-2017 12:00 AM", status: "offline" },
  { branchName: "Iconic Fitness - Puttenahalli", name: "Gym Floor", serialNumber: "NCD8253502049", pingAt: "11-11-2026 01:20 PM", status: "online" },
  { branchName: "Iconic Fitness - Marathahalli", name: "Gym Floor", serialNumber: "NCD8252500772", pingAt: "11-11-2026 01:20 PM", status: "online" },
  { branchName: "Iconic Fitness Corporate - Koramangala", name: "Gym Floor", serialNumber: "NC55623456789", pingAt: "01-01-2017 12:00 AM", status: "offline" },
  { branchName: "Iconic Fitness - Brookefield", name: "Gym Entry", serialNumber: "TBS2255201297", pingAt: "11-11-2026 01:20 PM", status: "online" },
  { branchName: "Iconic Fitness - Brookefield", name: "Gym Exit", serialNumber: "TBS2254900879", pingAt: "11-11-2026 01:20 PM", status: "online" },
];

export function isLikelyPlaceholderSerial(serialNumber: string): boolean {
  const digits = serialNumber.replace(/\D/g, "");
  return /(?:1234567890?|234567890|23456789|34567890)/.test(digits) ||
    /(\d)\1{5,}/.test(digits);
}

function branchTokens(value: string): string[] {
  return value
    .replace(/\biconic\s+fitness\b/gi, " ")
    .toLowerCase()
    .replace(/kormangala/g, "koramangala")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/** Returns a suggestion only when every source location token fits one branch. */
export function suggestReferenceBranch<T extends { id: number; name: string }>(
  sourceBranchName: string,
  branches: T[],
): T | null {
  const requested = branchTokens(sourceBranchName);
  if (!requested.length) return null;
  const matches = branches.filter((branch) => {
    const available = new Set(branchTokens(branch.name));
    return requested.every((token) => available.has(token));
  });
  return matches.length === 1 ? matches[0]! : null;
}
