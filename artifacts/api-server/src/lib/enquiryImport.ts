// Shared row validation for branch-scoped Excel enquiry imports (partner
// owners and branch staff). Rows are parsed client-side from the sheet.

export type EnquiryImportStatus = "new" | "contacted" | "qualified" | "converted" | "closed";

export type ImportedEnquiry = {
  name: string;
  phone: string;
  email: string;
  city: string;
  message: string;
  source: string;
  status: EnquiryImportStatus;
  createdAt: Date | null;
};

const MONTH_MAP: Record<string, number> = {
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

export function normalizeEnquiryStatus(raw: string): EnquiryImportStatus {
  const s = raw.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (!s) return "new";
  if (/(^|\b)(converted|won|joined|member|enrolled|paid|sale done|closed won)(\b|$)/.test(s)) {
    return "converted";
  }
  if (/(^|\b)(archived|lost|closed|closed lost|not interested|cancel|cancelled|canceled|dropped|dead|junk|invalid|dnc|unqualified|no response)(\b|$)/.test(s)) {
    return "closed";
  }
  if (/(^|\b)(sales stage|qualified|hot|warm|proposal|negotiation|follow up|followup|trial|visit|interested|in progress|tour)(\b|$)/.test(s)) {
    return "qualified";
  }
  if (/(^|\b)(contacted|called|spoke|reached|callback|call back|connected)(\b|$)/.test(s)) {
    return "contacted";
  }
  return "new";
}

export function parseEnquiryDate(raw: string): Date | null {
  const text = raw.trim();
  if (!text) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) {
    const d = new Date(`${iso[1]}-${iso[2]}-${iso[3]}T12:00:00+05:30`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/.exec(text);
  if (dmy) {
    const year = dmy[3]!.length === 2 ? `20${dmy[3]}` : dmy[3]!;
    const d = new Date(`${year}-${dmy[2]!.padStart(2, "0")}-${dmy[1]!.padStart(2, "0")}T12:00:00+05:30`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const dMonY = /^(\d{1,2})[\s/-]([A-Za-z]+)[\s/-](\d{2,4})/.exec(text);
  if (dMonY) {
    const m = MONTH_MAP[dMonY[2]!.toLowerCase()];
    if (m) {
      const year = dMonY[3]!.length === 2 ? `20${dMonY[3]}` : dMonY[3]!;
      const d = new Date(`${year}-${String(m).padStart(2, "0")}-${dMonY[1]!.padStart(2, "0")}T12:00:00+05:30`);
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }
  return null;
}

export function last10PhoneDigits(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export function parseEnquiryImportRows(rows: unknown): {
  values: ImportedEnquiry[];
  errors: { row: number; error: string }[];
} | { fatal: string } {
  if (!Array.isArray(rows) || rows.length === 0) return { fatal: "No rows to import" };
  const values: ImportedEnquiry[] = [];
  const errors: { row: number; error: string }[] = [];
  rows.forEach((raw, index) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const rowNo = index + 2; // 1-based + header row
    const text = (key: string, max: number) => String(r[key] ?? "").trim().slice(0, max);
    const name = text("name", 120);
    const phone = text("phone", 30);
    const email = text("email", 254);
    if (name.length < 2) {
      errors.push({ row: rowNo, error: "Name is required" });
      return;
    }
    if (!/^[+0-9 ()-]{7,}$/.test(phone) || phone.replace(/\D/g, "").length < 7) {
      errors.push({ row: rowNo, error: "Valid phone number is required" });
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.push({ row: rowNo, error: "Email is not valid" });
      return;
    }
    values.push({
      name,
      phone,
      email,
      city: text("city", 120),
      message: text("message", 2000),
      source: text("source", 80) || "Excel import",
      status: normalizeEnquiryStatus(text("status", 80)),
      createdAt: parseEnquiryDate(text("date", 40)),
    });
  });
  return { values, errors };
}
