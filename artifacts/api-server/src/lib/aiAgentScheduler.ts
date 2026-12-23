import { logger } from "./logger";

type AgentRunners = {
  sales: () => Promise<void>;
  telecaller: () => Promise<void>;
  operationalPilot?: () => Promise<void>;
};

const runners: AgentRunners = {
  sales: async () => {
    const { maybeRunAutomations } = await import("./aiAutomations");
    await maybeRunAutomations();
  },
  telecaller: async () => {
    const { maybeRunAiCalls } = await import("./aiCallAgent");
    await maybeRunAiCalls();
  },
  operationalPilot: async () => {
    const { runAi360OperationalPilotTick } = await import("./ai360OperationalPilotStore");
    await runAi360OperationalPilotTick();
  },
};

const RUN_EVERY_MS = 60_000;
let scheduler: NodeJS.Timeout | null = null;
let running = false;

export async function runAiAgentSchedulerTick(
  agents: AgentRunners = runners,
): Promise<void> {
  if (running) return;
  running = true;
  try {
    const tasks: Array<[string, () => Promise<void>]> = [
      ["sales", agents.sales],
      ["telecaller", agents.telecaller],
      ...(agents.operationalPilot ? [["operational_pilot", agents.operationalPilot] as [string, () => Promise<void>]] : []),
    ];
    const results = await Promise.allSettled(tasks.map(([, run]) => Promise.resolve().then(run)));
    for (const [index, result] of results.entries()) {
      if (result.status === "rejected") {
        logger.warn(
          { err: result.reason, agent: tasks[index]?.[0] ?? "unknown" },
          "AI agent scheduler job failed",
        );
      }
    }
  } finally {
    running = false;
  }
}

/** Run configured Sales and Telecaller agents without relying on staff requests. */
export function startAiAgentScheduler(): void {
  if (scheduler || process.env.NODE_ENV === "test" || process.env.AI_AGENT_SCHEDULER === "off") return;
  if (process.env.NODE_ENV === "production") {
    void runners.operationalPilot?.().catch((err) => {
      logger.warn({ err }, "AI 360 operational pilot startup scan failed");
    });
  }
  const tick = () => void runAiAgentSchedulerTick();
  scheduler = setInterval(tick, RUN_EVERY_MS);
  scheduler.unref();
}
