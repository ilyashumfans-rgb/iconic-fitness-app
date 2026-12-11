/**
 * Pure rules for Iconic AI Calling. Deterministic and database-free so the
 * calling window, retry policy, consent checks and CRM write-back mapping are
 * unit tested. All times are IST.
 */

export type AiCallSettings = {
  /** Automatically call new enquiries (manual "Call now" works while off). */
  enabled: boolean;
  /** IST calling window, whole hours [start, end). */
  callingHours: { start: number; end: number };
  /** Skip Sundays for automatic calls and retries. */
  skipSundays: boolean;
  /** Wait this long after an enquiry arrives before the first automatic call. */
  newEnquiryDelayMinutes: number;
  /** Only enquiries newer than this are called automatically. */
  maxLeadAgeHours: number;
  /** Total attempts per enquiry including the first. */
  maxAttempts: number;
  retryGapMinutes: number;
  maxConcurrentCalls: number;
  /** Keep full transcripts on the call record. Off by default: only a summary is stored. */
  saveTranscripts: boolean;
  voice: AiCallVoice;
};

export const AI_CALL_VOICES = ["shimmer", "nova", "alloy", "echo", "onyx", "fable"] as const;
export type AiCallVoice = (typeof AI_CALL_VOICES)[number];

export const DEFAULT_AI_CALL_SETTINGS: AiCallSettings = {
  enabled: false,
  callingHours: { start: 10, end: 19 },
  skipSundays: true,
  newEnquiryDelayMinutes: 5,
  maxLeadAgeHours: 48,
  maxAttempts: 3,
  retryGapMinutes: 120,
  maxConcurrentCalls: 2,
  saveTranscripts: false,
  voice: "shimmer",
};

const clampInt = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;

export function sanitizeCallSettings(input: unknown, base: AiCallSettings = DEFAULT_AI_CALL_SETTINGS): AiCallSettings {
  const src = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const hours = src.callingHours && typeof src.callingHours === "object" ? (src.callingHours as Record<string, unknown>) : {};
  // TRAI allows commercial calls 9:00-21:00; never widen beyond that.
  let start = clampInt(hours.start, 9, 20, base.callingHours.start);
  let end = clampInt(hours.end, 10, 21, base.callingHours.end);
  if (end <= start) { start = base.callingHours.start; end = base.callingHours.end; }
  return {
    enabled: typeof src.enabled === "boolean" ? src.enabled : base.enabled,
    callingHours: { start, end },
    skipSundays: typeof src.skipSundays === "boolean" ? src.skipSundays : base.skipSundays,
    newEnquiryDelayMinutes: clampInt(src.newEnquiryDelayMinutes, 0, 24 * 60, base.newEnquiryDelayMinutes),
    maxLeadAgeHours: clampInt(src.maxLeadAgeHours, 1, 24 * 14, base.maxLeadAgeHours),
    maxAttempts: clampInt(src.maxAttempts, 1, 5, base.maxAttempts),
    retryGapMinutes: clampInt(src.retryGapMinutes, 15, 24 * 60, base.retryGapMinutes),
    maxConcurrentCalls: clampInt(src.maxConcurrentCalls, 1, 5, base.maxConcurrentCalls),
    saveTranscripts: typeof src.saveTranscripts === "boolean" ? src.saveTranscripts : base.saveTranscripts,
    voice: (AI_CALL_VOICES as readonly string[]).includes(String(src.voice)) ? (src.voice as AiCallVoice) : base.voice,
  };
}

// ── IST time helpers ────────────────────────────────────────────────────────
const IST_MS = 330 * 60_000;
const istParts = (d: Date) => {
  const shifted = new Date(d.getTime() + IST_MS);
  return { day: shifted.toISOString().slice(0, 10), hour: shifted.getUTCHours(), weekday: shifted.getUTCDay() };
};
const istAt = (day: string, hour: number) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00+05:30`);

export function inCallingWindow(now: Date, s: Pick<AiCallSettings, "callingHours" | "skipSundays">): boolean {
  const p = istParts(now);
  if (s.skipSundays && p.weekday === 0) return false;
  return p.hour >= s.callingHours.start && p.hour < s.callingHours.end;
}

/** The earliest moment at or after `from` that is inside the calling window. */
export function nextCallingSlot(from: Date, s: Pick<AiCallSettings, "callingHours" | "skipSundays">): Date {
  if (inCallingWindow(from, s)) return from;
  let p = istParts(from);
  let candidate = p.hour < s.callingHours.start ? istAt(p.day, s.callingHours.start) : istAt(istParts(new Date(from.getTime() + 86_400_000)).day, s.callingHours.start);
  for (let i = 0; i < 8 && !inCallingWindow(candidate, s); i += 1) {
    p = istParts(new Date(candidate.getTime() + 86_400_000));
    candidate = istAt(p.day, s.callingHours.start);
  }
  return candidate;
}

// ── Phone numbers and consent ───────────────────────────────────────────────
/** Indian mobile in E.164 (+91 and 10 digits starting 6-9), or null. */
export function toIndianMobileE164(phone: string | null | undefined): string | null {
  const digits = String(phone ?? "").replace(/\D/g, "");
  const ten = digits.length === 12 && digits.startsWith("91") ? digits.slice(2)
    : digits.length === 11 && digits.startsWith("0") ? digits.slice(1)
    : digits.length === 10 ? digits : null;
  return ten && /^[6-9]\d{9}$/.test(ten) ? `+91${ten}` : null;
}

export const phoneKey = (phone: string) => phone.replace(/\D/g, "").slice(-10);

export type CallEligibility = { ok: true; e164: string } | { ok: false; reason: string };

/**
 * A person may be called only when they gave us their number in an enquiry,
 * the number is a valid Indian mobile and they have not opted out.
 */
export function callEligibility(lead: { phone: string; status: string }, optedOut: boolean): CallEligibility {
  if (optedOut) return { ok: false, reason: "This number asked not to be called." };
  if (["lost", "spam", "invalid"].includes(lead.status)) return { ok: false, reason: `The enquiry is marked ${lead.status}.` };
  const e164 = toIndianMobileE164(lead.phone);
  if (!e164) return { ok: false, reason: "The enquiry does not have a valid Indian mobile number." };
  return { ok: true, e164 };
}

// ── Outcomes ────────────────────────────────────────────────────────────────
export const CALL_OUTCOMES = [
  "visit_booked", "trial_booked", "callback_requested", "interested", "not_interested", "wrong_number", "opted_out", "no_conversation",
] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

export type CallResult = {
  outcome: CallOutcome;
  summary: string;
  nextStep: string;
  goal: string | null;
  preferredBranch: string | null;
  preferredTime: string | null;
  budget: string | null;
  /** IST date-time "YYYY-MM-DDTHH:MM" for a booked visit, trial or callback. */
  appointmentAt: string | null;
};

const shortText = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const nullableText = (v: unknown, max: number) => shortText(v, max) || null;

/** Sanitises the model's structured call result. Unknown outcomes become no_conversation. */
export function parseCallResult(raw: unknown): CallResult {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const outcome = (CALL_OUTCOMES as readonly string[]).includes(String(src.outcome)) ? (src.outcome as CallOutcome) : "no_conversation";
  const at = typeof src.appointmentAt === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(src.appointmentAt.trim()) ? src.appointmentAt.trim() : null;
  return {
    outcome,
    summary: shortText(src.summary, 600) || "No summary available.",
    nextStep: shortText(src.nextStep, 240),
    goal: nullableText(src.goal, 120),
    preferredBranch: nullableText(src.preferredBranch, 80),
    preferredTime: nullableText(src.preferredTime, 80),
    budget: nullableText(src.budget, 80),
    appointmentAt: at,
  };
}

export type FollowUpTask = { callType: string; scheduledAt: Date; notes: string };

/**
 * Maps a finished call to the Sales follow-up task. People who said no,
 * opted out or were the wrong number get no task.
 */
export function followUpTaskFor(result: CallResult, now: Date, s: Pick<AiCallSettings, "callingHours" | "skipSundays">): FollowUpTask | null {
  const appointment = result.appointmentAt ? new Date(`${result.appointmentAt}:00+05:30`) : null;
  const validAppointment = appointment && !Number.isNaN(appointment.getTime()) && appointment.getTime() > now.getTime() - 3600_000 ? appointment : null;
  const details = [
    `Iconic AI call: ${result.summary}`,
    result.goal ? `Goal: ${result.goal}` : "",
    result.preferredBranch ? `Branch: ${result.preferredBranch}` : "",
    result.preferredTime ? `Preferred time: ${result.preferredTime}` : "",
    result.budget ? `Budget: ${result.budget}` : "",
    result.nextStep ? `Next step: ${result.nextStep}` : "",
  ].filter(Boolean).join("\n");
  switch (result.outcome) {
    case "visit_booked":
      return { callType: "Visit appointment", scheduledAt: validAppointment ?? nextCallingSlot(new Date(now.getTime() + 3600_000), s), notes: details };
    case "trial_booked":
      return { callType: "Trial appointment", scheduledAt: validAppointment ?? nextCallingSlot(new Date(now.getTime() + 3600_000), s), notes: details };
    case "callback_requested":
      return { callType: "Call back (requested on AI call)", scheduledAt: validAppointment ?? nextCallingSlot(new Date(now.getTime() + 2 * 3600_000), s), notes: details };
    case "interested":
    case "no_conversation":
      return { callType: "Follow-up after AI call", scheduledAt: nextCallingSlot(new Date(now.getTime() + 3600_000), s), notes: details };
    default:
      return null;
  }
}

// ── Retries ─────────────────────────────────────────────────────────────────
export const RETRYABLE_STATUSES = ["no_answer", "busy", "failed"] as const;

/** When to try again after an unanswered or failed call, or null when attempts are used up. */
export function nextRetryAt(attempt: number, status: string, now: Date, s: AiCallSettings): Date | null {
  if (!(RETRYABLE_STATUSES as readonly string[]).includes(status)) return null;
  if (attempt >= s.maxAttempts) return null;
  return nextCallingSlot(new Date(now.getTime() + s.retryGapMinutes * 60_000), s);
}

// ── Conversation guards ─────────────────────────────────────────────────────
export const MAX_CALL_SECONDS = 360;
export const MAX_AGENT_TURNS = 16;

/** The agent ends every call with a closing line containing "goodbye". */
export function agentSaidGoodbye(transcript: string): boolean {
  return /\bgood\s?-?bye\b/i.test(transcript);
}

/** Phrases that must stop calls to this number, in English and common Hinglish. */
export function soundsLikeOptOut(text: string): boolean {
  return /\b(do ?n[o']?t|never|stop) (call|calling|ring)\b|\bremove my (number|name)\b|\bdo not disturb\b|\bunsubscribe\b|\bmat call\b|\bcall mat\b/i.test(text);
}

/**
 * Energy-based voice activity detection on 16-bit PCM frames. A turn starts
 * after `startFrames` loud frames and ends after `endSilenceMs` of quiet, or
 * at `maxUtteranceMs`.
 */
export class EnergyVad {
  private speaking = false;
  private loudRun = 0;
  private silenceMs = 0;
  private speechMs = 0;
  private noiseFloor = 300;
  constructor(private opts = { startFrames: 3, endSilenceMs: 800, maxUtteranceMs: 15_000, minSpeechMs: 300 }) {}

  static rms(samples: Int16Array): number {
    if (!samples.length) return 0;
    let sum = 0;
    for (let i = 0; i < samples.length; i += 1) sum += samples[i]! * samples[i]!;
    return Math.sqrt(sum / samples.length);
  }

  /** Feed one frame. Returns "start", "end", "discard" (too short) or null. */
  push(samples: Int16Array, frameMs: number): "start" | "end" | "discard" | null {
    const level = EnergyVad.rms(samples);
    const threshold = Math.max(500, this.noiseFloor * 3);
    const loud = level > threshold;
    if (!this.speaking) {
      // Track background noise so a noisy line does not count as speech.
      if (!loud) this.noiseFloor = this.noiseFloor * 0.95 + level * 0.05;
      this.loudRun = loud ? this.loudRun + 1 : 0;
      if (this.loudRun >= this.opts.startFrames) {
        this.speaking = true;
        this.silenceMs = 0;
        this.speechMs = this.loudRun * frameMs;
        return "start";
      }
      return null;
    }
    this.speechMs += frameMs;
    this.silenceMs = loud ? 0 : this.silenceMs + frameMs;
    if (this.silenceMs >= this.opts.endSilenceMs || this.speechMs >= this.opts.maxUtteranceMs) {
      const voiced = this.speechMs - this.silenceMs;
      this.reset();
      return voiced >= this.opts.minSpeechMs ? "end" : "discard";
    }
    return null;
  }

  reset() {
    this.speaking = false;
    this.loudRun = 0;
    this.silenceMs = 0;
    this.speechMs = 0;
  }

  get isSpeaking() { return this.speaking; }
}

/** 16-bit mono PCM to a WAV file buffer. */
export function pcmToWav(pcm: Int16Array, sampleRate: number): Buffer {
  const data = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
