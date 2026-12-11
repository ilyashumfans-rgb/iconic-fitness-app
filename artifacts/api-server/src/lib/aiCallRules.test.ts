import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_AI_CALL_SETTINGS as D,
  agentSaidGoodbye,
  callEligibility,
  followUpTaskFor,
  inCallingWindow,
  nextCallingSlot,
  nextRetryAt,
  parseCallResult,
  sanitizeCallSettings,
  soundsLikeOptOut,
  toIndianMobileE164,
  EnergyVad,
} from "./aiCallRules";
import { sanitizeSupportMessages } from "./aiSupport";

const ist = (s: string) => new Date(`${s}+05:30`);

test("settings default off and never widen past 9am-9pm IST", () => {
  assert.equal(D.enabled, false);
  assert.equal(D.saveTranscripts, false);
  const s = sanitizeCallSettings({ callingHours: { start: 6, end: 23 }, maxAttempts: 50, voice: "robot", enabled: "yes" });
  assert.deepEqual(s.callingHours, { start: 9, end: 21 });
  assert.equal(s.maxAttempts, 5);
  assert.equal(s.voice, D.voice);
  assert.equal(s.enabled, false);
  assert.deepEqual(sanitizeCallSettings({ callingHours: { start: 15, end: 12 } }).callingHours, D.callingHours);
});

test("calling window is IST hours and skips Sundays", () => {
  assert.equal(inCallingWindow(ist("2026-12-10T10:00:00"), D), true); // Thursday
  assert.equal(inCallingWindow(ist("2026-12-10T09:59:00"), D), false);
  assert.equal(inCallingWindow(ist("2026-12-10T19:00:00"), D), false);
  assert.equal(inCallingWindow(ist("2026-12-13T12:00:00"), D), false); // Sunday
  assert.equal(inCallingWindow(ist("2026-12-13T12:00:00"), { ...D, skipSundays: false }), true);
});

test("next slot moves to the next allowed morning", () => {
  assert.equal(nextCallingSlot(ist("2026-12-10T08:00:00"), D).getTime(), ist("2026-12-10T10:00:00").getTime());
  assert.equal(nextCallingSlot(ist("2026-12-10T20:30:00"), D).getTime(), ist("2026-12-11T10:00:00").getTime());
  // Saturday evening -> Monday morning when Sundays are skipped
  assert.equal(nextCallingSlot(ist("2026-12-12T20:00:00"), D).getTime(), ist("2026-12-14T10:00:00").getTime());
  const inside = ist("2026-12-10T11:15:00");
  assert.equal(nextCallingSlot(inside, D), inside);
});

test("only valid Indian mobiles without opt-out are called", () => {
  assert.equal(toIndianMobileE164("98765 43210"), "+919876543210");
  assert.equal(toIndianMobileE164("+91-98765-43210"), "+919876543210");
  assert.equal(toIndianMobileE164("09876543210"), "+919876543210");
  assert.equal(toIndianMobileE164("0801234567"), null);
  assert.equal(toIndianMobileE164("12345"), null);
  assert.deepEqual(callEligibility({ phone: "9876543210", status: "new" }, false), { ok: true, e164: "+919876543210" });
  assert.equal(callEligibility({ phone: "9876543210", status: "new" }, true).ok, false);
  assert.equal(callEligibility({ phone: "9876543210", status: "spam" }, false).ok, false);
});

test("call results are sanitised and mapped to follow-up tasks", () => {
  const bad = parseCallResult({ outcome: "hacked", summary: 5, appointmentAt: "tomorrow" });
  assert.equal(bad.outcome, "no_conversation");
  assert.equal(bad.appointmentAt, null);
  const now = ist("2026-12-10T11:00:00");
  const trial = parseCallResult({ outcome: "trial_booked", summary: "Booked", appointmentAt: "2026-12-11T19:00", goal: "Weight loss" });
  const task = followUpTaskFor(trial, now, D)!;
  assert.equal(task.callType, "Trial appointment");
  assert.equal(task.scheduledAt.getTime(), ist("2026-12-11T19:00:00").getTime());
  assert.match(task.notes, /Goal: Weight loss/);
  assert.equal(followUpTaskFor(parseCallResult({ outcome: "opted_out", summary: "x" }), now, D), null);
  assert.equal(followUpTaskFor(parseCallResult({ outcome: "not_interested", summary: "x" }), now, D), null);
  const cb = followUpTaskFor(parseCallResult({ outcome: "callback_requested", summary: "x" }), ist("2026-12-10T18:30:00"), D)!;
  assert.equal(cb.scheduledAt.getTime(), ist("2026-12-11T10:00:00").getTime());
});

test("retries respect attempt limits and calling hours", () => {
  const now = ist("2026-12-10T18:30:00");
  assert.equal(nextRetryAt(1, "no_answer", now, D)!.getTime(), ist("2026-12-11T10:00:00").getTime());
  assert.equal(nextRetryAt(3, "no_answer", now, D), null);
  assert.equal(nextRetryAt(1, "completed", now, D), null);
});

test("opt-out phrases and goodbyes are recognised", () => {
  assert.equal(soundsLikeOptOut("Please don't call me again"), true);
  assert.equal(soundsLikeOptOut("Remove my number"), true);
  assert.equal(soundsLikeOptOut("mujhe call mat karo"), true);
  assert.equal(soundsLikeOptOut("Bhai mat call karo"), true);
  assert.equal(soundsLikeOptOut("Call me tomorrow"), false);
  assert.equal(agentSaidGoodbye("Thanks Vijay. Goodbye!"), true);
  assert.equal(agentSaidGoodbye("Thanks, see you"), false);
});

test("voice activity detector finds a spoken turn", () => {
  const vad = new EnergyVad();
  const loud = new Int16Array(320).map((_, i) => (i % 2 ? 3000 : -3000));
  const quiet = new Int16Array(320);
  const events: string[] = [];
  for (let i = 0; i < 20; i++) vad.push(quiet, 20);
  for (let i = 0; i < 30; i++) { const e = vad.push(loud, 20); if (e) events.push(e); }
  for (let i = 0; i < 60; i++) { const e = vad.push(quiet, 20); if (e) events.push(e); }
  assert.deepEqual(events, ["start", "end"]);
  const blip: string[] = [];
  for (let i = 0; i < 4; i++) { const e = vad.push(loud, 20); if (e) blip.push(e); }
  for (let i = 0; i < 60; i++) { const e = vad.push(quiet, 20); if (e) blip.push(e); }
  assert.deepEqual(blip, ["start", "discard"]);
});

test("support chat input is validated", () => {
  assert.equal(sanitizeSupportMessages([]), null);
  assert.equal(sanitizeSupportMessages([{ role: "system", content: "x" }]), null);
  assert.equal(sanitizeSupportMessages([{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }]), null);
  assert.deepEqual(sanitizeSupportMessages([{ role: "user", content: "  hi  " }]), [{ role: "user", content: "hi" }]);
});
