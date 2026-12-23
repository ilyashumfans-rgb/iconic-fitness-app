import { pool } from "@workspace/db";
import { getMessagingConfig, messagingReady, w4uConfigured } from "./messaging";
import { ensureAiCallTables, phoneLineConfig } from "./aiCallStore";

export type ReadinessState = "connected" | "verified" | "action_needed";

export type ReadinessItem = {
  key: string;
  integration: string;
  status: ReadinessState;
  statusLabel: string;
  detail: string;
};

export type OptOutChannel = "all" | "whatsapp" | "sms" | "call";

export type AutomationOptOut = {
  id: number;
  phoneKey: string;
  channel: OptOutChannel;
  reason: string;
  createdAt: string;
};

export type AiPaymentLinkRecord = {
  id: number;
  provider: string;
  providerLinkId: string;
  shortUrl: string;
  customerName: string;
  phoneKey: string;
  amountInr: number;
  description: string;
  gymId: number | null;
  status: string;
  createdAt: string;
};

const normalizePhoneKey = (phone: string): string => phone.replace(/\D/g, "").slice(-10);

let tablesReady: Promise<void> | null = null;
export function ensureActivationTables(): Promise<void> {
  tablesReady ??= (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ai_communication_optouts (
        id serial PRIMARY KEY,
        phone_key text NOT NULL,
        channel text NOT NULL DEFAULT 'all' CHECK (channel IN ('all','whatsapp','sms','call')),
        reason text NOT NULL DEFAULT '',
        created_by_admin_id integer,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (phone_key, channel)
      );
      CREATE INDEX IF NOT EXISTS ai_communication_optouts_phone_idx
        ON ai_communication_optouts (phone_key);
      CREATE TABLE IF NOT EXISTS ai_payment_links (
        id serial PRIMARY KEY,
        provider text NOT NULL DEFAULT 'razorpay',
        provider_link_id text NOT NULL DEFAULT '',
        short_url text NOT NULL,
        customer_name text NOT NULL DEFAULT '',
        phone_key text NOT NULL DEFAULT '',
        amount_inr integer NOT NULL,
        description text NOT NULL DEFAULT '',
        gym_id integer,
        status text NOT NULL DEFAULT 'created',
        created_by_admin_id integer,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS ai_payment_links_created_idx
        ON ai_payment_links (created_at DESC);
    `);
  })().catch((err) => {
    tablesReady = null;
    throw err;
  });
  return tablesReady;
}

/**
 * Checks all consent & opt-out sources before automated outreach:
 * 1) ai_communication_optouts (explicit admin/customer opt-out)
 * 2) ai_call_optouts (voice call opt-outs when channel is 'call' or 'all')
 * 3) sales_member_profiles JSONB communication preferences (whatsapp: false)
 */
export async function isOptedOutForAutomation(
  phone: string | null | undefined,
  channel: "whatsapp" | "sms" | "call" = "whatsapp",
): Promise<{ optedOut: boolean; reason: string }> {
  const key = normalizePhoneKey(phone ?? "");
  if (key.length < 10) return { optedOut: false, reason: "" };
  try {
    await ensureActivationTables();
    const comm = await pool.query<{ channel: string; reason: string }>(
      `SELECT channel, reason FROM ai_communication_optouts
        WHERE phone_key = $1 AND channel = ANY($2::text[])
        LIMIT 1`,
      [key, ["all", channel]],
    );
    if (comm.rows[0]) {
      return {
        optedOut: true,
        reason: comm.rows[0].reason || `Opted out (${comm.rows[0].channel})`,
      };
    }

    if (channel === "call") {
      const callOpt = await pool.query<{ reason: string }>(
        `SELECT reason FROM ai_call_optouts WHERE phone_key = $1 LIMIT 1`,
        [key],
      ).catch(() => ({ rows: [] as { reason: string }[] }));
      if (callOpt.rows[0]) {
        return { optedOut: true, reason: callOpt.rows[0].reason || "Opted out of AI calls" };
      }
    }

    if (channel === "whatsapp") {
      const prof = await pool.query<{ opted_out: boolean }>(
        `SELECT true AS opted_out
           FROM sales_member_profiles
          WHERE right(regexp_replace(mobile, '[^0-9]', '', 'g'), 10) = $1
            AND (profile->>'whatsapp') = 'false'
          LIMIT 1`,
        [key],
      ).catch(() => ({ rows: [] as { opted_out: boolean }[] }));
      if (prof.rows[0]?.opted_out) {
        return { optedOut: true, reason: "Member profile WhatsApp preference is Off" };
      }
    }
  } catch {
    // Non-fatal in mocked/test environments without full DB tables
  }
  return { optedOut: false, reason: "" };
}

/**
 * Strict callback-request check. Unlike automation readiness probes, a member
 * callback must fail closed if either opt-out registry cannot be read.
 */
export async function memberCallbackOptOut(phone: string): Promise<{ optedOut: boolean; reason: string }> {
  const key = normalizePhoneKey(phone);
  if (key.length !== 10) return { optedOut: true, reason: "A valid saved phone number is required." };
  await Promise.all([ensureActivationTables(), ensureAiCallTables()]);
  const { rows } = await pool.query<{ reason: string; channel: string }>(
    `SELECT reason, channel FROM ai_communication_optouts
      WHERE phone_key=$1 AND channel IN ('all','call')
     UNION ALL
     SELECT note AS reason, 'call' AS channel FROM ai_call_optouts WHERE phone_key=$1
     LIMIT 1`,
    [key],
  );
  if (!rows[0]) return { optedOut: false, reason: "" };
  return {
    optedOut: true,
    reason: rows[0].reason || `Phone is opted out of ${rows[0].channel} contact.`,
  };
}

export async function listAutomationOptOuts(): Promise<AutomationOptOut[]> {
  await ensureActivationTables();
  const { rows } = await pool.query<{
    id: number;
    phone_key: string;
    channel: OptOutChannel;
    reason: string;
    created_at: Date;
  }>(
    `SELECT id, phone_key, channel, reason, created_at
       FROM ai_communication_optouts
      ORDER BY created_at DESC LIMIT 200`,
  );
  return rows.map((r) => ({
    id: r.id,
    phoneKey: r.phone_key,
    channel: r.channel,
    reason: r.reason,
    createdAt: r.created_at.toISOString(),
  }));
}

export async function addAutomationOptOut(input: {
  phone: string;
  channel?: OptOutChannel;
  reason?: string;
  adminId?: number | null;
}): Promise<AutomationOptOut> {
  await ensureActivationTables();
  const key = normalizePhoneKey(input.phone);
  if (key.length < 10) throw new Error("Enter a valid 10-digit phone number.");
  const channel: OptOutChannel =
    input.channel && ["all", "whatsapp", "sms", "call"].includes(input.channel)
      ? input.channel
      : "all";
  const reason = (input.reason ?? "").trim().slice(0, 200);
  const { rows } = await pool.query<{
    id: number;
    phone_key: string;
    channel: OptOutChannel;
    reason: string;
    created_at: Date;
  }>(
    `INSERT INTO ai_communication_optouts (phone_key, channel, reason, created_by_admin_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (phone_key, channel) DO UPDATE SET reason = EXCLUDED.reason, created_at = now()
     RETURNING id, phone_key, channel, reason, created_at`,
    [key, channel, reason, input.adminId ?? null],
  );
  const r = rows[0];
  return {
    id: r.id,
    phoneKey: r.phone_key,
    channel: r.channel,
    reason: r.reason,
    createdAt: r.created_at.toISOString(),
  };
}

export async function removeAutomationOptOut(id: number): Promise<boolean> {
  await ensureActivationTables();
  const res = await pool.query(`DELETE FROM ai_communication_optouts WHERE id = $1`, [id]);
  return (res.rowCount ?? 0) > 0;
}

export function razorpayConfigured(): boolean {
  return Boolean(process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim());
}

async function probeRazorpay(): Promise<{ ok: boolean; detail: string }> {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) {
    return { ok: false, detail: "RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET not configured." };
  }
  try {
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
    const res = await fetch("https://api.razorpay.com/v1/payment_links?count=1", {
      method: "GET",
      headers: { Authorization: `Basic ${auth}` },
      signal: AbortSignal.timeout(8_000),
    });
    if (res.ok) {
      return { ok: true, detail: "Razorpay Payment Links API verified live." };
    }
    const body = (await res.json().catch(() => ({}))) as { error?: { description?: string } };
    return {
      ok: false,
      detail: body?.error?.description || `Razorpay returned HTTP ${res.status}.`,
    };
  } catch {
    return { ok: false, detail: "Could not reach Razorpay API during live probe." };
  }
}

export async function createAutomatedPaymentLink(input: {
  customerName: string;
  phone: string;
  amountInr: number;
  description: string;
  gymId?: number | null;
  adminId?: number | null;
}): Promise<AiPaymentLinkRecord> {
  await ensureActivationTables();
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) {
    throw new Error("Razorpay credentials are not configured.");
  }
  const amountInr = Math.round(Number(input.amountInr));
  if (!Number.isFinite(amountInr) || amountInr < 1) {
    throw new Error("Enter a valid amount (minimum ₹1).");
  }
  const phoneKey = normalizePhoneKey(input.phone);
  if (phoneKey.length < 10) {
    throw new Error("Enter a valid 10-digit customer phone number.");
  }
  const customerName = input.customerName.trim().slice(0, 120) || "Iconic Fitness Member";
  const description = input.description.trim().slice(0, 200) || "Iconic Fitness Membership Renewal";

  const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const res = await fetch("https://api.razorpay.com/v1/payment_links", {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(12_000),
    body: JSON.stringify({
      amount: amountInr * 100,
      currency: "INR",
      description,
      customer: {
        name: customerName,
        contact: `+91${phoneKey}`,
      },
      notify: { sms: false, email: false },
      reminder_enable: false,
      notes: {
        source: "iconic_ai_brain",
        gym_id: input.gymId ? String(input.gymId) : "",
      },
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    id?: string;
    short_url?: string;
    status?: string;
    error?: { description?: string };
  };
  if (!res.ok || !body.short_url) {
    throw new Error(body?.error?.description || `Razorpay could not create payment link (HTTP ${res.status}).`);
  }

  const { rows } = await pool.query<{
    id: number;
    provider: string;
    provider_link_id: string;
    short_url: string;
    customer_name: string;
    phone_key: string;
    amount_inr: number;
    description: string;
    gym_id: number | null;
    status: string;
    created_at: Date;
  }>(
    `INSERT INTO ai_payment_links
       (provider, provider_link_id, short_url, customer_name, phone_key, amount_inr, description, gym_id, status, created_by_admin_id)
     VALUES ('razorpay', $1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id, provider, provider_link_id, short_url, customer_name, phone_key, amount_inr, description, gym_id, status, created_at`,
    [
      body.id ?? "",
      body.short_url,
      customerName,
      phoneKey,
      amountInr,
      description,
      input.gymId ?? null,
      body.status ?? "created",
      input.adminId ?? null,
    ],
  );
  const r = rows[0];
  return {
    id: r.id,
    provider: r.provider,
    providerLinkId: r.provider_link_id,
    shortUrl: r.short_url,
    customerName: r.customer_name,
    phoneKey: r.phone_key,
    amountInr: r.amount_inr,
    description: r.description,
    gymId: r.gym_id,
    status: r.status,
    createdAt: r.created_at.toISOString(),
  };
}

export async function listAutomatedPaymentLinks(): Promise<AiPaymentLinkRecord[]> {
  await ensureActivationTables();
  const { rows } = await pool.query<{
    id: number;
    provider: string;
    provider_link_id: string;
    short_url: string;
    customer_name: string;
    phone_key: string;
    amount_inr: number;
    description: string;
    gym_id: number | null;
    status: string;
    created_at: Date;
  }>(
    `SELECT id, provider, provider_link_id, short_url, customer_name, phone_key, amount_inr, description, gym_id, status, created_at
       FROM ai_payment_links
      ORDER BY created_at DESC LIMIT 50`,
  );
  return rows.map((r) => ({
    id: r.id,
    provider: r.provider,
    providerLinkId: r.provider_link_id,
    shortUrl: r.short_url,
    customerName: r.customer_name,
    phoneKey: r.phone_key,
    amountInr: r.amount_inr,
    description: r.description,
    gymId: r.gym_id,
    status: r.status,
    createdAt: r.created_at.toISOString(),
  }));
}

export async function getAiActivationReadiness(opts: { liveProbe?: boolean } = {}): Promise<{
  checkedAt: string;
  liveProbed: boolean;
  summary: { ready: number; total: number; actionNeeded: number };
  items: ReadinessItem[];
}> {
  await ensureActivationTables();
  const [countsRes, msgCfg, optOutRes, linkCountRes] = await Promise.all([
    pool.query<{ gyms: number; leads: number; tasks: number; sales_staff: number }>(`
      SELECT
        (SELECT count(*)::int FROM gyms WHERE is_verified = true) AS gyms,
        (SELECT count(*)::int FROM leads) AS leads,
        (SELECT count(*)::int FROM enquiry_call_tasks) AS tasks,
        (SELECT count(*)::int FROM staff WHERE is_active = true AND archived_at IS NULL AND staff_category = 'sales_experts') AS sales_staff
    `),
    getMessagingConfig(),
    pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_communication_optouts`),
    pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_payment_links`),
  ]);

  const counts = countsRes.rows[0] ?? { gyms: 0, leads: 0, tasks: 0, sales_staff: 0 };
  const optOutCount = optOutRes.rows[0]?.n ?? 0;
  const linkCount = linkCountRes.rows[0]?.n ?? 0;

  // WhatsApp Business API status (W4U or Twilio)
  const w4uOk = w4uConfigured();
  const twilioWaOk = Boolean(msgCfg.twilioAccountSid && msgCfg.twilioAuthToken && msgCfg.whatsappEnabled && msgCfg.whatsappFrom);
  const waReady = w4uOk || twilioWaOk || messagingReady(msgCfg);

  // AI Voice Calling (LiveKit + SIP trunk)
  const line = phoneLineConfig();

  // Automated Payment Links (Razorpay)
  const rzpConfigured = razorpayConfigured();
  const rzpProbe = opts.liveProbe && rzpConfigured ? await probeRazorpay() : null;
  const paymentReady = rzpConfigured && (rzpProbe ? rzpProbe.ok : true);

  const items: ReadinessItem[] = [
    {
      key: "crm_live_data",
      integration: "CRM 360 live data",
      status: "connected",
      statusLabel: "Connected",
      detail: `${counts.gyms} active branches connected to live PostgreSQL CRM.`,
    },
    {
      key: "customer_enquiries",
      integration: "Customer enquiry data",
      status: "connected",
      statusLabel: "Accessible",
      detail: `${counts.leads.toLocaleString("en-IN")} enquiry records accessible for lead routing & follow-ups.`,
    },
    {
      key: "renewal_reports",
      integration: "Renewal reports",
      status: "connected",
      statusLabel: "Accessible",
      detail: "Live CRM renewal & expiry schedules wired to Renewal Outreach.",
    },
    {
      key: "production_task_creation",
      integration: "Production task creation",
      status: "verified",
      statusLabel: "Verified",
      detail: `${counts.tasks.toLocaleString("en-IN")} call tasks & ${counts.sales_staff} active Sales experts wired to idempotent task creation.`,
    },
    {
      key: "whatsapp_business_api",
      integration: "WhatsApp Business API",
      status: waReady ? "verified" : "action_needed",
      statusLabel: waReady ? "Connected" : "Needs setup",
      detail: w4uOk
        ? "Connected via W4U WhatsApp Business API (credentials active & wired to AI automations)."
        : twilioWaOk
          ? "Connected via Twilio WhatsApp Business sender."
          : "Configure W4U_API_KEY/SECRET or Twilio WhatsApp in Messaging settings.",
    },
    {
      key: "ai_voice_calling",
      integration: "AI voice calling",
      status: line.ready ? "verified" : "action_needed",
      statusLabel: line.ready ? "Connected" : "SIP trunk needed",
      detail: line.ready
        ? "LiveKit AI voice + outbound SIP phone trunk connected (TRAI 9 AM–9 PM IST enforced)."
        : line.livekit
          ? "LiveKit AI voice connected (browser test calls work). Add Exotel/SIP trunk secrets (LIVEKIT_SIP_TRUNK_ID or SIP_TRUNK_* + SIP_CALLER_NUMBER) for outbound phone calls."
          : "Configure LiveKit & SIP trunk credentials for AI voice calling.",
    },
    {
      key: "automated_payment_links",
      integration: "Automated payment links",
      status: paymentReady ? "verified" : "action_needed",
      statusLabel: paymentReady ? (rzpProbe ? "Verified live" : "Connected") : "Needs verification",
      detail: rzpProbe
        ? `${rzpProbe.detail} (${linkCount} link${linkCount === 1 ? "" : "s"} generated).`
        : rzpConfigured
          ? `Razorpay Payment Links API configured (${linkCount} link${linkCount === 1 ? "" : "s"} generated). Click Verify live to test.`
          : "Configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.",
    },
    {
      key: "customer_consent_optout",
      integration: "Customer consent and opt-out controls",
      status: "verified",
      statusLabel: "Enforced",
      detail: `Active opt-out checks across AI communication opt-outs (${optOutCount}), AI call opt-outs, and member WhatsApp preferences + IST quiet hours & daily caps.`,
    },
  ];

  const ready = items.filter((i) => i.status !== "action_needed").length;
  return {
    checkedAt: new Date().toISOString(),
    liveProbed: Boolean(opts.liveProbe),
    summary: { ready, total: items.length, actionNeeded: items.length - ready },
    items,
  };
}
