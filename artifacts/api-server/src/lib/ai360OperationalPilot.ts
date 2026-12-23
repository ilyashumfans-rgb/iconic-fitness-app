export const AI360_OPERATIONAL_BRANCHES = [
  { gymId: 15, name: "Brookefield AECS", expectedName: /brookefield.*aecs/i },
  { gymId: 20, name: "Indiranagar 80 Feet Road", expectedName: /indiranagar.*80\s*feet/i },
] as const;

export const AI360_OPERATIONAL_AGENTS = [
  { id: "ai_head", name: "AI Head" },
  { id: "sales", name: "Sales" },
  { id: "renewal", name: "Renewal" },
  { id: "dues", name: "Dues" },
  { id: "telecaller", name: "Telecaller" },
] as const;

export const AI360_OPERATIONAL_MAX_PER_RUN = 25;
export const AI360_OPERATIONAL_DAILY_CONTACT_CAP = 1;

export type Ai360OperationalPurpose = "sales_enquiry" | "renewal" | "dues";
export type Ai360OperationalAction = "assign" | "message" | "call_task";

export function isAi360OperationalBranch(gymId: number | null | undefined): boolean {
  return gymId != null && AI360_OPERATIONAL_BRANCHES.some((branch) => branch.gymId === gymId);
}

export function ai360OperationalActionBlock(
  gymId: number | null | undefined,
  action: Ai360OperationalAction,
): string | null {
  if (!isAi360OperationalBranch(gymId)) return null;
  if (action === "assign") return "blocked: pilot does not assign or reassign staff";
  if (action === "message") return "blocked: purpose consent and approved W4U template are not verified";
  return null;
}

export function ai360OperationalDailyContactCap(gymId: number | null | undefined, configuredCap: number): number {
  return isAi360OperationalBranch(gymId) ? AI360_OPERATIONAL_DAILY_CONTACT_CAP : configuredCap;
}

export type Ai360OperationalContactCheck = {
  gymId: number;
  purpose: Ai360OperationalPurpose;
  status: string;
  createdAt: Date;
  activationAt: Date | null;
  now: Date;
  emergencyStopped: boolean;
  outreachEnabled: boolean;
  positivePurposeConsent: boolean;
  optedOut: boolean;
  templateName: string;
  templateApproved: boolean;
  currentOwnerVerified: boolean;
  conversionOrSettlementVerified: boolean;
  verifiedOverdue: boolean;
};

export function isWithinWhatsappWindow(now: Date): boolean {
  const hour = Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(now));
  return hour >= 9 && hour < 21;
}

export function evaluateAi360OperationalContact(input: Ai360OperationalContactCheck) {
  const reasons: string[] = [];
  if (!AI360_OPERATIONAL_BRANCHES.some((branch) => branch.gymId === input.gymId)) reasons.push("branch_not_allowed");
  if (!input.activationAt || input.createdAt.getTime() <= input.activationAt.getTime()) reasons.push("not_new_since_activation");
  if (input.emergencyStopped || !input.outreachEnabled) reasons.push("pilot_stopped");
  if (!isWithinWhatsappWindow(input.now)) reasons.push("outside_09_to_21_ist");
  if (!input.positivePurposeConsent) reasons.push("purpose_consent_missing");
  if (input.optedOut) reasons.push("opted_out");
  if (!input.templateName.trim() || !input.templateApproved) reasons.push("approved_template_missing");
  if (!input.currentOwnerVerified) reasons.push("current_owner_unverified");
  if (!input.conversionOrSettlementVerified) reasons.push("current_status_unverified");
  if (input.purpose === "dues" && !input.verifiedOverdue) reasons.push("overdue_not_verified");
  if (input.status !== "new" && input.purpose === "sales_enquiry") reasons.push("lead_not_new");
  if (input.status === "converted" || input.status === "renewed" || input.status === "settled") reasons.push("terminal_status");
  return { eligible: reasons.length === 0, reasons };
}

/** Keys deliberately match existing AI Brain message keys where workflows overlap. */
export function ai360OperationalIdempotencyKey(input: {
  purpose: Ai360OperationalPurpose;
  gymId: number;
  sourceId: string;
  phone?: string;
  expiryDate?: string;
  dueDate?: string;
}): string {
  if (input.purpose === "sales_enquiry") {
    return `whatsapp_followups:new_enquiry:lead:${input.sourceId}`;
  }
  const phone = (input.phone ?? "").replace(/\D/g, "").slice(-10);
  if (input.purpose === "renewal") {
    return `renewal:message:${input.gymId}:${phone}:${input.expiryDate ?? ""}`;
  }
  return `ai360_pilot:dues:${input.gymId}:${input.sourceId}:${input.dueDate ?? ""}`;
}

export async function sendW4uApprovedTemplate(
  input: {
    phone: string;
    templateName: string;
    language: string;
    parameters: string[];
    eligibility: Ai360OperationalContactCheck;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<{ provider: "w4u"; messageId: string }> {
  const digits = input.phone.replace(/\D/g, "");
  const local = digits.startsWith("91") && digits.length === 12 ? digits.slice(2) : digits;
  const eligibility = evaluateAi360OperationalContact(input.eligibility);
  if (!eligibility.eligible) throw new Error(`Contact blocked: ${eligibility.reasons.join(", ")}`);
  if (input.eligibility.templateName !== input.templateName || !input.templateName.trim()) {
    throw new Error("A verified approved W4U template is required.");
  }
  if (!/^[6-9]\d{9}$/.test(local)) throw new Error("A valid Indian WhatsApp number is required.");
  const apiKey = process.env.W4U_API_KEY?.trim();
  const apiSecret = process.env.W4U_API_SECRET?.trim();
  if (!apiKey || !apiSecret) throw new Error("W4U credentials are not configured.");

  const response = await fetchImpl("https://iconicfitnesshsr.w4u.in/api/wapi/v1?resource=send/template", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Api-Key": apiKey,
      "X-Api-Secret": apiSecret,
      "User-Agent": "IconicFitness/1.0",
    },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      to: `91${local}`,
      template_name: input.templateName.trim(),
      language: input.language.trim() || "en_US",
      ...(input.parameters.length ? {
        components: [{
          type: "body",
          parameters: input.parameters.map((text) => ({ type: "text", text })),
        }],
      } : {}),
    }),
  });
  const result = await response.json().catch(() => ({})) as {
    success?: boolean;
    message_id?: string | number;
    wa_message_id?: string;
  };
  const messageId = String(result.wa_message_id ?? result.message_id ?? "");
  if (!response.ok || result.success !== true || !messageId) {
    throw new Error("W4U did not accept the approved-template message.");
  }
  return { provider: "w4u", messageId };
}
