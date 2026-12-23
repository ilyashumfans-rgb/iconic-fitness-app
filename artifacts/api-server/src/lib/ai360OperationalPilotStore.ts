import { pool } from "@workspace/db";
import {
  AI360_OPERATIONAL_BRANCHES,
  AI360_OPERATIONAL_MAX_PER_RUN,
  ai360OperationalIdempotencyKey,
} from "./ai360OperationalPilot";
import { ensureAutomationTables } from "./aiAutomations";
import { w4uConfigured } from "./messaging";

const LIVE_SEND_BLOCKERS = [
  "Purpose-specific positive WhatsApp consent is not recorded; a default profile preference is not consent evidence.",
  "Approved W4U template names for enquiry, renewal, and dues reminders are not configured and verified.",
  "Member bills have no verified due date, so a positive balance alone cannot establish overdue status.",
];

type ControlRow = {
  gym_id: number;
  monitoring_enabled: boolean;
  outreach_enabled: boolean;
  emergency_stopped: boolean;
  activated_at: Date | null;
  updated_by_admin_id: number | null;
  updated_at: Date;
  last_heartbeat_at: Date | null;
  last_scan_at: Date | null;
  last_error: string;
};

function branchNameMatches(gymId: number, name: string) {
  const expected = AI360_OPERATIONAL_BRANCHES.find((branch) => branch.gymId === gymId);
  return Boolean(expected && expected.expectedName.test(name));
}

function defaultControl(gymId: number) {
  return {
    monitoringEnabled: true,
    outreachEnabled: false,
    emergencyStopped: true,
    activatedAt: null,
    updatedByAdminId: null,
    updatedAt: null,
    lastHeartbeatAt: null,
    lastScanAt: null,
    lastError: "",
  };
}

export async function getAi360OperationalPilotStatus() {
  const [controls, branchRows, queueCounts, recentQueue] = await Promise.all([
    pool.query<ControlRow>(
      `SELECT gym_id, monitoring_enabled, outreach_enabled, emergency_stopped, activated_at,
              updated_by_admin_id, updated_at, last_heartbeat_at, last_scan_at, last_error
         FROM ai360_operational_pilot_controls
        WHERE gym_id = ANY($1::int[])`,
      [[15, 20]],
    ),
    pool.query<{ id: number; name: string }>(
      `SELECT id, name FROM gyms WHERE id = ANY($1::int[])`,
      [[15, 20]],
    ),
    pool.query<{ gym_id: number; agent_id: string; status: string; count: number }>(
      `SELECT gym_id, agent_id, status, count(*)::int AS count
         FROM ai360_operational_pilot_queue
        WHERE gym_id = ANY($1::int[]) AND created_at >= now() - interval '7 days'
        GROUP BY gym_id, agent_id, status`,
      [[15, 20]],
    ),
    pool.query<{
      id: number;
      gym_id: number;
      agent_id: string;
      source_type: string;
      source_id: string;
      status: string;
      detail: string;
      created_at: Date;
    }>(
      `SELECT id, gym_id, agent_id, source_type, source_id, status, detail, created_at
         FROM ai360_operational_pilot_queue
        WHERE gym_id = ANY($1::int[])
        ORDER BY created_at DESC, id DESC
        LIMIT 50`,
      [[15, 20]],
    ),
  ]);
  const controlByGym = new Map(controls.rows.map((row) => [row.gym_id, row]));
  const gymNameById = new Map(branchRows.rows.map((row) => [row.id, row.name]));
  const countsByGym = new Map<number, Record<string, number>>();
  for (const row of queueCounts.rows) {
    const counts = countsByGym.get(row.gym_id) ?? {};
    counts[`${row.agent_id}:${row.status}`] = row.count;
    countsByGym.set(row.gym_id, counts);
  }
  return {
    environment: process.env.NODE_ENV === "production" ? "production" as const : "staging" as const,
    runMode: "read-only CRM monitoring with dry-run queue" as const,
    maxPerRun: AI360_OPERATIONAL_MAX_PER_RUN,
    dailyContactCap: 1,
    providerCredentialsPresent: w4uConfigured(),
    externalSendsEnabled: false as const,
    providersCalledByScheduler: false as const,
    branches: AI360_OPERATIONAL_BRANCHES.map((branch) => {
      const row = controlByGym.get(branch.gymId);
      const actualName = gymNameById.get(branch.gymId) ?? "";
      const identityVerified = branchNameMatches(branch.gymId, actualName);
      return {
        gymId: branch.gymId,
        branchName: branch.name,
        actualBranchName: actualName || null,
        identityVerified,
        ...defaultControl(branch.gymId),
        ...(row ? {
          monitoringEnabled: row.monitoring_enabled,
          outreachEnabled: row.outreach_enabled,
          emergencyStopped: row.emergency_stopped,
          activatedAt: row.activated_at?.toISOString() ?? null,
          updatedByAdminId: row.updated_by_admin_id,
          updatedAt: row.updated_at?.toISOString() ?? null,
          lastHeartbeatAt: row.last_heartbeat_at?.toISOString() ?? null,
          lastScanAt: row.last_scan_at?.toISOString() ?? null,
          lastError: row.last_error,
        } : {}),
        queueCounts: countsByGym.get(branch.gymId) ?? {},
        readinessBlockers: [
          ...(!identityVerified ? ["Configured gym identity does not match the approved branch name."] : []),
          ...(!w4uConfigured() ? ["W4U API credentials are not configured."] : []),
          ...LIVE_SEND_BLOCKERS,
        ],
      };
    }),
    recentQueue: recentQueue.rows.map((row) => ({
      id: String(row.id),
      gymId: row.gym_id,
      agentId: row.agent_id,
      sourceType: row.source_type,
      sourceId: row.source_id,
      status: row.status,
      detail: row.detail,
      createdAt: row.created_at.toISOString(),
    })),
  };
}

export class Ai360OperationalPilotBlockedError extends Error {}

export async function setAi360OperationalPilotControl(input: {
  gymId: number;
  outreachEnabled: boolean;
  emergencyStopped: boolean;
  actorAdminId: number | null;
}) {
  if (!AI360_OPERATIONAL_BRANCHES.some((branch) => branch.gymId === input.gymId)) {
    throw new Error("Only Brookefield AECS (15) and Indiranagar 80 Feet Road (20) are in scope.");
  }
  const identity = await pool.query<{ name: string }>("SELECT name FROM gyms WHERE id = $1", [input.gymId]);
  if (!identity.rows[0] || !branchNameMatches(input.gymId, identity.rows[0].name)) {
    throw new Error("The configured pilot branch identity could not be verified.");
  }
  if (input.outreachEnabled) {
    throw new Ai360OperationalPilotBlockedError(
      `Live outreach remains blocked: ${LIVE_SEND_BLOCKERS.join(" ")}`,
    );
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO ai360_operational_pilot_controls
         (gym_id, monitoring_enabled, outreach_enabled, emergency_stopped, updated_by_admin_id, updated_at)
       VALUES ($1, true, false, $2, $3, now())
       ON CONFLICT (gym_id) DO UPDATE
         SET monitoring_enabled = true, outreach_enabled = false,
             emergency_stopped = EXCLUDED.emergency_stopped,
             updated_by_admin_id = EXCLUDED.updated_by_admin_id, updated_at = now()`,
      [input.gymId, input.emergencyStopped, input.actorAdminId],
    );
    await client.query(
      `INSERT INTO ai360_operational_pilot_audit (gym_id, event_type, actor_type, actor_admin_id, detail)
       VALUES ($1, $2, 'admin', $3, $4)`,
      [
        input.gymId,
        input.emergencyStopped ? "emergency_stop_engaged" : "emergency_stop_cleared_outreach_still_disabled",
        input.actorAdminId,
        input.emergencyStopped
          ? "Emergency stop engaged. Monitoring remains read-only; outreach is disabled."
          : "Outreach remains disabled because required consent, approved templates, and verified due-date inputs are not available.",
      ],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return getAi360OperationalPilotStatus();
}

async function updateHeartbeat(gymId: number, now: Date, error = "") {
  await pool.query(
    `INSERT INTO ai360_operational_pilot_controls
       (gym_id, monitoring_enabled, outreach_enabled, emergency_stopped, last_heartbeat_at, last_error, updated_at)
     VALUES ($1, true, false, true, $2, $3, $2)
     ON CONFLICT (gym_id) DO UPDATE
       SET last_heartbeat_at = EXCLUDED.last_heartbeat_at,
           last_error = EXCLUDED.last_error,
           updated_at = EXCLUDED.updated_at`,
    [gymId, now, error.slice(0, 500)],
  );
}

/**
 * Production-only monitor. It records newly-created enquiry and human callback
 * events as dry-run evidence; it never invokes W4U, changes CRM ownership, or
 * creates/updates financial records. The initial scan only sets a watermark.
 */
export async function runAi360OperationalPilotTick(now = new Date()) {
  if (process.env.NODE_ENV !== "production") return { queued: 0, skipped: true as const };
  await ensureAutomationTables();
  let queued = 0;
  let remaining = AI360_OPERATIONAL_MAX_PER_RUN;
  for (const [branchIndex, branch] of AI360_OPERATIONAL_BRANCHES.entries()) {
    if (remaining <= 0) break;
    const branchQuota = Math.ceil(remaining / (AI360_OPERATIONAL_BRANCHES.length - branchIndex));
    let branchQueued = 0;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`ai360-operational-pilot:${branch.gymId}`]);
      await client.query(
        `INSERT INTO ai360_operational_pilot_controls (gym_id)
         VALUES ($1) ON CONFLICT (gym_id) DO NOTHING`,
        [branch.gymId],
      );
      const { rows: controls } = await client.query<ControlRow>(
        `SELECT gym_id, monitoring_enabled, outreach_enabled, emergency_stopped, activated_at,
                updated_by_admin_id, updated_at, last_heartbeat_at, last_scan_at, last_error
           FROM ai360_operational_pilot_controls
          WHERE gym_id = $1 FOR UPDATE`,
        [branch.gymId],
      );
      const control = controls[0];
      if (!control || !control.monitoring_enabled) {
        await client.query(
          `UPDATE ai360_operational_pilot_controls SET last_heartbeat_at = $2, updated_at = $2 WHERE gym_id = $1`,
          [branch.gymId, now],
        );
        await client.query("COMMIT");
        continue;
      }
      const { rows: gyms } = await client.query<{ name: string }>(
        `SELECT name FROM gyms WHERE id = $1`,
        [branch.gymId],
      );
      const actualBranch = gyms[0]?.name ?? "";
      if (!branchNameMatches(branch.gymId, actualBranch)) {
        const detail = "Branch identity did not match the approved branch name; scan stopped.";
        await client.query(
          `UPDATE ai360_operational_pilot_controls
              SET last_heartbeat_at = $2, last_error = $3, updated_at = $2
            WHERE gym_id = $1`,
          [branch.gymId, now, detail],
        );
        if (control.last_error !== detail) {
          await client.query(
            `INSERT INTO ai360_operational_pilot_audit (gym_id, event_type, actor_type, detail)
             VALUES ($1, 'branch_identity_blocked', 'system', $2)`,
            [branch.gymId, "Read-only scan stopped because the configured branch identity did not match."],
          );
        }
        await client.query("COMMIT");
        continue;
      }

      const previousScan = control.last_scan_at;
      await client.query(
        `UPDATE ai360_operational_pilot_controls
            SET last_heartbeat_at = $2, last_scan_at = $2, last_error = '', updated_at = $2
          WHERE gym_id = $1`,
        [branch.gymId, now],
      );
      if (!previousScan) {
        await client.query(
          `INSERT INTO ai360_operational_pilot_audit (gym_id, event_type, actor_type, detail)
           VALUES ($1, 'initial_watermark_set', 'system', $2)`,
          [branch.gymId, "Initial scan set a no-backlog watermark; earlier CRM records are excluded."],
        );
        await client.query("COMMIT");
        continue;
      }

      const limit = Math.min(remaining, branchQuota);
      const { rows: leads } = await client.query<{ id: number; created_at: Date }>(
        `SELECT id, created_at
           FROM leads
          WHERE gym_id = $1
            AND created_at > $2 AND created_at <= $3
            AND status = 'new' AND kind <> 'class'
            AND COALESCE(partner_enquiry->>'historicalImport', 'false') <> 'true'
          ORDER BY created_at, id
          LIMIT $4`,
        [branch.gymId, previousScan, now, limit],
      );
      for (const lead of leads) {
        const eventKey = ai360OperationalIdempotencyKey({
          purpose: "sales_enquiry",
          gymId: branch.gymId,
          sourceId: String(lead.id),
        });
        const alreadyClaimed = await client.query(
          `SELECT 1 FROM ai_automation_actions WHERE idem_key = $1 LIMIT 1`,
          [eventKey],
        );
        const status = alreadyClaimed.rowCount ? "skipped" : "blocked";
        const detail = alreadyClaimed.rowCount
          ? "Existing AI Brain workflow already claimed this enquiry; no pilot contact was queued."
          : "Dry-run only. Outreach is blocked until positive purpose consent and a verified approved W4U template are available.";
        const inserted = await client.query(
          `INSERT INTO ai360_operational_pilot_queue
             (gym_id, agent_id, source_type, source_id, event_key, status, detail)
           VALUES ($1, 'sales', 'lead', $2, $3, $4, $5)
           ON CONFLICT (event_key) DO NOTHING`,
          [branch.gymId, String(lead.id), eventKey, status, detail],
        );
        if (inserted.rowCount) {
          queued += 1;
          remaining -= 1;
          branchQueued += 1;
          await client.query(
            `INSERT INTO ai360_operational_pilot_audit
               (gym_id, event_type, actor_type, detail)
             VALUES ($1, 'sales_enquiry_dry_run_queued', 'system', $2)`,
            [branch.gymId, `lead:${lead.id}; status:${status}; no provider call`],
          );
        }
      }

      if (remaining > 0 && branchQueued < branchQuota) {
        const { rows: tasks } = await client.query<{ id: number; created_at: Date }>(
          `SELECT t.id, t.created_at
             FROM enquiry_call_tasks t
             JOIN leads l ON l.id = t.lead_id
            WHERE l.gym_id = $1
              AND t.created_at > $2 AND t.created_at <= $3
              AND t.status = 'scheduled'
              AND COALESCE(l.partner_enquiry->>'historicalImport', 'false') <> 'true'
            ORDER BY t.created_at, t.id
            LIMIT $4`,
          [branch.gymId, previousScan, now, Math.min(remaining, branchQuota - branchQueued)],
        );
        for (const task of tasks) {
          const eventKey = `ai360_pilot:telecaller:${branch.gymId}:${task.id}`;
          const inserted = await client.query(
            `INSERT INTO ai360_operational_pilot_queue
               (gym_id, agent_id, source_type, source_id, event_key, status, detail)
             VALUES ($1, 'telecaller', 'callback_task', $2, $3, 'dry_run', $4)
             ON CONFLICT (event_key) DO NOTHING`,
            [branch.gymId, String(task.id), eventKey, "Human callback task observed; the pilot does not dial or send a message."],
          );
          if (inserted.rowCount) {
            queued += 1;
            remaining -= 1;
            branchQueued += 1;
            await client.query(
              `INSERT INTO ai360_operational_pilot_audit
                 (gym_id, event_type, actor_type, detail)
               VALUES ($1, 'telecaller_queue_observed', 'system', $2)`,
              [branch.gymId, `callback_task:${task.id}; no call or message`],
            );
          }
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      const detail = error instanceof Error ? error.message : "Operational pilot scan failed.";
      await updateHeartbeat(branch.gymId, now, detail).catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
  return { queued, skipped: false as const };
}
