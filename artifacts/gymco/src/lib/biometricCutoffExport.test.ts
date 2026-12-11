import assert from "node:assert/strict";
import { test } from "node:test";
import * as XLSX from "xlsx";
import {
  buildAllHistoryApprovalRows,
  buildAllHistoryApprovalWorksheets,
  buildCombinedBiometricWorksheets,
  buildCutoffHistoryParams,
  buildCutoffHistoryRows,
  buildCutoffHistoryWorksheets,
  BIOMETRIC_DEVICE_HISTORY_EXPORT_FILENAME,
  ALL_HISTORY_APPROVAL_SAVED_LABEL,
  ALL_HISTORY_APPROVAL_UNKNOWN_LABEL,
  formatBiometricRecordCount,
  REGISTERED_BIOMETRIC_EXPORT_FILENAME,
  isCutoffDateRangeValid,
  runCutoffExportIfDateRangeValid,
  requestCutoffHistoryForExport,
  runBiometricExportWithNotices,
} from "./biometricCutoffExport";

const history = [
  {
    id: 11,
    branchName: "Central",
    deviceId: 7,
    deviceName: "Front desk",
    serialNumber: "BIO-007",
    previousImportFromDate: null,
    importFromDate: "2026-10-01",
    changedByAdminId: 42,
    changedByAdminName: "Admin User",
    changedAt: "2026-10-02T04:30:00.000Z",
  },
  {
    id: 12,
    branchName: "North",
    deviceId: 9,
    deviceName: "Studio",
    serialNumber: "BIO-009",
    previousImportFromDate: "2026-09-01",
    importFromDate: "2026-10-03",
    changedByAdminId: 42,
    changedByAdminName: "Admin User",
    changedAt: "2026-10-03T04:30:00.000Z",
  },
];

const historyRows = buildCutoffHistoryRows(
  history,
  "Branch: Central | Devices: Front desk (BIO-007) | History date (IST): 2026-10-01 to 2026-10-31",
  "02 Oct 2026, 10:00:00",
  (value) => value ? `formatted ${value}` : null,
);

const approvals = [
  {
    id: 21,
    deviceId: 7,
    deviceName: "Front desk",
    serialNumber: "BIO-007",
    branchName: "Central",
    approvedByAdminId: 55,
    approvedByAdminName: "Approval Admin",
    approvedAt: "2026-10-04T04:30:00.000Z",
  },
];

const approvalRows = buildAllHistoryApprovalRows(
  approvals,
  "Branch: Central | Devices: Front desk (BIO-007) | History date (IST): 2026-10-01 to 2026-10-31",
  "04 Oct 2026, 10:00:00",
  (value) => `formatted ${value}`,
  [{
    deviceId: 7,
    branchName: "Central",
    deviceName: "Front desk",
    serialNumber: "BIO-007",
    hasApprovalRecord: true,
  }],
);

test("biometric export counts distinguish empty, singular, and plural records", () => {
  assert.equal(
    formatBiometricRecordCount(0, "cutoff history record", "cutoff history records"),
    "No cutoff history records were included (0).",
  );
  assert.equal(
    formatBiometricRecordCount(1, "registered device record", "registered device records"),
    "1 registered device record included.",
  );
  assert.equal(
    formatBiometricRecordCount(3, "registered device record", "registered device records"),
    "3 registered device records included.",
  );
});

test("conflicting cutoff dates prevent export actions from running", async () => {
  assert.equal(isCutoffDateRangeValid("2026-10-02", "2026-10-01"), false);

  let historyRequests = 0;
  let workbookDownloads = 0;
  const historyResult = await runCutoffExportIfDateRangeValid("2026-10-02", "2026-10-01", async () => {
    historyRequests += 1;
    return "history";
  });
  const workbookResult = await runCutoffExportIfDateRangeValid("2026-10-02", "2026-10-01", async () => {
    workbookDownloads += 1;
    return "workbook";
  });

  assert.equal(historyResult, undefined);
  assert.equal(workbookResult, undefined);
  assert.equal(historyRequests, 0);
  assert.equal(workbookDownloads, 0);
});

test("cutoff export actions remain available for valid or incomplete ranges", async () => {
  assert.equal(isCutoffDateRangeValid("2026-10-01", "2026-10-02"), true);
  assert.equal(isCutoffDateRangeValid("2026-10-01", ""), true);

  let exports = 0;
  const result = await runCutoffExportIfDateRangeValid("2026-10-01", "2026-10-02", async () => {
    exports += 1;
    return "exported";
  });

  assert.equal(result, "exported");
  assert.equal(exports, 1);
});

const biometricWorkbookExports = [
  "main device-list workbook",
  "filtered cutoff-history workbook",
  "device cutoff-history workbook",
];

for (const exportName of biometricWorkbookExports) {
  test(`${exportName} shows success only after generation completes`, async () => {
    let notice: { error: unknown; success: boolean } = { error: "previous error", success: true };
    let generated = false;
    await runBiometricExportWithNotices(async () => {
      generated = true;
      return "workbook";
    }, {
      onStart: () => { notice = { error: null, success: false }; },
      onSuccess: () => { notice = { error: null, success: true }; },
      onFailure: (error) => { notice = { error, success: false }; },
    });

    assert.equal(generated, true);
    assert.deepEqual(notice, { error: null, success: true });
  });

  test(`${exportName} preserves failure without showing success`, async () => {
    const failure = new Error("Workbook generation failed");
    let notice: { error: unknown; success: boolean } = { error: null, success: true };
    let successNotices = 0;
    await runBiometricExportWithNotices(async () => {
      throw failure;
    }, {
      onStart: () => { notice = { error: null, success: false }; },
      onSuccess: () => { successNotices += 1; notice.success = true; },
      onFailure: (error) => { notice.error = error; },
    });

    assert.equal(notice.error, failure);
    assert.equal(notice.success, false);
    assert.equal(successNotices, 0);
  });
}

function workbookFrom(sheets: ReturnType<typeof buildCutoffHistoryWorksheets>) {
  const workbook = XLSX.utils.book_new();
  sheets.forEach((sheet) => {
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(sheet.rows), sheet.name);
  });
  return workbook;
}

const selectedFilters = {
  branchId: "3",
  deviceIds: [7, 9],
  from: "2026-10-01",
  to: "2026-10-31",
};
const expectedParams = {
  branchId: 3,
  deviceIds: "7,9",
  from: "2026-10-01",
  to: "2026-10-31",
};

test("combined export request sends the selected branch, devices, and date range", async () => {
  let requestedParams: ReturnType<typeof buildCutoffHistoryParams> | undefined;
  await requestCutoffHistoryForExport(selectedFilters, async (params) => {
    requestedParams = params;
    return history;
  });

  assert.deepEqual(requestedParams, expectedParams);
});

test("cutoff-history-only request sends the selected branch, devices, and date range", async () => {
  let requestedParams: ReturnType<typeof buildCutoffHistoryParams> | undefined;
  await requestCutoffHistoryForExport(selectedFilters, async (params) => {
    requestedParams = params;
    return history;
  });

  assert.deepEqual(requestedParams, expectedParams);
});

test("cutoff history params preserve the selected branch, devices, and date range", () => {
  assert.deepEqual(buildCutoffHistoryParams(selectedFilters), expectedParams);
});

test("history-only workbook contains cutoff sheets and preserves the applied filters", () => {
  const sheets = buildCutoffHistoryWorksheets(historyRows, 4);
  const workbook = workbookFrom(sheets);

  assert.deepEqual(workbook.SheetNames, ["Cutoff History", "Cutoff History 2"]);
  assert.ok(workbook.SheetNames.every((name) => !name.includes("Device List")));
  const firstSheetRows = XLSX.utils.sheet_to_json(workbook.Sheets["Cutoff History"]!, { header: 1 }) as unknown[][];
  const secondSheetRows = XLSX.utils.sheet_to_json(workbook.Sheets["Cutoff History 2"]!, { header: 1 }) as unknown[][];
  assert.deepEqual(firstSheetRows[1], [
  "Applied filters: Branch: Central | Devices: Front desk (BIO-007) | History date (IST): 2026-10-01 to 2026-10-31",
  ]);
  assert.deepEqual(firstSheetRows[3], [
    "Central",
    "Front desk",
    7,
    "BIO-007",
    "All dates",
    "2026-10-01",
    "formatted 2026-10-02T04:30:00.000Z",
    "Admin User",
    42,
  ]);
  assert.ok(secondSheetRows.some((row) => row[0] === "Applied filters: Branch: Central | Devices: Front desk (BIO-007) | History date (IST): 2026-10-01 to 2026-10-31"));
  assert.equal(BIOMETRIC_DEVICE_HISTORY_EXPORT_FILENAME, "biometric-device-history.xlsx");
});

test("empty cutoff history workbook identifies no matches and retains filters and headings", () => {
  const filterLabel = "Branch: North | Devices: Studio (BIO-009) | History date (IST): 2026-10-01 to 2026-10-31";
  const emptyRows = buildCutoffHistoryRows([], filterLabel, "02 Oct 2026, 10:00:00", () => null);
  const workbook = workbookFrom(buildCutoffHistoryWorksheets(emptyRows));
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets["Cutoff History"]!, { header: 1 }) as unknown[][];

  assert.deepEqual(rows[1], [`Applied filters: ${filterLabel}`]);
  assert.deepEqual(rows[2], [
    "Branch Name",
    "Device Name",
    "Device ID",
    "Serial Number",
    "Previous first attendance date",
    "New first attendance date",
    "Changed at (IST)",
    "Administrator",
    "Administrator ID",
  ]);
  assert.equal(rows[3]?.[0], "No cutoff changes matched the selected filters.");
});

test("combined workbook still includes device list and cutoff history sheets", () => {
  const deviceRows = [
    ["Branch Name", "Device Name"],
    ["Central", "Front desk"],
  ];
  const sheets = buildCombinedBiometricWorksheets(deviceRows, historyRows);
  const workbook = workbookFrom(sheets);

  assert.deepEqual(workbook.SheetNames, ["Device List", "Cutoff History"]);
  const workbookDeviceRows = XLSX.utils.sheet_to_json(workbook.Sheets["Device List"]!, { header: 1 }) as unknown[][];
  const workbookHistoryRows = XLSX.utils.sheet_to_json(workbook.Sheets["Cutoff History"]!, { header: 1 }) as unknown[][];
  assert.deepEqual(workbookDeviceRows, deviceRows);
  assert.deepEqual(workbookHistoryRows[1], [
    "Applied filters: Branch: Central | Devices: Front desk (BIO-007) | History date (IST): 2026-10-01 to 2026-10-31",
  ]);
  assert.deepEqual(workbookHistoryRows[3]?.slice(0, 2), ["Central", "Front desk"]);
  assert.equal(REGISTERED_BIOMETRIC_EXPORT_FILENAME, "registered-biometric-devices.xlsx");
});

test("all-history approvals export on a clearly separate worksheet with approver details", () => {
  const sheets = buildAllHistoryApprovalWorksheets(approvalRows);
  const workbook = workbookFrom(sheets);
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets["All-history Approvals"]!, { header: 1 }) as unknown[][];

  assert.deepEqual(workbook.SheetNames, ["All-history Approvals"]);
  assert.deepEqual(rows[2], [
    "Branch Name",
    "Device Name",
    "Device ID",
    "Serial Number",
    "All-history approval record",
    "Approval recorded at (IST)",
    "Approving administrator",
    "Administrator ID",
  ]);
  assert.deepEqual(rows[3], [
    "Central",
    "Front desk",
    7,
    "BIO-007",
    ALL_HISTORY_APPROVAL_SAVED_LABEL,
    "formatted 2026-10-04T04:30:00.000Z",
    "Approval Admin",
    55,
  ]);
  assert.equal(rows.flat().some((cell) => String(cell).toLowerCase().includes("cutoff")), false);
});

test("all-history approval exports state that missing records do not disprove historical approval", () => {
  const rows = buildAllHistoryApprovalRows(
    [],
    "Branch: Central",
    "04 Oct 2026, 10:00:00",
    () => null,
    [
      {
        deviceId: 7,
        branchName: "Central",
        deviceName: "Legacy terminal",
        serialNumber: "BIO-007",
        hasApprovalRecord: false,
      },
      {
        deviceId: 8,
        branchName: "Central",
        deviceName: "Logged terminal",
        serialNumber: "BIO-008",
        hasApprovalRecord: true,
      },
    ],
  );

  assert.deepEqual(rows[3], [
    "Central",
    "Legacy terminal",
    7,
    "BIO-007",
    ALL_HISTORY_APPROVAL_UNKNOWN_LABEL,
    "",
    "",
    "",
  ]);
  assert.deepEqual(rows[4], [
    "Central",
    "Logged terminal",
    8,
    "BIO-008",
    ALL_HISTORY_APPROVAL_SAVED_LABEL,
    "",
    "",
    "",
  ]);
});

test("combined device export keeps approvals distinct from cutoff changes", () => {
  const worksheets = buildCombinedBiometricWorksheets([["Devices"]], historyRows, approvalRows);
  const workbook = workbookFrom(worksheets);
  assert.deepEqual(workbook.SheetNames, ["Device List", "Cutoff History", "All-history Approvals"]);
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets["All-history Approvals"]!, { header: 1 }) as unknown[][];
  assert.equal(rows[3]?.[4], ALL_HISTORY_APPROVAL_SAVED_LABEL);
  assert.equal(rows[3]?.[5], "formatted 2026-10-04T04:30:00.000Z");
  assert.equal(rows[3]?.[6], "Approval Admin");
});

test("combined workbook identifies filters when no cutoff changes match", () => {
  const filterLabel = "Branch: North | Devices: Studio (BIO-009) | History date (IST): 2026-10-01 to 2026-10-31";
  const emptyHistoryRows = buildCutoffHistoryRows([], filterLabel, "02 Oct 2026, 10:00:00", () => null);
  const workbook = workbookFrom(buildCombinedBiometricWorksheets([["Branch Name", "Device Name"]], emptyHistoryRows));
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets["Cutoff History"]!, { header: 1 }) as unknown[][];

  assert.deepEqual(rows[1], [`Applied filters: ${filterLabel}`]);
  assert.equal(rows[3]?.[0], "No cutoff changes matched the selected filters.");
});
