import test from "node:test";
import assert from "node:assert/strict";
import { EXCEL_MAX_ROWS_PER_WORKSHEET, splitRowsIntoWorksheets } from "./excelWorksheetRows";

test("splitRowsIntoWorksheets keeps cutoff history beyond Excel's row limit", () => {
  const rows = new Array<string[]>(EXCEL_MAX_ROWS_PER_WORKSHEET + 1);
  rows[0] = ["Export information"];
  rows[1] = ["Device", "Changed date"];
  rows[EXCEL_MAX_ROWS_PER_WORKSHEET - 1] = ["last row on first sheet", "2026-01-01"];
  rows[EXCEL_MAX_ROWS_PER_WORKSHEET] = ["first row on second sheet", "2026-01-02"];

  const sheets = splitRowsIntoWorksheets(rows, 2);

  assert.equal(sheets.length, 2);
  assert.equal(sheets[0]?.length, EXCEL_MAX_ROWS_PER_WORKSHEET);
  assert.deepEqual(sheets[0]?.[0], rows[0]);
  assert.deepEqual(sheets[0]?.[1], rows[1]);
  assert.deepEqual(sheets[0]?.[EXCEL_MAX_ROWS_PER_WORKSHEET - 1], rows[EXCEL_MAX_ROWS_PER_WORKSHEET - 1]);
  assert.equal(sheets[1]?.length, 3);
  assert.deepEqual(sheets[1]?.[0], rows[0]);
  assert.deepEqual(sheets[1]?.[1], rows[1]);
  assert.deepEqual(sheets[1]?.[2], rows[EXCEL_MAX_ROWS_PER_WORKSHEET]);
  assert.equal(
    sheets.reduce((count, sheet) => count + sheet.length - 2, 0),
    rows.length - 2,
    "all history rows are present exactly once",
  );
});

test("splitRowsIntoWorksheets leaves history at the limit on one sheet", () => {
  const rows = new Array<string[]>(EXCEL_MAX_ROWS_PER_WORKSHEET);
  rows[0] = ["Export information"];
  rows[1] = ["Device", "Changed date"];
  rows[EXCEL_MAX_ROWS_PER_WORKSHEET - 1] = ["last history entry", "2026-01-01"];

  const sheets = splitRowsIntoWorksheets(rows, 2);

  assert.equal(sheets.length, 1);
  assert.equal(sheets[0]?.length, EXCEL_MAX_ROWS_PER_WORKSHEET);
  assert.deepEqual(sheets[0]?.[EXCEL_MAX_ROWS_PER_WORKSHEET - 1], rows[EXCEL_MAX_ROWS_PER_WORKSHEET - 1]);
});
