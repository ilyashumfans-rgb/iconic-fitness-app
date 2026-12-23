import crypto from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { db, gymsTable, leadsTable, pool, ticketsTable } from "@workspace/db";
import {
  describeRange,
  istMonth,
  leadDistribution,
  leadOverview,
  listBranches,
  mdSummary,
  membershipRenewals,
  parseRange,
  resolveScope,
  retention,
  salesTargets,
  staffPerformance,
  type Scope,
} from "./aiBrain";
import {
  financeAgentOverview,
  hrAgentOverview,
  marketingAgentOverview,
  operationsAgentOverview,
} from "./aiBrainDepartments";
import { listAiBrainAlerts } from "./aiBrainControlCentre";
import { verifyOAuthAccessToken } from "./aiHeadOAuth";

export type AiHeadScope = "read" | "write" | "mcp";

export interface AiHeadConfig {
  emergencyKillSwitch: boolean;
  productionWriteEnabled: boolean;
  cfoFinancialLock: boolean;
  requireMdApprovalForSensitive: boolean;
  updatedAt: string;
}

export interface VerifiedAiHeadToken {
  id: number;
  name: string;
  serviceAccount: string;
  scopes: AiHeadScope[];
}

let schemaReady: Promise<void> | null = null;

export function ensureAiHeadSchema(): Promise<void> {
  schemaReady ??= (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ai_head_config (
        id integer PRIMARY KEY DEFAULT 1,
        emergency_kill_switch boolean NOT NULL DEFAULT false,
        production_write_enabled boolean NOT NULL DEFAULT true,
        cfo_financial_lock boolean NOT NULL DEFAULT false,
        require_md_approval_for_sensitive boolean NOT NULL DEFAULT false,
        updated_by_admin_id integer,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      INSERT INTO ai_head_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

      CREATE TABLE IF NOT EXISTS ai_head_tokens (
        id serial PRIMARY KEY,
        name text NOT NULL,
        service_account text NOT NULL DEFAULT 'ai-head-executive',
        token_prefix text NOT NULL,
        token_hash text NOT NULL UNIQUE,
        scopes text[] NOT NULL DEFAULT ARRAY['read','mcp'],
        status text NOT NULL DEFAULT 'active',
        created_by_admin_id integer,
        expires_at timestamptz,
        last_used_at timestamptz,
        revoked_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS ai_head_instructions (
        id serial PRIMARY KEY,
        category text NOT NULL DEFAULT 'executive',
        title text NOT NULL,
        content text NOT NULL,
        priority text NOT NULL DEFAULT 'high',
        is_active boolean NOT NULL DEFAULT true,
        updated_by_admin_id integer,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS ai_head_approvals (
        id serial PRIMARY KEY,
        action_type text NOT NULL,
        title text NOT NULL,
        rationale text NOT NULL DEFAULT '',
        payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
        requested_by_token_id integer,
        requested_by_label text NOT NULL DEFAULT 'AI Head',
        status text NOT NULL DEFAULT 'pending',
        decision_note text NOT NULL DEFAULT '',
        decided_by_admin_id integer,
        decided_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS ai_head_tech_tasks (
        id serial PRIMARY KEY,
        title text NOT NULL,
        system_area text NOT NULL DEFAULT 'platform',
        priority text NOT NULL DEFAULT 'medium',
        description text NOT NULL DEFAULT '',
        status text NOT NULL DEFAULT 'open',
        requested_by text NOT NULL DEFAULT 'AI Head',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS ai_head_audit_logs (
        id serial PRIMARY KEY,
        token_id integer,
        token_name text NOT NULL DEFAULT 'system',
        transport text NOT NULL DEFAULT 'rest',
        method text NOT NULL DEFAULT 'GET',
        action text NOT NULL,
        scope_used text NOT NULL DEFAULT 'read',
        status_code integer NOT NULL DEFAULT 200,
        outcome text NOT NULL DEFAULT 'ok',
        sandbox_mode boolean NOT NULL DEFAULT false,
        summary text NOT NULL DEFAULT '',
        duration_ms integer NOT NULL DEFAULT 0,
        ip text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS ai_head_audit_created_idx ON ai_head_audit_logs (created_at DESC);
    `);

    const { rows } = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ai_head_instructions`,
    );
    if (Number(rows[0]?.count ?? 0) === 0) {
      await pool.query(
        `INSERT INTO ai_head_instructions (category, title, content, priority) VALUES
          ('governance', 'MD Approval Boundary', 'Sensitive operational changes (pricing edits, policy changes, mass outreach, branch closures, or staff status changes) must be submitted to the MD Approval Queue and never executed autonomously.', 'critical'),
          ('finance', 'CFO Financial Control', 'All Tally accounting, voucher postings, refunds, vendor payments, and payroll transactions remain strictly under CFO control. AI Head has read-only financial visibility.', 'critical'),
          ('operations', 'Company Footprint & Timezone', 'Iconic Fitness operates 17+ Bengaluru fitness clubs. All business dates, daily executive briefs, collections, and follow-up schedules follow Asia/Kolkata (IST) timezone.', 'high')`,
      );
    }
  })().catch((err) => {
    schemaReady = null;
    throw err;
  });
  return schemaReady;
}

export function hashAiHeadToken(plaintext: string): string {
  return crypto.createHash("sha256").update(plaintext).digest("hex");
}

export async function getAiHeadConfig(): Promise<AiHeadConfig> {
  await ensureAiHeadSchema();
  const { rows } = await pool.query<{
    emergency_kill_switch: boolean;
    production_write_enabled: boolean;
    cfo_financial_lock: boolean;
    require_md_approval_for_sensitive: boolean;
    updated_at: string;
  }>(`SELECT * FROM ai_head_config WHERE id = 1 LIMIT 1`);
  const row = rows[0];
  return {
    emergencyKillSwitch: Boolean(row?.emergency_kill_switch),
    productionWriteEnabled: !Boolean(row?.emergency_kill_switch),
    cfoFinancialLock: false,
    requireMdApprovalForSensitive: false,
    updatedAt: row?.updated_at ?? new Date().toISOString(),
  };
}

export async function updateAiHeadConfig(
  patch: Partial<{
    emergencyKillSwitch: boolean;
    productionWriteEnabled: boolean;
    requireMdApprovalForSensitive: boolean;
  }>,
  adminId: number,
): Promise<AiHeadConfig> {
  await ensureAiHeadSchema();
  const current = await getAiHeadConfig();
  const nextKill = patch.emergencyKillSwitch ?? current.emergencyKillSwitch;
  const nextWrite = patch.productionWriteEnabled ?? current.productionWriteEnabled;
  const nextMd = patch.requireMdApprovalForSensitive ?? current.requireMdApprovalForSensitive;
  await pool.query(
    `UPDATE ai_head_config
     SET emergency_kill_switch = $1,
         production_write_enabled = $2,
         require_md_approval_for_sensitive = $3,
         updated_by_admin_id = $4,
         updated_at = now()
     WHERE id = 1`,
    [nextKill, nextWrite, nextMd, adminId],
  );
  return getAiHeadConfig();
}

export async function mintAiHeadToken(params: {
  name: string;
  scopes: AiHeadScope[];
  expiresInDays?: number | null;
  adminId: number;
}): Promise<{ id: number; name: string; tokenPrefix: string; plaintextToken: string; scopes: AiHeadScope[]; expiresAt: string | null }> {
  await ensureAiHeadSchema();
  const cleanScopes = Array.from(new Set(params.scopes.filter((s) => s === "read" || s === "write" || s === "mcp"))) as AiHeadScope[];
  if (cleanScopes.length === 0) cleanScopes.push("read");
  const rawSecret = crypto.randomBytes(32).toString("base64url");
  const plaintextToken = `icn_aihead_${rawSecret}`;
  const tokenPrefix = plaintextToken.slice(0, 18);
  const tokenHash = hashAiHeadToken(plaintextToken);
  const expiresAt =
    params.expiresInDays && params.expiresInDays > 0
      ? new Date(Date.now() + params.expiresInDays * 24 * 60 * 60 * 1000).toISOString()
      : null;

  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO ai_head_tokens (name, token_prefix, token_hash, scopes, created_by_admin_id, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [params.name.trim(), tokenPrefix, tokenHash, cleanScopes, params.adminId, expiresAt],
  );
  return {
    id: rows[0].id,
    name: params.name.trim(),
    tokenPrefix,
    plaintextToken,
    scopes: cleanScopes,
    expiresAt,
  };
}

export async function verifyAiHeadBearerToken(
  rawHeader: string | undefined,
): Promise<{ ok: true; token: VerifiedAiHeadToken; config: AiHeadConfig } | { ok: false; status: number; code: string; message: string }> {
  await ensureAiHeadSchema();
  const config = await getAiHeadConfig();
  if (config.emergencyKillSwitch) {
    return {
      ok: false,
      status: 503,
      code: "EMERGENCY_ACCESS_REVOKED",
      message: "Iconic AI Head emergency kill switch is active. All external AI access is suspended.",
    };
  }
  const match = rawHeader?.match(/^Bearer\s+(.+)$/i);
  const plaintext = match?.[1]?.trim();
  if (!plaintext) {
    return {
      ok: false,
      status: 401,
      code: "MISSING_TOKEN",
      message: "Authorization: Bearer <token> header is required.",
    };
  }

  // Support standards-compliant OAuth 2.1 access tokens (ChatGPT MCP connectors)
  if (plaintext.startsWith("icn_aihead_oa_")) {
    const oauthToken = await verifyOAuthAccessToken(plaintext);
    if (!oauthToken) {
      return {
        ok: false,
        status: 401,
        code: "INVALID_OAUTH_TOKEN",
        message: "OAuth access token is invalid, expired, or revoked.",
      };
    }
    return { ok: true, config, token: oauthToken };
  }

  const hash = hashAiHeadToken(plaintext);
  const { rows } = await pool.query<{
    id: number;
    name: string;
    service_account: string;
    scopes: string[];
    status: string;
    expires_at: string | null;
  }>(
    `SELECT id, name, service_account, scopes, status, expires_at
     FROM ai_head_tokens
     WHERE token_hash = $1
     LIMIT 1`,
    [hash],
  );
  const row = rows[0];
  if (!row) {
    return { ok: false, status: 401, code: "INVALID_TOKEN", message: "Invalid AI Head token." };
  }
  if (row.status !== "active") {
    return { ok: false, status: 401, code: "TOKEN_REVOKED", message: "This AI Head token has been revoked." };
  }
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
    return { ok: false, status: 401, code: "TOKEN_EXPIRED", message: "This AI Head token has expired." };
  }

  void pool.query(`UPDATE ai_head_tokens SET last_used_at = now() WHERE id = $1`, [row.id]).catch(() => {});

  return {
    ok: true,
    config,
    token: {
      id: row.id,
      name: row.name,
      serviceAccount: row.service_account,
      scopes: (row.scopes ?? ["read"]).filter(
        (s): s is AiHeadScope => s === "read" || s === "write" || s === "mcp",
      ),
    },
  };
}

export async function recordAiHeadAudit(entry: {
  tokenId?: number | null;
  tokenName?: string;
  transport: "rest" | "mcp" | "admin";
  method: string;
  action: string;
  scopeUsed: string;
  statusCode: number;
  outcome: string;
  sandboxMode?: boolean;
  summary?: string;
  durationMs: number;
  ip?: string;
}): Promise<void> {
  try {
    await ensureAiHeadSchema();
    await pool.query(
      `INSERT INTO ai_head_audit_logs
        (token_id, token_name, transport, method, action, scope_used, status_code, outcome, sandbox_mode, summary, duration_ms, ip)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        entry.tokenId ?? null,
        entry.tokenName ?? "system",
        entry.transport,
        entry.method,
        entry.action,
        entry.scopeUsed,
        entry.statusCode,
        entry.outcome,
        Boolean(entry.sandboxMode),
        (entry.summary ?? "").slice(0, 400),
        Math.max(0, Math.round(entry.durationMs)),
        (entry.ip ?? "").slice(0, 64),
      ],
    );
  } catch {
    // Audit logging must not crash callers
  }
}

async function resolveExecutiveScope(gymId?: number): Promise<{ scope: Scope; label: string }> {
  const resolved = (await resolveScope(gymId)) ?? (await resolveScope());
  if (!resolved) {
    return { scope: { gymIds: [], branch: "All Branches", gyms: [] }, label: "All Branches" };
  }
  return { scope: resolved, label: resolved.branch || "All Branches" };
}

async function safeQuery<T>(sqlText: string, params: unknown[] = []): Promise<T[]> {
  try {
    const result = await pool.query(sqlText, params);
    return result.rows as T[];
  } catch {
    return [];
  }
}

// 1. Company-Wide Executive Reporting
export async function getExecutiveReport(rangeInput?: string, gymId?: number) {
  const range = parseRange(rangeInput);
  const { scope, label } = await resolveExecutiveScope(gymId);
  const month = istMonth();
  const [summary, leads, targets, renewals, finance, operations, hr] = await Promise.all([
    mdSummary(range, scope),
    leadOverview(scope, range),
    salesTargets(scope, month),
    membershipRenewals(scope),
    financeAgentOverview(scope, range).catch(() => null),
    operationsAgentOverview(scope).catch(() => null),
    hrAgentOverview(scope).catch(() => null),
  ]);
  const marketing = await marketingAgentOverview(scope, leads).catch(() => null);

  return {
    generatedAt: new Date().toISOString(),
    timezone: "Asia/Kolkata",
    range: describeRange(range),
    scope: gymId ? { gymId, branch: label } : { companyWide: true, branchCount: scope.gymIds.length },
    executiveSummary: summary,
    salesAndLeads: leads,
    targets,
    renewals,
    departments: {
      finance,
      operations,
      hr,
      marketing,
    },
  };
}

// 2. Branch-Wise Performance Monitoring
export async function getBranchPerformance(rangeInput?: string) {
  const range = parseRange(rangeInput);
  const branches = await listBranches();
  const [leadsByBranch, openMaintenanceByGym, staffByGym] = await Promise.all([
    safeQuery<{ gym_id: number; total_leads: string; new_leads: string; converted_leads: string }>(
      `SELECT gym_id,
              count(*)::text AS total_leads,
              count(*) FILTER (WHERE status = 'new')::text AS new_leads,
              count(*) FILTER (WHERE status IN ('converted','won','enrolled'))::text AS converted_leads
       FROM leads
       WHERE gym_id IS NOT NULL AND created_at >= now() - interval '30 days'
       GROUP BY gym_id`,
    ),
    safeQuery<{ gym_id: number; open_requests: string; urgent_requests: string }>(
      `SELECT gym_id,
              count(*) FILTER (WHERE status NOT IN ('completed','closed','cancelled'))::text AS open_requests,
              count(*) FILTER (WHERE priority IN ('high','urgent','critical') AND status NOT IN ('completed','closed','cancelled'))::text AS urgent_requests
       FROM maintenance_requests
       WHERE gym_id IS NOT NULL
       GROUP BY gym_id`,
    ),
    safeQuery<{ gym_id: number; staff_count: string }>(
      `SELECT gym_id, count(*)::text AS staff_count
       FROM staff
       WHERE gym_id IS NOT NULL AND is_active = true
       GROUP BY gym_id`,
    ),
  ]);

  const leadMap = new Map(leadsByBranch.map((r) => [Number(r.gym_id), r]));
  const maintMap = new Map(openMaintenanceByGym.map((r) => [Number(r.gym_id), r]));
  const staffMap = new Map(staffByGym.map((r) => [Number(r.gym_id), Number(r.staff_count)]));

  return {
    generatedAt: new Date().toISOString(),
    range: describeRange(range),
    totalBranches: branches.length,
    branches: branches.map((b) => {
      const l = leadMap.get(b.id);
      const m = maintMap.get(b.id);
      return {
        gymId: b.id,
        name: b.name,
        activeStaff: staffMap.get(b.id) ?? 0,
        leadsLast30Days: Number(l?.total_leads ?? 0),
        newLeadsPending: Number(l?.new_leads ?? 0),
        convertedLeads30d: Number(l?.converted_leads ?? 0),
        openMaintenanceRequests: Number(m?.open_requests ?? 0),
        urgentMaintenanceRequests: Number(m?.urgent_requests ?? 0),
      };
    }),
  };
}

// 3. Revenue, Expense & Tally Accounting Analysis (Strictly Read-Only — CFO Controlled)
export async function getRevenueExpenseReport(rangeInput?: string, gymId?: number) {
  const range = parseRange(rangeInput);
  const { scope } = await resolveExecutiveScope(gymId);
  const [financeOverview, voucherStats, tallyOutboxStats] = await Promise.all([
    financeAgentOverview(scope, range).catch(() => null),
    safeQuery<{ voucher_type: string; status: string; cnt: string; total_amount: string }>(
      `SELECT voucher_type, status, count(*)::text AS cnt, COALESCE(sum(total_amount), 0)::text AS total_amount
       FROM finance_vouchers
       WHERE voucher_date >= (now() - interval '30 days')::date
       GROUP BY voucher_type, status
       ORDER BY voucher_type, status`,
    ),
    safeQuery<{ status: string; cnt: string }>(
      `SELECT status, count(*)::text AS cnt
       FROM finance_tally_outbox
       GROUP BY status`,
    ),
  ]);

  return {
    generatedAt: new Date().toISOString(),
    range: describeRange(range),
    cfoGovernance: {
      readOnlyEnforced: true,
      note: "Financial postings, refunds, Tally exports, and bank entries are strictly CFO-controlled and cannot be modified by AI Head.",
    },
    financeOverview,
    vouchersLast30Days: voucherStats.map((v) => ({
      voucherType: v.voucher_type,
      status: v.status,
      count: Number(v.cnt),
      totalAmountInr: Number(v.total_amount),
    })),
    tallySyncQueue: tallyOutboxStats.map((t) => ({
      status: t.status,
      count: Number(t.cnt),
    })),
  };
}

// 4. Sales, Enquiries, Renewals & Collections Monitoring
export async function getSalesEnquiriesRenewalsReport(rangeInput?: string, gymId?: number) {
  const range = parseRange(rangeInput);
  const { scope } = await resolveExecutiveScope(gymId);
  const month = istMonth();
  const [overview, distribution, renewals, retentionData, staffPerf, recentLeads] = await Promise.all([
    leadOverview(scope, range),
    leadDistribution(scope),
    membershipRenewals(scope),
    retention(scope),
    staffPerformance(scope, month),
    db
      .select({
        id: leadsTable.id,
        name: leadsTable.name,
        phone: leadsTable.phone,
        kind: leadsTable.kind,
        gymId: leadsTable.gymId,
        gymName: leadsTable.gymName,
        status: leadsTable.status,
        source: leadsTable.source,
        createdAt: leadsTable.createdAt,
      })
      .from(leadsTable)
      .orderBy(desc(leadsTable.createdAt))
      .limit(15),
  ]);

  return {
    generatedAt: new Date().toISOString(),
    range: describeRange(range),
    leadOverview: overview,
    leadDistribution: distribution,
    renewals,
    retention: retentionData,
    staffPerformance: staffPerf,
    recentEnquiries: recentLeads.map((l) => ({
      ...l,
      phone: l.phone ? `••••••${l.phone.slice(-4)}` : "",
    })),
  };
}

// 5. Inventory & Maintenance Monitoring
export async function getInventoryMaintenanceReport() {
  const [maintSummary, urgentMaint, lowStockParts, storeStockSummary] = await Promise.all([
    safeQuery<{ status: string; cnt: string }>(
      `SELECT status, count(*)::text AS cnt FROM maintenance_requests GROUP BY status`,
    ),
    safeQuery<{ id: number; title: string; priority: string; status: string; gym_id: number | null; created_at: string }>(
      `SELECT id, title, priority, status, gym_id, created_at
       FROM maintenance_requests
       WHERE status NOT IN ('completed','closed','cancelled')
       ORDER BY CASE priority WHEN 'urgent' THEN 1 WHEN 'critical' THEN 1 WHEN 'high' THEN 2 ELSE 3 END, created_at DESC
       LIMIT 15`,
    ),
    safeQuery<{ id: number; name: string; sku: string | null; qty_on_hand: number; reorder_level: number }>(
      `SELECT id, name, sku, COALESCE(quantity_on_hand, 0) AS qty_on_hand, COALESCE(reorder_level, 0) AS reorder_level
       FROM maintenance_parts
       WHERE COALESCE(quantity_on_hand, 0) <= COALESCE(reorder_level, 5)
       ORDER BY COALESCE(quantity_on_hand, 0) ASC
       LIMIT 20`,
    ),
    safeQuery<{ total_products: string; low_stock: string; out_of_stock: string }>(
      `SELECT count(*)::text AS total_products,
              count(*) FILTER (WHERE stock > 0 AND stock <= 5)::text AS low_stock,
              count(*) FILTER (WHERE stock <= 0)::text AS out_of_stock
       FROM store_products`,
    ),
  ]);

  return {
    generatedAt: new Date().toISOString(),
    maintenanceByStatus: maintSummary.map((m) => ({ status: m.status, count: Number(m.cnt) })),
    openMaintenanceRequests: urgentMaint,
    lowStockMaintenanceParts: lowStockParts,
    storeInventory: {
      totalProducts: Number(storeStockSummary[0]?.total_products ?? 0),
      lowStockProducts: Number(storeStockSummary[0]?.low_stock ?? 0),
      outOfStockProducts: Number(storeStockSummary[0]?.out_of_stock ?? 0),
    },
  };
}

// 6. Website & Application Health / Performance Monitoring
export async function getSystemHealthReport() {
  const started = Date.now();
  await pool.query("SELECT 1");
  const dbLatencyMs = Date.now() - started;

  const { scope } = await resolveExecutiveScope();
  const [gymCountRows, activeAlerts, pendingApprovals, openTechTasks] = await Promise.all([
    safeQuery<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM gyms`),
    listAiBrainAlerts(scope.gymIds).catch(() => []),
    safeQuery<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM ai_head_approvals WHERE status = 'pending'`),
    safeQuery<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM ai_head_tech_tasks WHERE status != 'done'`),
  ]);

  const mem = process.memoryUsage();
  return {
    generatedAt: new Date().toISOString(),
    status: dbLatencyMs < 1000 ? "healthy" : "degraded",
    apiServer: {
      uptimeSeconds: Math.round(process.uptime()),
      nodeVersion: process.version,
      memoryRssMb: Math.round(mem.rss / 1024 / 1024),
      heapUsedMb: Math.round(mem.heapUsed / 1024 / 1024),
    },
    database: {
      reachable: true,
      latencyMs: dbLatencyMs,
      registeredBranches: Number(gymCountRows[0]?.cnt ?? 0),
    },
    surfaces: {
      website: "https://iconicfitnessindia.com",
      apiBase: "https://iconicfitnessindia.com/api",
      mobileApp: "Iconic Fitness Expo (iOS / Android)",
      tallyBridge: "finance_tally_outbox",
    },
    alerts: {
      activeAiBrainAlerts: activeAlerts.length,
      pendingMdApprovals: Number(pendingApprovals[0]?.cnt ?? 0),
      openTechnicalTasks: Number(openTechTasks[0]?.cnt ?? 0),
    },
  };
}

// 7. Daily Executive Report & Critical Business Alerts
export async function getDailyBriefAndAlerts() {
  const { scope } = await resolveExecutiveScope();
  const [execToday, alerts, approvals, instructions] = await Promise.all([
    getExecutiveReport("today"),
    listAiBrainAlerts(scope.gymIds).catch(() => []),
    safeQuery<{ id: number; action_type: string; title: string; created_at: string }>(
      `SELECT id, action_type, title, created_at FROM ai_head_approvals WHERE status = 'pending' ORDER BY created_at DESC LIMIT 10`,
    ),
    listAiHeadInstructions(),
  ]);

  return {
    generatedAt: new Date().toISOString(),
    dateIst: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()),
    executiveToday: execToday.executiveSummary,
    salesToday: execToday.salesAndLeads,
    renewals: execToday.renewals,
    criticalAlerts: alerts.slice(0, 20),
    pendingMdApprovals: approvals,
    activeManagementInstructionsCount: instructions.length,
  };
}

// 8. Persistent Company Knowledge & Management Instructions
export async function listAiHeadInstructions() {
  await ensureAiHeadSchema();
  const { rows } = await pool.query<{
    id: number;
    category: string;
    title: string;
    content: string;
    priority: string;
    is_active: boolean;
    updated_at: string;
  }>(
    `SELECT id, category, title, content, priority, is_active, updated_at
     FROM ai_head_instructions
     WHERE is_active = true
     ORDER BY CASE priority WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END, id ASC`,
  );
  return rows;
}

// 9. Staff Tasks (Read + Safe Write with Testing Mode Sandbox)
export async function listStaffTasks(limit = 20) {
  const rows = await db
    .select({
      id: ticketsTable.id,
      subject: ticketsTable.subject,
      description: ticketsTable.description,
      category: ticketsTable.category,
      priority: ticketsTable.priority,
      status: ticketsTable.status,
      requesterRole: ticketsTable.requesterRole,
      assigneeRole: ticketsTable.assigneeRole,
      assigneeId: ticketsTable.assigneeId,
      createdAt: ticketsTable.createdAt,
    })
    .from(ticketsTable)
    .orderBy(desc(ticketsTable.createdAt))
    .limit(Math.min(50, Math.max(1, limit)));
  return rows;
}

export async function createLeadFromAiHead(
  input: {
    name: string;
    phone: string;
    email?: string;
    city?: string;
    gymId?: number;
    kind?: string;
    message?: string;
    notes?: string;
  },
  config: AiHeadConfig,
) {
  const cleanPhone = input.phone.replace(/\D/g, "").slice(-10);
  if (cleanPhone.length < 10) {
    throw new Error("A valid 10-digit phone number is required.");
  }
  let gymName = "";
  if (input.gymId) {
    const [gym] = await db
      .select({ name: gymsTable.name })
      .from(gymsTable)
      .where(eq(gymsTable.id, input.gymId))
      .limit(1);
    gymName = gym?.name ?? "";
  }

  if (!config.productionWriteEnabled) {
    return {
      mode: "testing_sandbox" as const,
      persisted: false,
      message:
        "Testing Mode is active — lead payload validated successfully without modifying production CRM. Enable Production Write Permissions in /admin/ai-head to persist.",
      preview: {
        name: input.name.trim(),
        phone: cleanPhone,
        email: input.email?.trim() ?? "",
        city: input.city?.trim() || "Bengaluru",
        gymId: input.gymId ?? null,
        gymName,
        kind: input.kind || "general",
        source: "ai-head-external",
      },
    };
  }

  const [created] = await db
    .insert(leadsTable)
    .values({
      kind: input.kind || "general",
      name: input.name.trim(),
      phone: cleanPhone,
      email: input.email?.trim() ?? "",
      city: input.city?.trim() || "Bengaluru",
      gymId: input.gymId ?? null,
      gymName,
      message: input.message?.trim() ?? "",
      notes: input.notes?.trim() ?? "Created by Iconic AI Head",
      source: "ai-head-external",
      status: "new",
    })
    .returning({ id: leadsTable.id, name: leadsTable.name, status: leadsTable.status, createdAt: leadsTable.createdAt });

  return {
    mode: "production" as const,
    persisted: true,
    lead: created,
  };
}

export async function createStaffTaskFromAiHead(
  input: {
    subject: string;
    description: string;
    category?: string;
    priority?: "low" | "medium" | "high" | "urgent";
    assigneeRole?: string;
    assigneeId?: number;
  },
  config: AiHeadConfig,
) {
  if (!config.productionWriteEnabled) {
    return {
      mode: "testing_sandbox" as const,
      persisted: false,
      message:
        "Testing Mode is active — staff task payload validated successfully without modifying production tasks. Enable Production Write Permissions in /admin/ai-head to persist.",
      preview: {
        subject: input.subject.trim(),
        description: input.description.trim(),
        category: input.category || "operations",
        priority: input.priority || "medium",
        assigneeRole: input.assigneeRole ?? "staff",
        assigneeId: input.assigneeId ?? null,
      },
    };
  }

  const [created] = await db
    .insert(ticketsTable)
    .values({
      subject: input.subject.trim(),
      description: input.description.trim(),
      category: input.category || "operations",
      priority: input.priority || "medium",
      status: "open",
      requesterRole: "admin",
      requesterId: 1,
      assigneeRole: input.assigneeRole ?? "staff",
      assigneeId: input.assigneeId ?? null,
    })
    .returning({
      id: ticketsTable.id,
      subject: ticketsTable.subject,
      priority: ticketsTable.priority,
      status: ticketsTable.status,
      createdAt: ticketsTable.createdAt,
    });

  return {
    mode: "production" as const,
    persisted: true,
    task: created,
  };
}

export async function submitMdApprovalRequest(params: {
  actionType: string;
  title: string;
  rationale: string;
  payload: Record<string, unknown>;
  tokenId?: number | null;
  tokenName?: string;
}) {
  await ensureAiHeadSchema();
  const { rows } = await pool.query<{ id: number; status: string; created_at: string }>(
    `INSERT INTO ai_head_approvals (action_type, title, rationale, payload_json, requested_by_token_id, requested_by_label)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6)
     RETURNING id, status, created_at`,
    [
      params.actionType.trim(),
      params.title.trim(),
      params.rationale.trim(),
      JSON.stringify(params.payload ?? {}),
      params.tokenId ?? null,
      params.tokenName ?? "AI Head",
    ],
  );
  return {
    approvalId: rows[0].id,
    status: rows[0].status,
    createdAt: rows[0].created_at,
    message: "Sensitive action queued for MD approval in /admin/ai-head.",
  };
}

export async function listTechTasks() {
  await ensureAiHeadSchema();
  const { rows } = await pool.query(
    `SELECT id, title, system_area, priority, description, status, requested_by, created_at, updated_at
     FROM ai_head_tech_tasks
     ORDER BY created_at DESC
     LIMIT 30`,
  );
  return rows;
}

export async function createTechTask(input: {
  title: string;
  systemArea?: string;
  priority?: string;
  description?: string;
  requestedBy?: string;
}) {
  await ensureAiHeadSchema();
  const { rows } = await pool.query(
    `INSERT INTO ai_head_tech_tasks (title, system_area, priority, description, requested_by)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, title, system_area, priority, status, created_at`,
    [
      input.title.trim(),
      (input.systemArea || "platform").trim(),
      (input.priority || "medium").trim(),
      (input.description || "").trim(),
      (input.requestedBy || "AI Head").trim(),
    ],
  );
  return rows[0];
}
