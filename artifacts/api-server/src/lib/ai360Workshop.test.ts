import test from "node:test";
import assert from "node:assert/strict";
import {
  createAi360WorkshopJobs,
  createAi360WorkshopResult,
  evaluateAi360WorkshopJob,
  executeScheduledAi360WorkshopJob,
  processAi360WorkshopQueueTick,
  type Ai360WorkshopAgentResult,
  type Ai360WorkshopJob,
  type Ai360WorkshopStore,
} from "./ai360Workshop";

class FakeDurableStore implements Ai360WorkshopStore {
  readonly jobs: Map<string, Ai360WorkshopJob>;

  constructor(jobs = new Map<string, Ai360WorkshopJob>()) {
    this.jobs = jobs;
  }

  async enqueue(jobs: Ai360WorkshopJob[], _actorAdminId: number) {
    let inserted = 0;
    for (const job of jobs) {
      if (this.jobs.has(job.requestKey)) continue;
      this.jobs.set(job.id, structuredClone(job));
      inserted += 1;
    }
    const runId = jobs[0]?.runId;
    return {
      jobs: [...this.jobs.values()].filter((job) => job.runId === runId),
      duplicate: inserted === 0,
    };
  }

  async claimDue(now: Date, limit: number, leaseMs: number) {
    const available = [...this.jobs.values()]
      .filter((job) =>
        ((job.status === "queued" || job.status === "retry_wait") && Date.parse(job.nextAttemptAt) <= now.getTime())
        || (job.status === "processing" && job.claimedAt !== null && Date.parse(job.claimedAt) < now.getTime() - leaseMs),
      )
      .sort((a, b) => a.nextAttemptAt.localeCompare(b.nextAttemptAt))
      .slice(0, limit);
    return available.map((job) => {
      const claimed = { ...job, status: "processing" as const, attempts: job.attempts + 1, claimedAt: now.toISOString(), lastError: null };
      this.jobs.set(job.id, claimed);
      return structuredClone(claimed);
    });
  }

  async complete(jobId: string, result: Ai360WorkshopAgentResult, now: Date) {
    const job = this.jobs.get(jobId);
    assert.ok(job);
    this.jobs.set(jobId, {
      ...job,
      status: result.status,
      actualStatus: result.actualStatus,
      blocker: result.blocker,
      evidenceRefs: result.evidenceRefs,
      checks: result.checks,
      auditRef: result.auditRef,
      claimedAt: null,
      completedAt: now.toISOString(),
      detail: result.detail,
    });
  }

  async retry(jobId: string, error: string, nextAttemptAt: Date, _now: Date) {
    const job = this.jobs.get(jobId);
    assert.ok(job);
    this.jobs.set(jobId, { ...job, status: "retry_wait", nextAttemptAt: nextAttemptAt.toISOString(), claimedAt: null, lastError: error });
  }

  async fail(jobId: string, error: string, now: Date) {
    const job = this.jobs.get(jobId);
    assert.ok(job);
    this.jobs.set(jobId, { ...job, status: "failed", completedAt: now.toISOString(), claimedAt: null, lastError: error });
  }
}

test("workshop schedules five synthetic agents for branches 15 and 20 only", () => {
  const jobs = createAi360WorkshopJobs("workshop-run-1", new Date("2026-12-23T04:00:00.000Z"));
  assert.equal(jobs.length, 10);
  assert.deepEqual([...new Set(jobs.map((job) => job.gymId))].sort(), [15, 20]);
  for (const gymId of [15, 20]) {
    const branchJobs = jobs.filter((job) => job.gymId === gymId);
    assert.equal(branchJobs.length, 5);
    assert.deepEqual(branchJobs.map((job) => job.agentId).sort(), ["ai_head", "dues", "renewal", "sales", "telecaller"]);
    assert.ok(branchJobs.every((job) => job.evidenceRefs.length > 0));
  }
});

test("all agent scenarios match expected results and retain evidence and audit references", () => {
  const results = createAi360WorkshopResult("workshop-run-2", new Date("2026-12-23T04:00:00.000Z"));
  assert.equal(results.length, 10);
  for (const result of results) {
    assert.equal(result.status, "verified", `${result.agentName} in branch ${result.gymId}: ${result.blocker}`);
    assert.ok(result.evidenceRefs.length > 0);
    assert.equal(result.auditRef, `workshop:workshop-run-2:${result.agentId}:${result.gymId}`);
    assert.ok(result.checks.every((check) => check.passed), `${result.agentName} includes a failed check`);
  }
  const telecaller = results.find((result) => result.agentId === "telecaller")!;
  assert.match(telecaller.checks.find((check) => check.id === "callback_queue_only")!.detail, /not invoked/);
  const dues = results.find((result) => result.agentId === "dues")!;
  assert.equal(dues.checks.find((check) => check.id === "finance_read_only")!.actual, "zero finance writes");
});

test("server-side queue works without staff sessions and deduplicates repeated requests", async () => {
  const store = new FakeDurableStore();
  const now = new Date("2026-12-23T04:00:00.000Z");
  const jobs = createAi360WorkshopJobs("workshop-run-3", now);
  const first = await store.enqueue(jobs, 7);
  const duplicate = await store.enqueue(jobs, 7);
  assert.equal(first.duplicate, false);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.jobs.length, 10);

  const processed = await processAi360WorkshopQueueTick({
    store,
    now,
    executor: async (job, at) => {
      assert.equal(job.gymId === 15 || job.gymId === 20, true);
      return evaluateAi360WorkshopJob(job, at);
    },
  });
  assert.equal(processed, 10);
  assert.ok([...store.jobs.values()].every((job) => job.status === "verified"));
});

test("transient mock failures retry durably, then complete once the retry is due", async () => {
  const store = new FakeDurableStore();
  const now = new Date("2026-12-23T04:00:00.000Z");
  const jobs = createAi360WorkshopJobs("workshop-run-4", now);
  const telecaller = jobs.find((job) => job.agentId === "telecaller" && job.gymId === 15)!;
  telecaller.scenarioId = "callback_retry_once";
  await store.enqueue([telecaller], 7);
  await processAi360WorkshopQueueTick({
    store,
    now,
    retryDelayMs: 10_000,
    executor: executeScheduledAi360WorkshopJob,
  });
  assert.equal(store.jobs.get(telecaller.id)?.status, "retry_wait");
  assert.equal(store.jobs.get(telecaller.id)?.attempts, 1);
  assert.equal(store.jobs.get(telecaller.id)?.lastError, "Synthetic callback queue store temporarily unavailable.");
  assert.equal(await processAi360WorkshopQueueTick({ store, now: new Date(now.getTime() + 9_999) }), 0);
  assert.equal(await processAi360WorkshopQueueTick({ store, now: new Date(now.getTime() + 10_000) }), 1);
  assert.equal(store.jobs.get(telecaller.id)?.status, "verified");
  assert.equal(store.jobs.get(telecaller.id)?.attempts, 2);
});

test("a restarted worker recovers a job after its durable claim lease expires", async () => {
  const sharedJobs = new Map<string, Ai360WorkshopJob>();
  const firstWorkerStore = new FakeDurableStore(sharedJobs);
  const now = new Date("2026-12-23T04:00:00.000Z");
  const jobs = createAi360WorkshopJobs("workshop-run-5", now);
  await firstWorkerStore.enqueue(jobs, 7);
  const claimedByStoppedProcess = await firstWorkerStore.claimDue(now, 1, 60_000);
  assert.equal(claimedByStoppedProcess.length, 1);
  assert.equal(claimedByStoppedProcess[0]!.status, "processing");

  const restartedWorkerStore = new FakeDurableStore(sharedJobs);
  const recoveredAt = new Date(now.getTime() + 60_001);
  const processed = await processAi360WorkshopQueueTick({
    store: restartedWorkerStore,
    now: recoveredAt,
    leaseMs: 60_000,
    limit: 1,
  });
  assert.equal(processed, 1);
  const recovered = restartedWorkerStore.jobs.get(claimedByStoppedProcess[0]!.id)!;
  assert.equal(recovered.status, "verified");
  assert.equal(recovered.attempts, 2);
});
