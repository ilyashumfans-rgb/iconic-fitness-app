import { Router, type IRouter, type NextFunction, type Request, type Response } from "express";
import { z } from "zod/v4";
import { pool } from "@workspace/db";
import { requireAdmin } from "../lib/adminAuth";
import {
  createLeadFromAiHead,
  createStaffTaskFromAiHead,
  createTechTask,
  ensureAiHeadSchema,
  getAiHeadConfig,
  getBranchPerformance,
  getDailyBriefAndAlerts,
  getExecutiveReport,
  getInventoryMaintenanceReport,
  getRevenueExpenseReport,
  getSalesEnquiriesRenewalsReport,
  getSystemHealthReport,
  listAiHeadInstructions,
  listStaffTasks,
  listTechTasks,
  mintAiHeadToken,
  recordAiHeadAudit,
  submitMdApprovalRequest,
  updateAiHeadConfig,
  verifyAiHeadBearerToken,
  type AiHeadConfig,
  type AiHeadScope,
  type VerifiedAiHeadToken,
} from "../lib/aiHead";
import {
  ensureAiHeadOAuthSchema,
  revokeAllOAuthTokens,
} from "../lib/aiHeadOAuth";
import {
  buildAuthorizationServerMetadata,
  buildProtectedResourceMetadata,
} from "./aiHeadOAuth";
import {
  createOrEditFinanceVoucher,
  ensureWebsiteSeoSchema,
  getWhatsappAndProductionStatus,
  listAndManageComplaints,
  listFinanceRecords,
  listPackagesAndCoupons,
  listWebsitePagesAndSeo,
  listWebsiteReviews,
  manageBranch,
  manageCompanyInstruction,
  manageCoupon,
  manageFaq,
  manageHomeSlide,
  managePackage,
  manageWebsiteReview,
  manageWhatsappAutomation,
  sendWhatsappFromAiHead,
  updateProductionAndTechTask,
  upsertFinanceAccount,
  upsertFinanceVendor,
  upsertWebsitePageAndSeo,
} from "../lib/aiHeadFullManage";
import { getMdReputationDashboard } from "../lib/reputation360";
import { canAccessAi360Branch } from "../lib/ai360Crm";
import {
  actOnAi360CrmWorkItem,
  createAi360CrmWorkItem,
  listAi360CrmBoard,
  listAi360CrmWorkItemEvents,
  routeAi360SyntheticLead,
} from "../lib/ai360CrmStore";

const router: IRouter = Router();

interface AiHeadAuthedRequest extends Request {
  aiHeadToken?: VerifiedAiHeadToken;
  aiHeadConfig?: AiHeadConfig;
}

function getClientIp(req: Request): string {
  return (req.ip ?? req.socket.remoteAddress ?? "unknown").slice(0, 64);
}

function assertAi360McpAccess(req: AiHeadAuthedRequest, gymId: number, requiredScope: "read" | "write") {
  if (!canAccessAi360Branch({
    gymId,
    role: "ai_head",
    scopes: req.aiHeadToken?.scopes,
    requiredScope,
  })) {
    throw new Error("CRM 360 connector access is limited to branches 15 and 20 with the required AI Head scope.");
  }
}

function resolvePublicBaseUrl(req: Request): string {
  if (process.env.NODE_ENV === "production") {
    return "https://iconicfitnessindia.com";
  }
  const proto = req.get("x-forwarded-proto") || req.protocol || "https";
  const host = req.get("x-forwarded-host") || req.get("host") || "iconicfitnessindia.com";
  return `${proto}://${host}`;
}

function setWwwAuthenticateHeader(req: Request, res: Response, scope = "read write mcp") {
  const origin = resolvePublicBaseUrl(req);
  const metadataUrl = `${origin}/api/ai-head/.well-known/oauth-protected-resource`;
  res.setHeader(
    "WWW-Authenticate",
    `Bearer realm="iconic-ai-head", resource_metadata="${metadataUrl}", scope="${scope}"`,
  );
}

function requireAiHeadScope(requiredScope: AiHeadScope, transport: "rest" | "mcp" = "rest") {
  return async (req: AiHeadAuthedRequest, res: Response, next: NextFunction): Promise<void> => {
    const started = Date.now();
    const verified = await verifyAiHeadBearerToken(req.headers.authorization);
    if (!verified.ok) {
      if (verified.status === 401) {
        setWwwAuthenticateHeader(req, res, "read write mcp");
      }
      await recordAiHeadAudit({
        transport,
        method: req.method,
        action: req.path,
        scopeUsed: requiredScope,
        statusCode: verified.status,
        outcome: verified.code,
        summary: verified.message,
        durationMs: Date.now() - started,
        ip: getClientIp(req),
      });
      res.status(verified.status).json({ error: verified.message, code: verified.code });
      return;
    }

    if (!verified.token.scopes.includes(requiredScope)) {
      const msg = `Token "${verified.token.name}" does not have "${requiredScope}" permission.`;
      await recordAiHeadAudit({
        tokenId: verified.token.id,
        tokenName: verified.token.name,
        transport,
        method: req.method,
        action: req.path,
        scopeUsed: requiredScope,
        statusCode: 403,
        outcome: "FORBIDDEN_SCOPE",
        summary: msg,
        durationMs: Date.now() - started,
        ip: getClientIp(req),
      });
      res.status(403).json({ error: msg, code: "FORBIDDEN_SCOPE" });
      return;
    }

    req.aiHeadToken = verified.token;
    req.aiHeadConfig = verified.config;
    next();
  };
}

function buildOpenApiSpec(serverUrl: string) {
  return {
    openapi: "3.1.0",
    info: {
      title: "Iconic Fitness — AI Head Executive API",
      version: "1.0.0",
      description:
        "Secure external API for the OpenAI-powered Iconic Fitness AI Head. Provides company-wide executive reporting, branch performance, read-only revenue/expense & Tally status (CFO-governed), sales/enquiries/renewals, inventory & maintenance, system health, persistent management instructions, MD approval workflow, and scoped write actions for leads & staff tasks.",
    },
    servers: [{ url: serverUrl, description: "Iconic Fitness Live Server" }],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: "http",
          scheme: "bearer",
          description: "Scoped Iconic AI Head Bearer token minted in /admin/ai-head",
        },
      },
    },
    security: [{ BearerAuth: [] }],
    paths: {
      "/api/ai-head/executive-report": {
        get: {
          operationId: "getExecutiveReport",
          summary: "Company-wide executive reporting across CRM, Finance, HR, Operations & Marketing",
          parameters: [
            { name: "range", in: "query", schema: { type: "string", enum: ["today", "7d", "30d", "mtd"], default: "30d" } },
            { name: "gymId", in: "query", schema: { type: "integer" }, description: "Optional branch ID filter" },
          ],
          responses: { "200": { description: "Executive report JSON" } },
        },
      },
      "/api/ai-head/daily-brief": {
        get: {
          operationId: "getDailyExecutiveBrief",
          summary: "Daily executive report and critical business alerts",
          responses: { "200": { description: "Daily brief and active alerts" } },
        },
      },
      "/api/ai-head/branches": {
        get: {
          operationId: "getBranchPerformance",
          summary: "Branch-wise performance monitoring across all Iconic Fitness clubs",
          parameters: [
            { name: "range", in: "query", schema: { type: "string", default: "30d" } },
          ],
          responses: { "200": { description: "Branch performance metrics" } },
        },
      },
      "/api/ai-head/finance-summary": {
        get: {
          operationId: "getRevenueAndExpenseAnalysis",
          summary: "Read-only revenue, expense, voucher, and Tally accounting sync status (CFO-controlled)",
          parameters: [
            { name: "range", in: "query", schema: { type: "string", default: "30d" } },
            { name: "gymId", in: "query", schema: { type: "integer" } },
          ],
          responses: { "200": { description: "Read-only finance and Tally summary" } },
        },
      },
      "/api/ai-head/sales-pipeline": {
        get: {
          operationId: "getSalesEnquiriesRenewals",
          summary: "Sales, enquiries, renewals, retention, and staff performance monitoring",
          parameters: [
            { name: "range", in: "query", schema: { type: "string", default: "30d" } },
            { name: "gymId", in: "query", schema: { type: "integer" } },
          ],
          responses: { "200": { description: "Sales pipeline and renewals report" } },
        },
      },
      "/api/ai-head/inventory-maintenance": {
        get: {
          operationId: "getInventoryAndMaintenance",
          summary: "Equipment maintenance requests, low-stock spare parts, and store inventory",
          responses: { "200": { description: "Inventory and maintenance status" } },
        },
      },
      "/api/ai-head/system-health": {
        get: {
          operationId: "getSystemHealth",
          summary: "Website, API, database latency, and application health monitoring",
          responses: { "200": { description: "System health metrics" } },
        },
      },
      "/api/ai-head/instructions": {
        get: {
          operationId: "getCompanyInstructions",
          summary: "Persistent company knowledge and management instructions",
          responses: { "200": { description: "Active management instructions" } },
        },
      },
      "/api/ai-head/tasks": {
        get: {
          operationId: "listStaffTasks",
          summary: "List recent staff tasks and follow-ups",
          responses: { "200": { description: "Recent staff tasks" } },
        },
        post: {
          operationId: "createStaffTask",
          summary: "Create a staff task (requires write scope; runs in Testing Sandbox until production writes are enabled)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["subject", "description"],
                  properties: {
                    subject: { type: "string" },
                    description: { type: "string" },
                    category: { type: "string", default: "operations" },
                    priority: { type: "string", enum: ["low", "medium", "high", "urgent"], default: "medium" },
                    assigneeRole: { type: "string", default: "staff" },
                    assigneeId: { type: "integer" },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "Created task or sandbox dry-run preview" } },
        },
      },
      "/api/ai-head/leads": {
        post: {
          operationId: "createLead",
          summary: "Create a CRM lead/enquiry (requires write scope; runs in Testing Sandbox until production writes are enabled)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["name", "phone"],
                  properties: {
                    name: { type: "string" },
                    phone: { type: "string" },
                    email: { type: "string" },
                    city: { type: "string", default: "Bengaluru" },
                    gymId: { type: "integer" },
                    kind: { type: "string", default: "general" },
                    message: { type: "string" },
                    notes: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "Created lead or sandbox dry-run preview" } },
        },
      },
      "/api/ai-head/tech-tasks": {
        get: {
          operationId: "listTechnicalTasks",
          summary: "List technical coordination tasks shared with Replit AI",
          responses: { "200": { description: "Technical tasks list" } },
        },
        post: {
          operationId: "createTechnicalTask",
          summary: "Create a technical coordination task for Replit AI",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["title"],
                  properties: {
                    title: { type: "string" },
                    systemArea: { type: "string", default: "platform" },
                    priority: { type: "string", enum: ["low", "medium", "high", "urgent"], default: "medium" },
                    description: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "Technical task created" } },
        },
      },
      "/api/ai-head/approvals": {
        post: {
          operationId: "requestMdApproval",
          summary: "Submit a sensitive action to the MD Approval Queue",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["actionType", "title"],
                  properties: {
                    actionType: { type: "string" },
                    title: { type: "string" },
                    rationale: { type: "string" },
                    payload: { type: "object" },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "Queued for MD approval" } },
        },
      },
    },
  };
}

// ---------- PUBLIC DISCOVERY & HEALTH ----------

router.get("/ai-head/health", async (_req, res) => {
  const config = await getAiHeadConfig();
  res.json({
    ok: !config.emergencyKillSwitch,
    service: "iconic-ai-head",
    transports: ["rest", "openapi-3.1", "mcp-streamable-http"],
    writeMode: config.productionWriteEnabled ? "production" : "testing_sandbox",
    cfoFinancialLock: config.cfoFinancialLock,
    emergencyKillSwitch: config.emergencyKillSwitch,
  });
});

router.get("/ai-head/openapi.json", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(buildOpenApiSpec(resolvePublicBaseUrl(req)));
});

// ---------- AUTHENTICATED READ ENDPOINTS ----------

async function handleReadRoute(
  req: AiHeadAuthedRequest,
  res: Response,
  action: string,
  fn: () => Promise<unknown>,
) {
  const started = Date.now();
  try {
    const data = await fn();
    await recordAiHeadAudit({
      tokenId: req.aiHeadToken?.id,
      tokenName: req.aiHeadToken?.name,
      transport: "rest",
      method: req.method,
      action,
      scopeUsed: "read",
      statusCode: 200,
      outcome: "ok",
      durationMs: Date.now() - started,
      ip: getClientIp(req),
    });
    res.json(data);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load report";
    await recordAiHeadAudit({
      tokenId: req.aiHeadToken?.id,
      tokenName: req.aiHeadToken?.name,
      transport: "rest",
      method: req.method,
      action,
      scopeUsed: "read",
      statusCode: 500,
      outcome: "error",
      summary: message,
      durationMs: Date.now() - started,
      ip: getClientIp(req),
    });
    res.status(500).json({ error: message });
  }
}

router.get("/ai-head/executive-report", requireAiHeadScope("read"), (req: AiHeadAuthedRequest, res) =>
  handleReadRoute(req, res, "executive-report", () =>
    getExecutiveReport(
      typeof req.query.range === "string" ? req.query.range : undefined,
      req.query.gymId ? Number(req.query.gymId) : undefined,
    ),
  ),
);

router.get("/ai-head/daily-brief", requireAiHeadScope("read"), (req: AiHeadAuthedRequest, res) =>
  handleReadRoute(req, res, "daily-brief", () => getDailyBriefAndAlerts()),
);

router.get("/ai-head/branches", requireAiHeadScope("read"), (req: AiHeadAuthedRequest, res) =>
  handleReadRoute(req, res, "branches", () =>
    getBranchPerformance(typeof req.query.range === "string" ? req.query.range : undefined),
  ),
);

router.get("/ai-head/finance-summary", requireAiHeadScope("read"), (req: AiHeadAuthedRequest, res) =>
  handleReadRoute(req, res, "finance-summary", () =>
    getRevenueExpenseReport(
      typeof req.query.range === "string" ? req.query.range : undefined,
      req.query.gymId ? Number(req.query.gymId) : undefined,
    ),
  ),
);

router.get("/ai-head/sales-pipeline", requireAiHeadScope("read"), (req: AiHeadAuthedRequest, res) =>
  handleReadRoute(req, res, "sales-pipeline", () =>
    getSalesEnquiriesRenewalsReport(
      typeof req.query.range === "string" ? req.query.range : undefined,
      req.query.gymId ? Number(req.query.gymId) : undefined,
    ),
  ),
);

router.get("/ai-head/inventory-maintenance", requireAiHeadScope("read"), (req: AiHeadAuthedRequest, res) =>
  handleReadRoute(req, res, "inventory-maintenance", () => getInventoryMaintenanceReport()),
);

router.get("/ai-head/system-health", requireAiHeadScope("read"), (req: AiHeadAuthedRequest, res) =>
  handleReadRoute(req, res, "system-health", () => getSystemHealthReport()),
);

router.get("/ai-head/instructions", requireAiHeadScope("read"), (req: AiHeadAuthedRequest, res) =>
  handleReadRoute(req, res, "instructions", async () => ({ instructions: await listAiHeadInstructions() })),
);

router.get("/ai-head/tasks", requireAiHeadScope("read"), (req: AiHeadAuthedRequest, res) =>
  handleReadRoute(req, res, "tasks.list", async () => ({
    tasks: await listStaffTasks(req.query.limit ? Number(req.query.limit) : 20),
  })),
);

router.get("/ai-head/tech-tasks", requireAiHeadScope("read"), (req: AiHeadAuthedRequest, res) =>
  handleReadRoute(req, res, "tech-tasks.list", async () => ({ techTasks: await listTechTasks() })),
);

// ---------- AUTHENTICATED WRITE ENDPOINTS (SANDBOX-FIRST + GOVERNANCE) ----------

const CreateLeadSchema = z.object({
  name: z.string().min(2).max(120),
  phone: z.string().min(10).max(20),
  email: z.string().optional(),
  city: z.string().optional(),
  gymId: z.number().int().positive().optional(),
  kind: z.string().optional(),
  message: z.string().optional(),
  notes: z.string().optional(),
});

router.post("/ai-head/leads", requireAiHeadScope("write"), async (req: AiHeadAuthedRequest, res) => {
  const started = Date.now();
  const parsed = CreateLeadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid lead payload", details: parsed.error.flatten() });
    return;
  }
  try {
    const config = req.aiHeadConfig ?? (await getAiHeadConfig());
    const result = await createLeadFromAiHead(parsed.data, config);
    await recordAiHeadAudit({
      tokenId: req.aiHeadToken?.id,
      tokenName: req.aiHeadToken?.name,
      transport: "rest",
      method: "POST",
      action: "leads.create",
      scopeUsed: "write",
      statusCode: 201,
      outcome: result.persisted ? "created" : "sandbox_dry_run",
      sandboxMode: !result.persisted,
      summary: `Lead: ${parsed.data.name}`,
      durationMs: Date.now() - started,
      ip: getClientIp(req),
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Could not create lead" });
  }
});

const CreateTaskSchema = z.object({
  subject: z.string().min(3).max(200),
  description: z.string().min(3).max(2000),
  category: z.string().optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  assigneeRole: z.string().optional(),
  assigneeId: z.number().int().positive().optional(),
});

router.post("/ai-head/tasks", requireAiHeadScope("write"), async (req: AiHeadAuthedRequest, res) => {
  const started = Date.now();
  const parsed = CreateTaskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid staff task payload", details: parsed.error.flatten() });
    return;
  }
  const config = req.aiHeadConfig ?? (await getAiHeadConfig());
  const result = await createStaffTaskFromAiHead(parsed.data, config);
  await recordAiHeadAudit({
    tokenId: req.aiHeadToken?.id,
    tokenName: req.aiHeadToken?.name,
    transport: "rest",
    method: "POST",
    action: "tasks.create",
    scopeUsed: "write",
    statusCode: 201,
    outcome: result.persisted ? "created" : "sandbox_dry_run",
    sandboxMode: !result.persisted,
    summary: `Task: ${parsed.data.subject}`,
    durationMs: Date.now() - started,
    ip: getClientIp(req),
  });
  res.status(201).json(result);
});

const CreateTechTaskSchema = z.object({
  title: z.string().min(3).max(200),
  systemArea: z.string().optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  description: z.string().optional(),
});

router.post("/ai-head/tech-tasks", requireAiHeadScope("write"), async (req: AiHeadAuthedRequest, res) => {
  const started = Date.now();
  const parsed = CreateTechTaskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid technical task payload" });
    return;
  }
  const created = await createTechTask({
    ...parsed.data,
    requestedBy: req.aiHeadToken?.name || "AI Head",
  });
  await recordAiHeadAudit({
    tokenId: req.aiHeadToken?.id,
    tokenName: req.aiHeadToken?.name,
    transport: "rest",
    method: "POST",
    action: "tech-tasks.create",
    scopeUsed: "write",
    statusCode: 201,
    outcome: "created",
    summary: parsed.data.title,
    durationMs: Date.now() - started,
    ip: getClientIp(req),
  });
  res.status(201).json({ techTask: created });
});

const CreateApprovalSchema = z.object({
  actionType: z.string().min(2).max(100),
  title: z.string().min(3).max(200),
  rationale: z.string().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

router.post("/ai-head/approvals", requireAiHeadScope("write"), async (req: AiHeadAuthedRequest, res) => {
  const started = Date.now();
  const parsed = CreateApprovalSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid approval request payload" });
    return;
  }
  const queued = await submitMdApprovalRequest({
    actionType: parsed.data.actionType,
    title: parsed.data.title,
    rationale: parsed.data.rationale ?? "",
    payload: parsed.data.payload ?? {},
    tokenId: req.aiHeadToken?.id,
    tokenName: req.aiHeadToken?.name,
  });
  await recordAiHeadAudit({
    tokenId: req.aiHeadToken?.id,
    tokenName: req.aiHeadToken?.name,
    transport: "rest",
    method: "POST",
    action: "approvals.request",
    scopeUsed: "write",
    statusCode: 201,
    outcome: "queued_for_md",
    summary: parsed.data.title,
    durationMs: Date.now() - started,
    ip: getClientIp(req),
  });
  res.status(201).json(queued);
});

// Public website SEO/page metadata lookup (used by the web app to apply ChatGPT/admin SEO edits)
router.get("/seo/page", async (req, res) => {
  await ensureWebsiteSeoSchema();
  const rawPath = typeof req.query.path === "string" && req.query.path.trim() ? req.query.path.trim() : "/";
  const cleanPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
  const { rows } = await pool.query(
    `SELECT path, page_title AS "pageTitle", meta_description AS "metaDescription",
            meta_keywords AS "metaKeywords", og_title AS "ogTitle", og_description AS "ogDescription",
            og_image_url AS "ogImageUrl", canonical_url AS "canonicalUrl", robots,
            structured_data_json AS "structuredDataJson", hero_heading AS "heroHeading",
            hero_subheading AS "heroSubheading", body_content_json AS "bodyContentJson",
            updated_at AS "updatedAt"
     FROM website_seo_pages
     WHERE path = $1 AND is_published = true
     LIMIT 1`,
    [cleanPath],
  );
  res.json({ page: rows[0] ?? null });
});

// Full Finance & Tally REST endpoints (read + write + edit)
router.get("/ai-head/finance/records", requireAiHeadScope("read"), async (req: AiHeadAuthedRequest, res) => {
  const data = await listFinanceRecords({
    entityId: req.query.entityId ? Number(req.query.entityId) : undefined,
    gymId: req.query.gymId ? Number(req.query.gymId) : undefined,
    limit: req.query.limit ? Number(req.query.limit) : undefined,
  });
  res.json(data);
});

router.post("/ai-head/finance/accounts", requireAiHeadScope("write"), async (req: AiHeadAuthedRequest, res) => {
  try {
    const result = await upsertFinanceAccount(req.body ?? {});
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to save finance account" });
  }
});

router.post("/ai-head/finance/vouchers", requireAiHeadScope("write"), async (req: AiHeadAuthedRequest, res) => {
  try {
    const result = await createOrEditFinanceVoucher(req.body ?? {});
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to save finance voucher" });
  }
});

router.post("/ai-head/finance/vendors", requireAiHeadScope("write"), async (req: AiHeadAuthedRequest, res) => {
  try {
    const result = await upsertFinanceVendor(req.body ?? {});
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to save finance vendor" });
  }
});

// ---------- STREAMABLE HTTP MCP SERVER (JSON-RPC 2.0) ----------

const MCP_TOOLS = [
  {
    name: "get_executive_report",
    description: "Company-wide executive reporting across CRM, Finance, HR, Operations & Marketing.",
    inputSchema: {
      type: "object",
      properties: {
        range: { type: "string", enum: ["today", "7d", "30d", "mtd"], description: "Date range (default 30d)" },
        gymId: { type: "integer", description: "Optional single branch ID" },
      },
    },
  },
  {
    name: "get_daily_executive_brief",
    description: "Daily executive report, today's collections/enquiries, and critical business alerts.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_branch_performance",
    description: "Branch-wise performance monitoring across all Iconic Fitness clubs.",
    inputSchema: { type: "object", properties: { range: { type: "string" } } },
  },
  {
    name: "get_finance_and_tally_summary",
    description: "Read-only revenue, expense, voucher, and Tally sync status (CFO-governed).",
    inputSchema: {
      type: "object",
      properties: { range: { type: "string" }, gymId: { type: "integer" } },
    },
  },
  {
    name: "get_sales_enquiries_renewals",
    description: "Sales, enquiries, renewals, retention, and staff performance monitoring.",
    inputSchema: {
      type: "object",
      properties: { range: { type: "string" }, gymId: { type: "integer" } },
    },
  },
  {
    name: "get_inventory_and_maintenance",
    description: "Equipment maintenance queue, low-stock parts, and store inventory levels.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_system_health",
    description: "Website, API server, database latency, and application health monitoring.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_company_instructions",
    description: "Persistent company knowledge, governance boundaries, and management instructions.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_staff_tasks",
    description: "List recent staff tasks and follow-ups.",
    inputSchema: { type: "object", properties: { limit: { type: "integer" } } },
  },
  {
    name: "list_technical_tasks",
    description: "List technical coordination tasks shared with Replit AI.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "ai360_get_staging_dashboard",
    description: "Read synthetic CRM 360 task, roster-exception, overdue, renewal and lead-routing fixtures for branch 15 or 20 only. Staging pilot defaults off; no customer data is queried.",
    inputSchema: {
      type: "object",
      required: ["gymId"],
      properties: { gymId: { type: "integer", enum: [15, 20] } },
    },
  },
  {
    name: "ai360_list_staging_task_events",
    description: "Read the immutable action history for one synthetic CRM 360 task in branch 15 or 20.",
    inputSchema: {
      type: "object",
      required: ["gymId", "taskId"],
      properties: {
        gymId: { type: "integer", enum: [15, 20] },
        taskId: { type: "string" },
      },
    },
  },
  {
    name: "ai360_create_staging_task",
    description: "Create a named, branch-scoped work item from a synthetic CRM 360 fixture with an IST deadline, next action, and fixture evidence references.",
    inputSchema: {
      type: "object",
      required: ["gymId", "fixtureId", "taskKind", "title", "dueAt", "nextAction", "evidenceRefs"],
      properties: {
        gymId: { type: "integer", enum: [15, 20] },
        fixtureId: { type: "string" },
        taskKind: { type: "string", enum: ["staff_review", "lead_followup", "renewal_review"] },
        title: { type: "string" },
        assigneeRef: { type: "string" },
        dueAt: { type: "string", format: "date-time", description: "ISO timestamp with explicit offset; store/display in Asia/Kolkata." },
        nextAction: { type: "string" },
        evidenceRefs: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "ai360_act_on_staging_task",
    description: "Acknowledge, block, resume, update, or independently verify closure of a fixture-only CRM 360 task. Closure requires an active manager and valid synthetic evidence.",
    inputSchema: {
      type: "object",
      required: ["gymId", "taskId", "action", "actorRef"],
      properties: {
        gymId: { type: "integer", enum: [15, 20] },
        taskId: { type: "string" },
        action: { type: "string", enum: ["acknowledge", "block", "resume", "update", "close"] },
        actorRef: { type: "string", description: "Synthetic roster actor reference; validated against the selected branch fixture." },
        note: { type: "string" },
        blocker: { type: "string" },
        dueAt: { type: "string", format: "date-time" },
        nextAction: { type: "string" },
        evidenceRefs: { type: "array", items: { type: "string" } },
        verifierRef: { type: "string" },
      },
    },
  },
  {
    name: "ai360_route_staging_lead",
    description: "Simulate idempotent lead routing against a synthetic branch fixture only. Existing owners are preserved, backlog is review-only, and no notification is sent.",
    inputSchema: {
      type: "object",
      required: ["gymId", "fixtureId"],
      properties: {
        gymId: { type: "integer", enum: [15, 20] },
        fixtureId: { type: "string" },
      },
    },
  },
  {
    name: "create_lead",
    description: "Create a CRM lead/enquiry (requires write scope; runs as sandbox dry-run until production writes are enabled).",
    inputSchema: {
      type: "object",
      required: ["name", "phone"],
      properties: {
        name: { type: "string" },
        phone: { type: "string" },
        email: { type: "string" },
        city: { type: "string" },
        gymId: { type: "integer" },
        kind: { type: "string" },
        message: { type: "string" },
        notes: { type: "string" },
      },
    },
  },
  {
    name: "create_staff_task",
    description: "Create a staff task/follow-up (requires write scope; runs as sandbox dry-run until production writes are enabled).",
    inputSchema: {
      type: "object",
      required: ["subject", "description"],
      properties: {
        subject: { type: "string" },
        description: { type: "string" },
        category: { type: "string" },
        priority: { type: "string", enum: ["low", "medium", "high", "urgent"] },
      },
    },
  },
  {
    name: "create_technical_task",
    description: "Log a technical coordination task for Replit AI (requires write scope).",
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string" },
        systemArea: { type: "string" },
        priority: { type: "string", enum: ["low", "medium", "high", "urgent"] },
        description: { type: "string" },
      },
    },
  },
  {
    name: "request_md_approval",
    description: "Queue any sensitive business action for MD approval (requires write scope).",
    inputSchema: {
      type: "object",
      required: ["actionType", "title"],
      properties: {
        actionType: { type: "string" },
        title: { type: "string" },
        rationale: { type: "string" },
        payload: { type: "object" },
      },
    },
  },
  // --- Finance & Tally (full read + write + edit) ---
  {
    name: "list_finance_records",
    description: "List finance entities, chart of accounts, periods, vouchers, and vendors for Finance & Tally management.",
    inputSchema: {
      type: "object",
      properties: {
        entityId: { type: "integer" },
        gymId: { type: "integer" },
        limit: { type: "integer" },
      },
    },
  },
  {
    name: "upsert_finance_account",
    description: "Create or edit a Finance & Tally ledger account (chart of accounts).",
    inputSchema: {
      type: "object",
      required: ["entityId", "code", "name", "accountType", "normalBalance"],
      properties: {
        id: { type: "integer", description: "Provide id to edit an existing account" },
        entityId: { type: "integer" },
        code: { type: "string" },
        name: { type: "string" },
        accountType: { type: "string", enum: ["asset", "liability", "equity", "income", "expense"] },
        normalBalance: { type: "string", enum: ["debit", "credit"] },
        isActive: { type: "boolean" },
      },
    },
  },
  {
    name: "create_or_edit_finance_voucher",
    description: "Create a balanced double-entry Finance/Tally voucher or edit an existing voucher's date, memo, status, or lines.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "integer", description: "Provide id to edit an existing voucher" },
        entityId: { type: "integer" },
        gymId: { type: "integer" },
        periodId: { type: "integer" },
        voucherNumber: { type: "string" },
        voucherDate: { type: "string", description: "YYYY-MM-DD" },
        memo: { type: "string" },
        status: { type: "string", enum: ["draft", "pending", "posted"] },
        lines: {
          type: "array",
          items: {
            type: "object",
            required: ["accountId"],
            properties: {
              accountId: { type: "integer" },
              description: { type: "string" },
              debitInr: { type: "number" },
              creditInr: { type: "number" },
            },
          },
        },
      },
    },
  },
  {
    name: "upsert_finance_vendor",
    description: "Create or edit a Finance & Tally vendor record (GSTIN, PAN, contact details, payment terms).",
    inputSchema: {
      type: "object",
      required: ["entityId", "gymId", "name"],
      properties: {
        id: { type: "integer" },
        entityId: { type: "integer" },
        gymId: { type: "integer" },
        name: { type: "string" },
        contactName: { type: "string" },
        phone: { type: "string" },
        email: { type: "string" },
        gstin: { type: "string" },
        pan: { type: "string" },
        address: { type: "string" },
        paymentTermsDays: { type: "integer" },
        isActive: { type: "boolean" },
      },
    },
  },
  // --- Website Pages, Content & SEO Optimization ---
  {
    name: "list_website_pages_and_seo",
    description: "List all website page SEO metadata, hero/body content, homepage banner slides, and FAQs.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "upsert_website_page_and_seo",
    description: "Create or edit any website page's SEO tags (title, meta description, keywords, OG tags, canonical, robots, JSON-LD) and page hero/body content.",
    inputSchema: {
      type: "object",
      required: ["path"],
      properties: {
        path: { type: "string", description: "Page URL path, e.g. /, /memberships, /bemember, /gyms" },
        pageTitle: { type: "string" },
        metaDescription: { type: "string" },
        metaKeywords: { type: "string" },
        ogTitle: { type: "string" },
        ogDescription: { type: "string" },
        ogImageUrl: { type: "string" },
        canonicalUrl: { type: "string" },
        robots: { type: "string" },
        structuredDataJson: { type: "object" },
        heroHeading: { type: "string" },
        heroSubheading: { type: "string" },
        bodyContentJson: { type: "object" },
        isPublished: { type: "boolean" },
      },
    },
  },
  {
    name: "manage_home_slide",
    description: "Create, update, or delete homepage/app banner slides (title, subtitle, media, CTA, audience, active state).",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["create", "update", "delete"] },
        id: { type: "integer" },
        kind: { type: "string" },
        mediaUrl: { type: "string" },
        title: { type: "string" },
        subtitle: { type: "string" },
        ctaLabel: { type: "string" },
        ctaUrl: { type: "string" },
        audience: { type: "string", enum: ["all", "members", "customers"] },
        sortOrder: { type: "integer" },
        isActive: { type: "boolean" },
      },
    },
  },
  {
    name: "manage_faq",
    description: "Create, update, or delete website & app FAQs.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["create", "update", "delete"] },
        id: { type: "integer" },
        question: { type: "string" },
        answer: { type: "string" },
        category: { type: "string" },
        sortOrder: { type: "integer" },
        isActive: { type: "boolean" },
      },
    },
  },
  // --- Website Reviews & Complaints (Reputation 360) ---
  {
    name: "list_website_reviews",
    description: "List all website & branch reviews with ratings, moderation status, and published state.",
    inputSchema: {
      type: "object",
      properties: {
        gymId: { type: "integer" },
        moderationStatus: { type: "string", enum: ["pending", "approved", "rejected"] },
        limit: { type: "integer" },
      },
    },
  },
  {
    name: "manage_website_review",
    description: "Create, edit, approve/reject, publish/unpublish, or delete website & branch reviews.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["create", "update", "moderate", "delete"] },
        id: { type: "integer" },
        reviewerName: { type: "string" },
        branchName: { type: "string" },
        gymId: { type: "integer" },
        reviewText: { type: "string" },
        rating: { type: "number" },
        moderationStatus: { type: "string", enum: ["pending", "approved", "rejected"] },
        isPublished: { type: "boolean" },
        isSample: { type: "boolean" },
        sortOrder: { type: "integer" },
      },
    },
  },
  {
    name: "manage_complaints",
    description: "List member complaints or update complaint status, response, and assigned staff.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["list", "update"] },
        id: { type: "integer" },
        gymId: { type: "integer" },
        status: { type: "string", enum: ["open", "in_progress", "resolved"] },
        response: { type: "string" },
        assignedStaffId: { type: "integer" },
        limit: { type: "integer" },
      },
    },
  },
  // --- Packages, Coupons & Branches ---
  {
    name: "list_packages_and_coupons",
    description: "List all membership/annual/PT packages, package categories, and discount coupons.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "manage_package",
    description: "Create, edit, or delete membership/annual/PT packages (name, tagline, pricing, min/max CRM prices, perks, badge, showOnline, popular).",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["create", "update", "delete"] },
        id: { type: "integer" },
        name: { type: "string" },
        tagline: { type: "string" },
        billingPeriod: { type: "string" },
        priceInr: { type: "integer" },
        originalPriceInr: { type: "integer" },
        minPriceInr: { type: "integer" },
        maxPriceInr: { type: "integer" },
        gymsIncluded: { type: "integer" },
        classesPerMonth: { type: "integer" },
        perks: { type: "array", items: { type: "string" } },
        badge: { type: "string" },
        popular: { type: "boolean" },
        showOnline: { type: "boolean" },
        imageUrl: { type: "string" },
        categoryId: { type: "integer" },
        packageType: { type: "string" },
        serviceName: { type: "string" },
        durationLabel: { type: "string" },
      },
    },
  },
  {
    name: "manage_coupon",
    description: "Create, edit, activate/deactivate, or delete discount coupons.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["create", "update", "delete"] },
        id: { type: "integer" },
        code: { type: "string" },
        description: { type: "string" },
        discountType: { type: "string", enum: ["percent", "flat"] },
        discountValue: { type: "integer" },
        maxDiscountInr: { type: "integer" },
        minAmountInr: { type: "integer" },
        appliesTo: { type: "string", enum: ["all", "membership", "pt"] },
        maxUses: { type: "integer" },
        expiresOn: { type: "string" },
        isActive: { type: "boolean" },
      },
    },
  },
  {
    name: "manage_branch",
    description: "List all branches/gyms or edit a branch's name, address, phone, description, hours, rating, or visibility.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["list", "update"] },
        id: { type: "integer" },
        name: { type: "string" },
        address: { type: "string" },
        city: { type: "string" },
        phone: { type: "string" },
        description: { type: "string" },
        hours: { type: "string" },
        rating: { type: "number" },
        isVerified: { type: "boolean" },
      },
    },
  },
  {
    name: "manage_company_instruction",
    description: "Create, edit, or delete persistent company instructions & governance rules.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["create", "update", "delete"] },
        id: { type: "integer" },
        category: { type: "string" },
        title: { type: "string" },
        content: { type: "string" },
        priority: { type: "string" },
        isActive: { type: "boolean" },
      },
    },
  },
  // --- Live WhatsApp, Automations & Production Control ---
  {
    name: "get_whatsapp_and_production_status",
    description: "Check live production write status, W4U & Twilio WhatsApp gateway readiness, and all active CRM/WhatsApp automation rules.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "send_whatsapp_message",
    description: "Send a live WhatsApp message immediately via Iconic Fitness's integrated W4U WhatsApp gateway (approved template or text message, with Twilio fallback).",
    inputSchema: {
      type: "object",
      required: ["phone"],
      properties: {
        phone: { type: "string", description: "10-digit Indian mobile number with or without +91" },
        message: { type: "string", description: "Direct text message body" },
        templateName: { type: "string", description: "Approved W4U WhatsApp template name (optional)" },
        templateLanguage: { type: "string", description: "Template language code, default en_US" },
        templateParams: { type: "array", items: { type: "string" }, description: "Body parameters for template" },
        leadId: { type: "integer" },
      },
    },
  },
  {
    name: "manage_whatsapp_automation",
    description: "List, create, edit, activate, pause, or delete live WhatsApp / Feedback 360 / Reputation 360 automation rules in production.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["list", "upsert", "toggle", "delete"] },
        key: { type: "string", description: "Unique rule key, e.g. third_workout_whatsapp_feedback" },
        name: { type: "string" },
        channel: { type: "string" },
        triggerEvent: { type: "string" },
        templateName: { type: "string" },
        messageTemplate: { type: "string" },
        configJson: { type: "object" },
        isActive: { type: "boolean" },
      },
    },
  },
  {
    name: "update_production_and_deployment_config",
    description: "Enable/verify live production write mode and update technical task deployment statuses (open, in_progress, completed, deployed).",
    inputSchema: {
      type: "object",
      properties: {
        productionWriteEnabled: { type: "boolean" },
        techTaskId: { type: "integer" },
        techTaskStatus: { type: "string", enum: ["open", "in_progress", "completed", "deployed"] },
        techTaskDescription: { type: "string" },
      },
    },
  },
  {
    name: "get_reputation360_dashboard",
    description: "Get the live MD Feedback 360 & Reputation 360 dashboard across the 17 active clubs: branch rankings, unresolved/pending/confirmed/recurring/overdue complaints, Google ratings vs 4.8, 4-5 star share vs 95%, and outbound readiness.",
    inputSchema: {
      type: "object",
      properties: {
        gymId: { type: "integer", description: "Optional single active club ID" },
      },
    },
  },
];

const WRITE_MCP_TOOLS = new Set([
  "create_lead",
  "create_staff_task",
  "create_technical_task",
  "request_md_approval",
  "upsert_finance_account",
  "create_or_edit_finance_voucher",
  "upsert_finance_vendor",
  "upsert_website_page_and_seo",
  "manage_home_slide",
  "manage_faq",
  "manage_website_review",
  "manage_complaints",
  "manage_package",
  "manage_coupon",
  "manage_branch",
  "manage_company_instruction",
  "send_whatsapp_message",
  "manage_whatsapp_automation",
  "update_production_and_deployment_config",
  "ai360_create_staging_task",
  "ai360_act_on_staging_task",
  "ai360_route_staging_lead",
]);

// Support GET probe on /api/ai-head/mcp so ChatGPT / MCP clients trigger 401 WWW-Authenticate discovery cleanly
router.get("/ai-head/mcp", requireAiHeadScope("mcp", "mcp"), (_req, res) => {
  res.json({
    ok: true,
    server: "iconic-fitness-ai-head",
    transport: "streamable-http",
    protocolVersion: "2024-11-05",
  });
});

router.post("/ai-head/mcp", requireAiHeadScope("mcp", "mcp"), async (req: AiHeadAuthedRequest, res) => {
  const started = Date.now();
  const body = req.body as {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: { name?: string; arguments?: Record<string, unknown> };
  };
  const rpcId = body?.id ?? null;
  const method = body?.method ?? "";

  if (method === "initialize") {
    res.json({
      jsonrpc: "2.0",
      id: rpcId,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "iconic-fitness-ai-head", version: "1.0.0" },
      },
    });
    return;
  }

  if (method === "notifications/initialized") {
    res.status(204).end();
    return;
  }

  if (method === "tools/list") {
    res.json({ jsonrpc: "2.0", id: rpcId, result: { tools: MCP_TOOLS } });
    return;
  }

  if (method === "tools/call") {
    const toolName = body.params?.name ?? "";
    const args = (body.params?.arguments ?? {}) as Record<string, unknown>;
    const needsWrite = WRITE_MCP_TOOLS.has(toolName);
    const requiredScope: AiHeadScope = needsWrite ? "write" : "read";

    if (!req.aiHeadToken?.scopes.includes(requiredScope)) {
      const msg = `Token lacks "${requiredScope}" permission for MCP tool "${toolName}".`;
      await recordAiHeadAudit({
        tokenId: req.aiHeadToken?.id,
        tokenName: req.aiHeadToken?.name,
        transport: "mcp",
        method: "tools/call",
        action: toolName,
        scopeUsed: requiredScope,
        statusCode: 403,
        outcome: "FORBIDDEN_SCOPE",
        summary: msg,
        durationMs: Date.now() - started,
        ip: getClientIp(req),
      });
      res.json({
        jsonrpc: "2.0",
        id: rpcId,
        error: { code: -32003, message: msg },
      });
      return;
    }

    try {
      const config = req.aiHeadConfig ?? (await getAiHeadConfig());
      let output: unknown;
      switch (toolName) {
        case "get_executive_report":
          output = await getExecutiveReport(
            typeof args.range === "string" ? args.range : undefined,
            typeof args.gymId === "number" ? args.gymId : undefined,
          );
          break;
        case "get_daily_executive_brief":
          output = await getDailyBriefAndAlerts();
          break;
        case "get_branch_performance":
          output = await getBranchPerformance(typeof args.range === "string" ? args.range : undefined);
          break;
        case "get_finance_and_tally_summary":
          output = await getRevenueExpenseReport(
            typeof args.range === "string" ? args.range : undefined,
            typeof args.gymId === "number" ? args.gymId : undefined,
          );
          break;
        case "get_sales_enquiries_renewals":
          output = await getSalesEnquiriesRenewalsReport(
            typeof args.range === "string" ? args.range : undefined,
            typeof args.gymId === "number" ? args.gymId : undefined,
          );
          break;
        case "get_inventory_and_maintenance":
          output = await getInventoryMaintenanceReport();
          break;
        case "get_system_health":
          output = await getSystemHealthReport();
          break;
        case "get_company_instructions":
          output = { instructions: await listAiHeadInstructions() };
          break;
        case "list_staff_tasks":
          output = { tasks: await listStaffTasks(typeof args.limit === "number" ? args.limit : 20) };
          break;
        case "list_technical_tasks":
          output = { techTasks: await listTechTasks() };
          break;
        case "ai360_get_staging_dashboard": {
          const input = z.object({ gymId: z.number().int() }).strict().parse(args);
          assertAi360McpAccess(req, input.gymId, "read");
          output = await listAi360CrmBoard(input.gymId);
          break;
        }
        case "ai360_list_staging_task_events": {
          const input = z.object({ gymId: z.number().int(), taskId: z.string().regex(/^\d+$/) }).strict().parse(args);
          assertAi360McpAccess(req, input.gymId, "read");
          output = { events: await listAi360CrmWorkItemEvents(input.gymId, input.taskId) };
          break;
        }
        case "ai360_create_staging_task": {
          const input = z.object({
            gymId: z.number().int(),
            fixtureId: z.string().min(1).max(100),
            taskKind: z.enum(["staff_review", "lead_followup", "renewal_review"]),
            title: z.string().trim().min(3).max(200),
            assigneeRef: z.string().min(1).max(120).optional(),
            dueAt: z.string().datetime({ offset: true }),
            nextAction: z.string().trim().min(3).max(1000),
            evidenceRefs: z.array(z.string().min(1).max(160)).min(1).max(10),
          }).strict().parse(args);
          assertAi360McpAccess(req, input.gymId, "write");
          output = { task: await createAi360CrmWorkItem({ ...input, actorRef: req.aiHeadToken?.name || "AI Head connector" }) };
          break;
        }
        case "ai360_act_on_staging_task": {
          const input = z.object({
            gymId: z.number().int(),
            taskId: z.string().regex(/^\d+$/),
            action: z.enum(["acknowledge", "block", "resume", "update", "close"]),
            actorRef: z.string().min(1).max(120),
            note: z.string().max(1000).optional(),
            blocker: z.string().max(1000).optional(),
            dueAt: z.string().datetime({ offset: true }).optional(),
            nextAction: z.string().trim().min(3).max(1000).optional(),
            evidenceRefs: z.array(z.string().min(1).max(160)).max(10).optional(),
            verifierRef: z.string().min(1).max(120).optional(),
          }).strict().parse(args);
          assertAi360McpAccess(req, input.gymId, "write");
          output = { task: await actOnAi360CrmWorkItem(input) };
          break;
        }
        case "ai360_route_staging_lead": {
          const input = z.object({
            gymId: z.number().int(),
            fixtureId: z.string().min(1).max(100),
          }).strict().parse(args);
          assertAi360McpAccess(req, input.gymId, "write");
          output = await routeAi360SyntheticLead({
            ...input,
            actorRef: req.aiHeadToken?.name || "AI Head connector",
          });
          break;
        }
        case "create_lead": {
          const parsed = CreateLeadSchema.parse(args);
          output = await createLeadFromAiHead(parsed, config);
          break;
        }
        case "create_staff_task": {
          const parsed = CreateTaskSchema.parse(args);
          output = await createStaffTaskFromAiHead(parsed, config);
          break;
        }
        case "create_technical_task": {
          const parsed = CreateTechTaskSchema.parse(args);
          output = await createTechTask({ ...parsed, requestedBy: req.aiHeadToken?.name || "AI Head" });
          break;
        }
        case "request_md_approval": {
          const parsed = CreateApprovalSchema.parse(args);
          output = await submitMdApprovalRequest({
            actionType: parsed.actionType,
            title: parsed.title,
            rationale: parsed.rationale ?? "",
            payload: parsed.payload ?? {},
            tokenId: req.aiHeadToken?.id,
            tokenName: req.aiHeadToken?.name,
          });
          break;
        }
        case "list_finance_records":
          output = await listFinanceRecords({
            entityId: typeof args.entityId === "number" ? args.entityId : undefined,
            gymId: typeof args.gymId === "number" ? args.gymId : undefined,
            limit: typeof args.limit === "number" ? args.limit : undefined,
          });
          break;
        case "upsert_finance_account":
          output = await upsertFinanceAccount(args as Parameters<typeof upsertFinanceAccount>[0]);
          break;
        case "create_or_edit_finance_voucher":
          output = await createOrEditFinanceVoucher(args as Parameters<typeof createOrEditFinanceVoucher>[0]);
          break;
        case "upsert_finance_vendor":
          output = await upsertFinanceVendor(args as Parameters<typeof upsertFinanceVendor>[0]);
          break;
        case "list_website_pages_and_seo":
          output = await listWebsitePagesAndSeo();
          break;
        case "upsert_website_page_and_seo":
          output = await upsertWebsitePageAndSeo({
            ...(args as Parameters<typeof upsertWebsitePageAndSeo>[0]),
            updatedBy: req.aiHeadToken?.name || "AI Head",
          });
          break;
        case "manage_home_slide":
          output = await manageHomeSlide(args as Parameters<typeof manageHomeSlide>[0]);
          break;
        case "manage_faq":
          output = await manageFaq(args as Parameters<typeof manageFaq>[0]);
          break;
        case "list_website_reviews":
          output = await listWebsiteReviews({
            gymId: typeof args.gymId === "number" ? args.gymId : undefined,
            moderationStatus: typeof args.moderationStatus === "string" ? args.moderationStatus : undefined,
            limit: typeof args.limit === "number" ? args.limit : undefined,
          });
          break;
        case "manage_website_review":
          output = await manageWebsiteReview(args as Parameters<typeof manageWebsiteReview>[0]);
          break;
        case "manage_complaints":
          output = await listAndManageComplaints(args as Parameters<typeof listAndManageComplaints>[0]);
          break;
        case "list_packages_and_coupons":
          output = await listPackagesAndCoupons();
          break;
        case "manage_package":
          output = await managePackage(args as Parameters<typeof managePackage>[0]);
          break;
        case "manage_coupon":
          output = await manageCoupon(args as Parameters<typeof manageCoupon>[0]);
          break;
        case "manage_branch":
          output = await manageBranch(args as Parameters<typeof manageBranch>[0]);
          break;
        case "manage_company_instruction":
          output = await manageCompanyInstruction(args as Parameters<typeof manageCompanyInstruction>[0]);
          break;
        case "get_whatsapp_and_production_status":
          output = await getWhatsappAndProductionStatus();
          break;
        case "send_whatsapp_message":
          output = await sendWhatsappFromAiHead(args as Parameters<typeof sendWhatsappFromAiHead>[0]);
          break;
        case "manage_whatsapp_automation":
          output = await manageWhatsappAutomation({
            ...(args as Parameters<typeof manageWhatsappAutomation>[0]),
            updatedBy: req.aiHeadToken?.name || "AI Head",
          });
          break;
        case "update_production_and_deployment_config":
          output = await updateProductionAndTechTask(args as Parameters<typeof updateProductionAndTechTask>[0]);
          break;
        case "get_reputation360_dashboard":
          output = await getMdReputationDashboard({
            gymId: typeof args.gymId === "number" ? args.gymId : null,
          });
          break;
        default:
          res.json({
            jsonrpc: "2.0",
            id: rpcId,
            error: { code: -32601, message: `Unknown MCP tool: ${toolName}` },
          });
          return;
      }

      await recordAiHeadAudit({
        tokenId: req.aiHeadToken?.id,
        tokenName: req.aiHeadToken?.name,
        transport: "mcp",
        method: "tools/call",
        action: toolName,
        scopeUsed: requiredScope,
        statusCode: 200,
        outcome: "ok",
        sandboxMode: needsWrite && !config.productionWriteEnabled,
        durationMs: Date.now() - started,
        ip: getClientIp(req),
      });

      res.json({
        jsonrpc: "2.0",
        id: rpcId,
        result: {
          content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
        },
      });
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "MCP tool call failed";
      await recordAiHeadAudit({
        tokenId: req.aiHeadToken?.id,
        tokenName: req.aiHeadToken?.name,
        transport: "mcp",
        method: "tools/call",
        action: toolName,
        scopeUsed: requiredScope,
        statusCode: 400,
        outcome: "error",
        summary: msg,
        durationMs: Date.now() - started,
        ip: getClientIp(req),
      });
      res.json({
        jsonrpc: "2.0",
        id: rpcId,
        error: { code: -32000, message: msg },
      });
      return;
    }
  }

  res.json({
    jsonrpc: "2.0",
    id: rpcId,
    error: { code: -32601, message: `Unsupported MCP method: ${method}` },
  });
});

// ---------- ADMIN CONTROL CENTRE ENDPOINTS (/api/admin/ai-head/*) ----------

router.get("/admin/ai-head/overview", requireAdmin, async (req, res) => {
  await ensureAiHeadSchema();
  await ensureAiHeadOAuthSchema();
  const [config, tokensRes, oauthClientsRes, oauthTokensRes, approvalsRes, instructions, techTasks, auditRes] = await Promise.all([
    getAiHeadConfig(),
    pool.query(
      `SELECT id, name, service_account, token_prefix, scopes, status, expires_at, last_used_at, revoked_at, created_at
       FROM ai_head_tokens
       ORDER BY created_at DESC`,
    ),
    pool.query(
      `SELECT id, client_id, client_name, redirect_uris, token_endpoint_auth_method, scopes, status, created_at
       FROM ai_head_oauth_clients
       ORDER BY created_at DESC
       LIMIT 30`,
    ),
    pool.query(
      `SELECT id, client_id, client_name, access_token_prefix, scopes, status, expires_at, last_used_at, created_at
       FROM ai_head_oauth_tokens
       ORDER BY created_at DESC
       LIMIT 30`,
    ),
    pool.query(
      `SELECT id, action_type, title, rationale, payload_json, requested_by_label, status, decision_note, decided_at, created_at
       FROM ai_head_approvals
       ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC
       LIMIT 30`,
    ),
    listAiHeadInstructions(),
    listTechTasks(),
    pool.query(
      `SELECT id, token_name, transport, method, action, scope_used, status_code, outcome, sandbox_mode, summary, duration_ms, created_at
       FROM ai_head_audit_logs
       ORDER BY created_at DESC
       LIMIT 50`,
    ),
  ]);

  const liveBase = "https://iconicfitnessindia.com";
  const currentBase = resolvePublicBaseUrl(req);

  res.json({
    config,
    endpoints: {
      productionBase: liveBase,
      currentBase,
      openApiUrl: `${liveBase}/api/ai-head/openapi.json`,
      mcpUrl: `${liveBase}/api/ai-head/mcp`,
      healthUrl: `${liveBase}/api/ai-head/health`,
      protectedResourceUrl: `${liveBase}/api/ai-head/.well-known/oauth-protected-resource`,
      authServerMetadataUrl: `${liveBase}/api/ai-head/.well-known/oauth-authorization-server`,
      oauthRegisterUrl: `${liveBase}/api/ai-head/oauth/register`,
      oauthAuthorizeUrl: `${liveBase}/api/ai-head/oauth/authorize`,
      oauthTokenUrl: `${liveBase}/api/ai-head/oauth/token`,
    },
    oauth: {
      clients: oauthClientsRes.rows,
      tokens: oauthTokensRes.rows,
    },
    tokens: tokensRes.rows,
    approvals: approvalsRes.rows,
    instructions,
    techTasks,
    auditLogs: auditRes.rows,
  });
});

router.patch("/admin/ai-head/config", requireAdmin, async (req, res) => {
  const adminId = req.session.adminId ?? 1;
  const body = z
    .object({
      emergencyKillSwitch: z.boolean().optional(),
      productionWriteEnabled: z.boolean().optional(),
      requireMdApprovalForSensitive: z.boolean().optional(),
    })
    .safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Invalid config patch" });
    return;
  }
  const updated = await updateAiHeadConfig(body.data, adminId);
  await recordAiHeadAudit({
    tokenName: `admin#${adminId}`,
    transport: "admin",
    method: "PATCH",
    action: "config.update",
    scopeUsed: "admin",
    statusCode: 200,
    outcome: "updated",
    summary: JSON.stringify(body.data),
    durationMs: 0,
    ip: getClientIp(req),
  });
  res.json({ config: updated });
});

router.post("/admin/ai-head/tokens", requireAdmin, async (req, res) => {
  const adminId = req.session.adminId ?? 1;
  const body = z
    .object({
      name: z.string().min(2).max(100),
      scopes: z.array(z.enum(["read", "write", "mcp"])).min(1),
      expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
    })
    .safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Provide a token name and at least one scope." });
    return;
  }
  const minted = await mintAiHeadToken({
    name: body.data.name,
    scopes: body.data.scopes,
    expiresInDays: body.data.expiresInDays ?? 90,
    adminId,
  });
  await recordAiHeadAudit({
    tokenId: minted.id,
    tokenName: minted.name,
    transport: "admin",
    method: "POST",
    action: "token.mint",
    scopeUsed: minted.scopes.join(","),
    statusCode: 201,
    outcome: "minted",
    summary: `Prefix ${minted.tokenPrefix}`,
    durationMs: 0,
    ip: getClientIp(req),
  });
  res.status(201).json(minted);
});

router.post("/admin/ai-head/tokens/:id/revoke", requireAdmin, async (req, res) => {
  const adminId = req.session.adminId ?? 1;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid token ID" });
    return;
  }
  await ensureAiHeadSchema();
  await pool.query(
    `UPDATE ai_head_tokens SET status = 'revoked', revoked_at = now() WHERE id = $1`,
    [id],
  );
  await recordAiHeadAudit({
    tokenId: id,
    tokenName: `admin#${adminId}`,
    transport: "admin",
    method: "POST",
    action: "token.revoke",
    scopeUsed: "admin",
    statusCode: 200,
    outcome: "revoked",
    durationMs: 0,
    ip: getClientIp(req),
  });
  res.json({ ok: true });
});

router.post("/admin/ai-head/tokens/revoke-all", requireAdmin, async (req, res) => {
  const adminId = req.session.adminId ?? 1;
  await ensureAiHeadSchema();
  await pool.query(
    `UPDATE ai_head_tokens SET status = 'revoked', revoked_at = now() WHERE status = 'active'`,
  );
  await revokeAllOAuthTokens();
  const config = await updateAiHeadConfig({ emergencyKillSwitch: true, productionWriteEnabled: false }, adminId);
  await recordAiHeadAudit({
    tokenName: `admin#${adminId}`,
    transport: "admin",
    method: "POST",
    action: "emergency.revoke_all",
    scopeUsed: "admin",
    statusCode: 200,
    outcome: "EMERGENCY_REVOKED_ALL",
    summary: "All AI Head tokens revoked and emergency kill switch engaged.",
    durationMs: 0,
    ip: getClientIp(req),
  });
  res.json({ ok: true, config });
});

router.post("/admin/ai-head/approvals/:id/decide", requireAdmin, async (req, res) => {
  const adminId = req.session.adminId ?? 1;
  const id = Number(req.params.id);
  const body = z
    .object({
      decision: z.enum(["approved", "rejected"]),
      note: z.string().optional(),
    })
    .safeParse(req.body);
  if (!Number.isInteger(id) || !body.success) {
    res.status(400).json({ error: "Invalid approval decision" });
    return;
  }
  await ensureAiHeadSchema();
  await pool.query(
    `UPDATE ai_head_approvals
     SET status = $1, decision_note = $2, decided_by_admin_id = $3, decided_at = now()
     WHERE id = $4`,
    [body.data.decision, body.data.note ?? "", adminId, id],
  );
  await recordAiHeadAudit({
    tokenName: `admin#${adminId}`,
    transport: "admin",
    method: "POST",
    action: `approval.${body.data.decision}`,
    scopeUsed: "admin",
    statusCode: 200,
    outcome: body.data.decision,
    summary: `Approval #${id}: ${body.data.note ?? ""}`,
    durationMs: 0,
    ip: getClientIp(req),
  });
  res.json({ ok: true });
});

router.post("/admin/ai-head/instructions", requireAdmin, async (req, res) => {
  const adminId = req.session.adminId ?? 1;
  const body = z
    .object({
      category: z.string().min(2).max(50),
      title: z.string().min(3).max(160),
      content: z.string().min(5).max(4000),
      priority: z.enum(["critical", "high", "medium", "low"]).default("high"),
    })
    .safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Provide category, title, and instruction content." });
    return;
  }
  await ensureAiHeadSchema();
  const { rows } = await pool.query(
    `INSERT INTO ai_head_instructions (category, title, content, priority, updated_by_admin_id)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [body.data.category, body.data.title, body.data.content, body.data.priority, adminId],
  );
  res.status(201).json({ instruction: rows[0] });
});

router.delete("/admin/ai-head/instructions/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid instruction ID" });
    return;
  }
  await ensureAiHeadSchema();
  await pool.query(`UPDATE ai_head_instructions SET is_active = false, updated_at = now() WHERE id = $1`, [id]);
  res.json({ ok: true });
});

router.patch("/admin/ai-head/tech-tasks/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const body = z.object({ status: z.enum(["open", "in_progress", "done"]) }).safeParse(req.body);
  if (!Number.isInteger(id) || !body.success) {
    res.status(400).json({ error: "Invalid technical task status" });
    return;
  }
  await ensureAiHeadSchema();
  await pool.query(`UPDATE ai_head_tech_tasks SET status = $1, updated_at = now() WHERE id = $2`, [body.data.status, id]);
  res.json({ ok: true });
});

// Live end-to-end connectivity & sandbox verification test
router.post("/admin/ai-head/connectivity-test", requireAdmin, async (req, res) => {
  const started = Date.now();
  const config = await getAiHeadConfig();
  const checks: Array<{ name: string; ok: boolean; detail: string; ms: number }> = [];

  const runCheck = async (name: string, fn: () => Promise<string>) => {
    const t0 = Date.now();
    try {
      const detail = await fn();
      checks.push({ name, ok: true, detail, ms: Date.now() - t0 });
    } catch (err) {
      checks.push({
        name,
        ok: false,
        detail: err instanceof Error ? err.message : "Failed",
        ms: Date.now() - t0,
      });
    }
  };

  await runCheck("OAuth 2.1 Discovery Metadata (RFC 9728 + RFC 8414)", async () => {
    const origin = resolvePublicBaseUrl(req);
    const prm = buildProtectedResourceMetadata(origin);
    const asm = buildAuthorizationServerMetadata(origin);
    return `Resource=${prm.resource} · PKCE=${asm.code_challenge_methods_supported.join(",")} · DCR enabled`;
  });

  await runCheck("OpenAPI 3.1 Schema", async () => {
    const spec = buildOpenApiSpec(resolvePublicBaseUrl(req));
    return `${Object.keys(spec.paths).length} REST endpoints published for ChatGPT Actions`;
  });

  await runCheck("MCP Server Tool Catalog", async () => {
    return `${MCP_TOOLS.length} JSON-RPC 2.0 MCP tools registered`;
  });

  await runCheck("Executive & System Health Read", async () => {
    const health = await getSystemHealthReport();
    return `DB latency ${health.database.latencyMs}ms · ${health.database.registeredBranches} branches`;
  });

  await runCheck("Finance & Tally Read-Only Guardrail", async () => {
    const fin = await getRevenueExpenseReport("30d");
    return `CFO read-only lock=${fin.cfoGovernance.readOnlyEnforced} · ${fin.vouchersLast30Days.length} voucher groups`;
  });

  await runCheck("Write Sandbox Dry-Run (Lead)", async () => {
    const dryRun = await createLeadFromAiHead(
      { name: "Connectivity Test Lead", phone: "9999999999", city: "Bengaluru" },
      { ...config, productionWriteEnabled: false },
    );
    return `Validated (${dryRun.mode}, persisted=${dryRun.persisted})`;
  });

  await recordAiHeadAudit({
    tokenName: `admin#${req.session.adminId ?? 1}`,
    transport: "admin",
    method: "POST",
    action: "connectivity.test",
    scopeUsed: "admin",
    statusCode: 200,
    outcome: checks.every((c) => c.ok) ? "all_passed" : "partial_failure",
    sandboxMode: true,
    summary: `${checks.filter((c) => c.ok).length}/${checks.length} checks passed`,
    durationMs: Date.now() - started,
    ip: getClientIp(req),
  });

  res.json({
    ok: checks.every((c) => c.ok),
    writeMode: config.productionWriteEnabled ? "production" : "testing_sandbox",
    checks,
  });
});

export default router;
