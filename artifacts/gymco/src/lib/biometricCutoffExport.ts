import type {
  BiometricAllHistoryApproval,
  BiometricCutoffHistoryExportRow,
  ListBiometricCutoffHistoryParams,
} from "@workspace/api-client-react";
import { splitRowsIntoWorksheets } from "./excelWorksheetRows";

export type BiometricExportCell = string | number;
export type BiometricExportRows = BiometricExportCell[][];
export type BiometricExportWorksheet = {
  name: string;
  rows: BiometricExportRows;
};

export const REGISTERED_BIOMETRIC_EXPORT_FILENAME = "registered-biometric-devices.xlsx";
export const BIOMETRIC_DEVICE_HISTORY_EXPORT_FILENAME = "biometric-device-history.xlsx";
export const ALL_HISTORY_APPROVAL_SAVED_LABEL = "Approval record saved";
export const ALL_HISTORY_APPROVAL_UNKNOWN_LABEL =
  "No record saved; historical approval unknown (not proof of no approval)";

export type BiometricApprovalStatusDevice = {
  deviceId: number;
  branchName: string;
  deviceName: string;
  serialNumber: string;
  hasApprovalRecord: boolean;
};

export function formatAllHistoryApprovalStatus(hasApprovalRecord: boolean): string {
  return hasApprovalRecord
    ? ALL_HISTORY_APPROVAL_SAVED_LABEL
    : ALL_HISTORY_APPROVAL_UNKNOWN_LABEL;
}

export function formatBiometricRecordCount(count: number, singular: string, plural: string): string {
  if (count === 0) return `No ${plural} were included (0).`;
  return `${count} ${count === 1 ? singular : plural} included.`;
}

export function isCutoffDateRangeValid(from: string, to: string): boolean {
  return !(from && to && from > to);
}

export async function runCutoffExportIfDateRangeValid<T>(
  from: string,
  to: string,
  exportAction: () => Promise<T>,
): Promise<T | undefined> {
  if (!isCutoffDateRangeValid(from, to)) return undefined;
  return exportAction();
}

export async function runBiometricExportWithNotices<T>(
  exportAction: () => Promise<T>,
  notices: {
    onStart: () => void;
    onSuccess: (result: T) => void;
    onFailure: (error: unknown) => void;
  },
): Promise<void> {
  notices.onStart();
  let result: T;
  try {
    result = await exportAction();
  } catch (error) {
    notices.onFailure(error);
    return;
  }
  notices.onSuccess(result);
}

export type CutoffExportFilters = {
  branchId: string;
  deviceIds: number[];
  from: string;
  to: string;
};

export function buildCutoffHistoryParams(
  filters: CutoffExportFilters,
): ListBiometricCutoffHistoryParams {
  return {
    branchId: filters.branchId ? Number(filters.branchId) : undefined,
    deviceIds: filters.deviceIds.length ? filters.deviceIds.join(",") : undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
  };
}

export function requestCutoffHistoryForExport(
  filters: CutoffExportFilters,
  request: (params: ListBiometricCutoffHistoryParams) => Promise<BiometricCutoffHistoryExportRow[]>,
): Promise<BiometricCutoffHistoryExportRow[]> {
  return request(buildCutoffHistoryParams(filters));
}

export function buildCutoffHistoryRows(
  history: BiometricCutoffHistoryExportRow[],
  filterLabel: string,
  exportedAt: string,
  formatDate: (value: string | null) => string | null,
): BiometricExportRows {
  const columns = [
    "Branch Name",
    "Device Name",
    "Device ID",
    "Serial Number",
    "Previous first attendance date",
    "New first attendance date",
    "Changed at (IST)",
    "Administrator",
    "Administrator ID",
  ];
  return [
    [`Source: Iconic Fitness cutoff-change audit history (live API), exported ${exportedAt} IST.`],
    [`Applied filters: ${filterLabel}`],
    columns,
    ...(history.length
      ? history.map((entry) => [
          entry.branchName,
          entry.deviceName,
          entry.deviceId,
          entry.serialNumber,
          entry.previousImportFromDate ?? "All dates",
          entry.importFromDate ?? "All dates",
          formatDate(entry.changedAt) ?? "",
          entry.changedByAdminName,
          entry.changedByAdminId,
        ])
      : [["No cutoff changes matched the selected filters.", ...Array(columns.length - 1).fill("")]]),
  ];
}

export function buildCutoffHistoryWorksheets(
  rows: BiometricExportRows,
  maxRowsPerWorksheet?: number,
): BiometricExportWorksheet[] {
  return splitRowsIntoWorksheets(rows, 2, maxRowsPerWorksheet).map((sheetRows, index) => ({
    name: index === 0 ? "Cutoff History" : `Cutoff History ${index + 1}`,
    rows: sheetRows,
  }));
}

export function buildAllHistoryApprovalRows(
  approvals: BiometricAllHistoryApproval[],
  filterLabel: string,
  exportedAt: string,
  formatDate: (value: string) => string | null,
  devices: BiometricApprovalStatusDevice[] = [],
): BiometricExportRows {
  const columns = [
    "Branch Name",
    "Device Name",
    "Device ID",
    "Serial Number",
    "All-history approval record",
    "Approval recorded at (IST)",
    "Approving administrator",
    "Administrator ID",
  ];
  const approvalsByDeviceId = new Map<number, BiometricAllHistoryApproval[]>();
  for (const approval of approvals) {
    const deviceApprovals = approvalsByDeviceId.get(approval.deviceId) ?? [];
    deviceApprovals.push(approval);
    approvalsByDeviceId.set(approval.deviceId, deviceApprovals);
  }
  const deviceIds = new Set<number>();
  const deviceRows = devices.flatMap((device) => {
    deviceIds.add(device.deviceId);
    const deviceApprovals = approvalsByDeviceId.get(device.deviceId) ?? [];
    const hasApprovalRecord = device.hasApprovalRecord || deviceApprovals.length > 0;
    return deviceApprovals.length
      ? deviceApprovals.map((approval) => [
          approval.branchName,
          approval.deviceName,
          approval.deviceId,
          approval.serialNumber,
          formatAllHistoryApprovalStatus(hasApprovalRecord),
          formatDate(approval.approvedAt) ?? "",
          approval.approvedByAdminName,
          approval.approvedByAdminId,
        ])
      : [[
          device.branchName,
          device.deviceName,
          device.deviceId,
          device.serialNumber,
          formatAllHistoryApprovalStatus(hasApprovalRecord),
          "",
          "",
          "",
        ]];
  });
  const unmatchedApprovalRows = approvals
    .filter((approval) => !deviceIds.has(approval.deviceId))
    .map((approval) => [
      approval.branchName,
      approval.deviceName,
      approval.deviceId,
      approval.serialNumber,
      ALL_HISTORY_APPROVAL_SAVED_LABEL,
      formatDate(approval.approvedAt) ?? "",
      approval.approvedByAdminName,
      approval.approvedByAdminId,
    ]);
  const rows = [...deviceRows, ...unmatchedApprovalRows];
  return [
    [`Source: Iconic Fitness explicit all-history approval audit (live API), exported ${exportedAt} IST.`],
    [`Applied filters: ${filterLabel}`],
    columns,
    ...(rows.length
      ? rows
      : [["No all-history approvals matched the selected filters.", ...Array(columns.length - 1).fill("")]]),
  ];
}

export function buildAllHistoryApprovalWorksheets(
  rows: BiometricExportRows,
  maxRowsPerWorksheet?: number,
): BiometricExportWorksheet[] {
  return splitRowsIntoWorksheets(rows, 2, maxRowsPerWorksheet).map((sheetRows, index) => ({
    name: index === 0 ? "All-history Approvals" : `All-history Approvals ${index + 1}`,
    rows: sheetRows,
  }));
}

export function buildCombinedBiometricWorksheets(
  deviceRows: BiometricExportRows,
  cutoffHistoryRows: BiometricExportRows,
  allHistoryApprovalRows?: BiometricExportRows,
): BiometricExportWorksheet[] {
  return [
    { name: "Device List", rows: deviceRows },
    ...buildCutoffHistoryWorksheets(cutoffHistoryRows),
    ...(allHistoryApprovalRows ? buildAllHistoryApprovalWorksheets(allHistoryApprovalRows) : []),
  ];
}
