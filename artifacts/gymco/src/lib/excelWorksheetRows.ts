export const EXCEL_MAX_ROWS_PER_WORKSHEET = 1_048_576;

/**
 * Splits a worksheet's rows into Excel-sized sheets, repeating its leading
 * title/header rows so every data row remains understandable on each sheet.
 */
export function splitRowsIntoWorksheets<T>(
  rows: readonly T[],
  headerRowCount: number,
  maxRowsPerWorksheet = EXCEL_MAX_ROWS_PER_WORKSHEET,
): T[][] {
  if (!Number.isInteger(headerRowCount) || headerRowCount < 0) {
    throw new RangeError("Header row count must be a non-negative integer.");
  }
  if (!Number.isInteger(maxRowsPerWorksheet) || maxRowsPerWorksheet <= headerRowCount) {
    throw new RangeError("Worksheet row limit must be greater than the header row count.");
  }
  if (rows.length <= maxRowsPerWorksheet) return [rows.slice()];

  const dataRowsPerWorksheet = maxRowsPerWorksheet - headerRowCount;
  const headerRows = rows.slice(0, headerRowCount);
  const worksheets: T[][] = [];

  for (let start = headerRowCount; start < rows.length; start += dataRowsPerWorksheet) {
    const sheetRows = headerRows.slice();
    const end = Math.min(start + dataRowsPerWorksheet, rows.length);
    for (let row = start; row < end; row += 1) {
      sheetRows.push(rows[row]!);
    }
    worksheets.push(sheetRows);
  }

  return worksheets;
}
