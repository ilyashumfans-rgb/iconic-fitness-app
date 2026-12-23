import express, { Router, type IRouter, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { adminsTable, db, pool } from "@workspace/db";
import { requireAdmin } from "../lib/adminAuth";
import {
  getAiHeadConfig,
  recordAiHeadAudit,
} from "../lib/aiHead";
import {
  ensureAiHeadOAuthSchema,
  exchangeAuthorizationCode,
  getOAuthClient,
  issueAuthorizationCode,
  normalizeScopes,
  refreshOAuthAccessToken,
  registerOAuthClient,
  revokeOAuthToken,
} from "../lib/aiHeadOAuth";

const router: IRouter = Router();
const urlencodedParser = express.urlencoded({ extended: false });

function resolveOrigin(req: Request): string {
  if (process.env.NODE_ENV === "production") {
    return "https://iconicfitnessindia.com";
  }
  const proto = req.get("x-forwarded-proto") || req.protocol || "https";
  const host = req.get("x-forwarded-host") || req.get("host") || "iconicfitnessindia.com";
  return `${proto}://${host}`;
}

export function buildProtectedResourceMetadata(origin: string) {
  const issuer = `${origin}/api/ai-head`;
  return {
    resource: `${origin}/api/ai-head/mcp`,
    authorization_servers: [issuer],
    scopes_supported: ["read", "write", "mcp"],
    bearer_methods_supported: ["header"],
    resource_name: "Iconic Fitness AI Head MCP Server",
    resource_documentation: `${origin}/api/ai-head/openapi.json`,
  };
}

export function buildAuthorizationServerMetadata(origin: string) {
  const issuer = `${origin}/api/ai-head`;
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: ["read", "write", "mcp"],
    service_documentation: `${origin}/api/ai-head/openapi.json`,
  };
}

function escapeHtml(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderConsentPage(opts: {
  clientName: string;
  clientId: string;
  redirectUri: string;
  scopes: string[];
  state: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string;
  isAdminLoggedIn: boolean;
  adminEmail?: string;
  error?: string;
  productionWriteEnabled: boolean;
}): string {
  const scopeBadges = opts.scopes
    .map((s) => `<span style="display:inline-block;padding:4px 10px;border-radius:999px;background:#eefae1;color:#1f5209;font-size:12px;font-weight:700;margin-right:6px;">${escapeHtml(s)}</span>`)
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Authorize Iconic Fitness AI Head</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0a130b;font-family:system-ui,-apple-system,sans-serif;padding:20px;color:#111812;">
  <div style="width:100%;max-width:440px;background:#fff;border-radius:24px;padding:28px;box-shadow:0 24px 64px rgba(0,0,0,0.45);">
    <div style="display:inline-flex;align-items:center;gap:8px;padding:5px 12px;border-radius:999px;background:#eefae1;color:#24590a;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;">
      Iconic Fitness · OAuth 2.1 + PKCE
    </div>
    <h1 style="margin:14px 0 6px;font-size:22px;font-weight:900;letter-spacing:-0.02em;">
      Authorize ${escapeHtml(opts.clientName)}
    </h1>
    <p style="margin:0 0 18px;font-size:13px;color:#4b5563;line-height:1.5;">
      Grant full read &amp; write access to the <strong>Iconic Fitness AI Head MCP Server</strong>
      across Finance &amp; Tally, Website Pages, SEO, Reviews, Content, Packages, Branches, and Operations.
    </p>

    <div style="background:#f8faf9;border:1px solid #e5e7eb;border-radius:14px;padding:12px 14px;margin-bottom:18px;">
      <div style="font-size:11px;font-weight:700;color:#6b7280;text-transform:uppercase;margin-bottom:6px;">Requested Permissions</div>
      <div>${scopeBadges}</div>
      <div style="font-size:11px;color:#6b7280;margin-top:8px;word-break:break-all;">
        Redirect: <code>${escapeHtml(opts.redirectUri)}</code>
      </div>
    </div>

    ${
      opts.error
        ? `<div style="background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;border-radius:12px;padding:10px 12px;font-size:12px;font-weight:600;margin-bottom:14px;">${escapeHtml(opts.error)}</div>`
        : ""
    }

    <form method="POST" action="/api/ai-head/oauth/authorize" style="display:flex;flex-direction:column;gap:12px;">
      <input type="hidden" name="client_id" value="${escapeHtml(opts.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(opts.redirectUri)}" />
      <input type="hidden" name="state" value="${escapeHtml(opts.state)}" />
      <input type="hidden" name="scope" value="${escapeHtml(opts.scopes.join(" "))}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(opts.codeChallenge)}" />
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(opts.codeChallengeMethod)}" />
      <input type="hidden" name="resource" value="${escapeHtml(opts.resource)}" />

      ${
        opts.isAdminLoggedIn
          ? `<div style="background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;border-radius:12px;padding:10px 12px;font-size:12px;font-weight:600;">
              Signed in as Admin: ${escapeHtml(opts.adminEmail || "MD / Superadmin")}
            </div>`
          : `<div>
              <label style="display:block;font-size:12px;font-weight:700;margin-bottom:4px;">Admin / MD Email</label>
              <input name="email" type="email" required placeholder="admin@iconicfitnessindia.com" style="width:100%;box-sizing:border-box;height:42px;border-radius:10px;border:1px solid #d1d5db;padding:0 12px;font-size:14px;" />
            </div>
            <div>
              <label style="display:block;font-size:12px;font-weight:700;margin-bottom:4px;">Admin Password</label>
              <input name="password" type="password" required placeholder="Enter admin password" style="width:100%;box-sizing:border-box;height:42px;border-radius:10px;border:1px solid #d1d5db;padding:0 12px;font-size:14px;" />
            </div>`
      }

      <div style="display:flex;gap:10px;margin-top:6px;">
        <button type="submit" name="decision" value="approve" style="flex:1;height:44px;border:0;border-radius:12px;background:linear-gradient(90deg,#58b318,#3f9110);color:#fff;font-size:14px;font-weight:800;cursor:pointer;">
          Approve &amp; Connect
        </button>
        <button type="submit" name="decision" value="deny" style="height:44px;padding:0 16px;border:1px solid #d1d5db;border-radius:12px;background:#fff;color:#374151;font-size:13px;font-weight:700;cursor:pointer;">
          Deny
        </button>
      </div>
    </form>
  </div>
</body>
</html>`;
}

// ---------- RFC 9728 & RFC 8414 DISCOVERY METADATA ----------

router.get("/ai-head/.well-known/oauth-protected-resource", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(buildProtectedResourceMetadata(resolveOrigin(req)));
});

router.get("/.well-known/oauth-protected-resource", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(buildProtectedResourceMetadata(resolveOrigin(req)));
});

router.get("/.well-known/oauth-protected-resource/ai-head/mcp", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(buildProtectedResourceMetadata(resolveOrigin(req)));
});

router.get("/ai-head/.well-known/oauth-authorization-server", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(buildAuthorizationServerMetadata(resolveOrigin(req)));
});

router.get("/ai-head/.well-known/openid-configuration", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(buildAuthorizationServerMetadata(resolveOrigin(req)));
});

router.get("/.well-known/oauth-authorization-server", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(buildAuthorizationServerMetadata(resolveOrigin(req)));
});

// ---------- RFC 7591 DYNAMIC CLIENT REGISTRATION ----------

router.post("/ai-head/oauth/register", async (req, res) => {
  const started = Date.now();
  try {
    const body = (req.body ?? {}) as {
      client_name?: string;
      redirect_uris?: string[];
      grant_types?: string[];
      response_types?: string[];
      token_endpoint_auth_method?: string;
      scope?: string;
    };
    const registered = await registerOAuthClient({
      clientName: body.client_name,
      redirectUris: Array.isArray(body.redirect_uris) ? body.redirect_uris : [],
      grantTypes: Array.isArray(body.grant_types) ? body.grant_types : undefined,
      responseTypes: Array.isArray(body.response_types) ? body.response_types : undefined,
      tokenEndpointAuthMethod: body.token_endpoint_auth_method,
      scope: body.scope,
    });
    await recordAiHeadAudit({
      tokenName: registered.client_name,
      transport: "rest",
      method: "POST",
      action: "oauth.register",
      scopeUsed: registered.scope,
      statusCode: 201,
      outcome: "client_registered",
      summary: `client_id=${registered.client_id}`,
      durationMs: Date.now() - started,
      ip: req.ip ?? "",
    });
    res.status(201).json(registered);
  } catch (err) {
    res.status(400).json({
      error: "invalid_client_metadata",
      error_description: err instanceof Error ? err.message : "Client registration failed.",
    });
  }
});

// ---------- OAUTH 2.1 AUTHORIZATION ENDPOINT (PKCE S256 + ADMIN LOGIN) ----------

router.get("/ai-head/oauth/authorize", async (req, res) => {
  const clientId = String(req.query.client_id ?? "");
  const redirectUri = String(req.query.redirect_uri ?? "");
  const responseType = String(req.query.response_type ?? "");
  const state = String(req.query.state ?? "");
  const codeChallenge = String(req.query.code_challenge ?? "");
  const codeChallengeMethod = String(req.query.code_challenge_method ?? "S256");
  const resource = String(req.query.resource ?? "");
  const scopes = normalizeScopes(typeof req.query.scope === "string" ? req.query.scope : undefined);

  if (responseType !== "code") {
    res.status(400).send("Unsupported response_type. OAuth 2.1 requires response_type=code.");
    return;
  }
  if (!codeChallenge || codeChallengeMethod !== "S256") {
    res.status(400).send("PKCE with code_challenge_method=S256 is required.");
    return;
  }

  const client = await getOAuthClient(clientId);
  if (!client || !client.redirect_uris.includes(redirectUri)) {
    res.status(400).send("Invalid client_id or unregistered redirect_uri.");
    return;
  }

  const config = await getAiHeadConfig();
  if (config.emergencyKillSwitch) {
    res.status(503).send("Iconic AI Head emergency kill switch is active.");
    return;
  }

  let adminEmail: string | undefined;
  if (req.session.adminId) {
    const [adm] = await db
      .select({ email: adminsTable.email })
      .from(adminsTable)
      .where(eq(adminsTable.id, req.session.adminId))
      .limit(1);
    adminEmail = adm?.email;
  }

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.send(
    renderConsentPage({
      clientName: client.client_name,
      clientId,
      redirectUri,
      scopes,
      state,
      codeChallenge,
      codeChallengeMethod,
      resource,
      isAdminLoggedIn: Boolean(req.session.adminId && adminEmail),
      adminEmail,
      productionWriteEnabled: config.productionWriteEnabled,
    }),
  );
});

router.post("/ai-head/oauth/authorize", urlencodedParser, async (req, res) => {
  const started = Date.now();
  const body = (req.body ?? {}) as Record<string, string>;
  const clientId = String(body.client_id ?? "");
  const redirectUri = String(body.redirect_uri ?? "");
  const state = String(body.state ?? "");
  const codeChallenge = String(body.code_challenge ?? "");
  const codeChallengeMethod = String(body.code_challenge_method ?? "S256");
  const resource = String(body.resource ?? "");
  const decision = String(body.decision ?? "approve");
  const scopes = normalizeScopes(body.scope);

  const client = await getOAuthClient(clientId);
  if (!client || !client.redirect_uris.includes(redirectUri)) {
    res.status(400).send("Invalid client_id or unregistered redirect_uri.");
    return;
  }

  const redirect = new URL(redirectUri);
  if (decision === "deny") {
    redirect.searchParams.set("error", "access_denied");
    if (state) redirect.searchParams.set("state", state);
    res.redirect(302, redirect.toString());
    return;
  }

  const config = await getAiHeadConfig();
  let adminId = req.session.adminId;
  let adminEmail = "";

  if (!adminId) {
    const email = String(body.email ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    const [adm] = await db
      .select({ id: adminsTable.id, email: adminsTable.email, passwordHash: adminsTable.passwordHash })
      .from(adminsTable)
      .where(eq(adminsTable.email, email))
      .limit(1);

    const validPassword = adm?.passwordHash ? await bcrypt.compare(password, adm.passwordHash) : false;
    if (!adm || !validPassword) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.status(401).send(
        renderConsentPage({
          clientName: client.client_name,
          clientId,
          redirectUri,
          scopes,
          state,
          codeChallenge,
          codeChallengeMethod,
          resource,
          isAdminLoggedIn: false,
          error: "Invalid Admin / MD email or password.",
          productionWriteEnabled: config.productionWriteEnabled,
        }),
      );
      return;
    }
    adminId = adm.id;
    adminEmail = adm.email;
    req.session.adminId = adm.id;
  }

  const code = await issueAuthorizationCode({
    clientId,
    redirectUri,
    codeChallenge,
    codeChallengeMethod,
    scopes,
    resource: resource || null,
    adminId,
  });

  await recordAiHeadAudit({
    tokenName: `OAuth:${client.client_name}`,
    transport: "rest",
    method: "POST",
    action: "oauth.authorize",
    scopeUsed: scopes.join(","),
    statusCode: 302,
    outcome: "code_issued",
    summary: `Approved by admin#${adminId} (${adminEmail || "session"})`,
    durationMs: Date.now() - started,
    ip: req.ip ?? "",
  });

  redirect.searchParams.set("code", code);
  if (state) redirect.searchParams.set("state", state);
  res.redirect(302, redirect.toString());
});

// ---------- OAUTH 2.1 TOKEN ENDPOINT ----------

router.post("/ai-head/oauth/token", urlencodedParser, async (req: Request, res: Response) => {
  const started = Date.now();
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");

  const config = await getAiHeadConfig();
  if (config.emergencyKillSwitch) {
    res.status(503).json({
      error: "temporarily_unavailable",
      error_description: "Iconic AI Head emergency kill switch is active.",
    });
    return;
  }

  const body = (req.body ?? {}) as Record<string, string>;
  let clientId = body.client_id ?? "";
  let clientSecret = body.client_secret;

  const basicAuth = req.headers.authorization?.match(/^Basic\s+(.+)$/i);
  if (basicAuth) {
    const decoded = Buffer.from(basicAuth[1], "base64").toString("utf8");
    const idx = decoded.indexOf(":");
    if (idx > 0) {
      clientId = clientId || decodeURIComponent(decoded.slice(0, idx));
      clientSecret = clientSecret || decodeURIComponent(decoded.slice(idx + 1));
    }
  }

  const grantType = body.grant_type;
  try {
    if (grantType === "authorization_code") {
      const tokenPayload = await exchangeAuthorizationCode({
        code: String(body.code ?? ""),
        clientId,
        clientSecret,
        redirectUri: String(body.redirect_uri ?? ""),
        codeVerifier: String(body.code_verifier ?? ""),
      });
      await recordAiHeadAudit({
        tokenName: `OAuth:${clientId}`,
        transport: "rest",
        method: "POST",
        action: "oauth.token.authorization_code",
        scopeUsed: tokenPayload.scope,
        statusCode: 200,
        outcome: "token_issued",
        durationMs: Date.now() - started,
        ip: req.ip ?? "",
      });
      res.json(tokenPayload);
      return;
    }

    if (grantType === "refresh_token") {
      const tokenPayload = await refreshOAuthAccessToken({
        refreshToken: String(body.refresh_token ?? ""),
        clientId: clientId || undefined,
      });
      await recordAiHeadAudit({
        tokenName: `OAuth:${clientId || "refresh"}`,
        transport: "rest",
        method: "POST",
        action: "oauth.token.refresh_token",
        scopeUsed: tokenPayload.scope,
        statusCode: 200,
        outcome: "token_refreshed",
        durationMs: Date.now() - started,
        ip: req.ip ?? "",
      });
      res.json(tokenPayload);
      return;
    }

    res.status(400).json({
      error: "unsupported_grant_type",
      error_description: "Supported grant types are authorization_code and refresh_token.",
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "invalid_grant";
    const [errCode, ...rest] = msg.split(":");
    await recordAiHeadAudit({
      tokenName: `OAuth:${clientId || "unknown"}`,
      transport: "rest",
      method: "POST",
      action: `oauth.token.${grantType || "unknown"}`,
      scopeUsed: "oauth",
      statusCode: 400,
      outcome: "error",
      summary: msg,
      durationMs: Date.now() - started,
      ip: req.ip ?? "",
    });
    res.status(400).json({
      error: errCode.trim() || "invalid_grant",
      error_description: rest.join(":").trim() || msg,
    });
  }
});

// ---------- RFC 7009 TOKEN REVOCATION ----------

router.post("/ai-head/oauth/revoke", urlencodedParser, async (req, res) => {
  const token = String((req.body as Record<string, string>)?.token ?? "");
  if (token) {
    await revokeOAuthToken(token);
  }
  res.status(200).json({ ok: true });
});

// ---------- ADMIN OAUTH TOKEN REVOCATION ----------

router.post("/admin/ai-head/oauth/tokens/:id/revoke", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid OAuth token ID" });
    return;
  }
  await ensureAiHeadOAuthSchema();
  await pool.query(
    `UPDATE ai_head_oauth_tokens SET status = 'revoked', revoked_at = now() WHERE id = $1`,
    [id],
  );
  res.json({ ok: true });
});

export default router;
