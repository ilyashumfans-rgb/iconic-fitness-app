import { Router } from "express";
import { adminsTable, db, gymsTable } from "@workspace/db";
import { z } from "zod/v4";
import {
  ApproveAi360WorkflowRunBody,
  ApproveAi360WorkflowRunParams,
  ApproveAi360WorkflowRunResponse,
  GetAi360StaffWorkshopJobsQueryParams,
  GetAi360StaffWorkshopJobsResponse,
  GetAi360WorkflowCentreQueryParams,
  GetAi360WorkflowCentreResponse,
  RunAi360WorkflowDryRunBody,
  RunAi360WorkflowDryRunResponse,
  ScheduleAi360StaffWorkshopBody,
  ScheduleAi360StaffWorkshopResponse,
  SetAi360WorkflowControlBody,
  SetAi360WorkflowControlParams,
  SetAi360WorkflowControlResponse,
} from "@workspace/api-zod";
import { eq } from "drizzle-orm";
import { requireSuperAdmin } from "../lib/adminAuth";
import {
  AI360_SCENARIOS,
  AI360_STAGING_BRANCHES,
  getAi360Scenario,
  isAi360PilotBranch,
  isAi360WorkflowId,
} from "../lib/ai360Workflows";
import {
  approveWorkflowRun,
  listWorkflowAudit,
  listWorkflowRuns,
  runWorkflowDryRun,
  setWorkflowPaused,
  stagingWorkflowCatalog,
  workflowControls,
} from "../lib/ai360WorkflowStore";
import {
  actOnAi360CrmWorkItem,
  createAi360CrmWorkItem,
  getAi360CrmSettings,
  listAi360CrmBoard,
  listAi360CrmWorkItemEvents,
  routeAi360SyntheticLead,
  setAi360CrmEnabled,
} from "../lib/ai360CrmStore";
import { enqueueAi360WorkshopRun } from "../lib/ai360Workshop";
import { PostgresAi360WorkshopStore } from "../lib/ai360WorkshopStore";

const router = Router();
const loadAdminRole = async (id: number) => {
  const [row] = await db.select({ role: adminsTable.role }).from(adminsTable).where(eq(adminsTable.id, id)).limit(1);
  return row?.role;
};
const mdOnly = requireSuperAdmin(loadAdminRole);

router.use("/admin/ai360", (req, res, next) => {
  if (process.env.NODE_ENV === "production") {
    res.status(404).json({ error: "Not found" });
    return;
  }
  mdOnly(req, res, next);
});

const crmGymId = z.number().int().refine((id) => id === 15 || id === 20);
const crmWorkItemInput = z.object({
  gymId: crmGymId,
  fixtureId: z.string().min(1).max(100),
  taskKind: z.enum(["staff_review", "lead_followup", "renewal_review"]),
  title: z.string().trim().min(3).max(200),
  assigneeRef: z.string().min(1).max(120).optional(),
  dueAt: z.string().datetime({ offset: true }),
  nextAction: z.string().trim().min(3).max(1000),
  evidenceRefs: z.array(z.string().min(1).max(160)).min(1).max(10),
}).strict();
const crmWorkItemActionInput = z.object({
  gymId: crmGymId,
  action: z.enum(["acknowledge", "block", "resume", "update", "close"]),
  actorRef: z.string().min(1).max(120),
  note: z.string().max(1000).optional(),
  blocker: z.string().max(1000).optional(),
  dueAt: z.string().datetime({ offset: true }).optional(),
  nextAction: z.string().trim().min(3).max(1000).optional(),
  evidenceRefs: z.array(z.string().min(1).max(160)).max(10).optional(),
  verifierRef: z.string().min(1).max(120).optional(),
}).strict();
const crmRoutingInput = z.object({
  gymId: crmGymId,
  fixtureId: z.string().min(1).max(100),
}).strict();
const crmSettingsInput = z.object({ enabled: z.boolean() }).strict();
const workshopStore = new PostgresAi360WorkshopStore();

function crmActionStatus(message: string) {
  if (/not found|not available in this branch/i.test(message)) return 404;
  if (/off\. Enable|already exists|cannot be changed|already assigned/i.test(message)) return 409;
  return 400;
}

router.get("/admin/ai360/crm/settings", async (_req, res): Promise<void> => {
  res.json(await getAi360CrmSettings());
});

router.patch("/admin/ai360/crm/settings", async (req, res): Promise<void> => {
  const parsed = crmSettingsInput.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide a valid staging-only setting." });
    return;
  }
  const actor = req.session.adminName || `admin#${req.session.adminId}`;
  res.json(await setAi360CrmEnabled(parsed.data.enabled, actor));
});

router.get("/admin/ai360/crm/work-items", async (req, res): Promise<void> => {
  const gymId = Number(req.query.gymId);
  if (!Number.isInteger(gymId)) {
    res.status(400).json({ error: "Choose one of the two pilot branches." });
    return;
  }
  const branch = await verifiedBranch(gymId);
  if (!branch) {
    res.status(404).json({ error: "The configured pilot branch identity could not be verified." });
    return;
  }
  res.json(await listAi360CrmBoard(gymId));
});

router.post("/admin/ai360/crm/work-items", async (req, res): Promise<void> => {
  const parsed = crmWorkItemInput.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide a valid synthetic record, assignment, IST deadline, next action, and evidence." });
    return;
  }
  const branch = await verifiedBranch(parsed.data.gymId);
  if (!branch) {
    res.status(404).json({ error: "The configured pilot branch identity could not be verified." });
    return;
  }
  try {
    const task = await createAi360CrmWorkItem({
      ...parsed.data,
      actorRef: req.session.adminName || `admin#${req.session.adminId}`,
    });
    res.status(201).json({ task });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create the staging task.";
    res.status(crmActionStatus(message)).json({ error: message });
  }
});

router.post("/admin/ai360/crm/work-items/:taskId/actions", async (req, res): Promise<void> => {
  const taskId = Array.isArray(req.params.taskId) ? req.params.taskId[0] : req.params.taskId;
  const parsed = crmWorkItemActionInput.safeParse(req.body);
  if (!/^\d+$/.test(taskId) || !parsed.success) {
    res.status(400).json({ error: "Provide a valid task and action." });
    return;
  }
  const branch = await verifiedBranch(parsed.data.gymId);
  if (!branch) {
    res.status(404).json({ error: "The configured pilot branch identity could not be verified." });
    return;
  }
  try {
    const task = await actOnAi360CrmWorkItem({
      ...parsed.data,
      taskId,
      actorRef: parsed.data.actorRef,
    });
    res.json({ task });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update the staging task.";
    res.status(crmActionStatus(message)).json({ error: message });
  }
});

router.get("/admin/ai360/crm/work-item-events", async (req, res): Promise<void> => {
  const taskId = String(req.query.taskId ?? "");
  const gymId = Number(req.query.gymId);
  if (!/^\d+$/.test(taskId) || !Number.isInteger(gymId)) {
    res.status(400).json({ error: "Choose a valid branch and task." });
    return;
  }
  const branch = await verifiedBranch(gymId);
  if (!branch) {
    res.status(404).json({ error: "The configured pilot branch identity could not be verified." });
    return;
  }
  res.json({ events: await listAi360CrmWorkItemEvents(gymId, taskId) });
});

router.post("/admin/ai360/crm/route-lead", async (req, res): Promise<void> => {
  const parsed = crmRoutingInput.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide a synthetic lead fixture from one of the pilot branches." });
    return;
  }
  const branch = await verifiedBranch(parsed.data.gymId);
  if (!branch) {
    res.status(404).json({ error: "The configured pilot branch identity could not be verified." });
    return;
  }
  try {
    res.json(await routeAi360SyntheticLead({
      ...parsed.data,
      actorRef: req.session.adminName || `admin#${req.session.adminId}`,
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not route the synthetic lead.";
    res.status(crmActionStatus(message)).json({ error: message });
  }
});

async function verifiedBranch(gymId: number) {
  const configured = AI360_STAGING_BRANCHES.find((branch) => branch.gymId === gymId);
  if (!configured || !isAi360PilotBranch(gymId)) return null;
  const [gym] = await db
    .select({ id: gymsTable.id, name: gymsTable.name })
    .from(gymsTable)
    .where(eq(gymsTable.id, gymId))
    .limit(1);
  if (!gym || !configured.expectedName.test(gym.name)) return null;
  return gym;
}

function dateRange(from?: Date, to?: Date) {
  const start = from ? new Date(`${from.toISOString().slice(0, 10)}T00:00:00+05:30`) : undefined;
  const toExclusive = to
    ? new Date(new Date(`${to.toISOString().slice(0, 10)}T00:00:00+05:30`).getTime() + 24 * 60 * 60_000)
    : undefined;
  return { from: start, toExclusive };
}

function parseDateQuery(value: unknown): Date | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(Number.NaN);
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return parsed.toISOString().slice(0, 10) === value ? parsed : new Date(Number.NaN);
}

router.get("/admin/ai360/workflows", async (req, res): Promise<void> => {
  const rawQuery = req.query as Record<string, unknown>;
  const parsed = GetAi360WorkflowCentreQueryParams.safeParse({
    ...rawQuery,
    gymId: Number(rawQuery.gymId),
    limit: rawQuery.limit === undefined ? undefined : Number(rawQuery.limit),
    from: parseDateQuery(rawQuery.from),
    to: parseDateQuery(rawQuery.to),
  });
  if (!parsed.success) {
    res.status(400).json({ error: "Choose a valid pilot branch and date range." });
    return;
  }
  const { gymId, from, to, role, limit } = parsed.data;
  if (from && to && from.getTime() > to.getTime()) {
    res.status(400).json({ error: "The start date must not be after the end date." });
    return;
  }
  const branch = await verifiedBranch(gymId);
  if (!branch) {
    res.status(404).json({ error: "The configured pilot branch identity could not be verified." });
    return;
  }
  const range = dateRange(from, to);
  const [controls, runs, audit] = await Promise.all([
    workflowControls(gymId),
    listWorkflowRuns({ gymId, ...range, role: role || null, limit }),
    listWorkflowAudit({ gymId, ...range, limit }),
  ]);
  const workflows = stagingWorkflowCatalog();
  res.json(GetAi360WorkflowCentreResponse.parse({
    mode: "private-development-staging",
    timezone: "Asia/Kolkata",
    branch: { gymId, name: branch.name },
    workflows,
    scenarios: AI360_SCENARIOS.map(({ id, label }) => ({ id, label })),
    controls,
    runs,
    audit,
    counts: {
      total: workflows.length,
      dryRunReady: workflows.filter((item) => item.dryRunStatus === "ready").length,
      dependencyBlocked: workflows.filter((item) => item.dryRunStatus === "blocked").length,
      liveBlocked: workflows.length,
    },
  }));
});

router.post("/admin/ai360/workflows/runs", async (req, res): Promise<void> => {
  const parsed = RunAi360WorkflowDryRunBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Choose a workflow, fixture, pilot branch, and valid retry key." });
    return;
  }
  const branch = await verifiedBranch(parsed.data.gymId);
  if (!branch) {
    res.status(404).json({ error: "The configured pilot branch identity could not be verified." });
    return;
  }
  if (!isAi360WorkflowId(parsed.data.workflowId) || !getAi360Scenario(parsed.data.scenarioId)) {
    res.status(400).json({ error: "Choose a workflow and synthetic fixture from the staging catalogue." });
    return;
  }
  try {
    const result = await runWorkflowDryRun({ ...parsed.data, actorAdminId: req.session.adminId! });
    if (!result) {
      res.status(500).json({ error: "The staging run could not be recorded." });
      return;
    }
    res.json(RunAi360WorkflowDryRunResponse.parse(result));
  } catch (error) {
    const message = error instanceof Error ? error.message : "The staging run failed.";
    const status = message.includes("retry key") ? 409 : 500;
    if (status === 500) req.log.error({ error }, "AI 360 staging dry-run failed");
    res.status(status).json({ error: message });
  }
});

router.get("/admin/ai360/workshop/jobs", async (req, res): Promise<void> => {
  const parsed = GetAi360StaffWorkshopJobsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Choose a valid pilot branch, run, or job limit." });
    return;
  }
  if (parsed.data.gymId !== undefined && !(await verifiedBranch(parsed.data.gymId))) {
    res.status(404).json({ error: "The configured pilot branch identity could not be verified." });
    return;
  }
  const jobs = await workshopStore.list(parsed.data);
  res.json(GetAi360StaffWorkshopJobsResponse.parse({ jobs }));
});

router.post("/admin/ai360/workshop/runs", async (req, res): Promise<void> => {
  const parsed = ScheduleAi360StaffWorkshopBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide a UUID request key for the synthetic staff workshop." });
    return;
  }
  const branches = await Promise.all([verifiedBranch(15), verifiedBranch(20)]);
  if (branches.some((branch) => !branch)) {
    res.status(404).json({ error: "Both configured pilot branch identities must be verified before scheduling." });
    return;
  }
  try {
    const result = await enqueueAi360WorkshopRun(
      workshopStore,
      parsed.data.requestKey,
      req.session.adminId!,
    );
    res.status(result.duplicate ? 200 : 202).json(ScheduleAi360StaffWorkshopResponse.parse({
      runId: parsed.data.requestKey,
      duplicate: result.duplicate,
      scheduled: result.jobs.length,
      jobs: result.jobs,
    }));
  } catch (error) {
    req.log.error({ error }, "AI 360 development workshop scheduling failed");
    res.status(500).json({ error: "The synthetic workshop could not be scheduled." });
  }
});

router.patch("/admin/ai360/workflows/:workflowId/control", async (req, res): Promise<void> => {
  const params = SetAi360WorkflowControlParams.safeParse(req.params);
  const body = SetAi360WorkflowControlBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Choose a valid workflow, pilot branch, and pause setting." });
    return;
  }
  const branch = await verifiedBranch(body.data.gymId);
  if (!branch) {
    res.status(404).json({ error: "The configured pilot branch identity could not be verified." });
    return;
  }
  if (!isAi360WorkflowId(params.data.workflowId)) {
    res.status(400).json({ error: "Choose a workflow from the staging catalogue." });
    return;
  }
  await setWorkflowPaused({
    gymId: body.data.gymId,
    workflowId: params.data.workflowId,
    paused: body.data.paused,
    actorAdminId: req.session.adminId!,
  });
  res.json(SetAi360WorkflowControlResponse.parse({
    workflowId: params.data.workflowId,
    paused: body.data.paused,
  }));
});

router.post("/admin/ai360/workflows/runs/:runId/approve", async (req, res): Promise<void> => {
  const params = ApproveAi360WorkflowRunParams.safeParse(req.params);
  const body = ApproveAi360WorkflowRunBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Provide a valid staging approval item and note." });
    return;
  }
  try {
    const result = await approveWorkflowRun({
      runId: params.data.runId,
      actorAdminId: req.session.adminId!,
      note: body.data.note,
    });
    res.json(ApproveAi360WorkflowRunResponse.parse(result));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Staging approval failed.";
    const status = message.includes("not found") ? 404 : message.includes("does not require") ? 409 : 500;
    if (status === 500) req.log.error({ error }, "AI 360 staging approval failed");
    res.status(status).json({ error: message });
  }
});

export default router;
