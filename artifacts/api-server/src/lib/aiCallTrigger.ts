import { logger } from "./logger";

/**
 * Fire-and-forget nudge for the AI call queue from busy request paths. The API
 * process scheduler also polls this queue. Loaded lazily so routes do not pull
 * in the native audio module, and skipped inside node:test runs.
 */
export function triggerAiCalls(): void {
  if (process.env.NODE_TEST_CONTEXT) return;
  void import("./aiCallAgent")
    .then((m) => m.maybeRunAiCalls())
    .catch((err) => logger.warn({ err }, "AI call trigger failed"));
}
