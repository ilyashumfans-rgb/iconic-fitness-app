import { clerkClient } from "@clerk/express";
import type { PoolClient } from "pg";
import { pool } from "@workspace/db";
import QRCode from "qrcode";
import { ATTENDANCE_METHOD, AttendanceError } from "./attendance";
import { authorizeAttendanceMembership } from "./attendanceMembership";
import { fetchMemberSyncProfile } from "./memberSyncProfile";
import { normalizeMobile } from "./yoactiv";
import {
  DEFAULT_SHIFT_RULE, KioskError, decideKioskScan, deviceHealth, isLateArrival, istDay,
  newQrNonce, personalQrToken, verifyPersonalQrToken,
  type KioskSubjectType, type OpenSession, type ShiftRule,
} from "./kiosk";

let ensured: Promise<void> | null = null;

/** Additive tables only (never `db push`). */
export function ensureKioskTables(): Promise<void> {
  ensured ??= (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS kiosk_devices (
        id serial PRIMARY KEY,
        gym_id integer NOT NULL,
        name text NOT NULL,
        token_hash text,
        paired_at timestamptz,
        revoked_at timestamptz,
        revoked_reason text,
        last_seen_at timestamptz,
        camera_status text,
        queue_backlog integer NOT NULL DEFAULT 0,
        app_version text,
        created_by_admin_id integer,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS kiosk_devices_gym ON kiosk_devices (gym_id);
      CREATE TABLE IF NOT EXISTS kiosk_pairing_codes (
        id serial PRIMARY KEY,
        device_id integer NOT NULL,
        code_hash text NOT NULL,
        expires_at timestamptz NOT NULL,
        used_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS kiosk_pairing_codes_hash ON kiosk_pairing_codes (code_hash);
      CREATE TABLE IF NOT EXISTS attendance_qr_tokens (
        id serial PRIMARY KEY,
        subject_type text NOT NULL CHECK (subject_type IN ('member', 'staff')),
        subject_id integer NOT NULL,
        nonce text NOT NULL,
        version integer NOT NULL DEFAULT 1,
        created_at timestamptz NOT NULL DEFAULT now(),
        revoked_at timestamptz
      );
      CREATE UNIQUE INDEX IF NOT EXISTS attendance_qr_tokens_nonce ON attendance_qr_tokens (nonce);
      CREATE UNIQUE INDEX IF NOT EXISTS attendance_qr_tokens_active
        ON attendance_qr_tokens (subject_type, subject_id) WHERE revoked_at IS NULL;
      CREATE TABLE IF NOT EXISTS kiosk_staff_attendance (
        id serial PRIMARY KEY,
        staff_id integer NOT NULL,
        gym_id integer NOT NULL,
        staff_category text,
        checked_in_at timestamptz NOT NULL,
        checked_out_at timestamptz,
        device_in_id integer NOT NULL,
        device_out_id integer
      );
      CREATE UNIQUE INDEX IF NOT EXISTS kiosk_staff_attendance_open
        ON kiosk_staff_attendance (staff_id) WHERE checked_out_at IS NULL;
      CREATE INDEX IF NOT EXISTS kiosk_staff_attendance_gym_time ON kiosk_staff_attendance (gym_id, checked_in_at);
      CREATE TABLE IF NOT EXISTS kiosk_attendance_audit (
        id serial PRIMARY KEY,
        device_id integer NOT NULL,
        gym_id integer NOT NULL,
        local_id text,
        mode text NOT NULL,
        subject_type text,
        subject_id integer,
        result text NOT NULL CHECK (result IN ('accepted', 'rejected', 'duplicate')),
        action text,
        reason_code text,
        reason text,
        scanned_at timestamptz NOT NULL,
        received_at timestamptz NOT NULL DEFAULT now(),
        offline boolean NOT NULL DEFAULT false,
        attendance_ref integer
      );
      CREATE UNIQUE INDEX IF NOT EXISTS kiosk_attendance_audit_local
        ON kiosk_attendance_audit (device_id, local_id) WHERE local_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS kiosk_attendance_audit_gym_time ON kiosk_attendance_audit (gym_id, scanned_at);
      CREATE INDEX IF NOT EXISTS kiosk_attendance_audit_subject
        ON kiosk_attendance_audit (subject_type, subject_id, scanned_at) WHERE result = 'accepted';
      ALTER TABLE kiosk_attendance_audit ADD COLUMN IF NOT EXISTS method text NOT NULL DEFAULT 'qr';
      ALTER TABLE kiosk_attendance_audit ADD COLUMN IF NOT EXISTS match_distance real;
      CREATE INDEX IF NOT EXISTS kiosk_attendance_audit_method_time ON kiosk_attendance_audit (gym_id, method, scanned_at);
      CREATE TABLE IF NOT EXISTS kiosk_branch_settings (
        gym_id integer PRIMARY KEY,
        shift_start text NOT NULL,
        grace_minutes integer NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      -- Visits by CRM members (no app account) identified from their CRM profile photo.
      CREATE TABLE IF NOT EXISTS kiosk_crm_attendance (
        id serial PRIMARY KEY,
        directory_id bigint NOT NULL,
        gym_id integer NOT NULL,
        member_name text NOT NULL,
        checked_in_at timestamptz NOT NULL,
        checked_out_at timestamptz,
        device_in_id integer,
        device_out_id integer
      );
      CREATE INDEX IF NOT EXISTS kiosk_crm_attendance_member ON kiosk_crm_attendance (directory_id, checked_in_at DESC);
      CREATE INDEX IF NOT EXISTS kiosk_crm_attendance_gym_time ON kiosk_crm_attendance (gym_id, checked_in_at);
    `);
  })().catch((error) => { ensured = null; throw error; });
  return ensured;
}

// ── Personal QR codes ───────────────────────────────────────────────────────
const secret = () => process.env.SESSION_SECRET ?? "";

export async function personalQr(subjectType: KioskSubjectType, subjectId: number, rotate = false) {
  await ensureKioskTables();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`kiosk-qr:${subjectType}:${subjectId}`]);
    const current = await client.query<{ nonce: string; version: number; created_at: Date }>(
      `SELECT nonce, version, created_at FROM attendance_qr_tokens
        WHERE subject_type = $1 AND subject_id = $2 AND revoked_at IS NULL`, [subjectType, subjectId]);
    let row = current.rows[0];
    if (!row || rotate) {
      if (row) {
        await client.query(`UPDATE attendance_qr_tokens SET revoked_at = now()
          WHERE subject_type = $1 AND subject_id = $2 AND revoked_at IS NULL`, [subjectType, subjectId]);
      }
      const inserted = await client.query<{ nonce: string; version: number; created_at: Date }>(
        `INSERT INTO attendance_qr_tokens (subject_type, subject_id, nonce, version)
         VALUES ($1, $2, $3, $4) RETURNING nonce, version, created_at`,
        [subjectType, subjectId, newQrNonce(), (row?.version ?? 0) + 1]);
      row = inserted.rows[0]!;
    }
    await client.query("COMMIT");
    const token = personalQrToken(row.nonce, secret());
    const svg = await QRCode.toString(token, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
    return { token, svg, version: row.version, issuedAt: row.created_at.toISOString() };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function resolveQr(client: PoolClient, token: string) {
  const nonce = verifyPersonalQrToken(token, secret());
  const { rows } = await client.query<{ subject_type: KioskSubjectType; subject_id: number; revoked_at: Date | null }>(
    `SELECT subject_type, subject_id, revoked_at FROM attendance_qr_tokens WHERE nonce = $1`, [nonce]);
  const row = rows[0];
  if (!row) throw new KioskError(400, "This QR code is not recognised.", "unknown_qr");
  if (row.revoked_at) {
    throw new KioskError(403, "This QR code was replaced. Open the app to show your latest code.", "rotated_qr");
  }
  return { subjectType: row.subject_type, subjectId: row.subject_id };
}

// ── Devices ─────────────────────────────────────────────────────────────────
export type KioskDevice = {
  id: number; gymId: number; gymName: string; name: string; tokenHash: string | null;
  pairedAt: Date | null; revokedAt: Date | null;
};

export async function loadDevice(deviceId: number): Promise<KioskDevice | null> {
  await ensureKioskTables();
  const { rows } = await pool.query<KioskDevice>(
    `SELECT d.id, d.gym_id AS "gymId", g.name AS "gymName", d.name, d.token_hash AS "tokenHash",
            d.paired_at AS "pairedAt", d.revoked_at AS "revokedAt"
       FROM kiosk_devices d JOIN gyms g ON g.id = d.gym_id WHERE d.id = $1`, [deviceId]);
  return rows[0] ?? null;
}

// ── Eligibility ─────────────────────────────────────────────────────────────
export type Eligibility = {
  member: (input: { userId: number; gymId: number; at: Date }) => Promise<void>;
};

/**
 * Members: the same CRM-backed entitlement used by self-scan attendance, plus
 * the plan must be at this branch (local network plans are accepted). The
 * kiosk has no member session, so the trusted sync receipt is read from the
 * member's own Clerk account.
 */
export const defaultEligibility: Eligibility = {
  member: async ({ userId, gymId, at }) => {
    const { rows } = await pool.query<{ clerk_user_id: string | null; mobile: string | null; branch: number | null; verified: boolean }>(
      `SELECT u.clerk_user_id, u.mobile, g.yoactiv_branch_id AS branch, g.is_verified AS verified
         FROM users u, gyms g WHERE u.id = $1 AND g.id = $2`, [userId, gymId]);
    const row = rows[0];
    if (!row) throw new KioskError(403, "Member account not found.", "unknown_member");
    if (!row.verified) throw new KioskError(403, "This branch is not verified for attendance.", "branch_unverified");
    try {
      await authorizeAttendanceMembership({
        userId, branchId: row.branch, now: at, requireBranchId: row.branch,
        hasLocalPlan: async () => {
          const local = await pool.query(
            `SELECT 1 FROM user_memberships um JOIN memberships m ON m.id = um.plan_id
              WHERE um.user_id = $1 AND um.status = 'active' AND um.renews_on > $2 AND m.gyms_included > 0 LIMIT 1`,
            [userId, at]);
          return (local.rowCount ?? 0) > 0;
        },
        loadIdentity: async () => {
          if (!row.clerk_user_id) throw new AttendanceError(403, "Sync your membership in the app before checking in.");
          const account = await clerkClient.users.getUser(row.clerk_user_id);
          return { receipt: account.privateMetadata.iconicMobileSync, mobile: normalizeMobile(row.mobile) };
        },
        lookup: (mobile) => fetchMemberSyncProfile(mobile, { requireComplete: true }),
      });
    } catch (error) {
      if (error instanceof AttendanceError) {
        throw new KioskError(error.status, error.message, error.status === 503 ? "verification_unavailable" : "membership_inactive");
      }
      throw error;
    }
  },
};

// ── The central attendance service ──────────────────────────────────────────
export type ScanInput = {
  device: KioskDevice;
  token: string;
  mode: KioskSubjectType;
  localId: string | null;
  /** Server time for live scans; the verified original time for offline ones. */
  at: Date;
  offline: boolean;
  /** "face" when the person was identified by face recognition instead of a QR. */
  method?: "qr" | "face";
  /** Face scans arrive already identified; QR scans resolve the token. */
  subject?: { subjectType: KioskSubjectType; subjectId: number };
  matchDistance?: number | null;
};

export type ScanResult = {
  result: "accepted" | "rejected" | "duplicate";
  action: "check_in" | "check_out" | null;
  subjectType: KioskSubjectType | null;
  displayName: string | null;
  staffCategory?: string | null;
  reasonCode?: string;
  message: string;
  at: string;
};

function firstName(name: string | null | undefined): string | null {
  const first = (name ?? "").trim().split(/\s+/)[0];
  return first || null;
}

export async function processKioskScan(input: ScanInput, eligibility: Eligibility = defaultEligibility): Promise<ScanResult> {
  await ensureKioskTables();
  const { device, mode, at } = input;
  const client = await pool.connect();
  let subjectType: KioskSubjectType | null = null;
  let subjectId: number | null = null;
  try {
    await client.query("BEGIN");
    if (input.localId) {
      // Replays of the same queued scan return the stored outcome.
      const prior = await client.query(
        `SELECT result, action, subject_type, reason_code, reason, scanned_at FROM kiosk_attendance_audit
          WHERE device_id = $1 AND local_id = $2`, [device.id, input.localId]);
      if (prior.rows[0]) {
        await client.query("COMMIT");
        const p = prior.rows[0];
        return { result: p.result, action: p.action, subjectType: p.subject_type, displayName: null,
          reasonCode: p.reason_code ?? undefined, message: p.reason ?? "Already recorded.", at: new Date(p.scanned_at).toISOString() };
      }
    }
    const resolved = input.subject ?? await resolveQr(client, input.token);
    subjectType = resolved.subjectType;
    subjectId = resolved.subjectId;
    if (subjectType !== mode) {
      throw new KioskError(400, subjectType === "staff"
        ? "This is a staff QR. Choose Staff on the kiosk."
        : "This is a member QR. Choose Member on the kiosk.", "wrong_mode");
    }
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`kiosk-subject:${subjectType}:${subjectId}`]);
    const last = await client.query<{ scanned_at: Date }>(
      `SELECT scanned_at FROM kiosk_attendance_audit
        WHERE subject_type = $1 AND subject_id = $2 AND result = 'accepted'
        ORDER BY abs(extract(epoch FROM scanned_at - $3::timestamptz)) LIMIT 1`, [subjectType, subjectId, at]);
    const lastAcceptedAt = last.rows[0]?.scanned_at ?? null;

    let outcome: ScanResult;
    if (subjectType === "staff") {
      outcome = await staffScan(client, input, subjectId, lastAcceptedAt);
    } else {
      outcome = await memberScan(client, input, subjectId, lastAcceptedAt, eligibility);
    }
    await audit(client, input, subjectType, subjectId, outcome);
    await client.query("COMMIT");
    return outcome;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (!(error instanceof KioskError)) throw error;
    const rejected: ScanResult = {
      result: "rejected", action: null, subjectType, displayName: null,
      reasonCode: error.code, message: error.message, at: at.toISOString(),
    };
    await audit(pool, input, subjectType, subjectId, rejected);
    return rejected;
  } finally {
    client.release();
  }
}

async function audit(
  q: Pick<PoolClient, "query">, input: ScanInput, subjectType: KioskSubjectType | null,
  subjectId: number | null, outcome: ScanResult & { ref?: number },
) {
  await q.query(
    `INSERT INTO kiosk_attendance_audit
       (device_id, gym_id, local_id, mode, subject_type, subject_id, result, action, reason_code, reason, scanned_at, offline, attendance_ref, method, match_distance)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     ON CONFLICT (device_id, local_id) WHERE local_id IS NOT NULL DO NOTHING`,
    [input.device.id, input.device.gymId, input.localId, input.mode, subjectType, subjectId, outcome.result,
      outcome.action, outcome.reasonCode ?? null, outcome.message, input.at, input.offline, outcome.ref ?? null,
      input.method ?? "qr", input.matchDistance ?? null],
  );
}

/**
 * Face match on a CRM member identified from their CRM profile photo. Same
 * visit rules as app members; eligibility is an active plan at this branch in
 * the saved CRM membership terms.
 */
export async function processCrmFaceScan(input: Omit<ScanInput, "subject"> & { directoryId: number }): Promise<ScanResult> {
  await ensureKioskTables();
  const { device, at, directoryId } = input;
  const subjectType = "crm" as unknown as KioskSubjectType;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`kiosk-subject:crm:${directoryId}`]);
    const m = await client.query<{ name: string; memberships: unknown; status: string; branch_ok: boolean }>(
      `SELECT d.name, d.memberships, d.status, (g.yoactiv_branch_id = d.branch_id) AS branch_ok
         FROM branch_member_directory d JOIN gyms g ON g.id = $2 WHERE d.id = $1`, [directoryId, device.gymId]);
    const member = m.rows[0];
    if (!member) throw new KioskError(403, "Member record not found.", "unknown_member");
    if (!member.branch_ok) throw new KioskError(403, "This membership is for another branch.", "wrong_branch");
    const last = await client.query<{ scanned_at: Date }>(
      `SELECT scanned_at FROM kiosk_attendance_audit WHERE subject_type = 'crm' AND subject_id = $1 AND result = 'accepted'
        ORDER BY abs(extract(epoch FROM scanned_at - $2::timestamptz)) LIMIT 1`, [directoryId, at]);
    const visits = await client.query<{ id: number; gym_id: number; checked_in_at: Date; checked_out_at: Date | null }>(
      `SELECT id, gym_id, checked_in_at, checked_out_at FROM kiosk_crm_attendance WHERE directory_id = $1 ORDER BY checked_in_at DESC LIMIT 50`, [directoryId]);
    const open = visits.rows.find((r) => !r.checked_out_at) ?? null;
    const decision = decideKioskScan({
      gymId: device.gymId, at, lastAcceptedAt: last.rows[0]?.scanned_at ?? null,
      completedVisitToday: visits.rows.some((r) => r.gym_id === device.gymId && istDay(r.checked_in_at) === istDay(at)),
      open: open ? { id: open.id, gymId: open.gym_id, checkedInAt: open.checked_in_at } : null,
    });
    const base = { subjectType, displayName: firstName(member.name), at: at.toISOString() };
    let outcome: ScanResult & { ref?: number };
    if (decision.kind === "duplicate") outcome = { ...base, result: "duplicate", action: null, reasonCode: "duplicate", message: "Already recorded a moment ago." };
    else if (decision.kind === "reject") throw new KioskError(409, decision.message, decision.code);
    else if (decision.kind === "check_out") {
      await client.query(`UPDATE kiosk_crm_attendance SET checked_out_at = $2, device_out_id = $3 WHERE id = $1`, [decision.session.id, at, device.id]);
      outcome = { ...base, result: "accepted", action: "check_out", message: "Checked out. Great workout!", ref: decision.session.id };
    } else {
      if (!hasActiveCrmPlan(member.memberships, istDay(at), member.status)) throw new KioskError(403, "No active membership found for this branch. Please see the desk.", "membership_inactive");
      const inserted = await client.query<{ id: number }>(
        `INSERT INTO kiosk_crm_attendance (directory_id, gym_id, member_name, checked_in_at, device_in_id) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [directoryId, device.gymId, member.name, at, device.id]);
      outcome = { ...base, result: "accepted", action: "check_in", message: "Welcome! You are checked in.", ref: inserted.rows[0]!.id };
    }
    await audit(client, { ...input, mode: "member" }, subjectType, directoryId, outcome);
    await client.query("COMMIT");
    return outcome;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (!(error instanceof KioskError)) throw error;
    const rejected: ScanResult = { result: "rejected", action: null, subjectType, displayName: null, reasonCode: error.code, message: error.message, at: at.toISOString() };
    await audit(pool, { ...input, mode: "member" }, subjectType, directoryId, rejected);
    return rejected;
  } finally {
    client.release();
  }
}

/**
 * Active plan in the saved CRM terms covering the given IST day (YYYY-MM-DD).
 * When a record has no saved plan terms at all, the directory's own
 * Active/Inactive status decides (the same badge staff see in the CRM).
 */
export function hasActiveCrmPlan(memberships: unknown, day: string, directoryStatus = ""): boolean {
  if (!Array.isArray(memberships) || memberships.length === 0) return directoryStatus.trim().toLowerCase() === "active";
  return memberships.some((m) => {
    if (!m || typeof m !== "object") return false;
    const r = m as Record<string, unknown>;
    const status = String(r.status ?? "").toLowerCase();
    const start = typeof r.startDate === "string" ? r.startDate.slice(0, 10) : "";
    const end = typeof r.expiryDate === "string" ? r.expiryDate.slice(0, 10) : "";
    return status === "active" && /^\d{4}-\d{2}-\d{2}$/.test(end) && end >= day && (!start || start <= day);
  });
}

/** Logs a scan that failed before anyone was identified (e.g. face not recognised). */
export async function recordKioskRejection(input: ScanInput, reasonCode: string, message: string): Promise<ScanResult> {
  await ensureKioskTables();
  const rejected: ScanResult = { result: "rejected", action: null, subjectType: null, displayName: null, reasonCode, message, at: input.at.toISOString() };
  await audit(pool, input, null, null, rejected);
  return rejected;
}

async function staffScan(client: PoolClient, input: ScanInput, staffId: number, lastAcceptedAt: Date | null): Promise<ScanResult & { ref?: number }> {
  const { device, at } = input;
  const { rows } = await client.query<{ name: string; is_active: boolean; archived_at: Date | null; gym_id: number | null; staff_category: string | null }>(
    `SELECT name, is_active, archived_at, gym_id, staff_category FROM staff WHERE id = $1`, [staffId]);
  const staff = rows[0];
  if (!staff) throw new KioskError(403, "Staff account not found.", "unknown_staff");
  if (!staff.is_active || staff.archived_at) throw new KioskError(403, "This staff account is not active.", "staff_inactive");
  if (staff.gym_id !== device.gymId) throw new KioskError(403, "You are not assigned to this branch.", "wrong_branch");
  const openQ = await client.query<OpenSession>(
    `SELECT id, gym_id AS "gymId", checked_in_at AS "checkedInAt" FROM kiosk_staff_attendance
      WHERE staff_id = $1 AND checked_out_at IS NULL`, [staffId]);
  const decision = decideKioskScan({ gymId: device.gymId, at, open: openQ.rows[0] ?? null, lastAcceptedAt, completedVisitToday: false });
  const base = { subjectType: "staff" as const, displayName: firstName(staff.name), staffCategory: staff.staff_category, at: at.toISOString() };
  if (decision.kind === "duplicate") return { ...base, result: "duplicate", action: null, reasonCode: "duplicate", message: "Already recorded a moment ago." };
  if (decision.kind === "reject") throw new KioskError(409, decision.message, decision.code);
  if (decision.kind === "check_out") {
    await client.query(`UPDATE kiosk_staff_attendance SET checked_out_at = $2, device_out_id = $3 WHERE id = $1`,
      [decision.session.id, at, device.id]);
    return { ...base, result: "accepted", action: "check_out", message: "Checked out. See you tomorrow.", ref: decision.session.id };
  }
  const inserted = await client.query<{ id: number }>(
    `INSERT INTO kiosk_staff_attendance (staff_id, gym_id, staff_category, checked_in_at, device_in_id)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`, [staffId, device.gymId, staff.staff_category, at, device.id]);
  return { ...base, result: "accepted", action: "check_in", message: "Checked in. Have a great shift.", ref: inserted.rows[0]!.id };
}

async function memberScan(
  client: PoolClient, input: ScanInput, userId: number, lastAcceptedAt: Date | null, eligibility: Eligibility,
): Promise<ScanResult & { ref?: number }> {
  const { device, at } = input;
  // Serialize with self-scan attendance, which locks the same users row.
  const user = await client.query<{ name: string }>(`SELECT name FROM users WHERE id = $1 FOR UPDATE`, [userId]);
  if (!user.rows[0]) throw new KioskError(403, "Member account not found.", "unknown_member");
  const visits = await client.query<{ id: number; gym_id: number; checked_in_at: Date; checked_out_at: Date | null; method: string }>(
    `SELECT id, gym_id, checked_in_at, checked_out_at, method FROM checkins
      WHERE user_id = $1 ORDER BY checked_in_at DESC LIMIT 50`, [userId]);
  const open = visits.rows.find((r) => r.method === ATTENDANCE_METHOD && !r.checked_out_at) ?? null;
  const completedVisitToday = visits.rows.some((r) => r.gym_id === device.gymId && istDay(r.checked_in_at) === istDay(at));
  const decision = decideKioskScan({
    gymId: device.gymId, at, lastAcceptedAt, completedVisitToday,
    open: open ? { id: open.id, gymId: open.gym_id, checkedInAt: open.checked_in_at } : null,
  });
  const base = { subjectType: "member" as const, displayName: firstName(user.rows[0].name), at: at.toISOString() };
  if (decision.kind === "duplicate") return { ...base, result: "duplicate", action: null, reasonCode: "duplicate", message: "Already recorded a moment ago." };
  if (decision.kind === "reject") throw new KioskError(409, decision.message, decision.code);
  if (decision.kind === "check_out") {
    await client.query(`UPDATE checkins SET checked_out_at = $2 WHERE id = $1`, [decision.session.id, at]);
    return { ...base, result: "accepted", action: "check_out", message: "Checked out. Great workout!", ref: decision.session.id };
  }
  await eligibility.member({ userId, gymId: device.gymId, at });
  const gym = await client.query<{ payout_per_visit_inr: number; payout_tax_pct: number }>(
    `SELECT payout_per_visit_inr, payout_tax_pct FROM gyms WHERE id = $1`, [device.gymId]);
  const baseInr = gym.rows[0]?.payout_per_visit_inr ?? 0;
  const taxPct = gym.rows[0]?.payout_tax_pct ?? 0;
  const taxInr = Math.round(baseInr * taxPct / 100);
  const inserted = await client.query<{ id: number }>(
    `INSERT INTO checkins (user_id, gym_id, checked_in_at, method, base_inr, tax_pct, tax_inr, payout_inr)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [userId, device.gymId, at, ATTENDANCE_METHOD, baseInr, taxPct, taxInr, baseInr - taxInr]);
  return { ...base, result: "accepted", action: "check_in", message: "Welcome! You are checked in.", ref: inserted.rows[0]!.id };
}

// ── Dashboard ───────────────────────────────────────────────────────────────
export async function shiftRule(gymId: number): Promise<ShiftRule> {
  await ensureKioskTables();
  const { rows } = await pool.query<{ shift_start: string; grace_minutes: number }>(
    `SELECT shift_start, grace_minutes FROM kiosk_branch_settings WHERE gym_id = $1`, [gymId]);
  return rows[0] ? { shiftStart: rows[0].shift_start, graceMinutes: rows[0].grace_minutes } : DEFAULT_SHIFT_RULE;
}

/** `gymIds === null` means company-wide (Central Panel). */
export async function kioskDashboard(gymIds: number[] | null, selectedGymId: number | null, now = new Date()) {
  await ensureKioskTables();
  const branchesQ = await pool.query<{ id: number; name: string }>(
    gymIds === null
      ? `SELECT id, name FROM gyms ORDER BY name`
      : `SELECT id, name FROM gyms WHERE id = ANY($1::int[]) ORDER BY name`,
    gymIds === null ? [] : [gymIds]);
  const branches = branchesQ.rows;
  const allowed = branches.map((b) => b.id);
  if (selectedGymId !== null && !allowed.includes(selectedGymId)) {
    throw new KioskError(404, "Branch not found in your scope.", "out_of_scope");
  }
  const scope = selectedGymId !== null ? [selectedGymId] : allowed;
  const today = istDay(now);
  const dayStart = `(($2::date)::timestamp AT TIME ZONE 'Asia/Kolkata')`;
  const p = [scope, today];
  const [membersInside, staffPresent, memberToday, staffToday, missingMembers, missingStaff, rejections, recent, devices, qr, staffFirst, report, settings] = await Promise.all([
    pool.query(`SELECT * FROM (
                  SELECT c.id, c.gym_id AS "gymId", u.name, c.checked_in_at AS "checkedInAt"
                    FROM checkins c JOIN users u ON u.id = c.user_id
                   WHERE c.gym_id = ANY($1::int[]) AND c.method = '${ATTENDANCE_METHOD}' AND c.checked_out_at IS NULL
                     AND c.checked_in_at >= ${dayStart}
                  UNION ALL
                  SELECT -k.id, k.gym_id, k.member_name, k.checked_in_at FROM kiosk_crm_attendance k
                   WHERE k.gym_id = ANY($1::int[]) AND k.checked_out_at IS NULL AND k.checked_in_at >= ${dayStart}
                ) x ORDER BY "checkedInAt" DESC LIMIT 200`, p),
    pool.query(`SELECT a.id, a.gym_id AS "gymId", s.name, a.staff_category AS "staffCategory", a.checked_in_at AS "checkedInAt"
                  FROM kiosk_staff_attendance a JOIN staff s ON s.id = a.staff_id
                 WHERE a.gym_id = ANY($1::int[]) AND a.checked_out_at IS NULL AND a.checked_in_at >= ${dayStart}
                 ORDER BY a.checked_in_at DESC`, p),
    pool.query(`SELECT count(*)::int AS ins, count(checked_out_at)::int AS outs FROM (
                  SELECT checked_out_at FROM checkins
                   WHERE gym_id = ANY($1::int[]) AND method = '${ATTENDANCE_METHOD}' AND checked_in_at >= ${dayStart}
                  UNION ALL
                  SELECT checked_out_at FROM kiosk_crm_attendance WHERE gym_id = ANY($1::int[]) AND checked_in_at >= ${dayStart}
                ) x`, p),
    pool.query(`SELECT count(*)::int AS ins, count(checked_out_at)::int AS outs FROM kiosk_staff_attendance
                 WHERE gym_id = ANY($1::int[]) AND checked_in_at >= ${dayStart}`, p),
    pool.query(`SELECT * FROM (
                  SELECT c.id, c.gym_id AS "gymId", u.name, c.checked_in_at AS "checkedInAt", 'member' AS type
                    FROM checkins c JOIN users u ON u.id = c.user_id
                   WHERE c.gym_id = ANY($1::int[]) AND c.method = '${ATTENDANCE_METHOD}' AND c.checked_out_at IS NULL
                     AND c.checked_in_at < ${dayStart} AND c.checked_in_at >= ${dayStart} - interval '30 days'
                  UNION ALL
                  SELECT -k.id, k.gym_id, k.member_name, k.checked_in_at, 'member' FROM kiosk_crm_attendance k
                   WHERE k.gym_id = ANY($1::int[]) AND k.checked_out_at IS NULL
                     AND k.checked_in_at < ${dayStart} AND k.checked_in_at >= ${dayStart} - interval '30 days'
                ) x ORDER BY "checkedInAt" DESC LIMIT 100`, p),
    pool.query(`SELECT a.id, a.gym_id AS "gymId", s.name, a.checked_in_at AS "checkedInAt", 'staff' AS type
                  FROM kiosk_staff_attendance a JOIN staff s ON s.id = a.staff_id
                 WHERE a.gym_id = ANY($1::int[]) AND a.checked_out_at IS NULL AND a.checked_in_at < ${dayStart}
                 ORDER BY a.checked_in_at DESC LIMIT 100`, p),
    pool.query(`SELECT count(*)::int AS n FROM kiosk_attendance_audit
                 WHERE gym_id = ANY($1::int[]) AND result = 'rejected' AND scanned_at >= ${dayStart}`, p),
    pool.query(`SELECT a.id, a.gym_id AS "gymId", a.device_id AS "deviceId", a.mode, a.subject_type AS "subjectType",
                       a.result, a.action, a.reason_code AS "reasonCode", a.reason, a.scanned_at AS "scannedAt", a.offline, a.method,
                       CASE WHEN a.subject_type = 'staff' THEN s.name WHEN a.subject_type = 'member' THEN u.name WHEN a.subject_type = 'crm' THEN bd.name END AS name
                  FROM kiosk_attendance_audit a
                  LEFT JOIN staff s ON a.subject_type = 'staff' AND s.id = a.subject_id
                  LEFT JOIN users u ON a.subject_type = 'member' AND u.id = a.subject_id
                  LEFT JOIN branch_member_directory bd ON a.subject_type = 'crm' AND bd.id = a.subject_id
                 WHERE a.gym_id = ANY($1::int[]) ORDER BY a.scanned_at DESC, a.id DESC LIMIT 60`, [scope]),
    pool.query<{ id: number; gymId: number; name: string; pairedAt: Date | null; revokedAt: Date | null; lastSeenAt: Date | null; cameraStatus: string | null; queueBacklog: number; appVersion: string | null }>(
      `SELECT id, gym_id AS "gymId", name, paired_at AS "pairedAt", revoked_at AS "revokedAt", last_seen_at AS "lastSeenAt",
              camera_status AS "cameraStatus", queue_backlog AS "queueBacklog", app_version AS "appVersion"
         FROM kiosk_devices WHERE gym_id = ANY($1::int[]) ORDER BY revoked_at NULLS FIRST, name`, [scope]),
    // Member QRs are not tied to a branch, so branch views count members who
    // used their QR at these branches; staff QRs follow the assigned branch.
    pool.query(`SELECT
        (SELECT count(DISTINCT (a.subject_type, a.subject_id))::int FROM kiosk_attendance_audit a
          WHERE a.subject_type IN ('member', 'crm') AND a.result = 'accepted' AND a.gym_id = ANY($1::int[])
            AND a.scanned_at >= now() - interval '30 days') AS "membersScanned30d",
        (SELECT count(*)::int FROM attendance_qr_tokens t JOIN staff s ON s.id = t.subject_id
          WHERE t.subject_type = 'staff' AND t.revoked_at IS NULL AND s.gym_id = ANY($1::int[])) AS "staffIssued",
        (SELECT count(*)::int FROM staff s WHERE s.gym_id = ANY($1::int[]) AND s.is_active AND s.archived_at IS NULL) AS "staffActive",
        (SELECT count(*)::int FROM kiosk_attendance_audit a
          WHERE a.reason_code = 'rotated_qr' AND a.gym_id = ANY($1::int[])
            AND a.scanned_at >= now() - interval '30 days') AS "replacedQrScans30d"`, [scope]),
    pool.query<{ staffId: number; gymId: number; name: string; staffCategory: string | null; firstIn: Date }>(
      `SELECT a.staff_id AS "staffId", a.gym_id AS "gymId", s.name, a.staff_category AS "staffCategory", min(a.checked_in_at) AS "firstIn"
         FROM kiosk_staff_attendance a JOIN staff s ON s.id = a.staff_id
        WHERE a.gym_id = ANY($1::int[]) AND a.checked_in_at >= ${dayStart}
        GROUP BY a.staff_id, a.gym_id, s.name, a.staff_category`, p),
    pool.query(`SELECT g.id AS "gymId", g.name,
        ((SELECT count(*)::int FROM checkins c WHERE c.gym_id = g.id AND c.method = '${ATTENDANCE_METHOD}' AND c.checked_in_at >= ${dayStart})
          + (SELECT count(*)::int FROM kiosk_crm_attendance k WHERE k.gym_id = g.id AND k.checked_in_at >= ${dayStart})) AS "memberVisits",
        (SELECT count(*)::int FROM kiosk_staff_attendance a WHERE a.gym_id = g.id AND a.checked_in_at >= ${dayStart}) AS "staffVisits",
        (SELECT count(*)::int FROM kiosk_attendance_audit k WHERE k.gym_id = g.id AND k.result = 'rejected' AND k.scanned_at >= ${dayStart}) AS rejections,
        (SELECT round(avg(extract(epoch FROM c.checked_out_at - c.checked_in_at) / 60))::int FROM checkins c
           WHERE c.gym_id = g.id AND c.method = '${ATTENDANCE_METHOD}' AND c.checked_out_at IS NOT NULL
             AND c.checked_in_at >= ${dayStart} - interval '6 days') AS "avgVisitMinutes7d"
      FROM gyms g WHERE g.id = ANY($1::int[]) ORDER BY g.name`, p),
    pool.query<{ gym_id: number; shift_start: string; grace_minutes: number }>(
      `SELECT gym_id, shift_start, grace_minutes FROM kiosk_branch_settings WHERE gym_id = ANY($1::int[])`, [scope]),
  ]);
  const rules = new Map(settings.rows.map((r) => [r.gym_id, { shiftStart: r.shift_start, graceMinutes: r.grace_minutes }]));
  // Lazy import: faceStore depends on this module.
  const face = await (await import("./faceStore")).faceDashboard(scope, dayStart, today);
  const lateStaff = staffFirst.rows
    .filter((r) => isLateArrival(new Date(r.firstIn), rules.get(r.gymId) ?? DEFAULT_SHIFT_RULE))
    .map((r) => ({ ...r, shiftStart: (rules.get(r.gymId) ?? DEFAULT_SHIFT_RULE).shiftStart }));
  return {
    today,
    branches,
    selectedGymId,
    summary: {
      membersInside: membersInside.rows.length,
      staffPresent: staffPresent.rows.length,
      checkInsToday: memberToday.rows[0].ins + staffToday.rows[0].ins,
      checkOutsToday: memberToday.rows[0].outs + staffToday.rows[0].outs,
      lateStaff: lateStaff.length,
      missingCheckouts: missingMembers.rows.length + missingStaff.rows.length,
      rejectionsToday: rejections.rows[0].n,
    },
    membersInside: membersInside.rows,
    staffPresent: staffPresent.rows,
    lateStaff,
    missingCheckouts: [...missingStaff.rows, ...missingMembers.rows],
    recent: recent.rows,
    devices: devices.rows.map((d) => ({ ...d, health: deviceHealth(d.lastSeenAt, d.revokedAt, now) })),
    qrRecords: qr.rows[0],
    branchReport: report.rows,
    face,
    shiftRules: scope.map((gymId) => ({ gymId, ...(rules.get(gymId) ?? DEFAULT_SHIFT_RULE) })),
  };
}
