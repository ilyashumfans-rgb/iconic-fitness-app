import type { PoolClient } from "pg";
import { pool } from "@workspace/db";
import { ensureAi360WorkflowSchema } from "./ai360WorkflowStore";
import type {
  Ai360WorkshopAgentResult,
  Ai360WorkshopCheck,
  Ai360WorkshopJob,
  Ai360WorkshopStore,
} from "./ai360Workshop";
import { executeScheduledAi360WorkshopJob, processAi360WorkshopQueueTick } from "./ai360Workshop";

let ready: Promise<void> | null = null;

export function ensureAi360WorkshopSchema(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    return Promise.reject(new Error("The AI 360 workshop queue is unavailable in production."));
  }
  // This private staging queue is intentionally lazy and outside the shared Drizzle schema.
  ready ??= (async () => {
    await ensureAi360WorkflowSchema();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ai360_workshop_jobs (
        id text PRIMARY KEY,
        request_key text NOT NULL UNIQUE,
        run_id text NOT NULL,
        actor_admin_id integer NOT NULL,
        agent_id text NOT NULL,
        agent_name text NOT NULL,
        gym_id integer NOT NULL CHECK (gym_id IN (15,20)),
        branch_name text NOT NULL,
        fixture_id text NOT NULL,
        workflow_id text NOT NULL,
        scenario_id text NOT NULL,
        status text NOT NULL DEFAULT 'queued'
          CHECK (status IN ('queued','processing','retry_wait','verified','blocked','failed')),
        expected_status text NOT NULL,
        actual_status text,
        due_at timestamptz NOT NULL,
        next_action text NOT NULL,
        blocker text NOT NULL DEFAULT '',
        evidence_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
        checks jsonb NOT NULL DEFAULT '[]'::jsonb,
        audit_ref text,
        attempts integer NOT NULL DEFAULT 0,
        max_attempts integer NOT NULL DEFAULT 3,
        scheduled_at timestamptz NOT NULL,
        next_attempt_at timestamptz NOT NULL,
        claimed_at timestamptz,
        completed_at timestamptz,
        last_error text,
        detail text NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS ai360_workshop_jobs_due_idx
        ON ai360_workshop_jobs (status, next_attempt_at, due_at)
        WHERE status IN ('queued','retry_wait','processing');
      CREATE INDEX IF NOT EXISTS ai360_workshop_jobs_run_idx
        ON ai360_workshop_jobs (run_id, gym_id, agent_id)
    `);
    await pool.query(`ALTER TABLE ai360_workshop_jobs ADD COLUMN IF NOT EXISTS checks jsonb NOT NULL DEFAULT '[]'::jsonb`);
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

type JobRow = {
  id: string;
  request_key: string;
  run_id: string;
  actor_admin_id: number;
  agent_id: Ai360WorkshopJob["agentId"];
  agent_name: string;
  gym_id: 15 | 20;
  branch_name: string;
  fixture_id: string;
  workflow_id: string;
  scenario_id: string;
  status: Ai360WorkshopJob["status"];
  expected_status: Ai360WorkshopJob["expectedStatus"];
  actual_status: Ai360WorkshopJob["actualStatus"];
  due_at: Date;
  next_action: string;
  blocker: string;
  evidence_refs: string[] | string;
  checks: Ai360WorkshopCheck[] | string;
  audit_ref: string | null;
  attempts: number;
  max_attempts: number;
  scheduled_at: Date;
  next_attempt_at: Date;
  claimed_at: Date | null;
  completed_at: Date | null;
  last_error: string | null;
  detail: string;
};

function asDate(value: Date | string | null) {
  return value === null ? null : new Date(value).toISOString();
}

function present(row: JobRow): Ai360WorkshopJob {
  const evidence = Array.isArray(row.evidence_refs)
    ? row.evidence_refs
    : JSON.parse(row.evidence_refs || "[]") as string[];
  const checks = Array.isArray(row.checks)
    ? row.checks
    : JSON.parse(row.checks || "[]") as Ai360WorkshopCheck[];
  return {
    id: row.id,
    requestKey: row.request_key,
    runId: row.run_id,
    agentId: row.agent_id,
    agentName: row.agent_name,
    gymId: row.gym_id,
    branchName: row.branch_name,
    fixtureId: row.fixture_id,
    workflowId: row.workflow_id,
    scenarioId: row.scenario_id,
    status: row.status,
    expectedStatus: row.expected_status,
    actualStatus: row.actual_status,
    dueAt: new Date(row.due_at).toISOString(),
    nextAction: row.next_action,
    blocker: row.blocker,
    evidenceRefs: evidence,
    checks,
    auditRef: row.audit_ref,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    scheduledAt: new Date(row.scheduled_at).toISOString(),
    nextAttemptAt: new Date(row.next_attempt_at).toISOString(),
    claimedAt: asDate(row.claimed_at),
    completedAt: asDate(row.completed_at),
    lastError: row.last_error,
    detail: row.detail,
  };
}

async function transaction<T>(callback: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function appendAudit(client: PoolClient, job: Ai360WorkshopJob, event: string, detail: string, adminId: number) {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO ai360_workflow_audit (event_type, workflow_id, gym_id, actor_admin_id, detail)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [`workshop_${event}`, job.workflowId, job.gymId, adminId, `job:${job.id} ${detail}`.slice(0, 2000)],
  );
  return `ai360_workflow_audit:${rows[0]!.id}`;
}

const JOB_COLUMNS = `id, request_key, run_id, actor_admin_id, agent_id, agent_name, gym_id, branch_name, fixture_id,
  workflow_id, scenario_id, status, expected_status, actual_status, due_at, next_action, blocker,
  evidence_refs, checks, audit_ref, attempts, max_attempts, scheduled_at, next_attempt_at, claimed_at,
  completed_at, last_error, detail`;

export class PostgresAi360WorkshopStore implements Ai360WorkshopStore {
  async enqueue(jobs: Ai360WorkshopJob[], actorAdminId: number) {
    await ensureAi360WorkshopSchema();
    return transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`ai360-workshop:${jobs[0]?.runId ?? ""}`]);
      let insertedCount = 0;
      for (const job of jobs) {
        const result = await client.query(
          `INSERT INTO ai360_workshop_jobs
            (id, request_key, run_id, actor_admin_id, agent_id, agent_name, gym_id, branch_name,
             fixture_id, workflow_id, scenario_id, status, expected_status, due_at, next_action,
             evidence_refs, attempts, max_attempts, scheduled_at, next_attempt_at, detail)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'queued',$12,$13,$14,$15::jsonb,0,$16,$17,$17,$18)
           ON CONFLICT (request_key) DO NOTHING RETURNING id`,
          [
            job.id, job.requestKey, job.runId, actorAdminId, job.agentId, job.agentName, job.gymId,
            job.branchName, job.fixtureId, job.workflowId, job.scenarioId, job.expectedStatus,
            job.dueAt, job.nextAction, JSON.stringify(job.evidenceRefs), job.maxAttempts,
            job.scheduledAt, job.detail,
          ],
        );
        if (result.rowCount) {
          insertedCount += 1;
          await appendAudit(client, job, "queued", `scheduled for ${job.dueAt}`, actorAdminId);
        }
      }
      const { rows } = await client.query<JobRow>(
        `SELECT ${JOB_COLUMNS} FROM ai360_workshop_jobs WHERE run_id = $1 ORDER BY gym_id, agent_id`,
        [jobs[0]?.runId ?? ""],
      );
      return { jobs: rows.map(present), duplicate: insertedCount === 0 };
    });
  }

  async claimDue(now: Date, limit: number, leaseMs: number) {
    await ensureAi360WorkshopSchema();
    const { rows } = await pool.query<JobRow>(
      `WITH due AS (
         SELECT id AS job_id FROM ai360_workshop_jobs
          WHERE ((status IN ('queued','retry_wait') AND next_attempt_at <= $1)
             OR (status = 'processing' AND claimed_at < $1 - ($2::bigint * interval '1 millisecond')))
          ORDER BY next_attempt_at, due_at, id
          LIMIT $3 FOR UPDATE SKIP LOCKED
       )
       UPDATE ai360_workshop_jobs job
          SET status = 'processing', attempts = job.attempts + 1, claimed_at = $1, last_error = NULL
         FROM due WHERE job.id = due.job_id
       RETURNING ${JOB_COLUMNS}`,
      [now, leaseMs, Math.max(1, Math.min(50, limit))],
    );
    return rows.map(present);
  }

  async complete(jobId: string, result: Ai360WorkshopAgentResult, now: Date) {
    await ensureAi360WorkshopSchema();
    await transaction(async (client) => {
      const { rows } = await client.query<JobRow>(
        `SELECT ${JOB_COLUMNS} FROM ai360_workshop_jobs WHERE id = $1 FOR UPDATE`,
        [jobId],
      );
      if (!rows[0]) return;
      const job = present(rows[0]);
      const auditRef = await appendAudit(client, job, result.status, result.detail, rows[0].actor_admin_id ?? 0);
      await client.query(
        `UPDATE ai360_workshop_jobs
            SET status = $2, actual_status = $3, blocker = $4, evidence_refs = $5::jsonb,
                checks = $6::jsonb, audit_ref = $7, completed_at = $8, claimed_at = NULL, detail = $9
          WHERE id = $1`,
        [jobId, result.status, result.actualStatus, result.blocker, JSON.stringify(result.evidenceRefs), JSON.stringify(result.checks), auditRef, now, result.detail],
      );
    });
  }

  async retry(jobId: string, error: string, nextAttemptAt: Date, now: Date) {
    await ensureAi360WorkshopSchema();
    await transaction(async (client) => {
      const { rows } = await client.query<JobRow>(
        `SELECT ${JOB_COLUMNS} FROM ai360_workshop_jobs WHERE id = $1 FOR UPDATE`,
        [jobId],
      );
      if (!rows[0]) return;
      const job = present(rows[0]);
      const auditRef = await appendAudit(client, job, "retry_wait", error, rows[0].actor_admin_id ?? 0);
      await client.query(
        `UPDATE ai360_workshop_jobs
            SET status = 'retry_wait', next_attempt_at = $2, claimed_at = NULL, last_error = $3, audit_ref = $4
          WHERE id = $1`,
        [jobId, nextAttemptAt, error.slice(0, 1000), auditRef],
      );
      void now;
    });
  }

  async fail(jobId: string, error: string, now: Date) {
    await ensureAi360WorkshopSchema();
    await transaction(async (client) => {
      const { rows } = await client.query<JobRow>(
        `SELECT ${JOB_COLUMNS} FROM ai360_workshop_jobs WHERE id = $1 FOR UPDATE`,
        [jobId],
      );
      if (!rows[0]) return;
      const job = present(rows[0]);
      const auditRef = await appendAudit(client, job, "failed", error, rows[0].actor_admin_id ?? 0);
      await client.query(
        `UPDATE ai360_workshop_jobs
            SET status = 'failed', completed_at = $2, claimed_at = NULL, last_error = $3, audit_ref = $4
          WHERE id = $1`,
        [jobId, now, error.slice(0, 1000), auditRef],
      );
    });
  }

  async list(input: { gymId?: 15 | 20; runId?: string; limit?: number } = {}) {
    await ensureAi360WorkshopSchema();
    const { rows } = await pool.query<JobRow>(
      `SELECT ${JOB_COLUMNS} FROM ai360_workshop_jobs
        WHERE ($1::integer IS NULL OR gym_id = $1)
          AND ($2::text IS NULL OR run_id = $2)
        ORDER BY scheduled_at DESC, gym_id, agent_id LIMIT $3`,
      [input.gymId ?? null, input.runId ?? null, Math.max(1, Math.min(200, input.limit ?? 100))],
    );
    return rows.map(present);
  }
}

let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let schedulerBusy = false;
const defaultStore = new PostgresAi360WorkshopStore();

export function startAi360WorkshopScheduler(
  store: Ai360WorkshopStore = defaultStore,
  logger?: { warn: (fields: Record<string, unknown>, message: string) => void },
) {
  // Only development uses this wake-up timer; PostgreSQL owns job state and retry deadlines.
  if (process.env.NODE_ENV === "production" || schedulerTimer) return;
  const tick = async () => {
    if (schedulerBusy) return;
    schedulerBusy = true;
    try {
      await processDueWorkshopJobs(store);
    } catch (error) {
      logger?.warn({ error }, "AI 360 workshop scheduler tick failed");
    } finally {
      schedulerBusy = false;
    }
  };
  void tick();
  schedulerTimer = setInterval(() => void tick(), 2_000);
  schedulerTimer.unref?.();
}

export function stopAi360WorkshopScheduler() {
  if (schedulerTimer) clearInterval(schedulerTimer);
  schedulerTimer = null;
}

export async function processDueWorkshopJobs(store: Ai360WorkshopStore, now = new Date()) {
  return processAi360WorkshopQueueTick({
    store,
    now,
    limit: 20,
    retryDelayMs: 2_000,
    executor: executeScheduledAi360WorkshopJob,
  });
}

