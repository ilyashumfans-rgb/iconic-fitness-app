import { Router, type RequestHandler } from "express";
import { and, asc, desc, eq, gte, lte, lt, isNull, ilike, or, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { GetBiometricReconciliationResponse, ListBiometricOverlapReviewsResponse } from "@workspace/api-zod";
import { db, adminsTable, checkinsTable, biometricDevicesTable as devices, biometricDeviceCutoffHistoryTable as cutoffHistory, biometricEventsTable as events, biometricStaffEventsTable as staffEvents, biometricIgnoredPunchesTable as ignoredPunches, biometricMappingsTable as mappings, biometricOverlapReviewsTable as overlapReviews, gymsTable, usersTable, biometricDeliveryOutboxTable as deliveryOutbox, biometricDeviceAllHistoryApprovalsTable as allHistoryApprovals } from "@workspace/db";
import { biometricMemberScope, mappingInput, matchBiometricIdentity } from "../lib/biometricMappings";
import { ATTENDANCE_METHOD } from "../lib/attendance";
import { requireAdmin } from "../lib/adminAuth";
import { biometricBatch, deviceInput, deviceSerial, deviceUpdate, eventDirection, eventFilters, eventIdentity, indiaCalendarDate, isBeforeImportDate, newConnectorKey, parseAdmsAttendance, publicDevice, validConnectorKey, punchInput } from "../lib/biometric";
import { biometricOverlapReviewInput, biometricReconciliationFilters, buildBiometricReconciliation, istDayAfter, istDayStart } from "../lib/biometricReconciliation";
import {
  biometricAdmsUpstreamConfigured,
  biometricDeliveryTargets,
  ensureBiometricDeliveryReady,
  forwardAdmsRequest,
} from "../lib/biometricDelivery";
import { createBiometricStaffRouter } from "./biometricStaff";
import { ebioLogs, ebioPunch, ebioWebhookPassword, ebioWebhookToken, validEbioToken } from "../lib/ebioserver";

// Bounded local abuse protection. Deployment edge protection is still recommended
// for a fleet exposed to the internet; this does not claim a distributed limit.
const attempts = new Map<string, { count: number; until: number }>();
const ingestLimit: RequestHandler = (req, res, next) => {
  const now = Date.now();
  const ip = req.ip ?? "unknown";
  if (attempts.size > 5000) {
    for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
    if (attempts.size > 5000) { res.status(429).json({ error: "Receiver busy. Retry later." }); return; }
  }
  const window = attempts.get(ip);
  if (window && window.until > now) {
    if (window.count >= 120) { res.setHeader("Retry-After", "60"); res.status(429).json({ error: "Too many requests" }); return; }
    window.count++;
  } else attempts.set(ip, { count: 1, until: now + 60_000 });
  next();
};
const INGEST_PATH = "/api/biometric/ingest";
const calendarDate = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Dates must use YYYY-MM-DD.")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "Enter a valid calendar date.");
const cutoffHistoryFilters = z.object({
  branchId: z.coerce.number().int().positive().max(2147483647).optional(),
  deviceIds: z.string()
    .transform((value) => value.split(",").map(Number))
    .pipe(z.array(z.number().int().positive().max(2147483647)).min(1))
    .optional(),
  from: calendarDate.optional(),
  to: calendarDate.optional(),
}).superRefine((filters, ctx) => {
  if (filters.from && filters.to && filters.from > filters.to) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "The start date must be on or before the end date." });
  }
});
const deviceListFilters = z.object({
  unknownApprovalHistory: z.enum(["true", "false"]).optional(),
  branchId: z.coerce.number().int().positive().max(2147483647).optional(),
  search: z.string().trim().max(100).optional(),
});
const ADMS_PATHS = [
  "/biometric/adms/:token/iclock/cdata",
  "/biometric/adms/:token/iclock/cdata.aspx",
  "/biometric/adms/:token/iclock/getrequest",
  "/biometric/adms/:token/iclock/getrequest.aspx",
  "/biometric/adms/:token/iclock/devicecmd",
  "/biometric/adms/:token/iclock/devicecmd.aspx",
];
type PunchEvent = z.infer<typeof punchInput>;

// `token: null` = caller already authenticated the source (eBioServer webhook
// path secret); the device must still be registered and enabled.
async function ingestDeviceEvents(serialNumber: string, token: string | null, incoming: PunchEvent[]) {
  const deliveryTargets = biometricDeliveryTargets();
  if (deliveryTargets.length) await ensureBiometricDeliveryReady();
  return db.transaction(async (tx) => {
    const [device] = await tx.select().from(devices).where(eq(devices.serialNumber, serialNumber)).for("update");
    if (!device || !device.enabled || (token !== null && !validConnectorKey(token, device.keyHash))) return null;

    const eligible = incoming.filter(event => !isBeforeImportDate(event.occurredAt, device.importFromDate));
    const ignoredEvents = incoming.filter(event => isBeforeImportDate(event.occurredAt, device.importFromDate));
    const ignored = ignoredEvents.length;
    const ignoredDates = ignoredEvents.map(event => indiaCalendarDate(event.occurredAt)).sort();
    let newlyIgnored = 0;
    if (ignoredEvents.length) {
      const ignoredRows = ignoredEvents.map(event => ({
        deviceId: device.id,
        dedupKey: eventIdentity(device.id, event),
      }));
      const insertedIgnored = await tx.insert(ignoredPunches).values(ignoredRows)
        .onConflictDoNothing({ target: ignoredPunches.dedupKey })
        .returning({ id: ignoredPunches.id });
      newlyIgnored = insertedIgnored.length;
    }
    let accepted = 0;
    if (eligible.length) {
      const history = await tx.select().from(mappings).where(and(
        eq(mappings.deviceId, device.id),
        eq(mappings.gymId, device.gymId),
        inArray(mappings.memberCode, [...new Set(eligible.map((event) => event.memberCode))]),
      ));
      const keys = [...new Set(eligible.map((event) => eventIdentity(device.id, event)))];
      const [memberReceipts, staffReceipts] = await Promise.all([
        tx.select({ dedupKey: events.dedupKey }).from(events).where(inArray(events.dedupKey, keys)),
        tx.select({ dedupKey: staffEvents.dedupKey }).from(staffEvents).where(inArray(staffEvents.dedupKey, keys)),
      ]);
      const seenKeys = new Set([...memberReceipts, ...staffReceipts].map((row) => row.dedupKey));
      const unseen = eligible.filter((event) => {
        const key = eventIdentity(device.id, event);
        if (seenKeys.has(key)) return false;
        seenKeys.add(key);
        return true;
      });
      const resolved = unseen.map((event) => ({
        event,
        identity: matchBiometricIdentity(history, device.id, device.gymId, event.memberCode, new Date(event.occurredAt)),
      }));
      const memberRows = resolved
        .filter(({ identity }) => identity.identityType === "member" || (identity.identityType === null && !device.staffAttendanceEnabled))
        .map(({ event, identity }) => ({
          mappingId: identity.mappingId,
          matchedUserId: identity.matchedUserId,
          matchedMemberName: identity.matchedMemberName,
          matchedMemberReference: identity.matchedMemberReference,
          deviceId: device.id,
          gymId: device.gymId,
          memberCode: event.memberCode,
          occurredAt: new Date(event.occurredAt),
          punchCode: event.punchCode,
          verificationMethod: event.verificationMethod ?? null,
          direction: eventDirection(device.direction, event.punchCode),
          dedupKey: eventIdentity(device.id, event),
        }));
      const staffRows = resolved
        .filter(({ identity }) => identity.identityType === "staff" || (identity.identityType === null && device.staffAttendanceEnabled))
        .map(({ event, identity }) => ({
          deviceId: device.id,
          gymId: device.gymId,
          deviceCode: event.memberCode,
          occurredAt: new Date(event.occurredAt),
          punchCode: event.punchCode,
          verificationMethod: event.verificationMethod ?? null,
          direction: eventDirection(device.direction, event.punchCode),
          dedupKey: eventIdentity(device.id, event),
          mappingId: identity.identityType === "staff" ? identity.mappingId : null,
          staffId: identity.identityType === "staff" ? identity.matchedStaffId : null,
          staffName: identity.identityType === "staff" ? identity.matchedStaffName : null,
        }));
      const insertedMembers = memberRows.length
        ? await tx.insert(events).values(memberRows)
          .onConflictDoNothing({ target: events.dedupKey })
          .returning({ id: events.id, dedupKey: events.dedupKey })
        : [];
      const insertedStaff = staffRows.length
        ? await tx.insert(staffEvents).values(staffRows)
          .onConflictDoNothing({ target: staffEvents.dedupKey })
          .returning({ id: staffEvents.id })
        : [];
      accepted = insertedMembers.length + insertedStaff.length;

      // Existing member integrations remain member-only. Staff attendance is
      // intentionally never sent to the member delivery outbox.
      if (insertedMembers.length && deliveryTargets.length) {
        const eventByDedupKey = new Map(memberRows.map((row) => [row.dedupKey, row]));
        const jobs = insertedMembers.flatMap((created) => {
          const event = eventByDedupKey.get(created.dedupKey);
          if (!event) throw new Error("Could not associate a newly stored biometric event with its delivery payload.");
          const payload = {
            eventId: created.id,
            deviceSerialNumber: device.serialNumber,
            deviceId: device.id,
            gymId: device.gymId,
            memberCode: event.memberCode,
            occurredAt: event.occurredAt.toISOString(),
            direction: event.direction,
            punchCode: event.punchCode,
            verificationMethod: event.verificationMethod,
            dedupKey: event.dedupKey,
          };
          return deliveryTargets.map((target) => ({
            eventId: created.id,
            destination: target.destination,
            targetUrl: target.url,
            dedupKey: created.dedupKey,
            payload,
          }));
        });
        await tx.insert(deliveryOutbox).values(jobs).onConflictDoNothing();
      }
    }

    await tx.update(devices).set({
      lastSeenAt: new Date(),
      ...(newlyIgnored > 0
        ? { ignoredPunchCount: sql`${devices.ignoredPunchCount} + ${newlyIgnored}` }
        : {}),
      ...(ignoredDates.length > 0 ? {
        earliestIgnoredPunchDate: sql`CASE
          WHEN ${devices.earliestIgnoredPunchDate} IS NULL
            OR ${devices.earliestIgnoredPunchDate} > ${ignoredDates[0]}::date
          THEN ${ignoredDates[0]}::date
          ELSE ${devices.earliestIgnoredPunchDate}
        END`,
        latestIgnoredPunchDate: sql`CASE
          WHEN ${devices.latestIgnoredPunchDate} IS NULL
            OR ${devices.latestIgnoredPunchDate} < ${ignoredDates[ignoredDates.length - 1]}::date
          THEN ${ignoredDates[ignoredDates.length - 1]}::date
          ELSE ${devices.latestIgnoredPunchDate}
        END`,
      } : {}),
    }).where(eq(devices.id, device.id));
    return { accepted, duplicates: eligible.length - accepted, ignored };
  });
}

function isConflict(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}
function parseId(value: unknown) {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id <= 2147483647 ? id : null;
}

export function createBiometricRouter(adminAuth: RequestHandler = requireAdmin) {
  const router = Router();
  router.use("/admin/biometric", adminAuth, (_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
  });
  router.use(createBiometricStaffRouter());
  router.get("/admin/biometric/devices", async (req, res): Promise<void> => {
    const parsedFilters = deviceListFilters.safeParse(req.query);
    if (!parsedFilters.success) {
      res.status(400).json({ error: parsedFilters.error.issues[0]?.message });
      return;
    }
    const { branchId, search } = parsedFilters.data;
    const unknownApprovalHistoryOnly = parsedFilters.data.unknownApprovalHistory === "true";
    const searchPattern = search?.replace(/[\\%_]/g, "\\$&");
    const deviceFilters = [
      ...(branchId ? [eq(devices.gymId, branchId)] : []),
      ...(searchPattern ? [or(
        ilike(devices.name, `%${searchPattern}%`),
        ilike(devices.serialNumber, `%${searchPattern}%`),
      )!] : []),
      ...(unknownApprovalHistoryOnly ? [
        isNull(devices.importFromDate),
        notInArray(devices.id, db.select({ id: allHistoryApprovals.deviceId }).from(allHistoryApprovals)),
      ] : []),
    ];
    const [registered, branches] = await Promise.all([
      db.select().from(devices)
        .where(deviceFilters.length ? and(...deviceFilters) : undefined)
        .orderBy(desc(devices.createdAt), desc(devices.id)),
      db.select({ id: gymsTable.id, name: gymsTable.name }).from(gymsTable).orderBy(asc(gymsTable.name)),
    ]);
    const [memberPunchStats, staffPunchStats, approvalRows] = registered.length
      ? await Promise.all([
        db.select({
          deviceId: events.deviceId,
          lastPunchAt: sql<Date>`max(${events.occurredAt})`,
          punchCount: sql<number>`count(*)::int`,
        }).from(events)
          .where(inArray(events.deviceId, registered.map((device) => device.id)))
          .groupBy(events.deviceId),
        db.select({
          deviceId: staffEvents.deviceId,
          lastPunchAt: sql<Date>`max(${staffEvents.occurredAt})`,
          punchCount: sql<number>`count(*)::int`,
        }).from(staffEvents)
          .where(inArray(staffEvents.deviceId, registered.map((device) => device.id)))
          .groupBy(staffEvents.deviceId),
        db.select({ deviceId: allHistoryApprovals.deviceId })
          .from(allHistoryApprovals)
          .where(inArray(allHistoryApprovals.deviceId, registered.map((device) => device.id))),
      ])
      : [[], [], []];
    const statsByDevice = new Map<number, { lastPunchAt: Date | null; punchCount: number }>();
    for (const stat of [...memberPunchStats, ...staffPunchStats]) {
      const previous = statsByDevice.get(stat.deviceId);
      const currentTime = stat.lastPunchAt ? new Date(stat.lastPunchAt).getTime() : 0;
      const previousTime = previous?.lastPunchAt ? new Date(previous.lastPunchAt).getTime() : 0;
      statsByDevice.set(stat.deviceId, {
        lastPunchAt: currentTime >= previousTime ? stat.lastPunchAt : previous!.lastPunchAt,
        punchCount: (previous?.punchCount ?? 0) + Number(stat.punchCount),
      });
    }
    const approvedDeviceIds = new Set(approvalRows.map((approval) => approval.deviceId));
    const deviceList = registered.map((device) => publicDevice(
        device,
        statsByDevice.get(device.id),
        approvedDeviceIds.has(device.id),
      ));
    const filteredDevices = unknownApprovalHistoryOnly
      ? deviceList.filter((device) => !device.importFromDate && !device.hasAllHistoryApproval)
      : deviceList;
    res.json({
      devices: filteredDevices,
      branches,
    });
  });
  router.post("/admin/biometric/devices", async (req, res) => {
    const parsed = deviceInput.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
    const [gym] = await db.select({ id: gymsTable.id }).from(gymsTable).where(eq(gymsTable.id, parsed.data.gymId));
    if (!gym) { res.status(400).json({ error: "Select an existing branch." }); return; }
    const { verifiedOnSite, allHistoryConfirmed: _allHistoryConfirmed, ...deviceData } = parsed.data;
    const approvedAllHistory = parsed.data.importFromDate === null && parsed.data.allHistoryConfirmed;
    if (verifiedOnSite !== true) { res.status(400).json({ error: "Confirm the physical terminal serial and branch before registering." }); return; }
    const credential = newConnectorKey();
    try {
      const result = await db.transaction(async (tx) => {
        const adminId = req.session.adminId!;
        let admin: { name: string } | undefined;
        if (parsed.data.importFromDate || approvedAllHistory) {
          [admin] = await tx.select({ name: adminsTable.name }).from(adminsTable).where(eq(adminsTable.id, adminId));
          if (!admin) return { kind: "invalid-admin" as const };
        }
        const [created] = await tx.insert(devices).values({ ...deviceData, keyHash: credential.hash }).returning();
        if (parsed.data.importFromDate && admin) {
          await tx.insert(cutoffHistory).values({
            deviceId: created.id,
            previousImportFromDate: null,
            importFromDate: parsed.data.importFromDate,
            changedByAdminId: adminId,
            changedByAdminName: admin.name,
          });
        }
        if (approvedAllHistory && admin) {
          await tx.insert(allHistoryApprovals).values({
            deviceId: created.id,
            approvedByAdminId: adminId,
            approvedByAdminName: admin.name,
            approvedAt: sql`clock_timestamp()`,
          });
        }
        return { kind: "created" as const, device: created };
      });
      if (result.kind === "invalid-admin") { res.status(401).json({ error: "Admin session is no longer valid." }); return; }
      const device = result.device;
      res.status(201).json({ device: publicDevice(device, undefined, approvedAllHistory), connectorKey: credential.key, ingestPath: INGEST_PATH });
    } catch (error) {
      if (isConflict(error)) { res.status(409).json({ error: "This device ID is already registered. Edit or re-enable the existing device." }); return; }
      throw error;
    }
  });
  router.put("/admin/biometric/devices/:id", async (req, res) => {
    const id = parseId(req.params.id);
    const parsed = deviceUpdate.safeParse(req.body);
    if (!id || !parsed.success) { res.status(400).json({ error: "Invalid device details." }); return; }
    const result = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(devices).where(eq(devices.id, id)).for("update");
      if (!current) return { kind: "not-found" as const };
      const cutoffChanged = current.importFromDate !== parsed.data.importFromDate;
      if (cutoffChanged) {
        const adminId = req.session.adminId!;
        const [admin] = await tx.select({ name: adminsTable.name }).from(adminsTable).where(eq(adminsTable.id, adminId));
        if (!admin) return { kind: "invalid-admin" as const };
        await tx.insert(cutoffHistory).values({
          deviceId: id,
          previousImportFromDate: current.importFromDate,
          importFromDate: parsed.data.importFromDate,
          changedByAdminId: adminId,
          changedByAdminName: admin.name,
          changedAt: sql`clock_timestamp()`,
        });
      }
      const [device] = await tx.update(devices).set(parsed.data).where(eq(devices.id, id)).returning();
      const [approval] = await tx.select({ id: allHistoryApprovals.id })
        .from(allHistoryApprovals)
        .where(eq(allHistoryApprovals.deviceId, id));
      return { kind: "updated" as const, device, hasAllHistoryApproval: Boolean(approval) };
    });
    if (result.kind === "not-found") { res.status(404).json({ error: "Device not found" }); return; }
    if (result.kind === "invalid-admin") { res.status(401).json({ error: "Admin session is no longer valid." }); return; }
    res.json(publicDevice(result.device, undefined, result.hasAllHistoryApproval));
  });
  router.get("/admin/biometric/devices/:id/cutoff-history", async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) { res.status(400).json({ error: "Invalid device." }); return; }
    const [device] = await db.select({ id: devices.id }).from(devices).where(eq(devices.id, id));
    if (!device) { res.status(404).json({ error: "Device not found." }); return; }
    const history = await db.select({
      id: cutoffHistory.id,
      branchName: gymsTable.name,
      previousImportFromDate: cutoffHistory.previousImportFromDate,
      importFromDate: cutoffHistory.importFromDate,
      changedByAdminId: cutoffHistory.changedByAdminId,
      changedByAdminName: cutoffHistory.changedByAdminName,
      changedAt: cutoffHistory.changedAt,
    }).from(cutoffHistory)
      .innerJoin(devices, eq(cutoffHistory.deviceId, devices.id))
      .innerJoin(gymsTable, eq(devices.gymId, gymsTable.id))
      .where(eq(cutoffHistory.deviceId, id))
      .orderBy(desc(cutoffHistory.changedAt), desc(cutoffHistory.id));
    res.json(history);
  });
  router.get("/admin/biometric/cutoff-history", async (req, res): Promise<void> => {
    const parsed = cutoffHistoryFilters.safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
    const { branchId, deviceIds, from, to } = parsed.data;
    const filters = [
      ...(branchId ? [eq(devices.gymId, branchId)] : []),
      ...(deviceIds ? [inArray(devices.id, deviceIds)] : []),
      ...(from ? [gte(cutoffHistory.changedAt, new Date(`${from}T00:00:00.000+05:30`))] : []),
      ...(to ? [lt(cutoffHistory.changedAt, new Date(new Date(`${to}T00:00:00.000+05:30`).getTime() + 24 * 60 * 60 * 1000))] : []),
    ];
    const history = await db.select({
      id: cutoffHistory.id,
      deviceId: devices.id,
      deviceName: devices.name,
      serialNumber: devices.serialNumber,
      branchName: gymsTable.name,
      previousImportFromDate: cutoffHistory.previousImportFromDate,
      importFromDate: cutoffHistory.importFromDate,
      changedByAdminId: cutoffHistory.changedByAdminId,
      changedByAdminName: cutoffHistory.changedByAdminName,
      changedAt: cutoffHistory.changedAt,
    }).from(cutoffHistory)
      .innerJoin(devices, eq(cutoffHistory.deviceId, devices.id))
      .innerJoin(gymsTable, eq(devices.gymId, gymsTable.id))
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(desc(cutoffHistory.changedAt), desc(cutoffHistory.id));
    res.json(history);
  });
  router.get("/admin/biometric/all-history-approvals", async (req, res): Promise<void> => {
    const parsed = cutoffHistoryFilters.safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
    const { branchId, deviceIds, from, to } = parsed.data;
    const filters = [
      ...(branchId ? [eq(devices.gymId, branchId)] : []),
      ...(deviceIds ? [inArray(devices.id, deviceIds)] : []),
      ...(from ? [gte(allHistoryApprovals.approvedAt, new Date(`${from}T00:00:00.000+05:30`))] : []),
      ...(to ? [lt(allHistoryApprovals.approvedAt, new Date(new Date(`${to}T00:00:00.000+05:30`).getTime() + 24 * 60 * 60 * 1000))] : []),
    ];
    const approvals = await db.select({
      id: allHistoryApprovals.id,
      deviceId: devices.id,
      deviceName: devices.name,
      serialNumber: devices.serialNumber,
      branchName: gymsTable.name,
      approvedByAdminId: allHistoryApprovals.approvedByAdminId,
      approvedByAdminName: allHistoryApprovals.approvedByAdminName,
      approvedAt: allHistoryApprovals.approvedAt,
    }).from(allHistoryApprovals)
      .innerJoin(devices, eq(allHistoryApprovals.deviceId, devices.id))
      .innerJoin(gymsTable, eq(devices.gymId, gymsTable.id))
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(desc(allHistoryApprovals.approvedAt), desc(allHistoryApprovals.id));
    res.json(approvals);
  });
  router.post("/admin/biometric/devices/:id/rotate-key", async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) { res.status(400).json({ error: "Invalid device ID." }); return; }
    const credential = newConnectorKey();
    const [device] = await db.update(devices).set({ keyHash: credential.hash, lastSeenAt: null }).where(eq(devices.id, id)).returning();
    if (!device) { res.status(404).json({ error: "Device not found" }); return; }
    const [approval] = await db.select({ id: allHistoryApprovals.id })
      .from(allHistoryApprovals)
      .where(eq(allHistoryApprovals.deviceId, id));
    res.json({ device: publicDevice(device, undefined, Boolean(approval)), connectorKey: credential.key, ingestPath: INGEST_PATH });
  });
  router.get("/admin/biometric/events", async (req, res) => {
    const parsed = eventFilters.safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
    const { gymId, deviceId, memberCode, from, to, page } = parsed.data;
    const filters = [
      gymId ? eq(events.gymId, gymId) : undefined,
      deviceId ? eq(events.deviceId, deviceId) : undefined,
      memberCode ? eq(events.memberCode, memberCode) : undefined,
      from ? gte(events.occurredAt, new Date(`${from}T00:00:00+05:30`)) : undefined,
      to ? lt(events.occurredAt, new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86400000)) : undefined,
    ];
    const rows = await db.select({
      id: events.id, deviceId: events.deviceId, gymId: events.gymId, memberCode: events.memberCode,
      occurredAt: events.occurredAt, receivedAt: events.receivedAt, direction: events.direction,
      punchCode: events.punchCode, verificationMethod: events.verificationMethod,
      mappingId: events.mappingId, matchedUserId: events.matchedUserId,
      matchedMemberName: events.matchedMemberName, matchedMemberReference: events.matchedMemberReference,
    }).from(events).where(and(...filters)).orderBy(desc(events.occurredAt), desc(events.id)).limit(51).offset((page - 1) * 50);
    res.json({ events: rows.slice(0, 50), page, hasMore: rows.length > 50 });
  });

  router.get("/admin/biometric/reconciliation", async (req, res): Promise<void> => {
    const parsed = biometricReconciliationFilters.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid attendance filters." });
      return;
    }
    const { gymId, from, to } = parsed.data;
    const branches = await db.select({ id: gymsTable.id, name: gymsTable.name })
      .from(gymsTable)
      .where(gymId ? eq(gymsTable.id, gymId) : undefined)
      .orderBy(asc(gymsTable.name));
    if (gymId && branches.length === 0) {
      res.status(404).json({ error: "Branch not found." });
      return;
    }

    const start = istDayStart(from);
    const end = istDayAfter(to);
    const qrDate = sql<string>`to_char(${checkinsTable.checkedInAt} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`;
    const biometricDate = sql<string>`to_char(${events.occurredAt} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`;
    const qrFilters = [
      eq(checkinsTable.method, ATTENDANCE_METHOD),
      gte(checkinsTable.checkedInAt, start),
      lt(checkinsTable.checkedInAt, end),
      ...(gymId ? [eq(checkinsTable.gymId, gymId)] : []),
    ];
    const biometricFilters = [
      gte(events.occurredAt, start),
      lt(events.occurredAt, end),
      ...(gymId ? [eq(events.gymId, gymId)] : []),
    ];

    const [qrRows, biometricRows, unresolvedRows, overlapResult, overlapDetailsResult, overlapReviewRows] = await Promise.all([
      db.select({
        date: qrDate,
        gymId: checkinsTable.gymId,
        qrVisits: sql<number>`count(*)::int`,
        qrCheckouts: sql<number>`count(*) FILTER (WHERE ${checkinsTable.checkedOutAt} IS NOT NULL)::int`,
      }).from(checkinsTable)
        .where(and(...qrFilters))
        .groupBy(qrDate, checkinsTable.gymId)
        .orderBy(desc(qrDate), asc(checkinsTable.gymId)),
      db.select({
        date: biometricDate,
        gymId: events.gymId,
        biometricPunches: sql<number>`count(*)::int`,
        biometricIn: sql<number>`count(*) FILTER (WHERE ${events.direction} = 'in')::int`,
        biometricOut: sql<number>`count(*) FILTER (WHERE ${events.direction} = 'out')::int`,
        biometricUnknown: sql<number>`count(*) FILTER (WHERE ${events.direction} NOT IN ('in', 'out'))::int`,
        mappedPunches: sql<number>`count(*) FILTER (WHERE ${events.matchedUserId} IS NOT NULL)::int`,
        unresolvedPunches: sql<number>`count(*) FILTER (WHERE ${events.matchedUserId} IS NULL)::int`,
      }).from(events)
        .where(and(...biometricFilters))
        .groupBy(biometricDate, events.gymId)
        .orderBy(desc(biometricDate), asc(events.gymId)),
      db.select({
        date: biometricDate,
        gymId: events.gymId,
        deviceId: devices.id,
        deviceName: devices.name,
        serialNumber: devices.serialNumber,
        memberCode: events.memberCode,
        punches: sql<number>`count(*)::int`,
        punchIns: sql<number>`count(*) FILTER (WHERE ${events.direction} = 'in')::int`,
        punchOuts: sql<number>`count(*) FILTER (WHERE ${events.direction} = 'out')::int`,
        punchUnknown: sql<number>`count(*) FILTER (WHERE ${events.direction} NOT IN ('in', 'out'))::int`,
        lastPunchAt: sql<Date>`max(${events.occurredAt})`,
      }).from(events)
        .innerJoin(devices, eq(events.deviceId, devices.id))
        .where(and(...biometricFilters, isNull(events.matchedUserId)))
        .groupBy(biometricDate, events.gymId, devices.id, devices.name, devices.serialNumber, events.memberCode)
        .orderBy(desc(biometricDate), asc(events.gymId), asc(events.memberCode))
        .limit(201),
      db.execute(sql`
        WITH qr AS (
          SELECT gym_id, user_id,
            (checked_in_at AT TIME ZONE 'Asia/Kolkata')::date AS local_day
          FROM checkins
          WHERE method = ${ATTENDANCE_METHOD}
            AND checked_in_at >= ${start} AND checked_in_at < ${end}
            AND (${gymId ?? null}::integer IS NULL OR gym_id = ${gymId ?? null})
          GROUP BY gym_id, user_id, (checked_in_at AT TIME ZONE 'Asia/Kolkata')::date
        ), biometric AS (
          SELECT gym_id, matched_user_id,
            (occurred_at AT TIME ZONE 'Asia/Kolkata')::date AS local_day
          FROM biometric_events
          WHERE matched_user_id IS NOT NULL
            AND occurred_at >= ${start} AND occurred_at < ${end}
            AND (${gymId ?? null}::integer IS NULL OR gym_id = ${gymId ?? null})
          GROUP BY gym_id, matched_user_id, (occurred_at AT TIME ZONE 'Asia/Kolkata')::date
        )
        SELECT to_char(qr.local_day, 'YYYY-MM-DD') AS date,
          qr.gym_id AS "gymId",
          count(*)::int AS "possibleSameDayOverlaps"
        FROM qr
        INNER JOIN biometric
          ON biometric.gym_id = qr.gym_id
          AND biometric.matched_user_id = qr.user_id
          AND biometric.local_day = qr.local_day
        GROUP BY qr.gym_id, qr.local_day
      `),
      db.execute(sql`
        WITH qr AS (
          SELECT gym_id, user_id,
            (checked_in_at AT TIME ZONE 'Asia/Kolkata')::date AS local_day,
            count(*)::int AS qr_visits,
            count(*) FILTER (WHERE checked_out_at IS NOT NULL)::int AS qr_checkouts,
            min(checked_in_at) AS first_qr_checkin_at,
            max(checked_in_at) AS last_qr_checkin_at
          FROM checkins
          WHERE method = ${ATTENDANCE_METHOD}
            AND checked_in_at >= ${start} AND checked_in_at < ${end}
            AND (${gymId ?? null}::integer IS NULL OR gym_id = ${gymId ?? null})
          GROUP BY gym_id, user_id, (checked_in_at AT TIME ZONE 'Asia/Kolkata')::date
        ), biometric AS (
          SELECT gym_id, matched_user_id,
            (occurred_at AT TIME ZONE 'Asia/Kolkata')::date AS local_day,
            count(*)::int AS biometric_punches,
            count(*) FILTER (WHERE direction = 'in')::int AS biometric_in,
            count(*) FILTER (WHERE direction = 'out')::int AS biometric_out,
            count(*) FILTER (WHERE direction NOT IN ('in', 'out'))::int AS biometric_unknown,
            min(occurred_at) AS first_biometric_punch_at,
            max(occurred_at) AS last_biometric_punch_at
          FROM biometric_events
          WHERE matched_user_id IS NOT NULL
            AND occurred_at >= ${start} AND occurred_at < ${end}
            AND (${gymId ?? null}::integer IS NULL OR gym_id = ${gymId ?? null})
          GROUP BY gym_id, matched_user_id, (occurred_at AT TIME ZONE 'Asia/Kolkata')::date
        )
        SELECT to_char(qr.local_day, 'YYYY-MM-DD') AS date,
          qr.gym_id AS "gymId",
          qr.user_id AS "userId",
          members.name AS "memberName",
          members.member_code AS "memberReference",
          qr.qr_visits AS "qrVisits",
          qr.qr_checkouts AS "qrCheckouts",
          qr.first_qr_checkin_at AS "firstQrCheckinAt",
          qr.last_qr_checkin_at AS "lastQrCheckinAt",
          biometric.biometric_punches AS "biometricPunches",
          biometric.biometric_in AS "biometricIn",
          biometric.biometric_out AS "biometricOut",
          biometric.biometric_unknown AS "biometricUnknown",
          biometric.first_biometric_punch_at AS "firstBiometricPunchAt",
          biometric.last_biometric_punch_at AS "lastBiometricPunchAt"
        FROM qr
        INNER JOIN biometric
          ON biometric.gym_id = qr.gym_id
          AND biometric.matched_user_id = qr.user_id
          AND biometric.local_day = qr.local_day
        INNER JOIN users AS members ON members.id = qr.user_id
        ORDER BY qr.local_day DESC, qr.gym_id ASC, qr.user_id ASC
        LIMIT 201
      `),
      db.select({
        id: overlapReviews.id,
        gymId: overlapReviews.gymId,
        date: overlapReviews.reviewDate,
        userId: overlapReviews.userId,
        decision: overlapReviews.decision,
        note: overlapReviews.note,
        reviewedByAdminId: overlapReviews.reviewedByAdminId,
        reviewedByAdminName: overlapReviews.reviewedByAdminName,
        reviewedAt: overlapReviews.reviewedAt,
      }).from(overlapReviews)
        .where(and(
          gte(overlapReviews.reviewDate, from),
          lte(overlapReviews.reviewDate, to),
          ...(gymId ? [eq(overlapReviews.gymId, gymId)] : []),
        ))
        .orderBy(asc(overlapReviews.reviewedAt), asc(overlapReviews.id)),
    ]);

    const reconciliation = buildBiometricReconciliation({
      from,
      to,
      branches,
      qr: qrRows,
      biometric: biometricRows,
      overlaps: overlapResult.rows as { date: string; gymId: number; possibleSameDayOverlaps: number }[],
    });
    const branchNameById = new Map(branches.map((branch) => [branch.id, branch.name]));
    const reviewHistoryByCandidate = new Map<string, typeof overlapReviewRows>();
    for (const review of overlapReviewRows) {
      const key = `${review.gymId}:${review.date}:${review.userId}`;
      const history = reviewHistoryByCandidate.get(key) ?? [];
      history.push(review);
      reviewHistoryByCandidate.set(key, history);
    }
    const possibleOverlapRows = overlapDetailsResult.rows as {
      date: string;
      gymId: number;
      userId: number;
      memberName: string;
      memberReference: string | null;
      qrVisits: number;
      qrCheckouts: number;
      firstQrCheckinAt: Date | string;
      lastQrCheckinAt: Date | string;
      biometricPunches: number;
      biometricIn: number;
      biometricOut: number;
      biometricUnknown: number;
      firstBiometricPunchAt: Date | string;
      lastBiometricPunchAt: Date | string;
    }[];
    const response = {
      ...reconciliation,
      possibleOverlaps: possibleOverlapRows.slice(0, 200).map((record) => ({
        date: record.date,
        gymId: record.gymId,
        branchName: branchNameById.get(record.gymId) ?? `Branch #${record.gymId}`,
        userId: record.userId,
        memberName: record.memberName,
        memberReference: record.memberReference,
        qrVisits: Number(record.qrVisits),
        qrCheckouts: Number(record.qrCheckouts),
        firstQrCheckinAt: new Date(record.firstQrCheckinAt).toISOString(),
        lastQrCheckinAt: new Date(record.lastQrCheckinAt).toISOString(),
        biometricPunches: Number(record.biometricPunches),
        biometricIn: Number(record.biometricIn),
        biometricOut: Number(record.biometricOut),
        biometricUnknown: Number(record.biometricUnknown),
        firstBiometricPunchAt: new Date(record.firstBiometricPunchAt).toISOString(),
        lastBiometricPunchAt: new Date(record.lastBiometricPunchAt).toISOString(),
        reviewHistory: (reviewHistoryByCandidate.get(`${record.gymId}:${record.date}:${record.userId}`) ?? [])
          .map((review) => ({
            ...review,
            reviewedAt: review.reviewedAt.toISOString(),
          })),
      })),
      possibleOverlapsTruncated: possibleOverlapRows.length > 200,
      unresolvedRecords: unresolvedRows.slice(0, 200).map((record) => ({
        date: record.date,
        gymId: record.gymId,
        branchName: branchNameById.get(record.gymId) ?? `Branch #${record.gymId}`,
        deviceId: record.deviceId,
        deviceName: record.deviceName,
        serialNumber: record.serialNumber,
        memberCode: record.memberCode,
        punches: Number(record.punches),
        punchIns: Number(record.punchIns),
        punchOuts: Number(record.punchOuts),
        punchUnknown: Number(record.punchUnknown),
        lastPunchAt: new Date(record.lastPunchAt).toISOString(),
      })),
      unresolvedRecordsTruncated: unresolvedRows.length > 200,
    };
    GetBiometricReconciliationResponse.parse(response);
    res.json(response);
  });

  router.get("/admin/biometric/reconciliation/reviews", async (req, res): Promise<void> => {
    const parsed = biometricReconciliationFilters.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid attendance filters." });
      return;
    }
    const { gymId, from, to } = parsed.data;
    if (gymId) {
      const [branch] = await db.select({ id: gymsTable.id })
        .from(gymsTable)
        .where(eq(gymsTable.id, gymId))
        .limit(1);
      if (!branch) {
        res.status(404).json({ error: "Branch not found." });
        return;
      }
    }

    const rows = await db.select({
      id: overlapReviews.id,
      gymId: overlapReviews.gymId,
      branchName: gymsTable.name,
      date: overlapReviews.reviewDate,
      userId: overlapReviews.userId,
      memberName: usersTable.name,
      memberReference: usersTable.memberCode,
      decision: overlapReviews.decision,
      note: overlapReviews.note,
      reviewedByAdminId: overlapReviews.reviewedByAdminId,
      reviewedByAdminName: overlapReviews.reviewedByAdminName,
      reviewedAt: overlapReviews.reviewedAt,
    }).from(overlapReviews)
      .leftJoin(gymsTable, eq(overlapReviews.gymId, gymsTable.id))
      .leftJoin(usersTable, eq(overlapReviews.userId, usersTable.id))
      .where(and(
        gte(overlapReviews.reviewDate, from),
        lte(overlapReviews.reviewDate, to),
        ...(gymId ? [eq(overlapReviews.gymId, gymId)] : []),
      ))
      .orderBy(asc(overlapReviews.reviewDate), asc(overlapReviews.gymId), asc(overlapReviews.userId), asc(overlapReviews.reviewedAt), asc(overlapReviews.id));

    const validatedRows = ListBiometricOverlapReviewsResponse.parse(rows.map((row) => ({
      ...row,
      branchName: row.branchName ?? `Branch #${row.gymId}`,
      memberName: row.memberName ?? `Member #${row.userId}`,
      reviewedAt: row.reviewedAt.toISOString(),
    })));
    res.json(validatedRows.map((row) => ({
      ...row,
      date: row.date.toISOString().slice(0, 10),
    })));
  });

  router.post("/admin/biometric/reconciliation/reviews", async (req, res): Promise<void> => {
    const parsed = biometricOverlapReviewInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid review decision." });
      return;
    }
    const adminId = req.session.adminId;
    if (!adminId) {
      res.status(401).json({ error: "Admin session is no longer valid." });
      return;
    }
    const { gymId, date, userId, decision, note } = parsed.data;
    const result = await db.transaction(async (tx) => {
      const [admin] = await tx.select({ name: adminsTable.name })
        .from(adminsTable)
        .where(eq(adminsTable.id, adminId));
      if (!admin) return { kind: "invalid-admin" as const };

      const start = istDayStart(date);
      const end = istDayAfter(date);
      const candidate = await tx.execute(sql`
        SELECT 1
        FROM checkins qr
        WHERE qr.method = ${ATTENDANCE_METHOD}
          AND qr.gym_id = ${gymId}
          AND qr.user_id = ${userId}
          AND qr.checked_in_at >= ${start}
          AND qr.checked_in_at < ${end}
          AND EXISTS (
            SELECT 1
            FROM biometric_events be
            WHERE be.gym_id = ${gymId}
              AND be.matched_user_id = ${userId}
              AND be.occurred_at >= ${start}
              AND be.occurred_at < ${end}
          )
        LIMIT 1
      `);
      if (candidate.rows.length === 0) return { kind: "not-candidate" as const };

      const [review] = await tx.insert(overlapReviews).values({
        gymId,
        reviewDate: date,
        userId,
        decision,
        note,
        reviewedByAdminId: adminId,
        reviewedByAdminName: admin.name,
      }).returning();
      return { kind: "created" as const, review };
    });
    if (result.kind === "invalid-admin") {
      res.status(401).json({ error: "Admin session is no longer valid." });
      return;
    }
    if (result.kind === "not-candidate") {
      res.status(404).json({ error: "This member-day is no longer a possible overlap." });
      return;
    }
    res.status(201).json({
      id: result.review.id,
      gymId: result.review.gymId,
      date: result.review.reviewDate,
      userId: result.review.userId,
      decision: result.review.decision,
      note: result.review.note,
      reviewedByAdminId: result.review.reviewedByAdminId,
      reviewedByAdminName: result.review.reviewedByAdminName,
      reviewedAt: result.review.reviewedAt.toISOString(),
    });
  });

  router.get("/admin/biometric/devices/:id/mappings", async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) { res.status(400).json({ error: "Invalid device." }); return; }
    const [device] = await db.select().from(devices).where(eq(devices.id, id));
    if (!device) { res.status(404).json({ error: "Device not found." }); return; }
    const rows = await db.select().from(mappings).where(and(
      eq(mappings.deviceId, id),
      eq(mappings.gymId, device.gymId),
      eq(mappings.identityType, "member"),
    )).orderBy(desc(mappings.id));
    res.json(rows.map((row) => ({
      ...row,
      userId: row.userId!,
      memberName: row.memberName!,
      memberReference: row.memberReference!,
    })));
  });
  router.get("/admin/biometric/devices/:id/members", async (req, res) => {
    const id = parseId(req.params.id);
    const search = req.query.search;
    if (!id || typeof search !== "string" || search.length < 2 || search.length > 100) {
      res.status(400).json({ error: "Enter at least two characters." }); return;
    }
    const [device] = await db.select().from(devices).where(eq(devices.id, id));
    if (!device) { res.status(404).json({ error: "Device not found." }); return; }
    const term = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
    res.json(await db.select({ id: usersTable.id, name: usersTable.name, memberReference: usersTable.memberCode })
      .from(usersTable).where(and(biometricMemberScope(device.gymId),
        or(ilike(usersTable.name, term), ilike(usersTable.memberCode, term))))
      .orderBy(asc(usersTable.name), asc(usersTable.id)).limit(50));
  });
  router.post("/admin/biometric/devices/:id/mappings", async (req, res) => {
    const id = parseId(req.params.id), parsed = mappingInput.safeParse(req.body);
    if (!id || !parsed.success) { res.status(400).json({ error: "Invalid member mapping." }); return; }
    const result = await db.transaction(async tx => {
      // Same lock as ingestion: reassignment and receipt cannot race.
      const [device] = await tx.select().from(devices).where(eq(devices.id, id)).for("update");
      if (!device) return { status: 404, error: "Device not found." };
      const { memberCode, userId, expectedMappingId } = parsed.data;
      const [current] = await tx.select().from(mappings).where(and(eq(mappings.deviceId, id), eq(mappings.memberCode, memberCode), isNull(mappings.validTo)));
      if ((current?.id ?? null) !== expectedMappingId) return { status: 409, error: "Mapping changed. Refresh and confirm the current assignment." };
      if (current && current.identityType !== "member") return { status: 409, error: "This device code is assigned to staff. Use Staff mappings to change it." };
      const [member] = userId === null ? [] : await tx.select().from(usersTable).where(and(eq(usersTable.id, userId), biometricMemberScope(device.gymId)));
      if (userId !== null && !member) return { status: 400, error: "Member has no authorized local association with this branch." };
      if (current?.userId === userId || (!current && userId === null)) return { status: 200 };
      const now = new Date();
      if (current) await tx.update(mappings).set({
        validTo: now,
        endedBy: req.session.adminId!,
        endedAt: sql`clock_timestamp()`,
      }).where(eq(mappings.id, current.id));
      if (member) await tx.insert(mappings).values({
        deviceId: id, gymId: device.gymId, memberCode, userId: member.id, memberName: member.name,
        memberReference: member.memberCode, validFrom: now, createdBy: req.session.adminId!,
      });
      return { status: 200 };
    });
    res.status(result.status).json(result.error ? { error: result.error } : { ok: true });
  });

  router.get("/admin/biometric/ebioserver", (req, res) => {
    const host = req.get("x-forwarded-host") ?? req.get("host") ?? "";
    res.json({
      webhookUrl: `https://${host}/api/biometric/ebioserver/${ebioWebhookToken()}`,
      password: ebioWebhookPassword(),
    });
  });

  // eSSL eBioServer-New "Web Hook" receiver. eBioServer posts each punch log
  // (plain JSON or AES-encrypted {data}) and expects the text "Success".
  router.post("/biometric/ebioserver/:token", ingestLimit, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.type("text/plain");
    if (!req.secure) { res.status(426).send("HTTPS is required."); return; }
    const token = typeof req.params.token === "string" ? req.params.token : "";
    if (!validEbioToken(token)) { res.status(401).send("Not authorized."); return; }
    let logs;
    try {
      logs = ebioLogs(req.body, ebioWebhookPassword());
    } catch {
      res.status(400).send("Invalid payload. Check the Web Hook password in eBioServer.");
      return;
    }
    const bySerial = new Map<string, PunchEvent[]>();
    let invalid = 0;
    for (const log of logs) {
      const punch = ebioPunch(log);
      const serial = punch ? deviceSerial.safeParse(punch.serialNumber) : null;
      const event = punch ? punchInput.safeParse({
        memberCode: punch.memberCode,
        occurredAt: punch.occurredAt,
        punchCode: punch.punchCode,
        ...(punch.verificationMethod ? { verificationMethod: punch.verificationMethod } : {}),
      }) : null;
      if (!serial?.success || !event?.success) { invalid++; continue; }
      const list = bySerial.get(serial.data) ?? [];
      list.push(event.data);
      bySerial.set(serial.data, list);
    }
    const unknown: string[] = [];
    let accepted = 0;
    for (const [serial, events] of bySerial) {
      for (let i = 0; i < events.length; i += 500) {
        const result = await ingestDeviceEvents(serial, null, events.slice(i, i + 500));
        if (!result) { unknown.push(serial); break; }
        accepted += result.accepted;
      }
    }
    if (unknown.length) {
      // Not "Success" so eBioServer keeps these logs and retries; register the
      // device serial in Admin > Biometric devices and they will flow in.
      req.log?.warn({ unknown, accepted, invalid }, "eBioServer punches for unregistered devices");
      res.status(409).send(`Device not registered: ${unknown.join(",")}`);
      return;
    }
    if (invalid) req.log?.warn({ invalid, accepted }, "eBioServer sent unreadable punch rows");
    res.send("Success");
  });

  router.post("/biometric/ingest", ingestLimit, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (!token) { res.status(401).json({ error: "Device authentication required." }); return; }
    const parsed = biometricBatch.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Invalid batch. Use at most 500 events, explicit timezone timestamps, memberCode and punchCode." }); return; }
    const result = await ingestDeviceEvents(parsed.data.serialNumber, token, parsed.data.events);
    if (!result) { res.status(401).json({ error: "Device not authorized." }); return; }
    res.json(result);
  });

  // Native ADMS/iClock devices append /iclock/* to the base URL shown in the
  // one-time provisioning dialog. The same high-entropy, per-device key is
  // accepted in this private path and by the existing JSON relay.
  router.all(ADMS_PATHS, ingestLimit, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.type("text/plain");
    if (!req.secure) {
      res.status(426).send("HTTPS is required for biometric device traffic.");
      return;
    }

    const token = req.params.token;
    const serialValue = req.query.SN ?? req.query.sn;
    const parsedSerial = deviceSerial.safeParse(serialValue);
    if (!parsedSerial.success || typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) {
      res.status(401).send("Device not authorized.");
      return;
    }

    const endpoint = req.path.toLowerCase();
    const isCdata = endpoint.endsWith("/cdata") || endpoint.endsWith("/cdata.aspx");
    if (!isCdata || req.method === "GET") {
      const touched = await ingestDeviceEvents(parsedSerial.data, token, []);
      if (!touched) { res.status(401).send("Device not authorized."); return; }
      if (biometricAdmsUpstreamConfigured()) {
        await forwardAdmsRequest(req, res);
        return;
      }
      if (isCdata && req.query.options === "all") {
        res.send([
          `GET OPTION FROM: ${parsedSerial.data}`,
          "ATTLOGStamp=None",
          "ErrorDelay=30",
          "Delay=10",
          "TransInterval=1",
          "TransFlag=TransData AttLog",
          "Realtime=1",
          "Encrypt=None",
        ].join("\n"));
        return;
      }
      res.send("OK");
      return;
    }

    const table = typeof req.query.table === "string" ? req.query.table.toUpperCase() : "";
    if (table !== "ATTLOG") {
      const touched = await ingestDeviceEvents(parsedSerial.data, token, []);
      if (!touched) { res.status(401).send("Device not authorized."); return; }
      // Deliberately acknowledge but never persist templates, photos, or
      // operation/user tables sent by device firmware.
      res.send("OK");
      return;
    }

    const body = typeof req.body === "string"
      ? req.body
      : Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
    let incoming: PunchEvent[];
    try {
      incoming = parseAdmsAttendance(body);
    } catch {
      res.status(400).send("Invalid attendance batch.");
      return;
    }

    let accepted = 0;
    for (let index = 0; index < incoming.length; index += 500) {
      const result = await ingestDeviceEvents(parsedSerial.data, token, incoming.slice(index, index + 500));
      if (!result) { res.status(401).send("Device not authorized."); return; }
      accepted += result.accepted;
    }
    if (incoming.length === 0) {
      const touched = await ingestDeviceEvents(parsedSerial.data, token, []);
      if (!touched) { res.status(401).send("Device not authorized."); return; }
    }
    // ADMS expects the successfully processed row count. Duplicate retries
    // are successful processing too; the database dedupe key remains truth.
    res.send(`OK: ${incoming.length}`);
  });

  return router;
}
export default createBiometricRouter();
