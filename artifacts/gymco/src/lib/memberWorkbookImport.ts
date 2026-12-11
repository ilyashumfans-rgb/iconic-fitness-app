import * as XLSX from "xlsx";

export type ParsedMemberImportRow = {
  branchId: number;
  memberId: number;
  name: string;
  mobile: string;
  email: string;
  status: string;
  photoUrl: string;
};

export type ParsedMembershipImportRow = {
  branchId: number;
  memberId: number;
  planName: string;
  branchName: string;
  serviceName: string;
  status?: "active" | "paused" | "expired";
  startDate?: string;
  expiryDate?: string;
  sessionsTotal?: number;
  sessionsUsed?: number;
  billId: string;
  invoiceDate?: string;
  amountInr?: number;
  discountInr?: number;
};

export type ParsedWorkbookImport = {
  format: "iconic" | "yoactiv";
  members: ParsedMemberImportRow[];
  memberships: ParsedMembershipImportRow[];
  duplicateMembersRemoved: number;
  duplicateMembershipsRemoved: number;
  skippedRows: number;
};

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function localDateParts(value: Date): { year: number; month: number; day: number } {
  // SheetJS constructs cellDates in local time (sometimes 1s before midnight due to Excel float rounding).
  // Adding 60s and reading local calendar parts prevents IST/UTC -1 day drift.
  const adjusted = new Date(value.getTime() + 60_000);
  return {
    year: adjusted.getFullYear(),
    month: adjusted.getMonth() + 1,
    day: adjusted.getDate(),
  };
}

function billText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    // YoActiv bill numbers like "Nov26-2026" are auto-converted to dates by Excel.
    const { year, month, day } = localDateParts(value);
    return `${MONTH_SHORT[month - 1]}${day}-${year}`;
  }
  return String(value).trim();
}

function optionalNumberCell(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  const parsed = Number(String(value).replace(/,/g, "").trim());
  return Number.isFinite(parsed) ? parsed : undefined;
}

function dateCell(value: unknown): string | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const { year, month, day } = localDateParts(value);
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  if (typeof value === "number") {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) {
      return `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
    }
    return undefined;
  }
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(text);
  if (dmy) {
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${year}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  }
  const dMonY = /^(\d{1,2})[\s/-]([A-Za-z]+)[\s/-](\d{2,4})$/.exec(text);
  if (dMonY) {
    const m = MONTH_NAME_MAP[dMonY[2].toLowerCase()];
    if (m) {
      const year = dMonY[3].length === 2 ? `20${dMonY[3]}` : dMonY[3];
      return `${year}-${String(m).padStart(2, "0")}-${dMonY[1].padStart(2, "0")}`;
    }
  }
  return text || undefined;
}

function normalizeMobile(raw: unknown): string {
  const text = cellText(raw).replace(/\.0+$/, "");
  const digits = text.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  return digits || text;
}

function lookup(row: Record<string, unknown>, aliases: string[]): unknown {
  const byNorm = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    byNorm.set(normalizeKey(k), v);
  }
  for (const alias of aliases) {
    const value = byNorm.get(normalizeKey(alias));
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return value;
    }
  }
  return undefined;
}

function dedupeMembers(rows: ParsedMemberImportRow[]): {
  members: ParsedMemberImportRow[];
  removed: number;
} {
  const byId = new Map<string, ParsedMemberImportRow>();
  const byMobile = new Map<string, string>();
  let removed = 0;

  for (const row of rows) {
    const idKey = `${row.branchId}:${row.memberId}`;
    const mobileDigits = row.mobile.replace(/\D/g, "").slice(-10);
    const mobileKey = mobileDigits.length === 10 ? `${row.branchId}:${mobileDigits}` : "";

    const existingKey = byId.has(idKey)
      ? idKey
      : mobileKey && byMobile.has(mobileKey)
        ? byMobile.get(mobileKey)!
        : null;

    if (existingKey) {
      removed++;
      const existing = byId.get(existingKey)!;
      byId.set(existingKey, {
        ...existing,
        name: existing.name || row.name,
        mobile: existing.mobile || row.mobile,
        email: existing.email || row.email,
        status: existing.status || row.status,
        photoUrl: existing.photoUrl || row.photoUrl,
      });
    } else {
      byId.set(idKey, row);
      if (mobileKey) byMobile.set(mobileKey, idKey);
    }
  }

  return { members: Array.from(byId.values()), removed };
}

function dedupeMemberships(rows: ParsedMembershipImportRow[]): {
  memberships: ParsedMembershipImportRow[];
  removed: number;
} {
  const byKey = new Map<string, ParsedMembershipImportRow>();
  let removed = 0;

  for (const row of rows) {
    const billKey = row.billId.trim().toLowerCase();
    const key = billKey
      ? `${row.branchId}:${row.memberId}:bill:${billKey}`
      : `${row.branchId}:${row.memberId}:plan:${row.planName.trim().toLowerCase()}:${row.startDate ?? ""}:${row.expiryDate ?? ""}:${row.invoiceDate ?? ""}:${row.amountInr ?? ""}`;

    if (byKey.has(key)) {
      removed++;
      const existing = byKey.get(key)!;
      byKey.set(key, {
        ...existing,
        branchName: existing.branchName || row.branchName,
        serviceName: existing.serviceName || row.serviceName,
        startDate: existing.startDate || row.startDate,
        expiryDate: existing.expiryDate || row.expiryDate,
        invoiceDate: existing.invoiceDate || row.invoiceDate,
        amountInr: existing.amountInr ?? row.amountInr,
        discountInr: existing.discountInr ?? row.discountInr,
      });
    } else {
      byKey.set(key, row);
    }
  }

  return { memberships: Array.from(byKey.values()), removed };
}

export function parseMemberWorkbook(
  buffer: ArrayBuffer,
  options: {
    defaultBranchId: number;
    allowedBranchIds: readonly number[];
    sourceLabel?: string;
  },
): ParsedWorkbookImport {
  const workbook = XLSX.read(buffer, { type: "array", cellDates: true });
  const allowed = new Set(options.allowedBranchIds);

  // Format 1: Iconic Fitness 2-sheet workbook (Members + Memberships)
  if (workbook.Sheets.Members && workbook.Sheets.Memberships) {
    const rawMembers: ParsedMemberImportRow[] = [];
    const rawMemberships: ParsedMembershipImportRow[] = [];
    let skippedRows = 0;

    for (const row of XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets.Members, { defval: "", raw: true })) {
      const fileBranch = optionalNumberCell(row["Branch ID"]);
      if (fileBranch !== undefined && !allowed.has(fileBranch)) {
        throw new Error(`Workbook branch ${fileBranch} does not match the selected ${options.sourceLabel ?? "branch"} filter.`);
      }
      const memberId = optionalNumberCell(row["Member ID"]);
      const name = cellText(row.Name);
      const mobile = normalizeMobile(row.Mobile);
      if (!memberId && !name && !mobile) {
        skippedRows++;
        continue;
      }
      if (!memberId || !Number.isInteger(memberId)) {
        throw new Error("Every Members row must include a numeric Member ID.");
      }
      if (!name && !mobile) {
        throw new Error(`Member ${memberId} needs a name or mobile number.`);
      }
      rawMembers.push({
        branchId: fileBranch ?? options.defaultBranchId,
        memberId,
        name,
        mobile,
        email: cellText(row.Email),
        status: cellText(row.Status),
        photoUrl: cellText(row["Photo URL"]),
      });
    }

    for (const row of XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets.Memberships, { defval: "", raw: true })) {
      const fileBranch = optionalNumberCell(row["Branch ID"]);
      if (fileBranch !== undefined && !allowed.has(fileBranch)) {
        throw new Error(`Workbook branch ${fileBranch} does not match the selected ${options.sourceLabel ?? "branch"} filter.`);
      }
      const memberId = optionalNumberCell(row["Member ID"]);
      const planName = cellText(row["Plan Name"]);
      if (!memberId && !planName) {
        skippedRows++;
        continue;
      }
      if (!memberId || !Number.isInteger(memberId) || !planName) {
        throw new Error("Every Memberships row must include Member ID and Plan Name.");
      }
      const rawStatus = cellText(row.Status).toLowerCase();
      if (rawStatus && !["active", "paused", "expired"].includes(rawStatus)) {
        throw new Error(`Unsupported plan status: ${rawStatus}`);
      }
      const startDate = dateCell(row["Start Date"]);
      const expiryDate = dateCell(row["Expiry Date"]);
      const invoiceDate = dateCell(row["Invoice Date"]);
      const sessionsTotal = optionalNumberCell(row["Sessions Total"]);
      const sessionsUsed = optionalNumberCell(row["Sessions Used"]);
      const amountInr = optionalNumberCell(row["Amount INR"]);
      const discountInr = optionalNumberCell(row["Discount INR"]);
      rawMemberships.push({
        branchId: fileBranch ?? options.defaultBranchId,
        memberId,
        planName,
        branchName: cellText(row["Branch Name"]),
        serviceName: cellText(row["Service Name"]),
        ...(rawStatus ? { status: rawStatus as "active" | "paused" | "expired" } : {}),
        ...(startDate ? { startDate } : {}),
        ...(expiryDate ? { expiryDate } : {}),
        ...(sessionsTotal !== undefined ? { sessionsTotal } : {}),
        ...(sessionsUsed !== undefined ? { sessionsUsed } : {}),
        billId: billText(row["Bill ID"]),
        ...(invoiceDate ? { invoiceDate } : {}),
        ...(amountInr !== undefined ? { amountInr } : {}),
        ...(discountInr !== undefined ? { discountInr } : {}),
      });
    }

    const dedupedM = dedupeMembers(rawMembers);
    const dedupedP = dedupeMemberships(rawMemberships);
    return {
      format: "iconic",
      members: dedupedM.members,
      memberships: dedupedP.memberships,
      duplicateMembersRemoved: dedupedM.removed,
      duplicateMembershipsRemoved: dedupedP.removed,
      skippedRows,
    };
  }

  // Format 2: YoActiv / UActive single-sheet export (e.g. Payments Collected Report or Member List)
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error("This Excel file does not contain any sheets.");
  }
  const sheetRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[firstSheetName], {
    defval: "",
    raw: true,
  });
  if (sheetRows.length === 0) {
    throw new Error("This Excel file has no data rows.");
  }

  const rawMembers: ParsedMemberImportRow[] = [];
  const rawMemberships: ParsedMembershipImportRow[] = [];
  let skippedRows = 0;

  for (const row of sheetRows) {
    const memberId = optionalNumberCell(lookup(row, ["Member Id", "Member ID", "MemberId", "User Id", "Client Id", "ID"]));
    const name = cellText(lookup(row, ["Member Name", "Name", "Client Name", "Full Name"]));
    const mobile = normalizeMobile(lookup(row, ["Contact Number", "Mobile", "Mobile No", "Phone", "Phone Number", "Contact"]));
    const email = cellText(lookup(row, ["E-Mail", "Email", "Email ID", "Email Address"]));

    // Skip blank or summary/footer rows
    if (!memberId || !Number.isInteger(memberId) || memberId <= 0 || (!name && !mobile)) {
      skippedRows++;
      continue;
    }

    const rawStatus = cellText(lookup(row, ["Status", "Membership Status"])).toLowerCase();
    const memberStatus = rawStatus || "active";

    rawMembers.push({
      branchId: options.defaultBranchId,
      memberId,
      name,
      mobile,
      email,
      status: memberStatus,
      photoUrl: cellText(lookup(row, ["Photo URL", "Photo"])),
    });

    const planName = cellText(lookup(row, ["Service Variation", "Plan Name", "Package", "Package Name", "Membership", "Membership Plan"]));
    const billId = billText(lookup(row, ["Bill No", "Bill ID", "Invoice No", "Invoice Number", "Receipt No"]));
    const paidDate = dateCell(lookup(row, ["Paid Date", "Invoice Date", "Bill Date", "Payment Date"]));
    const purchaseDate = dateCell(lookup(row, ["Purchase Date", "Start Date", "Joining Date"]));
    const expiryDate = dateCell(lookup(row, ["Expiry Date", "End Date", "Valid Till"]));
    const paidAmt = optionalNumberCell(lookup(row, ["Paid", "Paid Amount"]));
    const amountInr =
      paidAmt !== undefined && paidAmt > 0
        ? paidAmt
        : optionalNumberCell(lookup(row, ["Final Amount", "Amount INR", "Amount", "Total Amount"]));
    const discountInr = optionalNumberCell(lookup(row, ["Discount INR", "Discount"]));
    const branchName = cellText(lookup(row, ["Branch Location", "Branch Name", "Branch", "Location"]));
    const ptName = cellText(lookup(row, ["PT Name", "Trainer Name", "Trainer"]));
    const serviceName = ptName || cellText(lookup(row, ["Type", "Service Name", "Category"]));

    if (planName || billId) {
      const planStatus = ["active", "paused", "expired"].includes(rawStatus)
        ? (rawStatus as "active" | "paused" | "expired")
        : "active";
      rawMemberships.push({
        branchId: options.defaultBranchId,
        memberId,
        planName: planName || "Membership",
        branchName,
        serviceName,
        status: planStatus,
        ...(purchaseDate ? { startDate: purchaseDate } : {}),
        ...(expiryDate ? { expiryDate } : {}),
        billId,
        ...(paidDate || purchaseDate ? { invoiceDate: paidDate || purchaseDate } : {}),
        ...(amountInr !== undefined ? { amountInr } : {}),
        ...(discountInr !== undefined ? { discountInr } : {}),
      });
    }
  }

  if (rawMembers.length === 0) {
    throw new Error("Could not find valid member rows in this Excel file. Make sure it has Member Id and Member Name or Contact Number columns.");
  }

  const dedupedM = dedupeMembers(rawMembers);
  const dedupedP = dedupeMemberships(rawMemberships);

  return {
    format: "yoactiv",
    members: dedupedM.members,
    memberships: dedupedP.memberships,
    duplicateMembersRemoved: dedupedM.removed,
    duplicateMembershipsRemoved: dedupedP.removed,
    skippedRows,
  };
}
