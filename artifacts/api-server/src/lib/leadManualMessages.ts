import { db, leadMessagesTable } from "@workspace/db";
import { getLeadMessages, ensureMessagingTables } from "./messaging";

// Manual messages are sent by the staff member from their own WhatsApp / SMS /
// email app (the portal opens it with the text prefilled). We record what was
// sent so the enquiry keeps a contact history next to its call log.
export const MANUAL_CHANNELS = new Set(["whatsapp", "sms", "email"]);

export function parseManualMessage(body: unknown):
  | { channel: string; text: string }
  | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const channel = typeof b.channel === "string" ? b.channel : "";
  const text = typeof b.body === "string" ? b.body.trim() : "";
  if (!MANUAL_CHANNELS.has(channel)) return { error: "Choose WhatsApp, SMS or Email." };
  if (!text) return { error: "Type a message before sending." };
  if (text.length > 2000) return { error: "Keep the message under 2000 characters." };
  return { channel, text };
}

export async function logManualLeadMessage(opts: {
  leadId: number;
  to: string;
  channel: string;
  text: string;
  sentBy: string;
}) {
  await ensureMessagingTables();
  await db.insert(leadMessagesTable).values({
    leadId: opts.leadId,
    toNumber: opts.to,
    body: opts.text,
    channel: opts.channel,
    messageType: "manual",
    status: "sent",
    errorMessage: opts.sentBy ? `Sent by ${opts.sentBy}` : null,
  });
  return listLeadMessages(opts.leadId);
}

export async function listLeadMessages(leadId: number) {
  const rows = await getLeadMessages(leadId);
  return rows.map((row) => ({
    id: row.id,
    channel: row.channel,
    messageType: row.messageType,
    status: row.status,
    body: row.body,
    to: row.toNumber,
    note: row.errorMessage ?? "",
    createdAt: row.createdAt.toISOString(),
  }));
}
