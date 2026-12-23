import type { PoolClient } from "pg";
import { pool } from "@workspace/db";
import {
  AI360_CRM_BRANCHES,
  AI360_CRM_FIXTURES,
  AI360_CRM_ROSTER,
  canCloseAi360Task,
  routeSyntheticLead,
  resolveUniqueBranchManager,
  type Ai360CrmFixture,
  type Ai360FixtureRole,
} from "./ai360Crm";

let schemaReady: Promise<void> | null = null;

export function ensureAi360CrmSchema(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    return Promise.reject(new Error("CRM 360 fixture controls are unavailable in production."));
  }
  schemaReady ??= (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ai360_crm_staging_settings (
        id integer PRIMARY KEY DEFAULT 1,
        enabled boolean NOT NULL DEFAULT false,
        updated_by text NOT NULL DEFAULT 'system',
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      INSERT INTO ai360_crm_staging_settings (id, enabled)
      VALUES (1, false) ON CONFLICT (id) DO NOTHING;

      CREATE TABLE IF NOT EXISTS ai360_crm_work_items (
        id bigserial PRIMARY KEY,
        gym_id integer NOT NULL,
        fixture_id text NOT NULL,
        task_kind text NOT NULL,
        title text NOT NULL,
        status text NOT NULL DEFAULT 'open',
        assignee_ref text NOT NULL,
        assignee_name text NOT NULL,
        assignee_role text NOT NULL,
        due_at timestamptz NOT NULL,
        next_action text NOT NULL,
        blocker text NOT NULL DEFAULT '',
        evidence_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
        created_by text NOT NULL,
        acknowledged_by text,
        acknowledged_at timestamptz,
        closed_by text,
        verified_by text,
        closed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (gym_id, fixture_id, task_kind)
      );
      CREATE INDEX IF NOT EXISTS ai360_crm_work_items_due_idx
        ON ai360_crm_work_items (gym_id, due_at, id)
        WHERE status NOT IN ('closed','cancelled');

      CREATE TABLE IF NOT EXISTS ai360_crm_work_item_events (
        id bigserial PRIMARY KEY,
        work_item_id bigint NOT NULL,
        gym_id integer NOT NULL,
        fixture_id text NOT NULL,
        event_type text NOT NULL,
        actor_ref text NOT NULL,
        detail text NOT NULL DEFAULT '',
        evidence_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS ai360_crm_work_item_events_item_idx
        ON ai360_crm_work_item_events (work_item_id, created_at, id);
      CREATE TABLE IF NOT EXISTS ai360_crm_control_events (
        id bigserial PRIMARY KEY,
        enabled boolean NOT NULL,
        actor_ref text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE OR REPLACE FUNCTION ai360_reject_work_item_event_mutation()
      RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'AI 360 work-item event history is append-only';
      END;
      $$ LANGUAGE plpgsql;
      DROP TRIGGER IF EXISTS ai360_work_item_events_immutable ON ai360_crm_work_item_events;
      CREATE TRIGGER ai360_work_item_events_immutable
        BEFORE UPDATE OR DELETE ON ai360_crm_work_item_events
        FOR EACH ROW EXECUTE FUNCTION ai360_reject_work_item_event_mutation();
      DROP TRIGGER IF EXISTS ai360_control_events_immutable ON ai360_crm_control_events;
      CREATE TRIGGER ai360_control_events_immutable
        BEFORE UPDATE OR DELETE ON ai360_crm_control_events
        FOR EACH ROW EXECUTE FUNCTION ai360_reject_work_item_event_mutation();

      CREATE TABLE IF NOT EXISTS ai360_crm_lead_assignments (
        gym_id integer NOT NULL,
        fixture_id text NOT NULL,
        assignee_ref text NOT NULL,
        assignee_name text NOT NULL,
        assignee_role text NOT NULL,
        assignment_reason text NOT NULL,
        source_created_at timestamptz NOT NULL,
        assigned_at timestamptz NOT NULL DEFAULT now(),
        actor_ref text NOT NULL,
        PRIMARY KEY (gym_id, fixture_id)
      );
      CREATE TABLE IF NOT EXISTS ai360_crm_round_robin (
        gym_id integer PRIMARY KEY,
        next_index integer NOT NULL DEFAULT 0,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS ai360_crm_routing_events (
        id bigserial PRIMARY KEY,
        gym_id integer NOT NULL,
        fixture_id text NOT NULL,
        result text NOT NULL,
        detail text NOT NULL,
        assignee_ref text,
        actor_ref text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      DROP TRIGGER IF EXISTS ai360_routing_events_immutable ON ai360_crm_routing_events;
      CREATE TRIGGER ai360_routing_events_immutable
        BEFORE UPDATE OR DELETE ON ai360_crm_routing_events
        FOR EACH ROW EXECUTE FUNCTION ai360_reject_work_item_event_mutation();
    `);
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

function assertBranch(gymId: number) {
  if (!AI360_CRM_BRANCHES.some((branch) => branch.gymId === gymId)) {
    throw new Error("Choose Brookefield AECS (15) or Indiranagar 80 Feet Road (20).");
  }
}

function fixtureFor(gymId: number, fixtureId: string): Ai360CrmFixture {
  assertBranch(gymId);
  const fixture = AI360_CRM_FIXTURES.find((item) => item.id === fixtureId && item.gymId === gymId);
  if (!fixture) throw new Error("The fixture is not available in this branch.");
  return fixture;
}

async function assertEnabled() {
  await ensureAi360CrmSchema();
  const { rows } = await pool.query<{ enabled: boolean }>(
    `SELECT enabled FROM ai360_crm_staging_settings WHERE id = 1`,
  );
  if (!rows[0]?.enabled) throw new Error("CRM 360 staging controls are off. Enable the private staging pilot first.");
}

export async function getAi360CrmSettings() {
  await ensureAi360CrmSchema();
  const { rows } = await pool.query<{ enabled: boolean; updated_by: string; updated_at: Date }>(
    `SELECT enabled, updated_by, updated_at FROM ai360_crm_staging_settings WHERE id = 1`,
  );
  return {
    enabled: Boolean(rows[0]?.enabled),
    updatedBy: rows[0]?.updated_by ?? "system",
    updatedAt: rows[0]?.updated_at?.toISOString() ?? null,
    liveExecution: false as const,
    notifications: false as const,
    externalOutreach: false as const,
  };
}

export async function setAi360CrmEnabled(enabled: boolean, actorRef: string) {
  await ensureAi360CrmSchema();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE ai360_crm_staging_settings
          SET enabled = $1, updated_by = $2, updated_at = now()
        WHERE id = 1`,
      [enabled, actorRef.slice(0, 120)],
    );
    await client.query(
      `INSERT INTO ai360_crm_control_events (enabled, actor_ref) VALUES ($1,$2)`,
      [enabled, actorRef.slice(0, 120)],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return getAi360CrmSettings();
}

function serializeTask(row: Record<string, unknown>, now: Date) {
  const dueAt = new Date(row.due_at as string | Date);
  const status = String(row.status);
  const evidenceRefs = Array.isArray(row.evidence_refs)
    ? row.evidence_refs
    : typeof row.evidence_refs === "string"
      ? JSON.parse(row.evidence_refs)
      : [];
  return {
    id: String(row.id),
    gymId: Number(row.gym_id),
    fixtureId: String(row.fixture_id),
    taskKind: String(row.task_kind),
    title: String(row.title),
    status,
    assigneeRef: String(row.assignee_ref),
    assigneeName: String(row.assignee_name),
    assigneeRole: String(row.assignee_role),
    dueAt: dueAt.toISOString(),
    nextAction: String(row.next_action),
    blocker: String(row.blocker ?? ""),
    evidenceRefs: evidenceRefs as string[],
    createdBy: String(row.created_by),
    acknowledgedBy: (row.acknowledged_by as string | null) ?? null,
    acknowledgedAt: row.acknowledged_at ? new Date(row.acknowledged_at as string | Date).toISOString() : null,
    closedBy: (row.closed_by as string | null) ?? null,
    verifiedBy: (row.verified_by as string | null) ?? null,
    closedAt: row.closed_at ? new Date(row.closed_at as string | Date).toISOString() : null,
    createdAt: new Date(row.created_at as string | Date).toISOString(),
    updatedAt: new Date(row.updated_at as string | Date).toISOString(),
    overdue: !["closed", "cancelled"].includes(status) && dueAt.getTime() < now.getTime(),
  };
}

const TASK_SELECT = `
  SELECT id, gym_id, fixture_id, task_kind, title, status, assignee_ref, assignee_name,
         assignee_role, due_at, next_action, blocker, evidence_refs, created_by,
         acknowledged_by, acknowledged_at, closed_by, verified_by, closed_at, created_at, updated_at
    FROM ai360_crm_work_items`;

export async function listAi360CrmBoard(gymId: number, now = new Date()) {
  await ensureAi360CrmSchema();
  assertBranch(gymId);
  const [settings, taskRows, assignmentRows, routingRows, controlRows] = await Promise.all([
    getAi360CrmSettings(),
    pool.query(`${TASK_SELECT} WHERE gym_id = $1 ORDER BY due_at ASC, id ASC LIMIT 200`, [gymId]),
    pool.query(
      `SELECT fixture_id, assignee_ref, assignee_name, assignee_role, assignment_reason, source_created_at, assigned_at
         FROM ai360_crm_lead_assignments WHERE gym_id = $1 ORDER BY assigned_at DESC`,
      [gymId],
    ),
    pool.query(
      `SELECT fixture_id, result, detail, assignee_ref, actor_ref, created_at
         FROM ai360_crm_routing_events WHERE gym_id = $1 ORDER BY created_at DESC, id DESC LIMIT 50`,
      [gymId],
    ),
    pool.query(
      `SELECT enabled, actor_ref, created_at
         FROM ai360_crm_control_events ORDER BY created_at DESC, id DESC LIMIT 50`,
    ),
  ]);
  const fixtures = AI360_CRM_FIXTURES.filter((fixture) => fixture.gymId === gymId);
  const { manager, exception } = resolveUniqueBranchManager(AI360_CRM_ROSTER, gymId);
  const tasks = taskRows.rows.map((row) => serializeTask(row as Record<string, unknown>, now));
  const assignmentMap = new Map(assignmentRows.rows.map((row) => [row.fixture_id, row]));
  const routing = fixtures
    .filter((fixture) => fixture.kind === "lead")
    .map((fixture) => {
      const existing = assignmentMap.get(fixture.id);
      const assignment = routeSyntheticLead({
        fixture,
        roster: AI360_CRM_ROSTER,
        roundRobinIndex: 0,
        existingAssigneeRef: existing?.assignee_ref ?? null,
      });
      return {
        fixtureId: fixture.id,
        label: fixture.label,
        currentOwnerRef: fixture.ownerRef,
        ownerEvidence: fixture.ownerEvidence,
        duplicate: fixture.duplicate,
        optedOut: fixture.optedOut,
        backlog: fixture.backlog,
        status: existing ? "assigned" : assignment.status,
        suggestedAssignee: existing
          ? { ref: existing.assignee_ref, name: existing.assignee_name, role: existing.assignee_role }
          : assignment.status === "assigned"
            ? { ref: assignment.assignee.ref, name: assignment.assignee.name, role: assignment.assignee.role }
            : assignment.status === "manager_review" && assignment.manager
              ? { ref: assignment.manager.ref, name: assignment.manager.name, role: assignment.manager.role }
              : null,
        detail: existing?.assignment_reason ?? (assignment.status === "assigned" || assignment.status === "preserved"
          ? "Existing owner is preserved or a synthetic round-robin candidate is ready."
          : assignment.reason),
      };
    });
  const overdueTasks = tasks.filter((task) => task.overdue);
  const actionFixtures = fixtures.filter((fixture) => fixture.nextActionDue);
  const renewalFixtures = fixtures.filter((fixture) => fixture.kind === "renewal" && fixture.renewalDue);
  const exceptions = exception ? [{ gymId, code: exception, detail: exception === "missing_manager" ? "No active unique branch manager exists in the fixture roster." : "More than one active branch manager exists in the fixture roster." }] : [];
  return {
    enabled: settings.enabled,
    settings,
    timezone: "Asia/Kolkata" as const,
    branches: AI360_CRM_BRANCHES.map(({ gymId: branchGymId, name }) => ({ gymId: branchGymId, name })),
    roster: AI360_CRM_ROSTER.filter((person) => person.gymId === gymId),
    manager: manager ? { ref: manager.ref, name: manager.name, role: manager.role } : null,
    rosterExceptions: exceptions,
    fixtures: fixtures.map((fixture) => ({
      id: fixture.id,
      label: fixture.label,
      kind: fixture.kind,
      evidenceRefs: fixture.evidenceRefs,
      createdAt: fixture.createdAt,
      nextActionDue: fixture.nextActionDue,
      renewalDue: fixture.renewalDue,
    })),
    tasks,
    routing,
    routingEvents: routingRows.rows.map((row) => ({
      fixtureId: row.fixture_id,
      result: row.result,
      detail: row.detail,
      assigneeRef: row.assignee_ref,
      actorRef: row.actor_ref,
      createdAt: new Date(row.created_at).toISOString(),
    })),
    controlEvents: controlRows.rows.map((row) => ({
      event: row.enabled ? "staging_enabled" : "staging_disabled",
      actorRef: row.actor_ref,
      createdAt: new Date(row.created_at).toISOString(),
    })),
    assignments: assignmentRows.rows.map((row) => ({
      fixtureId: row.fixture_id,
      assigneeRef: row.assignee_ref,
      assigneeName: row.assignee_name,
      assigneeRole: row.assignee_role,
      reason: row.assignment_reason,
      sourceCreatedAt: new Date(row.source_created_at).toISOString(),
      assignedAt: new Date(row.assigned_at).toISOString(),
    })),
    report: {
      overdueTasks: overdueTasks.length,
      missedNextActions: actionFixtures.length,
      renewalReviewsDue: renewalFixtures.length,
      openTasks: tasks.filter((task) => !["closed", "cancelled"].includes(task.status)).length,
      closedTasks: tasks.filter((task) => task.status === "closed").length,
      staffedEscalationThresholds: [5, 15, 30, 60, 120],
    },
  };
}

export async function createAi360CrmWorkItem(input: {
  gymId: number;
  fixtureId: string;
  taskKind: "staff_review" | "lead_followup" | "renewal_review";
  title: string;
  assigneeRef?: string;
  dueAt: string;
  nextAction: string;
  evidenceRefs: string[];
  actorRef: string;
}) {
  await assertEnabled();
  const fixture = fixtureFor(input.gymId, input.fixtureId);
  if ((input.taskKind === "renewal_review") !== (fixture.kind === "renewal")) {
    throw new Error("Task type does not match the selected synthetic record.");
  }
  if ((input.taskKind === "staff_review") !== (fixture.kind === "staff_review")) {
    throw new Error("Staff review tasks must use the staff-review fixtures.");
  }
  if (input.evidenceRefs.some((ref) => !fixture.evidenceRefs.includes(ref))) {
    throw new Error("Evidence references must point to this synthetic fixture.");
  }
  if (!input.evidenceRefs.length) throw new Error("At least one synthetic evidence reference is required.");
  const dueAt = new Date(input.dueAt);
  if (Number.isNaN(dueAt.getTime())) throw new Error("Provide a valid IST deadline.");
  const roster = AI360_CRM_ROSTER.filter((person) => person.gymId === input.gymId);
  let assignee = input.assigneeRef
    ? roster.find((person) => person.ref === input.assigneeRef && person.active)
    : undefined;
  if (input.assigneeRef && !assignee) throw new Error("Assignee must be active in the selected branch fixture roster.");
  if (!assignee && fixture.kind === "staff_review") {
    const result = resolveUniqueBranchManager(roster, input.gymId);
    if (!result.manager) throw new Error(result.exception === "missing_manager" ? "No unique active branch manager; task not assigned." : "Multiple active branch managers; task not assigned.");
    assignee = result.manager;
  }
  if (!assignee && fixture.kind === "lead") {
    const result = routeSyntheticLead({ fixture, roster, roundRobinIndex: 0 });
    if (result.status === "manager_review" || result.status === "suppressed") throw new Error(result.reason);
    if (result.status !== "assigned") throw new Error("Lead fixture cannot be routed.");
    assignee = result.assignee;
  }
  if (!assignee && fixture.ownerRef) assignee = roster.find((person) => person.ref === fixture.ownerRef);
  if (!assignee) {
    const result = resolveUniqueBranchManager(roster, input.gymId);
    if (!result.manager) throw new Error(result.exception === "missing_manager" ? "No unique active branch manager; task not assigned." : "Multiple active branch managers; task not assigned.");
    assignee = result.manager;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `INSERT INTO ai360_crm_work_items
        (gym_id, fixture_id, task_kind, title, assignee_ref, assignee_name, assignee_role, due_at, next_action, evidence_refs, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)
       ON CONFLICT (gym_id, fixture_id, task_kind) DO NOTHING
       RETURNING id, gym_id, fixture_id, task_kind, title, status, assignee_ref, assignee_name,
                 assignee_role, due_at, next_action, blocker, evidence_refs, created_by,
                 acknowledged_by, acknowledged_at, closed_by, verified_by, closed_at, created_at, updated_at`,
      [
        input.gymId, input.fixtureId, input.taskKind, input.title.trim(), assignee.ref, assignee.name,
        assignee.role, dueAt.toISOString(), input.nextAction.trim(), JSON.stringify(input.evidenceRefs), input.actorRef.slice(0, 120),
      ],
    );
    if (!rows[0]) throw new Error("A task already exists for this fixture and task type.");
    const task = rows[0] as Record<string, unknown>;
    await appendWorkItemEvent(client, {
      workItemId: String(task.id),
      gymId: input.gymId,
      fixtureId: input.fixtureId,
      event: "created",
      actorRef: input.actorRef,
      detail: `Assigned to ${assignee.name}; deadline ${dueAt.toISOString()}.`,
      evidenceRefs: input.evidenceRefs,
    });
    await client.query("COMMIT");
    return serializeTask(task, new Date());
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function appendWorkItemEvent(
  client: PoolClient,
  input: { workItemId: string; gymId: number; fixtureId: string; event: string; actorRef: string; detail: string; evidenceRefs: string[] },
) {
  await client.query(
    `INSERT INTO ai360_crm_work_item_events
      (work_item_id, gym_id, fixture_id, event_type, actor_ref, detail, evidence_refs)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [input.workItemId, input.gymId, input.fixtureId, input.event, input.actorRef.slice(0, 120), input.detail.slice(0, 2000), JSON.stringify(input.evidenceRefs)],
  );
}

export async function actOnAi360CrmWorkItem(input: {
  gymId: number;
  taskId: string;
  action: "acknowledge" | "block" | "resume" | "update" | "close";
  actorRef: string;
  note?: string;
  blocker?: string;
  dueAt?: string;
  nextAction?: string;
  evidenceRefs?: string[];
  verifierRef?: string;
}) {
  await assertEnabled();
  assertBranch(input.gymId);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `${TASK_SELECT} WHERE id = $1 AND gym_id = $2 FOR UPDATE`,
      [input.taskId, input.gymId],
    );
    const task = rows[0] as Record<string, unknown> | undefined;
    if (!task) throw new Error("Task not found in this branch.");
    if (["closed", "cancelled"].includes(String(task.status))) throw new Error("Closed tasks cannot be changed.");
    const fixture = fixtureFor(input.gymId, String(task.fixture_id));
    const roster = AI360_CRM_ROSTER.filter((person) => person.gymId === input.gymId);
    const actor = roster.find((person) => person.ref === input.actorRef && person.active);
    if (!actor) throw new Error("Actor must be active in the selected branch fixture roster.");
    const assignedRef = String(task.assignee_ref);
    let status = String(task.status);
    let acknowledgedBy = task.acknowledged_by as string | null;
    let acknowledgedAt = task.acknowledged_at as Date | null;
    let closedBy = task.closed_by as string | null;
    let verifiedBy = task.verified_by as string | null;
    let closedAt = task.closed_at as Date | null;
    let blocker = String(task.blocker ?? "");
    let dueAt = input.dueAt ? new Date(input.dueAt) : new Date(task.due_at as Date);
    let nextAction = input.nextAction ?? String(task.next_action);
    let evidenceRefs = input.evidenceRefs ?? (Array.isArray(task.evidence_refs) ? task.evidence_refs as string[] : []);
    if (input.dueAt && Number.isNaN(dueAt.getTime())) throw new Error("Provide a valid IST deadline.");
    if (evidenceRefs.some((ref) => !fixture.evidenceRefs.includes(ref))) throw new Error("Evidence references must point to this synthetic fixture.");

    if (input.action === "acknowledge") {
      if (input.actorRef !== assignedRef) throw new Error("Only the named assignee can acknowledge this task.");
      if (status === "acknowledged") {
        await client.query("COMMIT");
        return serializeTask(task, new Date());
      }
      status = "acknowledged";
      acknowledgedBy = input.actorRef;
      acknowledgedAt = new Date();
    } else if (input.action === "block") {
      if (input.actorRef !== assignedRef && !["sales_manager", "club_manager", "coo", "private_md"].includes(actor.role)) {
        throw new Error("Only the assignee or an authorized manager can record a blocker.");
      }
      if (!input.blocker?.trim()) throw new Error("A blocker description is required.");
      status = "blocked";
      blocker = input.blocker.trim();
    } else if (input.action === "resume") {
      if (input.actorRef !== assignedRef && !["sales_manager", "club_manager", "coo", "private_md"].includes(actor.role)) {
        throw new Error("Only the assignee or an authorized manager can resume this task.");
      }
      if (status !== "blocked") throw new Error("Only blocked tasks can be resumed.");
      status = acknowledgedAt ? "acknowledged" : "open";
      blocker = "";
    } else if (input.action === "update") {
      if (input.actorRef !== assignedRef && !["sales_manager", "club_manager", "coo", "private_md"].includes(actor.role)) {
        throw new Error("Only the assignee or an authorized manager can update this task.");
      }
      if (!nextAction.trim()) throw new Error("A next action is required.");
    } else {
      const verifierRef = input.verifierRef || input.actorRef;
      if (input.actorRef !== verifierRef) throw new Error("The authenticated actor must match the independent verifier.");
      const closure = canCloseAi360Task({
        assigneeRef: assignedRef,
        verifierRef,
        evidenceRefs,
        allowedEvidenceRefs: fixture.evidenceRefs,
        roster,
        gymId: input.gymId,
      });
      if (!closure.ok) throw new Error(closure.reason);
      status = "closed";
      closedBy = input.actorRef;
      verifiedBy = verifierRef;
      closedAt = new Date();
      blocker = "";
    }

    const { rows: updatedRows } = await client.query(
      `UPDATE ai360_crm_work_items
          SET status = $1, blocker = $2, due_at = $3, next_action = $4, evidence_refs = $5::jsonb,
              acknowledged_by = $6, acknowledged_at = $7, closed_by = $8, verified_by = $9,
              closed_at = $10, updated_at = now()
        WHERE id = $11 AND gym_id = $12
        RETURNING id, gym_id, fixture_id, task_kind, title, status, assignee_ref, assignee_name,
                  assignee_role, due_at, next_action, blocker, evidence_refs, created_by,
                  acknowledged_by, acknowledged_at, closed_by, verified_by, closed_at, created_at, updated_at`,
      [
        status, blocker, dueAt.toISOString(), nextAction.trim(), JSON.stringify(evidenceRefs),
        acknowledgedBy, acknowledgedAt, closedBy, verifiedBy, closedAt, input.taskId, input.gymId,
      ],
    );
    await appendWorkItemEvent(client, {
      workItemId: input.taskId,
      gymId: input.gymId,
      fixtureId: String(task.fixture_id),
      event: input.action,
      actorRef: input.actorRef,
      detail: input.note?.trim() || input.blocker?.trim() || `Status changed to ${status}.`,
      evidenceRefs,
    });
    await client.query("COMMIT");
    return serializeTask(updatedRows[0] as Record<string, unknown>, new Date());
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function listAi360CrmWorkItemEvents(gymId: number, taskId?: string) {
  await ensureAi360CrmSchema();
  assertBranch(gymId);
  const { rows } = await pool.query(
    `SELECT id, work_item_id, fixture_id, event_type, actor_ref, detail, evidence_refs, created_at
       FROM ai360_crm_work_item_events
      WHERE gym_id = $1 AND ($2::bigint IS NULL OR work_item_id = $2)
      ORDER BY created_at DESC, id DESC LIMIT 200`,
    [gymId, taskId ?? null],
  );
  return rows.map((row) => ({
    id: String(row.id),
    workItemId: String(row.work_item_id),
    fixtureId: row.fixture_id,
    event: row.event_type,
    actorRef: row.actor_ref,
    detail: row.detail,
    evidenceRefs: row.evidence_refs,
    createdAt: new Date(row.created_at).toISOString(),
  }));
}

export async function routeAi360SyntheticLead(input: { gymId: number; fixtureId: string; actorRef: string }) {
  await assertEnabled();
  const fixture = fixtureFor(input.gymId, input.fixtureId);
  const existing = await pool.query(
    `SELECT assignee_ref, assignee_name, assignee_role, assignment_reason
       FROM ai360_crm_lead_assignments WHERE gym_id = $1 AND fixture_id = $2`,
    [input.gymId, input.fixtureId],
  );
  if (existing.rows[0]) {
    const row = existing.rows[0];
    return {
      status: "already_assigned" as const,
      assignment: { ref: row.assignee_ref, name: row.assignee_name, role: row.assignee_role },
      detail: "Existing assignment is preserved; retry did not change ownership.",
    };
  }
  const roster = AI360_CRM_ROSTER.filter((person) => person.gymId === input.gymId);
  const precheck = routeSyntheticLead({ fixture, roster, roundRobinIndex: 0 });
  if (precheck.status === "preserved") {
    const detail = `Verified existing owner ${precheck.assigneeRef} is preserved; reassignment was skipped.`;
    await recordRoutingEvent(input, precheck.status, detail, precheck.assigneeRef);
    return { status: "preserved" as const, assignment: null, detail };
  }
  if (precheck.status === "suppressed") {
    await recordRoutingEvent(input, precheck.status, precheck.reason, null);
    return { status: precheck.status, assignment: null, detail: precheck.reason };
  }
  if (precheck.status === "manager_review") {
    const detail = precheck.manager
      ? `${precheck.reason} Queue only for ${precheck.manager.name}.`
      : `${precheck.reason} No assignment was made; roster exception requires MD review.`;
    await recordRoutingEvent(input, "manager_review", detail, precheck.manager?.ref ?? null);
    return { status: "manager_review" as const, assignment: precheck.manager, detail };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`ai360-crm-round-robin:${input.gymId}`]);
    await client.query(
      `INSERT INTO ai360_crm_round_robin (gym_id, next_index) VALUES ($1, 0) ON CONFLICT (gym_id) DO NOTHING`,
      [input.gymId],
    );
    const cursor = await client.query<{ next_index: number }>(
      `SELECT next_index FROM ai360_crm_round_robin WHERE gym_id = $1 FOR UPDATE`,
      [input.gymId],
    );
    const outcome = routeSyntheticLead({ fixture, roster, roundRobinIndex: cursor.rows[0]?.next_index ?? 0 });
    if (outcome.status !== "assigned") {
      await client.query("COMMIT");
      const detail = outcome.status === "manager_review" || outcome.status === "suppressed" ? outcome.reason : "Lead fixture cannot be routed.";
      return { status: outcome.status, assignment: null, detail };
    }
    const inserted = await client.query(
      `INSERT INTO ai360_crm_lead_assignments
        (gym_id, fixture_id, assignee_ref, assignee_name, assignee_role, assignment_reason, source_created_at, actor_ref)
       VALUES ($1,$2,$3,$4,$5,'new unique fixture; owner reconciled before assignment',$6,$7)
       ON CONFLICT (gym_id, fixture_id) DO NOTHING
       RETURNING fixture_id`,
      [input.gymId, input.fixtureId, outcome.assignee.ref, outcome.assignee.name, outcome.assignee.role, fixture.createdAt, input.actorRef.slice(0, 120)],
    );
    if (!inserted.rowCount) {
      const current = await client.query(
        `SELECT assignee_ref, assignee_name, assignee_role, assignment_reason
           FROM ai360_crm_lead_assignments WHERE gym_id = $1 AND fixture_id = $2`,
        [input.gymId, input.fixtureId],
      );
      await client.query("COMMIT");
      const row = current.rows[0];
      return {
        status: "already_assigned" as const,
        assignment: row ? { ref: row.assignee_ref, name: row.assignee_name, role: row.assignee_role } : null,
        detail: "Concurrent assignment already claimed this fixture; existing owner is preserved.",
      };
    }
    await client.query(
      `UPDATE ai360_crm_round_robin SET next_index = $2, updated_at = now() WHERE gym_id = $1`,
      [input.gymId, outcome.nextIndex],
    );
    await client.query(
      `INSERT INTO ai360_crm_routing_events (gym_id, fixture_id, result, detail, assignee_ref, actor_ref)
       VALUES ($1,$2,'assigned','New unique fixture assigned by branch-local round robin.',$3,$4)`,
      [input.gymId, input.fixtureId, outcome.assignee.ref, input.actorRef.slice(0, 120)],
    );
    await client.query("COMMIT");
    return { status: "assigned" as const, assignment: outcome.assignee, detail: "Assigned once using the branch fixture roster. No notifications were sent." };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function recordRoutingEvent(
  input: { gymId: number; fixtureId: string; actorRef: string },
  status: string,
  detail: string,
  assigneeRef: string | null,
) {
  await pool.query(
    `INSERT INTO ai360_crm_routing_events (gym_id, fixture_id, result, detail, assignee_ref, actor_ref)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [input.gymId, input.fixtureId, status, detail, assigneeRef, input.actorRef.slice(0, 120)],
  );
}

export function ai360CrmStoreInternals() {
  return { fixtureFor, serializeTask };
}
