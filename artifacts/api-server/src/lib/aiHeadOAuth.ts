import crypto from "node:crypto";
import { pool } from "@workspace/db";
import {
  ensureAiHeadSchema,
  hashAiHeadToken,
  type AiHeadScope,
} from "./aiHead";

let oauthSchemaReady: Promise<void> | null = null;

export function ensureAiHeadOAuthSchema(): Promise<void> {
  oauthSchemaReady ??= (async () => {
    await ensureAiHeadSchema();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ai_head_oauth_clients (
        id serial PRIMARY KEY,
        client_id text NOT NULL UNIQUE,
        client_secret_hash text,
        client_name text NOT NULL DEFAULT 'ChatGPT MCP Client',
        redirect_uris text[] NOT NULL DEFAULT '{}',
        grant_types text[] NOT NULL DEFAULT ARRAY['authorization_code','refresh_token'],
        response_types text[] NOT NULL DEFAULT ARRAY['code'],
        token_endpoint_auth_method text NOT NULL DEFAULT 'none',
        scopes text[] NOT NULL DEFAULT ARRAY['read','write','mcp'],
        status text NOT NULL DEFAULT 'active',
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS ai_head_oauth_codes (
        id serial PRIMARY KEY,
        code_hash text NOT NULL UNIQUE,
        client_id text NOT NULL,
        redirect_uri text NOT NULL,
        code_challenge text NOT NULL,
        code_challenge_method text NOT NULL DEFAULT 'S256',
        scopes text[] NOT NULL DEFAULT ARRAY['read','write','mcp'],
        resource text,
        admin_id integer NOT NULL,
        expires_at timestamptz NOT NULL,
        used_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS ai_head_oauth_tokens (
        id serial PRIMARY KEY,
        client_id text NOT NULL,
        client_name text NOT NULL DEFAULT 'ChatGPT MCP Client',
        admin_id integer NOT NULL,
        access_token_prefix text NOT NULL,
        access_token_hash text NOT NULL UNIQUE,
        refresh_token_hash text UNIQUE,
        scopes text[] NOT NULL DEFAULT ARRAY['read','write','mcp'],
        resource text,
        status text NOT NULL DEFAULT 'active',
        expires_at timestamptz NOT NULL,
        refresh_expires_at timestamptz,
        last_used_at timestamptz,
        revoked_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS ai_head_oauth_tokens_status_idx ON ai_head_oauth_tokens (status, expires_at);
    `);
  })().catch((err) => {
    oauthSchemaReady = null;
    throw err;
  });
  return oauthSchemaReady;
}

const ALLOWED_REDIRECT_HOSTS = [
  "chatgpt.com",
  "chat.openai.com",
  "platform.openai.com",
  "auth.openai.com",
  "iconicfitnessindia.com",
  "www.iconicfitnessindia.com",
];

export function isAllowedRedirectUri(rawUri: string): boolean {
  try {
    const u = new URL(rawUri);
    const host = u.hostname.toLowerCase();
    // Allow localhost / 127.0.0.1 for local MCP inspector & automated testing
    if (host === "localhost" || host === "127.0.0.1") {
      return u.protocol === "http:" || u.protocol === "https:";
    }
    if (u.protocol !== "https:") return false;
    if (ALLOWED_REDIRECT_HOSTS.includes(host)) return true;
    if (host.endsWith(".openai.com") || host.endsWith(".chatgpt.com") || host.endsWith(".oaiusercontent.com")) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function normalizeScopes(rawScope: string | string[] | undefined): AiHeadScope[] {
  const parts = Array.isArray(rawScope)
    ? rawScope
    : typeof rawScope === "string"
      ? rawScope.split(/[\s,]+/).filter(Boolean)
      : ["read", "write", "mcp"];
  const valid = Array.from(
    new Set(
      parts
        .map((s) => s.trim().toLowerCase())
        .filter((s): s is AiHeadScope => s === "read" || s === "write" || s === "mcp"),
    ),
  );
  if (!valid.includes("read")) valid.unshift("read");
  if (!valid.includes("write")) valid.push("write");
  if (!valid.includes("mcp")) valid.push("mcp");
  return valid;
}

export function verifyPkceS256(codeVerifier: string, codeChallenge: string): boolean {
  if (!codeVerifier || codeVerifier.length < 43 || codeVerifier.length > 128) return false;
  const computed = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  const a = Buffer.from(computed);
  const b = Buffer.from(codeChallenge);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function registerOAuthClient(input: {
  clientName?: string;
  redirectUris: string[];
  grantTypes?: string[];
  responseTypes?: string[];
  tokenEndpointAuthMethod?: string;
  scope?: string;
}) {
  await ensureAiHeadOAuthSchema();
  const uris = input.redirectUris.filter((u) => typeof u === "string" && u.trim().length > 0);
  if (uris.length === 0) {
    throw new Error("At least one redirect_uri is required.");
  }
  for (const uri of uris) {
    if (!isAllowedRedirectUri(uri)) {
      throw new Error(`Redirect URI not permitted: ${uri}`);
    }
  }

  const clientId = `icn_oauth_${crypto.randomBytes(16).toString("hex")}`;
  const authMethod = input.tokenEndpointAuthMethod || "none";
  let clientSecret: string | undefined;
  let clientSecretHash: string | null = null;
  if (authMethod === "client_secret_post" || authMethod === "client_secret_basic") {
    clientSecret = `icn_secret_${crypto.randomBytes(24).toString("base64url")}`;
    clientSecretHash = hashAiHeadToken(clientSecret);
  }
  const scopes = normalizeScopes(input.scope);
  const grantTypes =
    input.grantTypes && input.grantTypes.length > 0
      ? input.grantTypes
      : ["authorization_code", "refresh_token"];
  const responseTypes =
    input.responseTypes && input.responseTypes.length > 0 ? input.responseTypes : ["code"];
  const clientName = (input.clientName || "ChatGPT MCP Client").trim().slice(0, 120);

  await pool.query(
    `INSERT INTO ai_head_oauth_clients
      (client_id, client_secret_hash, client_name, redirect_uris, grant_types, response_types, token_endpoint_auth_method, scopes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [clientId, clientSecretHash, clientName, uris, grantTypes, responseTypes, authMethod, scopes],
  );

  return {
    client_id: clientId,
    ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: clientName,
    redirect_uris: uris,
    grant_types: grantTypes,
    response_types: responseTypes,
    token_endpoint_auth_method: authMethod,
    scope: scopes.join(" "),
  };
}

export async function getOAuthClient(clientId: string) {
  await ensureAiHeadOAuthSchema();
  const { rows } = await pool.query<{
    id: number;
    client_id: string;
    client_secret_hash: string | null;
    client_name: string;
    redirect_uris: string[];
    token_endpoint_auth_method: string;
    scopes: string[];
    status: string;
  }>(
    `SELECT id, client_id, client_secret_hash, client_name, redirect_uris, token_endpoint_auth_method, scopes, status
     FROM ai_head_oauth_clients
     WHERE client_id = $1 AND status = 'active'
     LIMIT 1`,
    [clientId],
  );
  return rows[0] ?? null;
}

export async function issueAuthorizationCode(params: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scopes: AiHeadScope[];
  resource?: string | null;
  adminId: number;
}): Promise<string> {
  await ensureAiHeadOAuthSchema();
  const rawCode = `icn_code_${crypto.randomBytes(24).toString("base64url")}`;
  const codeHash = hashAiHeadToken(rawCode);
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  await pool.query(
    `INSERT INTO ai_head_oauth_codes
      (code_hash, client_id, redirect_uri, code_challenge, code_challenge_method, scopes, resource, admin_id, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      codeHash,
      params.clientId,
      params.redirectUri,
      params.codeChallenge,
      params.codeChallengeMethod,
      params.scopes,
      params.resource ?? null,
      params.adminId,
      expiresAt,
    ],
  );
  return rawCode;
}

export async function exchangeAuthorizationCode(params: {
  code: string;
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  codeVerifier: string;
}) {
  await ensureAiHeadOAuthSchema();
  const client = await getOAuthClient(params.clientId);
  if (!client) {
    throw new Error("invalid_client: Unknown or inactive OAuth client.");
  }
  if (client.client_secret_hash) {
    if (!params.clientSecret || hashAiHeadToken(params.clientSecret) !== client.client_secret_hash) {
      throw new Error("invalid_client: Invalid client_secret.");
    }
  }

  const codeHash = hashAiHeadToken(params.code);
  const { rows } = await pool.query<{
    id: number;
    client_id: string;
    redirect_uri: string;
    code_challenge: string;
    code_challenge_method: string;
    scopes: string[];
    resource: string | null;
    admin_id: number;
    expires_at: string;
    used_at: string | null;
  }>(
    `SELECT * FROM ai_head_oauth_codes WHERE code_hash = $1 LIMIT 1`,
    [codeHash],
  );
  const row = rows[0];
  if (!row) throw new Error("invalid_grant: Authorization code not found.");
  if (row.used_at) throw new Error("invalid_grant: Authorization code already used.");
  if (new Date(row.expires_at).getTime() < Date.now()) {
    throw new Error("invalid_grant: Authorization code expired.");
  }
  if (row.client_id !== params.clientId || row.redirect_uri !== params.redirectUri) {
    throw new Error("invalid_grant: client_id or redirect_uri mismatch.");
  }
  if (row.code_challenge_method !== "S256" || !verifyPkceS256(params.codeVerifier, row.code_challenge)) {
    throw new Error("invalid_grant: PKCE code_verifier verification failed.");
  }

  // Mark code single-use immediately
  await pool.query(`UPDATE ai_head_oauth_codes SET used_at = now() WHERE id = $1`, [row.id]);

  const accessToken = `icn_aihead_oa_${crypto.randomBytes(32).toString("base64url")}`;
  const refreshToken = `icn_aihead_rt_${crypto.randomBytes(32).toString("base64url")}`;
  const expiresInSeconds = 3600;
  const expiresAt = new Date(Date.now() + expiresInSeconds * 1000).toISOString();
  const refreshExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  await pool.query(
    `INSERT INTO ai_head_oauth_tokens
      (client_id, client_name, admin_id, access_token_prefix, access_token_hash, refresh_token_hash, scopes, resource, expires_at, refresh_expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      client.client_id,
      client.client_name,
      row.admin_id,
      accessToken.slice(0, 20),
      hashAiHeadToken(accessToken),
      hashAiHeadToken(refreshToken),
      row.scopes,
      row.resource,
      expiresAt,
      refreshExpiresAt,
    ],
  );

  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: expiresInSeconds,
    refresh_token: refreshToken,
    scope: row.scopes.join(" "),
  };
}

export async function refreshOAuthAccessToken(params: {
  refreshToken: string;
  clientId?: string;
}) {
  await ensureAiHeadOAuthSchema();
  const refreshHash = hashAiHeadToken(params.refreshToken);
  const { rows } = await pool.query<{
    id: number;
    client_id: string;
    client_name: string;
    admin_id: number;
    scopes: string[];
    resource: string | null;
    status: string;
    refresh_expires_at: string | null;
  }>(
    `SELECT id, client_id, client_name, admin_id, scopes, resource, status, refresh_expires_at
     FROM ai_head_oauth_tokens
     WHERE refresh_token_hash = $1
     LIMIT 1`,
    [refreshHash],
  );
  const row = rows[0];
  if (!row || row.status !== "active") {
    throw new Error("invalid_grant: Refresh token is invalid or revoked.");
  }
  if (params.clientId && row.client_id !== params.clientId) {
    throw new Error("invalid_grant: client_id mismatch.");
  }
  if (row.refresh_expires_at && new Date(row.refresh_expires_at).getTime() < Date.now()) {
    throw new Error("invalid_grant: Refresh token expired.");
  }

  const nextAccess = `icn_aihead_oa_${crypto.randomBytes(32).toString("base64url")}`;
  const expiresInSeconds = 3600;
  const expiresAt = new Date(Date.now() + expiresInSeconds * 1000).toISOString();
  const grantedScopes = normalizeScopes(row.scopes);

  await pool.query(
    `UPDATE ai_head_oauth_tokens
     SET access_token_prefix = $1, access_token_hash = $2, expires_at = $3, scopes = $4, last_used_at = now()
     WHERE id = $5`,
    [nextAccess.slice(0, 20), hashAiHeadToken(nextAccess), expiresAt, grantedScopes, row.id],
  );

  return {
    access_token: nextAccess,
    token_type: "Bearer",
    expires_in: expiresInSeconds,
    refresh_token: params.refreshToken,
    scope: grantedScopes.join(" "),
  };
}

export async function revokeOAuthToken(plaintext: string): Promise<void> {
  await ensureAiHeadOAuthSchema();
  const h = hashAiHeadToken(plaintext);
  await pool.query(
    `UPDATE ai_head_oauth_tokens
     SET status = 'revoked', revoked_at = now()
     WHERE access_token_hash = $1 OR refresh_token_hash = $1`,
    [h],
  );
}

export async function revokeAllOAuthTokens(): Promise<void> {
  await ensureAiHeadOAuthSchema();
  await pool.query(
    `UPDATE ai_head_oauth_tokens SET status = 'revoked', revoked_at = now() WHERE status = 'active'`,
  );
}

export async function verifyOAuthAccessToken(plaintext: string): Promise<{
  id: number;
  name: string;
  serviceAccount: string;
  scopes: AiHeadScope[];
} | null> {
  await ensureAiHeadOAuthSchema();
  const h = hashAiHeadToken(plaintext);
  const { rows } = await pool.query<{
    id: number;
    client_name: string;
    scopes: string[];
    status: string;
    expires_at: string;
  }>(
    `SELECT id, client_name, scopes, status, expires_at
     FROM ai_head_oauth_tokens
     WHERE access_token_hash = $1
     LIMIT 1`,
    [h],
  );
  const row = rows[0];
  if (!row || row.status !== "active") return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;

  void pool.query(`UPDATE ai_head_oauth_tokens SET last_used_at = now() WHERE id = $1`, [row.id]).catch(() => {});

  return {
    id: row.id,
    name: `OAuth:${row.client_name}`,
    serviceAccount: "ai-head-oauth",
    scopes: normalizeScopes(row.scopes),
  };
}
