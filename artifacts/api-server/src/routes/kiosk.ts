import { Router, type IRouter, type NextFunction, type Request, type Response } from "express";
import { z } from "zod/v4";
import { pool } from "@workspace/db";
import { requireAdmin } from "../lib/adminAuth";
import { requireUser } from "../lib/currentUser";
import { requirePartner, requirePartnerPerm } from "../lib/partnerAuth";
import { hasStaffPermission, loadStaffOrUnauthorized } from "../lib/staffAuth";
import {
  KIOSK_PAIRING_TTL_MS, KioskError, newDeviceToken, newPairingCode, parseDeviceCredential,
  sha256Hex, validateOfflineTime, verifyOfflineSignature,
} from "../lib/kiosk";
import {
  ensureKioskTables, kioskDashboard, loadDevice, personalQr, processKioskScan, type KioskDevice,
} from "../lib/kioskStore";
import { FACE_CONSENT_TEXT, FACE_CONSENT_VERSION, issueFaceChallenge } from "../lib/faceMatch";
import { crmPhotoImportStatus, startCrmPhotoImport } from "../lib/faceCrmImport";
import {
  assertEnrolTarget, challengeSecret, ensureFaceTables, enrolFace, identifyFace, recordConsent, recordFaceFailure, revokeFace,
  searchFacePeople, type FaceActor,
} from "../lib/faceStore";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { kioskDevice?: KioskDevice }
  }
}

const router: IRouter = Router();

function fail(req: Request, res: Response, error: unknown) {
  if (error instanceof z.ZodError) {
    res.status(400).json({ error: error.issues[0]?.message ?? "Invalid request.", code: "invalid" });
    return;
  }
  if (error instanceof KioskError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  req.log.error({ err: error }, "kiosk request failed");
  res.status(500).json({ error: "Kiosk service is temporarily unavailable." });
}

const positiveId = z.coerce.number().int().positive().max(2147483647);

// ── Kiosk device endpoints ──────────────────────────────────────────────────
const pairAttempts = new Map<string, { count: number; resetAt: number }>();
function pairRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = pairAttempts.get(ip);
  if (!entry || entry.resetAt < now) {
    pairAttempts.set(ip, { count: 1, resetAt: now + 15 * 60_000 });
    return false;
  }
  entry.count += 1;
  return entry.count > 10;
}

router.post("/kiosk/pair", async (req, res) => {
  try {
    if (pairRateLimited(req.ip ?? "unknown")) throw new KioskError(429, "Too many pairing attempts. Try again in 15 minutes.", "rate_limited");
    const body = z.object({ code: z.string().trim().min(6).max(16) }).safeParse(req.body);
    if (!body.success) throw new KioskError(400, "Enter the pairing code shown in the admin panel.", "invalid_code");
    await ensureKioskTables();
    const code = body.data.code.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const claimed = await client.query<{ device_id: number }>(
        `UPDATE kiosk_pairing_codes SET used_at = now()
          WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING device_id`, [sha256Hex(code)]);
      const deviceId = claimed.rows[0]?.device_id;
      if (!deviceId) throw new KioskError(400, "This pairing code is invalid, expired or already used.", "invalid_code");
      const token = newDeviceToken();
      const updated = await client.query(
        `UPDATE kiosk_devices SET token_hash = $2, paired_at = now(), last_seen_at = now()
          WHERE id = $1 AND revoked_at IS NULL RETURNING id`, [deviceId, sha256Hex(token)]);
      if (!updated.rowCount) throw new KioskError(400, "This kiosk was revoked. Ask an admin for a new device.", "revoked");
      await client.query("COMMIT");
      const device = await loadDevice(deviceId);
      res.json({
        deviceId, credential: `${deviceId}.${token}`, signingKey: sha256Hex(token),
        name: device?.name, gymId: device?.gymId, gymName: device?.gymName,
      });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  } catch (error) { fail(req, res, error); }
});

async function requireDevice(req: Request, res: Response, next: NextFunction) {
  try {
    const credential = parseDeviceCredential(req.get("x-kiosk-device"));
    if (!credential) throw new KioskError(401, "This kiosk is not paired.", "unpaired");
    const device = await loadDevice(credential.deviceId);
    if (!device || !device.tokenHash || sha256Hex(credential.token) !== device.tokenHash) {
      throw new KioskError(401, device?.revokedAt ? "This kiosk was revoked by an admin." : "This kiosk is not paired.",
        device?.revokedAt ? "revoked" : "unpaired");
    }
    if (device.revokedAt) throw new KioskError(401, "This kiosk was revoked by an admin.", "revoked");
    req.kioskDevice = device;
    next();
  } catch (error) { fail(req, res, error); }
}

router.get("/kiosk/device", requireDevice, async (req, res) => {
  try {
    const d = req.kioskDevice!;
    await ensureFaceTables();
    // Face recognition only runs when someone is enrolled at this branch.
    const enrolled = await pool.query(`SELECT 1 FROM kiosk_face_templates WHERE gym_id = $1 LIMIT 1`, [d.gymId]);
    res.setHeader("Cache-Control", "no-store");
    res.json({ deviceId: d.id, name: d.name, gymId: d.gymId, gymName: d.gymName, faceEnabled: (enrolled.rowCount ?? 0) > 0, serverTime: new Date().toISOString() });
  } catch (error) { fail(req, res, error); }
});

router.post("/kiosk/heartbeat", requireDevice, async (req, res) => {
  try {
    const body = z.object({
      cameraStatus: z.enum(["ok", "starting", "error", "denied", "unavailable"]),
      queueBacklog: z.number().int().min(0).max(100000),
      appVersion: z.string().max(40).optional(),
    }).safeParse(req.body);
    if (!body.success) throw new KioskError(400, "Invalid heartbeat.", "invalid");
    await pool.query(
      `UPDATE kiosk_devices SET last_seen_at = now(), camera_status = $2, queue_backlog = $3, app_version = $4 WHERE id = $1`,
      [req.kioskDevice!.id, body.data.cameraStatus, body.data.queueBacklog, body.data.appVersion ?? null]);
    res.json({ ok: true, serverTime: new Date().toISOString() });
  } catch (error) { fail(req, res, error); }
});

const scanBody = z.object({
  token: z.string().trim().min(1).max(200),
  mode: z.enum(["member", "staff"]),
  localId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
});

router.post("/kiosk/scan", requireDevice, async (req, res) => {
  try {
    const body = scanBody.safeParse(req.body);
    if (!body.success) throw new KioskError(400, "Invalid scan.", "invalid");
    // Live scans always use the server clock.
    const result = await processKioskScan({
      device: req.kioskDevice!, token: body.data.token, mode: body.data.mode,
      localId: body.data.localId ?? null, at: new Date(), offline: false,
    });
    res.json(result);
  } catch (error) { fail(req, res, error); }
});

const syncItem = scanBody.extend({
  localId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  scannedAt: z.string().max(40),
  signature: z.string().regex(/^[a-f0-9]{64}$/),
});

router.post("/kiosk/sync", requireDevice, async (req, res) => {
  try {
    const body = z.object({ items: z.array(syncItem).min(1).max(200) }).safeParse(req.body);
    if (!body.success) throw new KioskError(400, "Invalid offline queue.", "invalid");
    const device = req.kioskDevice!;
    const now = new Date();
    const items = [...body.data.items].sort((a, b) => a.scannedAt.localeCompare(b.scannedAt));
    const results = [];
    for (const item of items) {
      if (!verifyOfflineSignature({ ...item, deviceId: device.id }, device.tokenHash!)) {
        // Unsigned or tampered entries are dropped and never attributed.
        results.push({ localId: item.localId, result: "rejected", reasonCode: "bad_signature", message: "Offline scan signature is invalid." });
        continue;
      }
      const at = new Date(item.scannedAt);
      const timeError = validateOfflineTime(at, now, device.pairedAt ?? now);
      const result = timeError
        ? { result: "rejected", reasonCode: "bad_time", message: timeError }
        : await processKioskScan({ device, token: item.token, mode: item.mode, localId: item.localId, at, offline: true });
      results.push({ localId: item.localId, ...result });
    }
    res.json({ results });
  } catch (error) { fail(req, res, error); }
});

// ── Face recognition (kiosk device) ─────────────────────────────────────────
// Detection, liveness and embeddings run in the kiosk browser; only numeric
// embeddings and liveness measurements reach the server. Face is live-only.
const deviceHits = new Map<string, number[]>();
function deviceRateLimited(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (deviceHits.get(key) ?? []).filter((t) => now - t < windowMs);
  const limited = recent.length >= limit;
  if (!limited) recent.push(now);
  deviceHits.set(key, recent);
  return limited;
}

router.post("/kiosk/face/challenge", requireDevice, (req, res) => {
  try {
    if (deviceRateLimited(`challenge:${req.kioskDevice!.id}`, 40, 60_000)) throw new KioskError(429, "Too many attempts. Please wait a moment.", "rate_limited");
    const c = issueFaceChallenge(req.kioskDevice!.id, new Date(), challengeSecret());
    res.setHeader("Cache-Control", "no-store");
    res.json({ token: c.token, steps: c.steps, expiresAt: c.expiresAt });
  } catch (error) { fail(req, res, error); }
});

const descriptor = z.array(z.number()).length(128);
const livenessSchema = z.object({
  completed: z.array(z.enum(["blink", "turn"])).max(4),
  earBaseline: z.number().finite(), earMin: z.number().finite(), yawMin: z.number().finite(), yawMax: z.number().finite(),
  frames: z.number().int().min(0).max(10_000), durationMs: z.number().min(0).max(600_000),
  glare: z.number().min(0).max(1), deformation: z.number().min(0).max(100),
});

router.post("/kiosk/face/identify", requireDevice, async (req, res) => {
  try {
    if (deviceRateLimited(`identify:${req.kioskDevice!.id}`, 30, 60_000)) throw new KioskError(429, "Too many attempts. Please wait a moment.", "rate_limited");
    const body = z.object({ challenge: z.string().max(200), probes: z.array(descriptor).min(2).max(6), liveness: livenessSchema }).safeParse(req.body);
    if (!body.success) throw new KioskError(400, "Invalid face data.", "invalid_face_data");
    res.json(await identifyFace(req.kioskDevice!, body.data));
  } catch (error) { fail(req, res, error); }
});

router.post("/kiosk/face/event", requireDevice, async (req, res) => {
  try {
    const body = z.object({ code: z.enum(["face_multiple", "face_liveness_failed"]) }).safeParse(req.body);
    if (!body.success) throw new KioskError(400, "Invalid event.", "invalid");
    // At most one client-reported face failure per kiosk every 20 seconds (multiple faces, challenge timed out).
    if (!deviceRateLimited(`event:${req.kioskDevice!.id}`, 1, 20_000)) await recordFaceFailure(req.kioskDevice!, body.data.code);
    res.json({ ok: true });
  } catch (error) { fail(req, res, error); }
});

// ── Face enrolment (admin and authorised branch staff) ──────────────────────
type FaceScope = { actor: FaceActor; gymIds: number[] | null; staffScope: boolean };
const subjectType = z.enum(["member", "staff"]);
/** Includes CRM members (photo-based default enrolment) for search and turn-off. */
const anySubjectType = z.enum(["member", "staff", "crm"]);
const quality = z.object({
  brightness: z.number().finite(), sharpness: z.number().finite(), faceRatio: z.number().finite(),
  centerOffset: z.number().finite(), yaw: z.number().finite(),
});

async function adminFaceScope(req: Request): Promise<FaceScope> {
  return { actor: { kind: "admin", id: req.session.adminId ?? null }, gymIds: null, staffScope: false };
}
async function staffFaceScope(req: Request, res: Response): Promise<FaceScope | null> {
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return null;
  if (!hasStaffPermission(staff.permissions, "kiosk.face_enrol")) throw new KioskError(403, "Face enrolment is not enabled for this account.", "forbidden");
  if (!staff.gymId) throw new KioskError(403, "Your account is not assigned to a branch.", "no_branch");
  return { actor: { kind: "staff", id: staff.id }, gymIds: [staff.gymId], staffScope: true };
}

function faceRoutes(prefix: string, guard: ((req: Request, res: Response, next: NextFunction) => void) | null,
  scopeOf: (req: Request, res: Response) => Promise<FaceScope | null>) {
  const mw = guard ? [guard] : [];
  const inScope = (scope: FaceScope, gymId: number) => {
    if (scope.gymIds && !scope.gymIds.includes(gymId)) throw new KioskError(403, "You can only enrol people at your branch.", "out_of_scope");
  };

  router.get(`${prefix}/consent-text`, ...mw, async (req, res) => {
    try {
      const scope = await scopeOf(req, res);
      if (!scope) return;
      res.json({ version: FACE_CONSENT_VERSION, text: FACE_CONSENT_TEXT, gymIds: scope.gymIds, memberLookup: scope.staffScope ? "mobile" : "search" });
    } catch (error) { fail(req, res, error); }
  });

  router.get(`${prefix}/people`, ...mw, async (req, res) => {
    try {
      const scope = await scopeOf(req, res);
      if (!scope) return;
      const type = anySubjectType.parse(req.query.type);
      res.setHeader("Cache-Control", "no-store");
      res.json({ people: await searchFacePeople({ type, q: String(req.query.q ?? ""), gymIds: scope.gymIds, exactMobileOnly: scope.staffScope }) });
    } catch (error) { fail(req, res, error); }
  });

  router.post(`${prefix}/consent`, ...mw, async (req, res) => {
    try {
      const scope = await scopeOf(req, res);
      if (!scope) return;
      const body = z.object({ subjectType, subjectId: positiveId, gymId: positiveId, decision: z.enum(["granted", "declined"]) }).parse(req.body);
      inScope(scope, body.gymId);
      await assertEnrolTarget(body.subjectType, body.subjectId, body.gymId);
      res.json(await recordConsent({ ...body, actor: scope.actor, gymScope: scope.gymIds }));
    } catch (error) { fail(req, res, error); }
  });

  router.post(`${prefix}/enrol`, ...mw, async (req, res) => {
    try {
      const scope = await scopeOf(req, res);
      if (!scope) return;
      const body = z.object({
        subjectType, subjectId: positiveId, gymId: positiveId,
        samples: z.array(z.object({ descriptor, quality })).min(1).max(8),
      }).parse(req.body);
      inScope(scope, body.gymId);
      await assertEnrolTarget(body.subjectType, body.subjectId, body.gymId);
      res.status(201).json(await enrolFace({ ...body, actor: scope.actor, gymScope: scope.gymIds }));
    } catch (error) { fail(req, res, error); }
  });

  router.post(`${prefix}/:type/:id/revoke`, ...mw, async (req, res) => {
    try {
      const scope = await scopeOf(req, res);
      if (!scope) return;
      res.json(await revokeFace(anySubjectType.parse(req.params.type), positiveId.parse(req.params.id), scope.actor, scope.gymIds));
    } catch (error) { fail(req, res, error); }
  });
}
// ── Default face check-in from CRM profile photos ───────────────────────────
router.get("/admin/kiosk/face/crm-import", requireAdmin, async (req, res) => {
  try {
    const gymId = req.query.gymId ? positiveId.parse(Number(req.query.gymId)) : null;
    res.setHeader("Cache-Control", "no-store");
    res.json(await crmPhotoImportStatus(gymId ? [gymId] : null));
  } catch (error) { fail(req, res, error); }
});
router.post("/admin/kiosk/face/crm-import", requireAdmin, async (req, res) => {
  try {
    const body = z.object({ gymId: positiveId.nullable().optional() }).parse(req.body ?? {});
    res.status(202).json({ run: await startCrmPhotoImport(body.gymId ?? null) });
  } catch (error) { fail(req, res, error); }
});

faceRoutes("/admin/kiosk/face", requireAdmin, async (req) => adminFaceScope(req));
faceRoutes("/staff/kiosk/face", null, staffFaceScope);

// ── Personal QR codes ───────────────────────────────────────────────────────
router.get("/attendance/kiosk-qr", requireUser, async (req, res) => {
  try {
    res.setHeader("Cache-Control", "private, no-store");
    res.json(await personalQr("member", req.userId!));
  } catch (error) { fail(req, res, error); }
});
router.post("/attendance/kiosk-qr/rotate", requireUser, async (req, res) => {
  try { res.json(await personalQr("member", req.userId!, true)); } catch (error) { fail(req, res, error); }
});
router.get("/staff/attendance-qr", async (req, res) => {
  try {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ ...(await personalQr("staff", staff.id)), gymName: staff.gymName });
  } catch (error) { fail(req, res, error); }
});
router.post("/staff/attendance-qr/rotate", async (req, res) => {
  try {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    res.json({ ...(await personalQr("staff", staff.id, true)), gymName: staff.gymName });
  } catch (error) { fail(req, res, error); }
});

// ── Dashboards ──────────────────────────────────────────────────────────────
function selectedGym(req: Request): number | null {
  if (req.query.gymId === undefined || req.query.gymId === "") return null;
  const parsed = positiveId.safeParse(req.query.gymId);
  if (!parsed.success) throw new KioskError(400, "Invalid branch.", "invalid");
  return parsed.data;
}

router.get("/admin/kiosk/dashboard", requireAdmin, async (req, res) => {
  try { res.json(await kioskDashboard(null, selectedGym(req))); } catch (error) { fail(req, res, error); }
});

router.get("/partner/kiosk/dashboard", requirePartner, requirePartnerPerm("checkins"), async (req, res) => {
  try {
    const owned = await pool.query<{ id: number }>(`SELECT id FROM gyms WHERE owner_partner_id = $1`, [req.session.partnerId]);
    res.json(await kioskDashboard(owned.rows.map((r) => r.id), selectedGym(req)));
  } catch (error) { fail(req, res, error); }
});

router.get("/staff/kiosk/dashboard", async (req, res) => {
  try {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (!hasStaffPermission(staff.permissions, "kiosk.dashboard")) throw new KioskError(403, "Kiosk attendance is not enabled for this account.", "forbidden");
    if (!staff.gymId) throw new KioskError(403, "Your account is not assigned to a branch.", "no_branch");
    res.json(await kioskDashboard([staff.gymId], selectedGym(req)));
  } catch (error) { fail(req, res, error); }
});

// ── Admin device management ─────────────────────────────────────────────────
router.get("/admin/kiosk/devices", requireAdmin, async (req, res) => {
  try {
    await ensureKioskTables();
    const { rows } = await pool.query(
      `SELECT d.id, d.gym_id AS "gymId", g.name AS "gymName", d.name, d.paired_at AS "pairedAt",
              d.revoked_at AS "revokedAt", d.revoked_reason AS "revokedReason", d.last_seen_at AS "lastSeenAt",
              d.camera_status AS "cameraStatus", d.queue_backlog AS "queueBacklog", d.app_version AS "appVersion",
              d.created_at AS "createdAt",
              (SELECT max(expires_at) FROM kiosk_pairing_codes p WHERE p.device_id = d.id AND p.used_at IS NULL AND p.expires_at > now()) AS "pairingExpiresAt"
         FROM kiosk_devices d JOIN gyms g ON g.id = d.gym_id ORDER BY d.revoked_at NULLS FIRST, g.name, d.name`);
    res.json(rows);
  } catch (error) { fail(req, res, error); }
});

async function issuePairingCode(deviceId: number) {
  const code = newPairingCode();
  await pool.query(`UPDATE kiosk_pairing_codes SET used_at = now() WHERE device_id = $1 AND used_at IS NULL`, [deviceId]);
  const expiresAt = new Date(Date.now() + KIOSK_PAIRING_TTL_MS);
  await pool.query(`INSERT INTO kiosk_pairing_codes (device_id, code_hash, expires_at) VALUES ($1, $2, $3)`,
    [deviceId, sha256Hex(code), expiresAt]);
  return { code, expiresAt: expiresAt.toISOString() };
}

router.post("/admin/kiosk/devices", requireAdmin, async (req, res) => {
  try {
    const body = z.object({ gymId: positiveId, name: z.string().trim().min(2).max(80) }).safeParse(req.body);
    if (!body.success) throw new KioskError(400, "Choose a branch and give the kiosk a name.", "invalid");
    await ensureKioskTables();
    const gym = await pool.query(`SELECT id FROM gyms WHERE id = $1`, [body.data.gymId]);
    if (!gym.rowCount) throw new KioskError(404, "Branch not found.", "not_found");
    const inserted = await pool.query<{ id: number }>(
      `INSERT INTO kiosk_devices (gym_id, name, created_by_admin_id) VALUES ($1, $2, $3) RETURNING id`,
      [body.data.gymId, body.data.name, req.session.adminId ?? null]);
    const deviceId = inserted.rows[0]!.id;
    res.status(201).json({ deviceId, ...(await issuePairingCode(deviceId)) });
  } catch (error) { fail(req, res, error); }
});

router.post("/admin/kiosk/devices/:id/pairing-code", requireAdmin, async (req, res) => {
  try {
    const id = positiveId.parse(req.params.id);
    const device = await loadDevice(id);
    if (!device) throw new KioskError(404, "Kiosk not found.", "not_found");
    if (device.revokedAt) throw new KioskError(409, "Revoked kiosks cannot be re-paired. Add a new kiosk.", "revoked");
    // Re-pairing replaces the credential: the old tablet stops working.
    await pool.query(`UPDATE kiosk_devices SET token_hash = NULL WHERE id = $1`, [id]);
    res.json({ deviceId: id, ...(await issuePairingCode(id)) });
  } catch (error) { fail(req, res, error); }
});

router.post("/admin/kiosk/devices/:id/revoke", requireAdmin, async (req, res) => {
  try {
    const id = positiveId.parse(req.params.id);
    const reason = z.object({ reason: z.string().trim().max(200).optional() }).parse(req.body ?? {}).reason ?? null;
    await ensureKioskTables();
    const updated = await pool.query(
      `UPDATE kiosk_devices SET revoked_at = now(), revoked_reason = $2, token_hash = NULL WHERE id = $1 AND revoked_at IS NULL`,
      [id, reason]);
    if (!updated.rowCount) throw new KioskError(404, "Kiosk not found or already revoked.", "not_found");
    await pool.query(`UPDATE kiosk_pairing_codes SET used_at = now() WHERE device_id = $1 AND used_at IS NULL`, [id]);
    res.json({ ok: true });
  } catch (error) { fail(req, res, error); }
});

router.put("/admin/kiosk/settings/:gymId", requireAdmin, async (req, res) => {
  try {
    const gymId = positiveId.parse(req.params.gymId);
    const body = z.object({
      shiftStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      graceMinutes: z.number().int().min(0).max(240),
    }).safeParse(req.body);
    if (!body.success) throw new KioskError(400, "Use HH:MM for shift start and 0-240 grace minutes.", "invalid");
    await ensureKioskTables();
    await pool.query(
      `INSERT INTO kiosk_branch_settings (gym_id, shift_start, grace_minutes) VALUES ($1, $2, $3)
       ON CONFLICT (gym_id) DO UPDATE SET shift_start = EXCLUDED.shift_start, grace_minutes = EXCLUDED.grace_minutes, updated_at = now()`,
      [gymId, body.data.shiftStart, body.data.graceMinutes]);
    res.json({ gymId, ...body.data });
  } catch (error) { fail(req, res, error); }
});

router.post("/admin/kiosk/qr/:type/:id/rotate", requireAdmin, async (req, res) => {
  try {
    const type = z.enum(["member", "staff"]).parse(req.params.type);
    const id = positiveId.parse(req.params.id);
    const exists = await pool.query(type === "staff" ? `SELECT 1 FROM staff WHERE id = $1` : `SELECT 1 FROM users WHERE id = $1`, [id]);
    if (!exists.rowCount) throw new KioskError(404, "Person not found.", "not_found");
    const qr = await personalQr(type, id, true);
    // The admin never needs the new code itself; the holder sees it in their app.
    res.json({ ok: true, version: qr.version, issuedAt: qr.issuedAt });
  } catch (error) { fail(req, res, error); }
});

export default router;
