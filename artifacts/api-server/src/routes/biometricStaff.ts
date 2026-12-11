import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import {
  CommitBiometricStaffImportBody,
  CommitBiometricStaffImportResponse,
  ListBiometricStaffEventsResponse,
  ListBiometricStaffEventsQueryParams,
  ListBiometricStaffMappingAuditResponse,
  ListBiometricStaffMappingsResponse,
  PreviewBiometricStaffImportBody,
  PreviewBiometricStaffImportResponse,
  SaveBiometricStaffMappingBody,
  SaveBiometricStaffMappingResponse,
  SearchBiometricStaffQueryParams,
  SearchBiometricStaffResponse,
} from "@workspace/api-zod";
import {
  adminsTable,
  biometricDevicesTable as devices,
  biometricMappingsTable as mappings,
  biometricStaffEventsTable as staffEvents,
  biometricStaffMappingAuditTable as mappingAudit,
  db,
  staffTable,
} from "@workspace/db";
import { enrolmentCode, staffMappingInput } from "../lib/biometricMappings";

const router = Router();
const maxId = 2147483647;
const pageSize = 100;
const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});

function parseId(value: unknown): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string" || !/^[1-9]\d*$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id <= maxId ? id : null;
}

function parseEffectiveAt(value: unknown): Date | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (typeof value !== "string") return null;
  const parsed = z.string().datetime({ offset: true }).safeParse(value);
  if (!parsed.success) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function parseStaffId(value: unknown): number | null {
  const id = typeof value === "number"
    ? value
    : typeof value === "string" && /^\d{1,10}$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(id) && id > 0 && id <= maxId ? id : null;
}

type ImportCandidate = {
  rowNumber: number;
  deviceCode: unknown;
  staffId: unknown;
  effectiveAt: unknown;
  expectedMappingId?: unknown;
};

function validateImportRows(
  rows: ImportCandidate[],
  mappingHistory: (typeof mappings.$inferSelect)[],
  staffById: Map<number, { id: number; name: string }>,
  now: Date,
  checkExpectedMapping: boolean,
) {
  const validCodes = rows.flatMap((row) => {
    const parsed = enrolmentCode.safeParse(row.deviceCode);
    return parsed.success ? [parsed.data] : [];
  });
  const codeCounts = new Map<string, number>();
  for (const code of validCodes) codeCounts.set(code, (codeCounts.get(code) ?? 0) + 1);
  const currentByCode = new Map<string, (typeof mappings.$inferSelect)>();
  const historyByCode = new Map<string, (typeof mappings.$inferSelect)[]>();
  for (const mapping of mappingHistory) {
    const history = historyByCode.get(mapping.memberCode) ?? [];
    history.push(mapping);
    historyByCode.set(mapping.memberCode, history);
    if (mapping.validTo === null) currentByCode.set(mapping.memberCode, mapping);
  }

  return rows.map((row) => {
    const deviceCode = typeof row.deviceCode === "string" ? row.deviceCode : "";
    const parsedCode = enrolmentCode.safeParse(deviceCode);
    const staffId = parseStaffId(row.staffId);
    const effectiveAt = parseEffectiveAt(row.effectiveAt);
    const rowNumberIsValid = Number.isSafeInteger(row.rowNumber) && row.rowNumber > 0;
    const current = parsedCode.success ? currentByCode.get(parsedCode.data) : undefined;
    const expectedMappingId = current?.id ?? null;
    const staff = staffId === null ? undefined : staffById.get(staffId);
    let status: "ready" | "invalid" | "conflict" = "ready";
    let message: string | null = null;

    if (!rowNumberIsValid || !parsedCode.success || staffId === null || !effectiveAt) {
      status = "invalid";
      message = !rowNumberIsValid
        ? "The spreadsheet row number is invalid."
        : !parsedCode.success
          ? "Enter a device code of 1–64 printable characters; keep leading zeroes."
          : staffId === null
            ? "Enter a valid local Staff ID."
            : "Use an ISO 8601 effective time with a timezone.";
    } else if ((codeCounts.get(parsedCode.data) ?? 0) > 1) {
      status = "conflict";
      message = "This device code appears more than once in the file.";
    } else if (!staff) {
      status = "conflict";
      message = "No active staff member with this local ID is assigned to this branch.";
    } else if (current && current.identityType !== "staff") {
      status = "conflict";
      message = "This device code is assigned to a member. End that mapping before importing staff.";
    } else if (effectiveAt.getTime() > now.getTime()) {
      status = "invalid";
      message = "Effective time cannot be in the future.";
    } else if (current && effectiveAt.getTime() <= current.validFrom.getTime()) {
      status = "conflict";
      message = "Effective time must be later than the current mapping start.";
    } else if (checkExpectedMapping && row.expectedMappingId !== expectedMappingId) {
      status = "conflict";
      message = "The current mapping changed after preview. Preview the file again.";
    } else if (!current && parsedCode.success && (historyByCode.get(parsedCode.data) ?? [])
      .some((mapping) => mapping.validTo === null || mapping.validTo.getTime() > effectiveAt.getTime())) {
      status = "conflict";
      message = "Effective time overlaps an earlier mapping for this code.";
    }

    return {
      rowNumber: row.rowNumber,
      deviceCode,
      staffId,
      staffName: staff?.name ?? null,
      effectiveAt,
      expectedMappingId,
      status,
      message,
      current: current ?? null,
    };
  });
}

async function loadImportContext(
  tx: Pick<typeof db, "select">,
  deviceId: number,
  gymId: number,
  rows: ImportCandidate[],
) {
  const codes = [...new Set(rows.flatMap((row) => {
    const parsed = enrolmentCode.safeParse(row.deviceCode);
    return parsed.success ? [parsed.data] : [];
  }))];
  const ids = [...new Set(rows.flatMap((row) => {
    const id = parseStaffId(row.staffId);
    return id === null ? [] : [id];
  }))];
  const [mappingHistory, staffRows] = await Promise.all([
    codes.length
      ? tx.select().from(mappings).where(and(eq(mappings.deviceId, deviceId), inArray(mappings.memberCode, codes)))
      : Promise.resolve([]),
    ids.length
      ? tx.select({ id: staffTable.id, name: staffTable.name }).from(staffTable).where(and(
        eq(staffTable.gymId, gymId),
        eq(staffTable.isActive, true),
        inArray(staffTable.id, ids),
      ))
      : Promise.resolve([]),
  ]);
  return {
    mappingHistory,
    staffById: new Map(staffRows.map((staff) => [staff.id, staff])),
  };
}

router.get("/admin/biometric/staff-search", async (req, res): Promise<void> => {
  const parsed = SearchBiometricStaffQueryParams.safeParse(req.query);
  if (!parsed.success || !Number.isSafeInteger(parsed.data.deviceId) || parsed.data.deviceId < 1) {
    res.status(400).json({ error: parsed.success ? "Invalid device." : parsed.error.issues[0]?.message });
    return;
  }
  const [device] = await db.select({ id: devices.id, gymId: devices.gymId }).from(devices)
    .where(eq(devices.id, parsed.data.deviceId)).limit(1);
  if (!device) {
    res.status(404).json({ error: "Device not found." });
    return;
  }
  const search = parsed.data.search;
  const term = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
  const rows = await db.select({
    id: staffTable.id,
    name: staffTable.name,
    externalStaffId: staffTable.yoactivStaffId,
    staffCategory: staffTable.staffCategory,
  }).from(staffTable).where(and(
    eq(staffTable.gymId, device.gymId),
    eq(staffTable.isActive, true),
    or(
      ilike(staffTable.name, term),
      ilike(staffTable.yoactivStaffId, term),
      sql`${staffTable.id}::text = ${search}`,
    ),
  )).orderBy(asc(staffTable.name), asc(staffTable.id)).limit(50);
  res.json(SearchBiometricStaffResponse.parse(rows));
});

router.get("/admin/biometric/devices/:id/staff-mappings", async (req, res): Promise<void> => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: "Invalid device." });
    return;
  }
  const [device] = await db.select({ id: devices.id, gymId: devices.gymId }).from(devices)
    .where(eq(devices.id, id)).limit(1);
  if (!device) {
    res.status(404).json({ error: "Device not found." });
    return;
  }
  const rows = await db.select().from(mappings).where(and(
    eq(mappings.deviceId, id),
    eq(mappings.gymId, device.gymId),
    eq(mappings.identityType, "staff"),
  )).orderBy(desc(mappings.validFrom), desc(mappings.id));
  res.json(ListBiometricStaffMappingsResponse.parse(rows.map((row) => ({
    id: row.id,
    deviceId: row.deviceId,
    gymId: row.gymId,
    deviceCode: row.memberCode,
    staffId: row.staffId!,
    staffName: row.staffName!,
    validFrom: row.validFrom,
    validTo: row.validTo,
    createdBy: row.createdBy,
    endedBy: row.endedBy,
    createdAt: row.createdAt,
  }))));
});

router.post("/admin/biometric/devices/:id/staff-mappings", async (req, res): Promise<void> => {
  const id = parseId(req.params.id);
  const body = SaveBiometricStaffMappingBody.safeParse(req.body);
  const parsed = body.success ? staffMappingInput.safeParse(body.data) : null;
  if (!id || !parsed?.success) {
    res.status(400).json({ error: parsed?.success === false
      ? parsed.error.issues[0]?.message
      : body.success ? "Invalid staff mapping." : body.error.issues[0]?.message });
    return;
  }
  const adminId = req.session.adminId;
  if (!adminId) {
    res.status(401).json({ error: "Admin session is no longer valid." });
    return;
  }
  const { deviceCode, staffId, expectedMappingId, effectiveAt } = parsed.data;
  const result = await db.transaction(async (tx) => {
    const [device] = await tx.select().from(devices).where(eq(devices.id, id)).for("update");
    if (!device) return { status: 404, error: "Device not found." } as const;
    const [admin] = await tx.select({ name: adminsTable.name }).from(adminsTable).where(eq(adminsTable.id, adminId)).limit(1);
    if (!admin) return { status: 401, error: "Admin session is no longer valid." } as const;
    const [current] = await tx.select().from(mappings).where(and(
      eq(mappings.deviceId, id),
      eq(mappings.memberCode, deviceCode),
      isNull(mappings.validTo),
    )).limit(1);
    if ((current?.id ?? null) !== expectedMappingId) {
      return { status: 409, error: "Mapping changed. Refresh and confirm the current assignment." } as const;
    }
    if (current && current.identityType !== "staff") {
      return { status: 409, error: "This device code is assigned to a member. Use Member mappings to change it." } as const;
    }
    if (effectiveAt.getTime() > Date.now()) {
      return { status: 400, error: "Effective time cannot be in the future." } as const;
    }
    if (current && effectiveAt.getTime() <= current.validFrom.getTime()) {
      return { status: 400, error: "Effective time must be later than the current mapping start." } as const;
    }
    if (!current && staffId === null) {
      return { status: 200 } as const;
    }

    const [targetStaff] = staffId === null ? [] : await tx.select({
      id: staffTable.id,
      name: staffTable.name,
    }).from(staffTable).where(and(
      eq(staffTable.id, staffId),
      eq(staffTable.gymId, device.gymId),
      eq(staffTable.isActive, true),
    )).limit(1);
    if (staffId !== null && !targetStaff) {
      return { status: 400, error: "Choose active staff assigned to this device's branch." } as const;
    }

    if (!current) {
      const [overlap] = await tx.select({ id: mappings.id }).from(mappings).where(and(
        eq(mappings.deviceId, id),
        eq(mappings.memberCode, deviceCode),
        sql`(${mappings.validTo} IS NULL OR ${mappings.validTo} > ${effectiveAt})`,
      )).limit(1);
      if (overlap) {
        return { status: 409, error: "Effective time overlaps an earlier mapping for this code." } as const;
      }
    }

    if (current) {
      await tx.update(mappings).set({
        validTo: effectiveAt,
        endedBy: adminId,
        endedAt: sql`clock_timestamp()`,
      }).where(eq(mappings.id, current.id));
    }
    let mapping: typeof mappings.$inferSelect | undefined;
    if (targetStaff) {
      [mapping] = await tx.insert(mappings).values({
        deviceId: id,
        gymId: device.gymId,
        memberCode: deviceCode,
        identityType: "staff",
        userId: null,
        staffId: targetStaff.id,
        memberName: null,
        memberReference: null,
        staffName: targetStaff.name,
        validFrom: effectiveAt,
        validTo: null,
        createdBy: adminId,
        createdAt: sql`clock_timestamp()`,
      }).returning();
    }
    await tx.insert(mappingAudit).values({
      deviceId: id,
      deviceCode,
      action: targetStaff ? (current ? "changed" : "created") : "deactivated",
      actorAdminId: adminId,
      actorAdminName: admin.name,
      previousStaffId: current?.staffId ?? null,
      previousStaffName: current?.staffName ?? null,
      newStaffId: targetStaff?.id ?? null,
      newStaffName: targetStaff?.name ?? null,
      effectiveAt,
      recordedAt: sql`clock_timestamp()`,
    });
    return { status: 200 } as const;
  });
  if (result.status !== 200) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(SaveBiometricStaffMappingResponse.parse({ ok: true }));
});

router.get("/admin/biometric/devices/:id/staff-audit", async (req, res): Promise<void> => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: "Invalid device." });
    return;
  }
  const [device] = await db.select({ id: devices.id }).from(devices).where(eq(devices.id, id)).limit(1);
  if (!device) {
    res.status(404).json({ error: "Device not found." });
    return;
  }
  const rows = await db.select().from(mappingAudit).where(eq(mappingAudit.deviceId, id))
    .orderBy(desc(mappingAudit.recordedAt), desc(mappingAudit.id));
  res.json(ListBiometricStaffMappingAuditResponse.parse(rows));
});

router.post("/admin/biometric/devices/:id/staff-import/preview", async (req, res): Promise<void> => {
  const id = parseId(req.params.id);
  const body = PreviewBiometricStaffImportBody.safeParse(req.body);
  if (!id || !body.success) {
    res.status(400).json({ error: body.success ? "Invalid device." : body.error.issues[0]?.message });
    return;
  }
  const [device] = await db.select({ id: devices.id, gymId: devices.gymId }).from(devices).where(eq(devices.id, id)).limit(1);
  if (!device) {
    res.status(404).json({ error: "Device not found." });
    return;
  }
  const { mappingHistory, staffById } = await loadImportContext(db, id, device.gymId, body.data.rows);
  const rows = validateImportRows(body.data.rows, mappingHistory, staffById, new Date(), false);
  const readyCount = rows.filter((row) => row.status === "ready").length;
  const response = PreviewBiometricStaffImportResponse.parse({
    rows: rows.map(({ current: _current, ...row }) => row),
    readyCount,
    errorCount: rows.length - readyCount,
    canImport: rows.length > 0 && readyCount === rows.length,
  });
  res.json(response);
});

router.post("/admin/biometric/devices/:id/staff-import/commit", async (req, res): Promise<void> => {
  const id = parseId(req.params.id);
  const body = CommitBiometricStaffImportBody.safeParse(req.body);
  if (!id || !body.success || !body.data.rows.every((row) =>
    Number.isSafeInteger(row.rowNumber)
    && Number.isSafeInteger(row.staffId)
    && (row.expectedMappingId === null || Number.isSafeInteger(row.expectedMappingId)))) {
    res.status(400).json({ error: body.success ? "Invalid import rows." : body.error.issues[0]?.message });
    return;
  }
  const adminId = req.session.adminId;
  if (!adminId) {
    res.status(401).json({ error: "Admin session is no longer valid." });
    return;
  }
  const result = await db.transaction(async (tx) => {
    const [device] = await tx.select().from(devices).where(eq(devices.id, id)).for("update");
    if (!device) return { kind: "not-found" as const };
    const [admin] = await tx.select({ name: adminsTable.name }).from(adminsTable).where(eq(adminsTable.id, adminId)).limit(1);
    if (!admin) return { kind: "invalid-admin" as const };
    const candidates: ImportCandidate[] = body.data.rows;
    const { mappingHistory, staffById } = await loadImportContext(tx, id, device.gymId, candidates);
    const validated = validateImportRows(candidates, mappingHistory, staffById, new Date(), true);
    if (validated.some((row) => row.status !== "ready")) {
      return {
        kind: "invalid-rows" as const,
        rows: validated.map(({ current: _current, ...row }) => row),
      };
    }

    const inserted: (typeof mappings.$inferSelect)[] = [];
    let changed = 0;
    for (const row of validated) {
      const targetStaff = staffById.get(row.staffId!);
      if (!targetStaff || !row.effectiveAt) throw new Error("Validated staff import row lost its target.");
      if (row.current) {
        changed++;
        await tx.update(mappings).set({
          validTo: row.effectiveAt,
          endedBy: adminId,
          endedAt: sql`clock_timestamp()`,
        }).where(eq(mappings.id, row.current.id));
      }
      const [mapping] = await tx.insert(mappings).values({
        deviceId: id,
        gymId: device.gymId,
        memberCode: row.deviceCode,
        identityType: "staff",
        userId: null,
        staffId: targetStaff.id,
        memberName: null,
        memberReference: null,
        staffName: targetStaff.name,
        validFrom: row.effectiveAt,
        validTo: null,
        createdBy: adminId,
        createdAt: sql`clock_timestamp()`,
      }).returning();
      inserted.push(mapping);
      await tx.insert(mappingAudit).values({
        deviceId: id,
        deviceCode: row.deviceCode,
        action: row.current ? "changed" : "created",
        actorAdminId: adminId,
        actorAdminName: admin.name,
        previousStaffId: row.current?.staffId ?? null,
        previousStaffName: row.current?.staffName ?? null,
        newStaffId: targetStaff.id,
        newStaffName: targetStaff.name,
        effectiveAt: row.effectiveAt,
        recordedAt: sql`clock_timestamp()`,
      });
    }
    return { kind: "committed" as const, inserted, changed };
  });
  if (result.kind === "not-found") {
    res.status(404).json({ error: "Device not found." });
    return;
  }
  if (result.kind === "invalid-admin") {
    res.status(401).json({ error: "Admin session is no longer valid." });
    return;
  }
  if (result.kind === "invalid-rows") {
    res.status(409).json({ error: "One or more rows changed or failed validation. Preview the file again.", rows: result.rows });
    return;
  }
  res.json(CommitBiometricStaffImportResponse.parse({
    created: result.inserted.length - result.changed,
    changed: result.changed,
    mappings: result.inserted.map((row) => ({
      id: row.id,
      deviceId: row.deviceId,
      gymId: row.gymId,
      deviceCode: row.memberCode,
      staffId: row.staffId!,
      staffName: row.staffName!,
      validFrom: row.validFrom,
      validTo: row.validTo,
      createdBy: row.createdBy,
      endedBy: row.endedBy,
      createdAt: row.createdAt,
    })),
  }));
});

router.get("/admin/biometric/staff-events", async (req, res): Promise<void> => {
  const raw = req.query;
  const unmappedRaw = raw.unmappedOnly;
  const unmappedOnly = unmappedRaw === undefined ? false
    : unmappedRaw === "true" ? true
      : unmappedRaw === "false" ? false : null;
  const from = typeof raw.from === "string" ? calendarDate.safeParse(raw.from) : null;
  const to = typeof raw.to === "string" ? calendarDate.safeParse(raw.to) : null;
  const generatedParams = ListBiometricStaffEventsQueryParams.safeParse({
    deviceId: raw.deviceId,
    unmappedOnly: unmappedOnly ?? false,
    page: raw.page,
  });
  if (!generatedParams.success || unmappedOnly === null
    || !Number.isSafeInteger(generatedParams.data.deviceId)
    || generatedParams.data.deviceId > maxId
    || !Number.isSafeInteger(generatedParams.data.page)
    || generatedParams.data.page > 100000
    || (raw.from !== undefined && (!from || !from.success))
    || (raw.to !== undefined && (!to || !to.success))
    || (from?.success && to?.success && from.data > to.data)) {
    res.status(400).json({ error: "Invalid staff attendance filters." });
    return;
  }
  const { deviceId, page } = generatedParams.data;
  const [device] = await db.select({ id: devices.id }).from(devices).where(eq(devices.id, deviceId)).limit(1);
  if (!device) {
    res.status(404).json({ error: "Device not found." });
    return;
  }
  const where = [
    eq(staffEvents.deviceId, deviceId),
    ...(unmappedOnly ? [isNull(staffEvents.staffId)] : [isNotNull(staffEvents.staffId)]),
    ...(from?.success ? [gte(staffEvents.occurredAt, new Date(`${from.data}T00:00:00.000+05:30`))] : []),
    ...(to?.success ? [lt(staffEvents.occurredAt, new Date(new Date(`${to.data}T00:00:00.000+05:30`).getTime() + 24 * 60 * 60 * 1000))] : []),
  ];
  const [rows, countRows] = await Promise.all([
    db.select().from(staffEvents).where(and(...where))
      .orderBy(desc(staffEvents.occurredAt), desc(staffEvents.id))
      .limit(pageSize + 1).offset((page - 1) * pageSize),
    db.select({ count: sql<number>`count(*)::int` }).from(staffEvents).where(and(
      eq(staffEvents.deviceId, deviceId),
      isNull(staffEvents.staffId),
    )),
  ]);
  const hasMore = rows.length > pageSize;
  const response = ListBiometricStaffEventsResponse.parse({
    events: rows.slice(0, pageSize).map((row) => ({
      id: row.id,
      deviceId: row.deviceId,
      gymId: row.gymId,
      deviceCode: row.deviceCode,
      occurredAt: row.occurredAt,
      receivedAt: row.receivedAt,
      direction: row.direction,
      punchCode: row.punchCode,
      verificationMethod: row.verificationMethod,
      mappingId: row.mappingId,
      staffId: row.staffId,
      staffName: row.staffName,
      isUnmapped: row.staffId === null,
    })),
    page,
    hasMore,
    totalUnmapped: Number(countRows[0]?.count ?? 0),
  });
  res.json(response);
});

export function createBiometricStaffRouter() {
  return router;
}
