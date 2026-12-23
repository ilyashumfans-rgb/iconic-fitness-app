import type { PoolClient } from "pg";
import { pool } from "@workspace/db";
import {
  AI360_SCENARIOS,
  AI360_STAGING_BRANCHES,
  AI360_WORKFLOWS,
  evaluateAi360Workflow,
  getAi360Scenario,
  isAi360WorkflowId,
  type Ai360RunStatus,
  workflowReadiness,
} from "./ai360Workflows";

let ready: Promise<void> | null = null;

export function ensureAi360WorkflowSchema(): Promise<void> {
  ready ??= (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ai360_staging_scenarios (
        gym_id integer NOT NULL,
        synthetic_id text NOT NULL,
        scenario_id text NOT NULL,
        scenario_label text NOT NULL,
        rule_data jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (gym_id, synthetic_id)
      );
      CREATE TABLE IF NOT EXISTS ai360_workflow_controls (
        gym_id integer NOT NULL,
        workflow_id text NOT NULL,
        paused boolean NOT NULL DEFAULT true,
        updated_by_admin_id integer,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (gym_id, workflow_id)
      );
      CREATE TABLE IF NOT EXISTS ai360_workflow_runs (
        id bigserial PRIMARY KEY,
        request_key text NOT NULL,
        workflow_id text NOT NULL,
        gym_id integer NOT NULL,
        synthetic_id text NOT NULL,
        scenario_id text NOT NULL,
        status text NOT NULL,
        detail text NOT NULL,
        assigned_role text,
        actor_admin_id integer NOT NULL,
        approved_by_admin_id integer,
        approval_note text NOT NULL DEFAULT '',
        approved_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (actor_admin_id, request_key)
      );
      CREATE INDEX IF NOT EXISTS ai360_workflow_runs_branch_time_idx
        ON ai360_workflow_runs (gym_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS ai360_workflow_runs_workflow_time_idx
        ON ai360_workflow_runs (workflow_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS ai360_staging_assignment_claims (
        gym_id integer NOT NULL,
        synthetic_id text NOT NULL,
        assigned_role text NOT NULL,
        assignee_ref text NOT NULL,
        assigned_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (gym_id, synthetic_id)
      );
      CREATE TABLE IF NOT EXISTS ai360_workflow_audit (
        id bigserial PRIMARY KEY,
        event_type text NOT NULL,
        workflow_id text,
        gym_id integer NOT NULL,
        actor_admin_id integer NOT NULL,
        detail text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS ai360_workflow_audit_branch_time_idx
        ON ai360_workflow_audit (gym_id, created_at DESC)
    `);
  })().then(async () => {
    for (const branch of AI360_STAGING_BRANCHES) {
      for (const scenario of AI360_SCENARIOS) {
        await pool.query(
          `INSERT INTO ai360_staging_scenarios (gym_id, synthetic_id, scenario_id, scenario_label, rule_data)
           VALUES ($1, $2, $3, $4, $5::jsonb)
           ON CONFLICT (gym_id, synthetic_id) DO UPDATE
             SET scenario_id = EXCLUDED.scenario_id,
                 scenario_label = EXCLUDED.scenario_label,
                 rule_data = EXCLUDED.rule_data`,
          [branch.gymId, `fixture:${scenario.id}`, scenario.id, scenario.label, JSON.stringify(scenario)],
        );
      }
    }
  }).catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

export async function workflowControls(gymId: number) {
  await ensureAi360WorkflowSchema();
  const { rows } = await pool.query<{ workflow_id: string; paused: boolean }>(
    `SELECT workflow_id, paused FROM ai360_workflow_controls WHERE gym_id = $1`,
    [gymId],
  );
  const byId = new Map(rows.map((row) => [row.workflow_id, row.paused]));
  return AI360_WORKFLOWS.map((workflow) => ({ workflowId: workflow.id, paused: byId.get(workflow.id) ?? true }));
}

export async function setWorkflowPaused(input: { gymId: number; workflowId: string; paused: boolean; actorAdminId: number }) {
  await ensureAi360WorkflowSchema();
  if (!isAi360WorkflowId(input.workflowId)) throw new Error("Unknown workflow.");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO ai360_workflow_controls (gym_id, workflow_id, paused, updated_by_admin_id, updated_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (gym_id, workflow_id) DO UPDATE
         SET paused = EXCLUDED.paused, updated_by_admin_id = EXCLUDED.updated_by_admin_id, updated_at = now()`,
      [input.gymId, input.workflowId, input.paused, input.actorAdminId],
    );
    await client.query(
      `INSERT INTO ai360_workflow_audit (event_type, workflow_id, gym_id, actor_admin_id, detail)
       VALUES ('control_changed', $1, $2, $3, $4)`,
      [input.workflowId, input.gymId, input.actorAdminId, input.paused ? "Paused staging dry-run" : "Resumed staging dry-run"],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

type RunRow = {
  id: string;
  workflow_id: string;
  gym_id: number;
  synthetic_id: string;
  scenario_id: string;
  status: Ai360RunStatus;
  detail: string;
  assigned_role: string | null;
  created_at: Date;
  approved_at: Date | null;
};

function presentRun(row: RunRow) {
  return {
    id: String(row.id),
    workflowId: row.workflow_id,
    gymId: row.gym_id,
    syntheticId: row.synthetic_id,
    scenario: row.scenario_id,
    status: row.status,
    detail: row.detail,
    assignedRole: row.assigned_role,
    createdAt: row.created_at.toISOString(),
    approvedAt: row.approved_at?.toISOString() ?? null,
    dryRun: true as const,
  };
}

async function readRun(client: PoolClient, requestKey: string, actorAdminId: number) {
  const { rows } = await client.query<RunRow>(
    `SELECT id, workflow_id, gym_id, synthetic_id, scenario_id, status, detail, assigned_role, created_at, approved_at
       FROM ai360_workflow_runs WHERE request_key = $1 AND actor_admin_id = $2`,
    [requestKey, actorAdminId],
  );
  return rows[0] ? presentRun(rows[0]) : null;
}

function assertSameRunRequest(
  run: NonNullable<Awaited<ReturnType<typeof readRun>>>,
  input: { workflowId: string; gymId: number; scenarioId: string },
) {
  if (run.workflowId !== input.workflowId || run.gymId !== input.gymId || run.scenario !== input.scenarioId) {
    throw new Error("This retry key is already bound to a different workflow, branch, or synthetic scenario.");
  }
}

export async function runWorkflowDryRun(input: {
  gymId: number;
  workflowId: string;
  scenarioId: string;
  requestKey: string;
  actorAdminId: number;
}) {
  await ensureAi360WorkflowSchema();
  if (!isAi360WorkflowId(input.workflowId)) throw new Error("Unknown workflow.");
  const scenario = getAi360Scenario(input.scenarioId);
  if (!scenario) throw new Error("Unknown synthetic scenario.");
  const fixture = await pool.query(
    `SELECT 1 FROM ai360_staging_scenarios WHERE gym_id = $1 AND synthetic_id = $2`,
    [input.gymId, `fixture:${scenario.id}`],
  );
  if (!fixture.rowCount) throw new Error("Synthetic fixture is not available for this branch.");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`ai360-run:${input.requestKey}`]);
    const existing = await readRun(client, input.requestKey, input.actorAdminId);
    if (existing) {
      assertSameRunRequest(existing, input);
      await client.query("COMMIT");
      return { ...existing, duplicateRequest: true };
    }

    await client.query(
      `INSERT INTO ai360_workflow_controls (gym_id, workflow_id, paused)
       VALUES ($1, $2, true) ON CONFLICT (gym_id, workflow_id) DO NOTHING`,
      [input.gymId, input.workflowId],
    );
    const control = await client.query<{ paused: boolean }>(
      `SELECT paused FROM ai360_workflow_controls WHERE gym_id = $1 AND workflow_id = $2 FOR UPDATE`,
      [input.gymId, input.workflowId],
    );
    const evaluated = evaluateAi360Workflow({
      workflowId: input.workflowId,
      scenario,
      paused: control.rows[0]?.paused ?? true,
    });
    let status = evaluated.status;
    let detail = evaluated.detail;
    let assignedRole = evaluated.assignedRole;
    if (input.workflowId === "lead_assignment" && ["would_assign", "manager_queue"].includes(status)) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`ai360-assignment:${input.gymId}:${scenario.id}`]);
      const syntheticAssignee = status === "manager_queue" ? "stage-manager-queue" : scenario.eligibleSales[0]!;
      const assignment = await client.query(
        `INSERT INTO ai360_staging_assignment_claims (gym_id, synthetic_id, assigned_role, assignee_ref)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (gym_id, synthetic_id) DO NOTHING
         RETURNING synthetic_id`,
        [input.gymId, `fixture:${scenario.id}`, status === "manager_queue" ? "Sales manager" : "Sales executive", syntheticAssignee],
      );
      if (!assignment.rowCount) {
        status = "already_assigned";
        detail = "This synthetic lead already has its single staging assignment. A retry did not assign it again.";
      }
    }

    const inserted = await client.query<RunRow>(
      `INSERT INTO ai360_workflow_runs
         (request_key, workflow_id, gym_id, synthetic_id, scenario_id, status, detail, assigned_role, actor_admin_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      ON CONFLICT (actor_admin_id, request_key) DO NOTHING
       RETURNING id, workflow_id, gym_id, synthetic_id, scenario_id, status, detail, assigned_role, created_at, approved_at`,
      [input.requestKey, input.workflowId, input.gymId, `fixture:${scenario.id}`, scenario.id, status, detail, assignedRole, input.actorAdminId],
    );
    if (!inserted.rowCount) {
      const existingAfterConflict = await readRun(client, input.requestKey, input.actorAdminId);
      if (existingAfterConflict) assertSameRunRequest(existingAfterConflict, input);
      await client.query("COMMIT");
      return existingAfterConflict ? { ...existingAfterConflict, duplicateRequest: true } : null;
    }
    await client.query(
      `INSERT INTO ai360_workflow_audit (event_type, workflow_id, gym_id, actor_admin_id, detail)
       VALUES ('dry_run', $1, $2, $3, $4)`,
      [input.workflowId, input.gymId, input.actorAdminId, `${scenario.id}: ${status}`],
    );
    await client.query("COMMIT");
    return { ...presentRun(inserted.rows[0]!), duplicateRequest: false };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function approveWorkflowRun(input: { runId: string; actorAdminId: number; note: string }) {
  await ensureAi360WorkflowSchema();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<RunRow & { request_key: string }>(
      `SELECT id, request_key, workflow_id, gym_id, synthetic_id, scenario_id, status, detail, assigned_role, created_at, approved_at
         FROM ai360_workflow_runs WHERE id = $1 FOR UPDATE`,
      [input.runId],
    );
    const run = rows[0];
    if (!run) throw new Error("Staging approval item not found.");
    if (!["campaign_approval", "md_approval_queue"].includes(run.workflow_id) || run.status !== "approval_required") {
      throw new Error("This staging item does not require MD approval.");
    }
    if (run.approved_at) {
      await client.query("COMMIT");
      return { ...presentRun(run), duplicateApproval: true };
    }
    const { rows: updated } = await client.query<RunRow>(
      `UPDATE ai360_workflow_runs
          SET status = 'staging_approved', approved_by_admin_id = $2, approval_note = $3, approved_at = now()
        WHERE id = $1 AND status = 'approval_required' AND approved_at IS NULL
        RETURNING id, workflow_id, gym_id, synthetic_id, scenario_id, status, detail, assigned_role, created_at, approved_at`,
      [input.runId, input.actorAdminId, input.note.slice(0, 500)],
    );
    await client.query(
      `INSERT INTO ai360_workflow_audit (event_type, workflow_id, gym_id, actor_admin_id, detail)
       VALUES ('md_approved_staging', $1, $2, $3, $4)`,
      [run.workflow_id, run.gym_id, input.actorAdminId, input.note.trim() || "Approved staging preview only"],
    );
    await client.query("COMMIT");
    return { ...presentRun(updated[0]!), duplicateApproval: false };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function listWorkflowRuns(input: {
  gymId: number;
  from?: Date;
  toExclusive?: Date;
  role?: string | null;
  limit?: number;
}) {
  await ensureAi360WorkflowSchema();
  const { rows } = await pool.query<RunRow>(
    `SELECT id, workflow_id, gym_id, synthetic_id, scenario_id, status, detail, assigned_role, created_at, approved_at
       FROM ai360_workflow_runs
      WHERE gym_id = $1
        AND ($2::timestamptz IS NULL OR created_at >= $2)
        AND ($3::timestamptz IS NULL OR created_at < $3)
        AND ($4::text IS NULL OR assigned_role = $4)
      ORDER BY created_at DESC, id DESC LIMIT $5`,
    [input.gymId, input.from ?? null, input.toExclusive ?? null, input.role ?? null, Math.min(200, Math.max(1, input.limit ?? 100))],
  );
  return rows.map(presentRun);
}

export async function listWorkflowAudit(input: { gymId: number; from?: Date; toExclusive?: Date; limit?: number }) {
  await ensureAi360WorkflowSchema();
  const { rows } = await pool.query<{
    id: string; event_type: string; workflow_id: string | null; gym_id: number; actor_admin_id: number; detail: string; created_at: Date;
  }>(
    `SELECT id, event_type, workflow_id, gym_id, actor_admin_id, detail, created_at
       FROM ai360_workflow_audit
      WHERE gym_id = $1
        AND ($2::timestamptz IS NULL OR created_at >= $2)
        AND ($3::timestamptz IS NULL OR created_at < $3)
      ORDER BY created_at DESC, id DESC LIMIT $4`,
    [input.gymId, input.from ?? null, input.toExclusive ?? null, Math.min(200, Math.max(1, input.limit ?? 100))],
  );
  return rows.map((row) => ({
    id: String(row.id),
    event: row.event_type,
    workflowId: row.workflow_id,
    gymId: row.gym_id,
    actor: `MD #${row.actor_admin_id}`,
    detail: row.detail,
    createdAt: row.created_at.toISOString(),
  }));
}

export function stagingWorkflowCatalog() {
  return AI360_WORKFLOWS.map((workflow) => {
    const readiness = workflowReadiness(workflow);
    return {
      ...workflow,
      dryRunStatus: readiness.dryRun,
      blockedReason: workflow.blockedReason ?? null,
      liveExecution: "blocked" as const,
      privateStagingOnly: true as const,
    };
  });
}

export const ai360WorkflowStoreInternals = { getAi360Scenario, isAi360WorkflowId };
