import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_AUTOMATION_SETTINGS } from "./aiAutomations";
import { DEFAULT_AI_CALL_SETTINGS } from "./aiCallRules";
import { runAiAgentSchedulerTick } from "./aiAgentScheduler";

test("automated messages and calls remain opt-in", () => {
  assert.ok(Object.values(DEFAULT_AUTOMATION_SETTINGS.switches).every((enabled) => !enabled));
  assert.equal(DEFAULT_AI_CALL_SETTINGS.enabled, false);
});

test("Sales and Telecaller jobs run independently of employee requests", async () => {
  const ran: string[] = [];
  await runAiAgentSchedulerTick({
    sales: async () => { ran.push("sales"); },
    telecaller: async () => { ran.push("telecaller"); },
  });
  assert.deepEqual(ran.sort(), ["sales", "telecaller"]);
});

test("operational pilot monitoring runs independently from existing agents", async () => {
  const ran: string[] = [];
  await runAiAgentSchedulerTick({
    sales: async () => { ran.push("sales"); },
    telecaller: async () => { ran.push("telecaller"); },
    operationalPilot: async () => { ran.push("operational-pilot"); },
  });
  assert.deepEqual(ran.sort(), ["operational-pilot", "sales", "telecaller"]);
});

test("one failed agent does not block another", async () => {
  const ran: string[] = [];
  await runAiAgentSchedulerTick({
    sales: async () => { throw new Error("fixture failure"); },
    telecaller: async () => { ran.push("telecaller"); },
  });
  assert.deepEqual(ran, ["telecaller"]);
});
