export function staffEmployeeCode(staffId: number): string {
  if (!Number.isSafeInteger(staffId) || staffId <= 0) {
    throw new Error("A positive staff id is required to generate an employee code.");
  }
  return `IF-${String(staffId).padStart(6, "0")}`;
}

export function normalizeStaffEmployeeCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9-]{2,23}$/.test(normalized) ? normalized : null;
}
