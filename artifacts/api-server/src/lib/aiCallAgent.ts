import {
  AudioFrame,
  AudioSource,
  AudioStream,
  LocalAudioTrack,
  Room,
  RoomEvent,
  TrackKind,
  TrackPublishOptions,
  TrackSource,
  type RemoteParticipant,
  type RemoteTrack,
} from "@livekit/rtc-node";
import { AccessToken, RoomServiceClient, SipClient } from "livekit-server-sdk";
import { openai } from "@workspace/integrations-openai-ai-server";
import { speechToText } from "@workspace/integrations-openai-ai-server/audio";
import { logger } from "./logger";
import { livekitConfig } from "./networkCall";
import { getKnowledge, knowledgeText } from "./aiKnowledge";
import {
  EnergyVad,
  inCallingWindow,
  MAX_AGENT_TURNS,
  MAX_CALL_SECONDS,
  agentSaidGoodbye,
  parseCallResult,
  pcmToWav,
  soundsLikeOptOut,
  toIndianMobileE164,
  type AiCallSettings,
  type CallResult,
} from "./aiCallRules";
import {
  activeCallCount,
  claimCall,
  closeStaleCalls,
  enqueueNewEnquiries,
  failCall,
  finishCall,
  phoneLineConfig,
  getCallSettings,
  loadLead,
  markAnswered,
  resolveTrunkId,
  type CallRow,
  type LeadForCall,
} from "./aiCallStore";

/**
 * Iconic AI voice caller. One server-side agent joins a LiveKit room, the
 * person joins either by phone (SIP dial-out) or from the admin's browser
 * (test call), and the agent talks with gpt-audio turn by turn. The same code
 * runs both, so a passing test call exercises the real phone conversation.
 */

const IN_RATE = 16_000;
const OUT_RATE = 24_000;
const OUT_FRAME = 480; // 20 ms at 24 kHz
const AGENT_ID = "iconic-ai";
export const CALLER_ID = "caller";
const TEXT_MODEL = "gpt-6.1-sol";

type Line = { who: "agent" | "caller"; text: string; at: number };
export type LiveCallState = {
  callId: number; mode: CallRow["mode"]; state: "connecting" | "ringing" | "listening" | "thinking" | "speaking" | "ending" | "ended";
  lines: Line[]; startedAt: number; result: (CallResult & { followUp: { callType: string; scheduledAt: string } | null }) | null; error: string | null;
};

const live = new Map<number, CallSession>();
export const liveCall = (id: number): LiveCallState | null => live.get(id)?.snapshot() ?? finished.get(id) ?? null;
const finished = new Map<number, LiveCallState>();
export const activeSessionCount = () => live.size;

const lkHttpUrl = (url: string) => url.replace(/^wss?:/, (m) => (m === "wss:" ? "https:" : "http:"));

/** Token for the browser test caller to join the call room. */
export async function callerToken(roomName: string): Promise<{ url: string; token: string }> {
  const lk = livekitConfig();
  if (!lk) throw new Error("Live audio is not configured.");
  const at = new AccessToken(lk.apiKey, lk.apiSecret, { identity: CALLER_ID, name: "Test caller", ttl: 15 * 60 });
  at.addGrant({ room: roomName, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: false });
  return { url: lk.url, token: await at.toJwt() };
}

const istNow = () => new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
const istIsoNow = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 16);
const firstName = (name: string) => name.trim().split(/\s+/)[0] || "";

function enquiryLine(lead: LeadForCall | null): string {
  if (!lead) return "This is a practice call. The person may role-play someone who enquired on the Iconic Fitness website; you do not know their name, so ask for it.";
  const about = lead.kind === "membership" ? "a membership" : lead.kind === "trainer" ? "personal training" : lead.kind === "trial" ? "a trial" : "joining the gym";
  return `The person is ${lead.name}${lead.gymName ? `, who enquired about ${about} at the ${lead.gymName} branch` : `, who enquired about ${about}`}.${lead.message ? ` Their enquiry said: "${lead.message.slice(0, 200)}".` : ""}`;
}

export function callerSystemPrompt(lead: LeadForCall | null, knowledge: string, history: Line[]): string {
  const convo = history.length ? history.map((l) => `${l.who === "agent" ? "You" : "Caller"}: ${l.text}`).join("\n") : "(The call has just connected.)";
  return `You are the Iconic Fitness AI calling assistant, speaking on a live phone call in India. ${enquiryLine(lead)}

HOW TO SPEAK
- Warm, polite, upbeat and brief: one or two short sentences per turn, then let them answer. Ask one question at a time.
- Start in English. If they speak Hindi, Hinglish, Kannada, Tamil or Telugu, reply in that language.
- Never read lists aloud. Say prices as words a person would say ("three thousand five hundred forty rupees").

WHAT TO DO, IN ORDER
1. Opening (first turn only): greet them by first name, say you are the AI assistant from Iconic Fitness calling about their enquiry, and ask if it is a good time to talk.
2. Ask their main fitness goal.
3. Confirm the branch that suits them (suggest from the branch list if they name an area).
4. Ask what time of day they would like to visit or work out.
5. Ask their budget or preferred plan length, and mention a matching plan from the list if one fits.
6. Offer a free visit or trial at the branch and agree a specific day and time inside branch hours. If they prefer, schedule a call back from the branch team instead.
7. Confirm what was agreed in one sentence, thank them, and say goodbye.

RULES
- Never take or ask for payments, card numbers, UPI IDs, OTPs or bank details. Payments happen at the branch or on the website.
- Only state branch, timing and price facts from the information below. If unsure, say the branch team will confirm.
- No discounts or offers beyond what is listed.
- If they ask not to be called again: apologise, confirm they will not be called again, and say goodbye.
- If it is a wrong number: apologise for the disturbance and say goodbye.
- If they are busy: ask for a better time for the branch team to call back, then say goodbye.
- If asked, confirm you are an AI assistant. If they want a person, say a team member will call them back.
- Notes in square brackets from the system are instructions, not the caller's words.
- Keep the whole call under four minutes. Every call must end with a closing sentence that contains the word "goodbye".

Now in India: ${istNow()}.

${knowledge}

CONVERSATION SO FAR:
${convo}`;
}

const EXTRACT_PROMPT = `You read the transcript of a sales call made by the Iconic Fitness AI assistant to someone who enquired about the gym. Return JSON only with these keys:
outcome: one of "visit_booked" (agreed a day/time to visit the branch), "trial_booked" (agreed a day/time for a trial session), "callback_requested" (asked the team to call back, or was busy), "interested" (interested but nothing booked), "not_interested", "wrong_number", "opted_out" (asked not to be called again), "no_conversation" (no meaningful exchange);
summary: 1-2 plain sentences for the Sales team;
nextStep: one short instruction for the Sales team, or "";
goal, preferredBranch, preferredTime, budget: short strings or null when not mentioned;
appointmentAt: the agreed visit, trial or callback time as "YYYY-MM-DDTHH:MM" in India time (resolve words like "tomorrow evening 6" against the current time given), or null.`;

export async function extractCallResult(lines: Line[]): Promise<CallResult> {
  const transcript = lines.map((l) => `${l.who === "agent" ? "Assistant" : "Person"}: ${l.text}`).join("\n");
  const res = await openai.chat.completions.create({
    model: TEXT_MODEL,
    max_completion_tokens: 8192,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: EXTRACT_PROMPT },
      { role: "user", content: `Current time in India: ${istIsoNow()}\n\nTranscript:\n${transcript}` },
    ],
  });
  let raw: unknown = {};
  try { raw = JSON.parse(res.choices[0]?.message?.content ?? "{}"); } catch { raw = {}; }
  return parseCallResult(raw);
}

function classifyDialError(err: unknown): { status: "no_answer" | "busy" | "failed"; message: string } {
  const text = String((err as { message?: string })?.message ?? err);
  if (/486|busy/i.test(text)) return { status: "busy", message: "The line was busy." };
  if (/480|408|487|no.?answer|timeout|timed out|unavailable|deadline/i.test(text)) return { status: "no_answer", message: "No answer." };
  return { status: "failed", message: `The call could not be placed: ${text.slice(0, 200)}` };
}

class CallSession {
  private room = new Room();
  private source = new AudioSource(OUT_RATE, 1, 2000);
  private vad = new EnergyVad({ startFrames: 6, endSilenceMs: 750, maxUtteranceMs: 15_000, minSpeechMs: 350 });
  private lines: Line[] = [];
  private state: LiveCallState["state"] = "connecting";
  private turnSeq = 0;
  private abort: AbortController | null = null;
  private agentTurns = 0;
  private lastCallerActivity = Date.now();
  private nudges = 0;
  private wrapping = false;
  private ended = false;
  private endResolve!: () => void;
  private endPromise = new Promise<void>((r) => { this.endResolve = r; });
  private callerJoined!: () => void;
  private callerPromise = new Promise<void>((r) => { this.callerJoined = r; });
  private optOutHeard = false;
  private answeredAt = 0;
  private startedAt = Date.now();
  private leftover = Buffer.alloc(0);
  private reading = false;
  private error: string | null = null;
  private result: LiveCallState["result"] = null;

  constructor(private call: CallRow, private lead: LeadForCall | null, private settings: AiCallSettings, private knowledge: string) {}

  snapshot(): LiveCallState {
    return { callId: this.call.id, mode: this.call.mode, state: this.state, lines: this.lines.slice(-40), startedAt: this.startedAt, result: this.result, error: this.error };
  }

  async run(): Promise<void> {
    const lk = livekitConfig();
    try {
      if (!lk) throw new Error("Live audio is not configured.");
      this.room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, _pub, p: RemoteParticipant) => {
        if (p.identity === CALLER_ID && track.kind === TrackKind.KIND_AUDIO) void this.readCaller(track);
      });
      this.room.on(RoomEvent.ParticipantConnected, (p: RemoteParticipant) => { if (p.identity === CALLER_ID) this.callerJoined(); });
      this.room.on(RoomEvent.ParticipantDisconnected, (p: RemoteParticipant) => { if (p.identity === CALLER_ID) this.end("caller_left"); });
      this.room.on(RoomEvent.Disconnected, () => this.end("room_closed"));

      const at = new AccessToken(lk.apiKey, lk.apiSecret, { identity: AGENT_ID, name: "Iconic AI", ttl: 20 * 60 });
      at.addGrant({ room: this.call.roomName!, roomJoin: true, roomCreate: true, canPublish: true, canSubscribe: true });
      await this.room.connect(lk.url, await at.toJwt(), { autoSubscribe: true, dynacast: false });
      const track = LocalAudioTrack.createAudioTrack("iconic-ai-voice", this.source);
      const opts = new TrackPublishOptions();
      opts.source = TrackSource.SOURCE_MICROPHONE;
      await this.room.localParticipant!.publishTrack(track, opts);

      if (this.call.mode === "phone") {
        this.state = "ringing";
        const e164 = toIndianMobileE164(this.call.phone);
        if (!e164) throw Object.assign(new Error("Invalid mobile number."), { dial: true });
        const trunkId = await resolveTrunkId();
        const sip = new SipClient(lkHttpUrl(lk.url), lk.apiKey, lk.apiSecret);
        try {
          await sip.createSipParticipant(trunkId, e164, this.call.roomName!, {
            participantIdentity: CALLER_ID, participantName: this.call.leadName, waitUntilAnswered: true,
            ringingTimeout: 35, maxCallDuration: MAX_CALL_SECONDS + 60, krispEnabled: true, timeout: 50,
          });
        } catch (err) {
          const c = classifyDialError(err);
          this.error = c.message;
          await failCall(this.call, c.status, c.message);
          return;
        }
      } else {
        const joined = await Promise.race([this.callerPromise.then(() => true), sleep(120_000).then(() => false), this.endPromise.then(() => false)]);
        if (!joined) {
          this.error = "The test caller did not join.";
          await failCall(this.call, "cancelled", this.error);
          return;
        }
      }

      this.answeredAt = Date.now();
      this.lastCallerActivity = Date.now();
      await markAnswered(this.call.id);
      this.state = "listening";
      // Short pause so the person hears the start of the greeting.
      await sleep(600);
      void this.respond({ note: "The call has just connected. Give your opening line now." });
      const timer = setInterval(() => this.tick(), 1000);
      await this.endPromise;
      clearInterval(timer);
      await this.wrapUp();
    } catch (err) {
      logger.error({ err, callId: this.call.id }, "AI call session failed");
      this.error = "The call ran into a problem and was closed.";
      await failCall(this.call, "failed", String((err as Error)?.message ?? err)).catch(() => undefined);
    } finally {
      this.state = "ended";
      this.abort?.abort();
      await this.room.disconnect().catch(() => undefined);
      if (lk && this.call.roomName) {
        await new RoomServiceClient(lkHttpUrl(lk.url), lk.apiKey, lk.apiSecret).deleteRoom(this.call.roomName).catch(() => undefined);
      }
      finished.set(this.call.id, this.snapshot());
      setTimeout(() => finished.delete(this.call.id), 30 * 60_000).unref?.();
      live.delete(this.call.id);
    }
  }

  private end(reason: string) {
    if (this.ended) return;
    this.ended = true;
    logger.info({ callId: this.call.id, reason }, "AI call ending");
    this.state = "ending";
    this.endResolve();
  }

  /** Silence nudges, the wrap-up warning and the hard time limit. */
  private tick() {
    if (this.ended) return;
    const elapsed = (Date.now() - this.answeredAt) / 1000;
    if (elapsed > MAX_CALL_SECONDS + 45) return this.end("time_limit");
    if (!this.wrapping && (elapsed > MAX_CALL_SECONDS - 30 || this.agentTurns >= MAX_AGENT_TURNS)) {
      this.wrapping = true;
      if (this.state === "listening" && !this.vad.isSpeaking) {
        void this.respond({ note: "Time is nearly up. Briefly confirm anything agreed, thank them and say goodbye now." });
      }
      return;
    }
    if (this.state !== "listening" || this.vad.isSpeaking) return;
    const quiet = (Date.now() - this.lastCallerActivity) / 1000;
    if (quiet > 10 && this.nudges === 0) {
      this.nudges = 1;
      this.lastCallerActivity = Date.now();
      void this.respond({ note: "The person has been silent. Briefly check whether they can hear you." });
    } else if (quiet > 10 && this.nudges === 1) {
      this.nudges = 2;
      void this.respond({ note: "The person is still silent. Say the branch team will call back later, then say goodbye." });
    }
  }

  private async readCaller(track: RemoteTrack) {
    if (this.reading) return;
    this.reading = true;
    const stream = new AudioStream(track, IN_RATE, 1);
    const preRoll: Int16Array[] = [];
    let utterance: Int16Array[] | null = null;
    try {
      for await (const frame of stream) {
        if (this.ended) break;
        const samples = new Int16Array(frame.data);
        const ms = (frame.samplesPerChannel / frame.sampleRate) * 1000;
        const event = this.vad.push(samples, ms);
        if (event === "start") {
          utterance = [...preRoll, samples];
          this.lastCallerActivity = Date.now();
          this.nudges = 0;
          // Barge-in: the person started talking, so stop speaking.
          if (this.state === "speaking" || this.state === "thinking") this.interrupt();
        } else if (utterance) {
          utterance.push(samples);
          if (event === "end" || event === "discard") {
            const chunks = utterance;
            utterance = null;
            this.lastCallerActivity = Date.now();
            if (event === "end") void this.respond({ audio: concat(chunks) });
          }
        }
        preRoll.push(samples);
        if (preRoll.length > 20) preRoll.shift();
      }
    } catch (err) {
      logger.warn({ err, callId: this.call.id }, "AI call audio stream closed");
    }
  }

  private interrupt() {
    this.turnSeq += 1;
    this.abort?.abort();
    this.abort = null;
    this.source.clearQueue();
    this.leftover = Buffer.alloc(0);
    this.state = "listening";
  }

  private async respond(input: { audio?: Int16Array; note?: string }) {
    if (this.ended) return;
    const turn = ++this.turnSeq;
    this.abort?.abort();
    const ac = new AbortController();
    this.abort = ac;
    this.state = "thinking";
    const prompt = callerSystemPrompt(this.lead, this.knowledge, this.lines);

    let wavB64: string | null = null;
    if (input.audio) {
      const wav = pcmToWav(input.audio, IN_RATE);
      wavB64 = wav.toString("base64");
      const entry: Line = { who: "caller", text: "…", at: Date.now() };
      this.lines.push(entry);
      speechToText(wav, "wav").then((text) => {
        entry.text = text.trim() || "(inaudible)";
        if (soundsLikeOptOut(entry.text)) this.optOutHeard = true;
      }).catch(() => { entry.text = "(inaudible)"; });
    }

    let said = "";
    let interrupted = false;
    try {
      const stream = await openai.chat.completions.create({
        model: "gpt-audio",
        modalities: ["text", "audio"],
        audio: { voice: this.settings.voice, format: "pcm16" },
        messages: [
          { role: "system", content: prompt },
          wavB64
            ? { role: "user", content: [{ type: "input_audio", input_audio: { data: wavB64, format: "wav" } }] }
            : { role: "user", content: `[${input.note}]` },
        ],
        stream: true,
      }, { signal: ac.signal });
      for await (const chunk of stream) {
        if (turn !== this.turnSeq || this.ended) { interrupted = true; break; }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const delta = chunk.choices?.[0]?.delta as any;
        if (delta?.audio?.transcript) said += delta.audio.transcript;
        if (delta?.audio?.data) {
          this.state = "speaking";
          await this.play(Buffer.from(delta.audio.data, "base64"), turn);
        }
      }
      if (turn === this.turnSeq && !this.ended) {
        await this.flush(turn);
        await this.source.waitForPlayout();
      } else interrupted = true;
    } catch (err) {
      if (ac.signal.aborted || turn !== this.turnSeq) interrupted = true;
      else {
        logger.warn({ err, callId: this.call.id }, "AI call turn failed");
        said = said || "";
      }
    }
    if (said.trim()) {
      this.lines.push({ who: "agent", text: said.trim() + (interrupted ? " …" : ""), at: Date.now() });
      this.agentTurns += 1;
    }
    if (turn !== this.turnSeq || this.ended) return;
    this.state = "listening";
    this.lastCallerActivity = Date.now();
    if (!interrupted && agentSaidGoodbye(said)) {
      await sleep(700);
      this.end("goodbye");
    } else if (this.nudges >= 2) {
      this.end("silence");
    }
  }

  private async play(pcm: Buffer, turn: number) {
    let buf = this.leftover.length ? Buffer.concat([this.leftover, pcm]) : pcm;
    const frameBytes = OUT_FRAME * 2;
    while (buf.length >= frameBytes) {
      if (turn !== this.turnSeq || this.ended) { this.leftover = Buffer.alloc(0); return; }
      const slice = buf.subarray(0, frameBytes);
      const samples = new Int16Array(OUT_FRAME);
      for (let i = 0; i < OUT_FRAME; i += 1) samples[i] = slice.readInt16LE(i * 2);
      await this.source.captureFrame(new AudioFrame(samples, OUT_RATE, 1, OUT_FRAME));
      buf = buf.subarray(frameBytes);
    }
    this.leftover = Buffer.from(buf);
  }

  private async flush(turn: number) {
    if (!this.leftover.length || turn !== this.turnSeq) return;
    const pad = Buffer.alloc(OUT_FRAME * 2 - (this.leftover.length % (OUT_FRAME * 2)));
    await this.play(pad, turn);
  }

  /** Summarise, save and write back. */
  private async wrapUp() {
    this.abort?.abort();
    await sleep(1500); // let the last caller transcription finish
    const callerSpoke = this.lines.some((l) => l.who === "caller" && l.text !== "(inaudible)" && l.text !== "…");
    const durationSec = Math.round((Date.now() - (this.answeredAt || this.startedAt)) / 1000);
    if (!callerSpoke) {
      this.error = this.call.mode === "phone" ? "The call was answered but nobody spoke." : "Nobody spoke on the test call.";
      await failCall(this.call, this.call.mode === "phone" ? "no_answer" : "cancelled", this.error);
      return;
    }
    let result: CallResult;
    try {
      result = await extractCallResult(this.lines);
    } catch (err) {
      logger.warn({ err, callId: this.call.id }, "AI call summary failed");
      result = parseCallResult({ outcome: "interested", summary: "The call took place but the automatic summary failed. Please review and follow up.", nextStep: "Call the person back to confirm their interest." });
    }
    if (this.optOutHeard) result.outcome = "opted_out";
    const transcript = this.lines.map((l) => `${l.who === "agent" ? "Iconic AI" : "Caller"}: ${l.text}`).join("\n");
    const saved = await finishCall(this.call, result, { transcript, durationSec });
    this.result = { ...result, followUp: saved.preview ? { callType: saved.preview.callType, scheduledAt: saved.preview.scheduledAt.toISOString() } : null };
  }

  /** Lets an admin hang up a test call or a live phone call. */
  hangUp() { this.end("hung_up"); }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
function concat(chunks: Int16Array[]): Int16Array {
  const out = new Int16Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/** Starts a claimed call (status dialing). Returns immediately; the session runs in the background. */
export async function startCallSession(call: CallRow): Promise<void> {
  const [settings, knowledge, lead] = await Promise.all([
    getCallSettings(), getKnowledge(), call.leadId !== null ? loadLead(call.leadId) : Promise.resolve(null),
  ]);
  const session = new CallSession(call, lead, settings, knowledgeText(knowledge));
  live.set(call.id, session);
  void session.run();
}

export function hangUpCall(callId: number): boolean {
  const s = live.get(callId);
  if (!s) return false;
  s.hangUp();
  return true;
}

// ── Queue runner (API scheduler plus request-path nudges) ───────────────────
let lastQueueRun = 0;
let queueRunning = false;

/** Queues new enquiries (when the switch is on) and dials due calls inside the calling window. Never throws. */
export async function maybeRunAiCalls(force = false): Promise<void> {
  if (queueRunning || (!force && Date.now() - lastQueueRun < 60_000)) return;
  queueRunning = true;
  lastQueueRun = Date.now();
  try {
    await closeStaleCalls();
    const settings = await getCallSettings();
    const line = phoneLineConfig();
    if (!line.ready) return;
    if (settings.enabled) await enqueueNewEnquiries(settings);
    if (!inCallingWindow(new Date(), settings)) return;
    let slots = settings.maxConcurrentCalls - (await activeCallCount());
    while (slots > 0) {
      const call = await claimCall();
      if (!call) break;
      await startCallSession(call);
      slots -= 1;
    }
  } catch (err) {
    logger.warn({ err }, "AI call queue run failed");
  } finally {
    queueRunning = false;
  }
}
