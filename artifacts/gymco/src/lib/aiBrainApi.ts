import { request } from "@/lib/adminApi";

export type AiBrainModuleKey =
  | "lead_generation"
  | "lead_distribution"
  | "ai_calling"
  | "whatsapp_automation"
  | "sales_intelligence"
  | "membership_management"
  | "customer_support"
  | "retention_agent"
  | "employee_performance"
  | "md_dashboard";

export type AiBrainRange = "today" | "week" | "month" | "all_time";
export type ModuleStatus = "live" | "partial" | "next_phase";
export type ChatMessage = { role: "user" | "assistant"; content: string };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ModuleData = Record<string, any>;

const qs = (params: Record<string, string | number | null | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== null && value !== undefined && value !== "") search.set(key, String(value));
  const s = search.toString();
  return s ? `?${s}` : "";
};

export type AutomationKey = "lead_distribution" | "whatsapp_followups" | "retention" | "renewal";
export type AutomationSettings = {
  switches: Record<AutomationKey, boolean>;
  quietHours: { start: number; end: number };
  dailyCapPerMember: number;
  newEnquiryDelayHours: number;
  missedCallGraceHours: number;
  retentionDays: number;
  renewalDays: number;
  maxActionsPerRun: number;
  templates: { newEnquiry: string; missedCall: string; renewal: string; inactive: string };
  updatedAt?: string | null;
};
export type AutomationRun = {
  automation: AutomationKey;
  dryRun: boolean;
  branch: string;
  enabled: boolean;
  quietHours: boolean;
  messagingConfigured: boolean;
  counts: { planned: number; done: number; sent: number; failed: number; skipped: number; deferred: number; capped: number };
  actions: { action: string; branch: string; target: string; description: string; status: string }[];
};
export type AutomationAction = {
  id: number;
  automation: AutomationKey;
  action: string;
  trigger: string;
  by: string;
  branch: string;
  target: string;
  result: string;
  detail: string;
  createdAt: string;
};

export type AiCallVoice = "shimmer" | "nova" | "alloy" | "echo" | "onyx" | "fable";
export type AiCallSettings = {
  enabled: boolean;
  callingHours: { start: number; end: number };
  skipSundays: boolean;
  newEnquiryDelayMinutes: number;
  maxLeadAgeHours: number;
  maxAttempts: number;
  retryGapMinutes: number;
  maxConcurrentCalls: number;
  saveTranscripts: boolean;
  voice: AiCallVoice;
  updatedAt?: string | null;
};
export type AiCallingStatus = {
  settings: AiCallSettings;
  phoneLine: { connected: boolean; liveAudio: boolean; method: "trunk" | "provider" | null };
  aiAvailable: boolean;
  callingWindowOpen: boolean;
  nextWindowAt: string;
};
export type CallLead = {
  id: number; name: string; phone: string; status: string; kind: string; branch: string; createdAt: string; optedOut: boolean;
  lastCall: { status: string; outcome: string | null; at: string } | null;
};
export type CallQualification = { goal: string | null; preferredBranch: string | null; preferredTime: string | null; budget: string | null; appointmentAt: string | null };
export type AiCallRecord = {
  id: number; leadId: number | null; leadName: string; branch: string; mode: "phone" | "browser_test"; trigger?: string; attempt?: number;
  status: string; outcome: string | null; summary: string | null; nextStep: string | null; qualification: CallQualification | null;
  transcript: string | null; followUpTaskId: number | null; error: string | null; durationSec: number | null;
  scheduledFor?: string | null; startedAt?: string | null; endedAt?: string | null; createdAt?: string;
};
export type LiveCall = {
  callId: number; mode: string; state: "connecting" | "ringing" | "listening" | "thinking" | "speaking" | "ending" | "ended";
  lines: { who: "agent" | "caller"; text: string; at: number }[]; startedAt: number; error: string | null;
  result: (CallQualification & { outcome: string; summary: string; nextStep: string; followUp: { callType: string; scheduledAt: string } | null }) | null;
};
export type SupportStats = {
  chats: number; questions: number; escalated: number; testChats: number; resolvedRate: number | null;
  recentEscalations: { ticketId: number; subject: string; status: string; at: string; questions: number }[];
};
export type SupportReply = { reply: string; sessionId: string; ticketId: number | null; toolsUsed: string[] };

export const aiBrainApi = {
  branches: () => request<{ branches: { gymId: number; name: string; city: string }[]; aiAvailable: boolean }>("/admin/ai-brain/branches"),
  module: (module: AiBrainModuleKey, params: { range: AiBrainRange; gymId: number | null }) =>
    request<{ module: AiBrainModuleKey; status: ModuleStatus; data: ModuleData | null; generatedAt: string }>(
      `/admin/ai-brain/modules/${module}${qs(params)}`,
    ),
  insights: (module: AiBrainModuleKey, params: { range: AiBrainRange; gymId: number | null }) =>
    request<{ insight: string | null }>(`/admin/ai-brain/modules/${module}/insights`, {
      method: "POST",
      body: JSON.stringify(params),
    }),
  automations: () => request<{ settings: AutomationSettings; messagingConfigured: boolean }>("/admin/ai-brain/automations"),
  saveAutomationSettings: (patch: Partial<AutomationSettings>) =>
    request<{ settings: AutomationSettings }>("/admin/ai-brain/automations/settings", { method: "PUT", body: JSON.stringify(patch) }),
  runAutomation: (automation: AutomationKey, params: { gymId: number | null; dryRun: boolean }) =>
    request<AutomationRun>(`/admin/ai-brain/automations/${automation}/run`, { method: "POST", body: JSON.stringify(params) }),
  automationLog: (params: { automation?: AutomationKey | null; gymId?: number | null; limit?: number }) =>
    request<{ actions: AutomationAction[] }>(`/admin/ai-brain/automations/log${qs(params)}`),
  calling: () => request<AiCallingStatus>("/admin/ai-brain/calling"),
  saveCallSettings: (patch: Partial<AiCallSettings>) =>
    request<{ settings: AiCallSettings }>("/admin/ai-brain/calling/settings", { method: "PUT", body: JSON.stringify(patch) }),
  callLeads: (params: { q?: string; gymId?: number | null }) => request<{ leads: CallLead[] }>(`/admin/ai-brain/calling/leads${qs(params)}`),
  callLead: (leadId: number) =>
    request<{ callId: number; status: string; scheduledFor: string | null }>("/admin/ai-brain/calling/calls", { method: "POST", body: JSON.stringify({ leadId }) }),
  startTestCall: (leadId: number | null) =>
    request<{ callId: number; url: string; token: string }>("/admin/ai-brain/calling/test", { method: "POST", body: JSON.stringify({ leadId }) }),
  calls: (params: { gymId?: number | null; limit?: number }) => request<{ calls: AiCallRecord[] }>(`/admin/ai-brain/calling/calls${qs(params)}`),
  liveCall: (id: number) => request<{ live: LiveCall | null; call: AiCallRecord }>(`/admin/ai-brain/calling/calls/${id}/live`),
  hangUp: (id: number) => request<{ ok: boolean }>(`/admin/ai-brain/calling/calls/${id}/hangup`, { method: "POST", body: "{}" }),
  optOuts: () => request<{ optOuts: { phone: string; phoneKey: string; source: string; note: string; createdAt: string }[] }>("/admin/ai-brain/calling/optouts"),
  addOptOut: (phone: string, note: string) =>
    request<{ ok: boolean }>("/admin/ai-brain/calling/optouts", { method: "POST", body: JSON.stringify({ phone, note }) }),
  removeOptOut: (phoneKey: string) => request<{ ok: boolean }>(`/admin/ai-brain/calling/optouts/${phoneKey}`, { method: "DELETE" }),
  supportTestChat: (messages: ChatMessage[], sessionId: string | null) =>
    request<SupportReply>("/admin/ai-brain/support/test-chat", { method: "POST", body: JSON.stringify({ messages, sessionId }) }),
  ask: (messages: ChatMessage[]) =>
    request<{ reply: string; toolsUsed: string[] }>("/admin/ai-brain/ask", {
      method: "POST",
      body: JSON.stringify({ messages }),
    }),
};
