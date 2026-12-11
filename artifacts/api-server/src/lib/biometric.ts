import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { BiometricDevice } from "@workspace/db";
import { enrolmentCode } from "./biometricMappings";

export const deviceSerial = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/).transform(s => s.toUpperCase());
const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T00:00:00Z`);
  return !isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Invalid calendar date");
export const deviceInput = z.object({
  serialNumber: deviceSerial,
  gymId: z.number().int().positive().max(2147483647),
  name: z.string().trim().min(1).max(100),
  model: z.enum(["F18", "X990", "AiFace-Mars"]),
  direction: z.enum(["device", "in", "out"]),
  importFromDate: calendarDate.nullable(),
  staffAttendanceEnabled: z.boolean(),
  allHistoryConfirmed: z.boolean(),
  verifiedOnSite: z.literal(true),
}).strict().superRefine((input, ctx) => {
  if (input.importFromDate === null && !input.allHistoryConfirmed) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["allHistoryConfirmed"],
      message: "Confirm that all queued attendance history should be imported when no first-import date is set.",
    });
  }
});
export const deviceUpdate = z.object({
  name: z.string().trim().min(1).max(100),
  direction: z.enum(["device", "in", "out"]),
  enabled: z.boolean(),
  importFromDate: calendarDate.nullable(),
  staffAttendanceEnabled: z.boolean(),
}).strict();
export const punchInput = z.object({
  memberCode: enrolmentCode,
  occurredAt: z.string().datetime({ offset: true }).refine(
    value => new Date(value).getTime() <= Date.now() + 5 * 60_000,
    "Event time cannot be more than five minutes in the future.",
  ),
  punchCode: z.string().trim().min(1).max(20),
  verificationMethod: z.string().trim().max(40).optional(),
}).strict();
export const biometricBatch = z.object({
  serialNumber: deviceSerial,
  events: z.array(punchInput).max(500),
}).strict();
export const ADMS_MAX_RECORDS = 5000;
const ADMS_RECORD_SIZE_LIMIT = 256 * 1024;
const ADMS_LOCAL_TIME_ZONE = "+05:30";

/**
 * Parse only ADMS attendance rows. Other tables (including biometric
 * templates and photos) are intentionally never passed to this parser.
 * The terminal sends local timestamps without an offset; these devices are
 * registered for India branches, so normalize those timestamps to IST.
 */
export function parseAdmsAttendance(body: string) {
  if (Buffer.byteLength(body, "utf8") > ADMS_RECORD_SIZE_LIMIT) {
    throw new Error("Attendance batch is too large.");
  }
  const lines = body.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length > ADMS_MAX_RECORDS) {
    throw new Error("Attendance batch has too many records.");
  }

  return lines.map((line) => {
    let memberCode: string;
    let localTime: string;
    let punchCode: string;
    let verificationMethod: string | undefined;
    const columns = line.trim().split("\t");

    if (columns.length >= 3) {
      [memberCode, localTime, punchCode, verificationMethod] = columns;
    } else {
      const match = /^(\S+)\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})\s+(\S+)(?:\s+(\S+))?/.exec(line.trim());
      if (!match) throw new Error("Invalid attendance row.");
      memberCode = match[1]!;
      localTime = `${match[2]} ${match[3]}`;
      punchCode = match[4]!;
      verificationMethod = match[5];
    }

    const timeMatch = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(localTime.trim());
    if (!timeMatch) throw new Error("Invalid attendance timestamp.");
    const parsed = punchInput.safeParse({
      memberCode: memberCode.trim(),
      occurredAt: `${timeMatch[1]}T${timeMatch[2]}${ADMS_LOCAL_TIME_ZONE}`,
      punchCode: punchCode.trim(),
      ...(verificationMethod?.trim() ? { verificationMethod: verificationMethod.trim() } : {}),
    });
    if (!parsed.success) throw new Error("Invalid attendance record.");
    return parsed.data;
  });
}

export const keyHash = (key: string) => createHash("sha256").update(key).digest("hex");
export function newConnectorKey() {
  const key = randomBytes(32).toString("hex");
  return { key, hash: keyHash(key) };
}
export function validConnectorKey(key: string, storedHash: string) {
  return /^[a-f0-9]{64}$/.test(key) && /^[a-f0-9]{64}$/.test(storedHash)
    && timingSafeEqual(Buffer.from(keyHash(key), "hex"), Buffer.from(storedHash, "hex"));
}
export function eventDirection(mode: string, code: string) {
  if (mode === "in" || mode === "out") return mode;
  // Only the common 0/1 codes are interpreted. Never alternate punches or
  // guess that break/overtime/firmware-specific states mean entry or exit.
  return code === "0" ? "in" : code === "1" ? "out" : "unknown";
}
export function eventIdentity(deviceId: number, event: z.infer<typeof punchInput>) {
  return keyHash(JSON.stringify([deviceId, event.memberCode, new Date(event.occurredAt).toISOString(), event.punchCode]));
}
export function isBeforeImportDate(occurredAt: string | Date, importFromDate: string | null) {
  if (!importFromDate) return false;
  return indiaCalendarDate(occurredAt) < importFromDate;
}
export function indiaCalendarDate(occurredAt: string | Date) {
  const timestamp = typeof occurredAt === "string" ? new Date(occurredAt).getTime() : occurredAt.getTime();
  return new Date(timestamp + 330 * 60_000).toISOString().slice(0, 10);
}
export function publicDevice(
  device: BiometricDevice,
  punchStats?: { lastPunchAt: Date | string | null; punchCount: number } | null,
  hasAllHistoryApproval = false,
) {
  const { keyHash: _hash, ...safe } = device;
  const lastPunchAt = punchStats?.lastPunchAt;
  const status = !device.enabled ? "disabled"
    : !device.lastSeenAt ? "awaiting_connection"
    : Date.now() - device.lastSeenAt.getTime() < 5 * 60_000 ? "receiving" : "offline";
  return {
    ...safe,
    hasAllHistoryApproval,
    status,
    lastPunchAt: lastPunchAt == null ? null : new Date(lastPunchAt).toISOString(),
    punchCount: Number(punchStats?.punchCount ?? 0),
  };
}

export const eventFilters = z.object({
  gymId: z.coerce.number().int().positive().max(2147483647).optional(),
  deviceId: z.coerce.number().int().positive().max(2147483647).optional(),
  memberCode: enrolmentCode.optional(),
  from: calendarDate.optional(),
  to: calendarDate.optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
}).strict().refine(value => !value.from || !value.to || value.from <= value.to, "Start date must not follow end date");
