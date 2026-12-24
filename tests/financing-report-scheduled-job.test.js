"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  FINANCING_REPORT_SCHEDULED_JOB_TYPE,
  createFinancingReportScheduleJobDispatcher,
  createFinancingReportScheduledJobRunner,
  financingReportScheduleJobId
} = require("../financing-trends/financing-report-scheduled-job.js");

const SCHEDULE = Object.freeze({
  key: "monthly:ai:2026-10-01",
  kind: "monthly",
  variant: "ai",
  title: "AI 月报",
  from: "2026-09-01",
  to: "2026-10-01"
});

test("financing report schedule dispatcher uses a stable persistent job identity", async () => {
  const calls = [];
  const dispatcher = createFinancingReportScheduleJobDispatcher({
    enqueueJob: async (...args) => {
      calls.push(args);
      return { ok: true, jobId: args[0], status: "queued" };
    },
    findJob: async () => null,
    maxFailedRetries: 2
  });

  const first = await dispatcher.dispatch(SCHEDULE);
  const second = await dispatcher.dispatch(SCHEDULE);

  assert.equal(first.jobId, second.jobId);
  assert.equal(first.jobId, financingReportScheduleJobId(SCHEDULE.key));
  assert.equal(calls[0][1].type, FINANCING_REPORT_SCHEDULED_JOB_TYPE);
  assert.deepEqual(calls[0][1].payload.schedule, SCHEDULE);
  assert.equal(calls[0][1].retryFailed, true);
  assert.equal(calls[0][1].maxFailedRetries, 2);
});

test("financing report schedule state exposes retry exhaustion without hiding failure", async () => {
  const dispatcher = createFinancingReportScheduleJobDispatcher({
    enqueueJob: async () => ({ ok: true }),
    findJob: async (jobId) => ({
      id: jobId,
      status: "failed",
      error: "generation failed",
      payload: { _queueFailedRetryAttempt: 2 }
    }),
    maxFailedRetries: 2
  });

  const state = await dispatcher.readScheduleState([SCHEDULE.key]);

  assert.equal(state.lastRuns[SCHEDULE.key].status, "retry_exhausted");
  assert.equal(state.lastRuns[SCHEDULE.key].error, "generation failed");
  assert.equal(state.lastRuns[SCHEDULE.key].retryAttempt, 2);
});

test("financing report scheduled runner checkpoints retained state and propagates cancellation", async () => {
  const checkpoints = [];
  const controller = new AbortController();
  const createRunner = createFinancingReportScheduledJobRunner({
    executor: {
      execute: async (schedule, { signal }) => {
        assert.deepEqual(schedule, SCHEDULE);
        assert.equal(signal, controller.signal);
        return { entryId: "monthly_ai" };
      }
    }
  });
  const runner = createRunner({
    type: FINANCING_REPORT_SCHEDULED_JOB_TYPE,
    payload: { schedule: SCHEDULE }
  });

  const result = await runner({
    signal: controller.signal,
    checkpoint: async (value) => checkpoints.push(value),
    reportProgress() {}
  });

  assert.equal(result.scheduleKey, SCHEDULE.key);
  assert.equal(result.entryId, "monthly_ai");
  assert.deepEqual(checkpoints.map((item) => item.financingReportSchedule.status), ["running", "completed"]);
});

test("financing report scheduled runner retains failure checkpoint", async () => {
  const checkpoints = [];
  const createRunner = createFinancingReportScheduledJobRunner({
    executor: { execute: async () => { throw new Error("generation failed"); } }
  });
  const runner = createRunner({
    type: FINANCING_REPORT_SCHEDULED_JOB_TYPE,
    payload: { schedule: SCHEDULE }
  });

  await assert.rejects(runner({ checkpoint: async (value) => checkpoints.push(value) }), /generation failed/);
  assert.equal(checkpoints.at(-1).financingReportSchedule.status, "failed");
  assert.equal(checkpoints.at(-1).financingReportSchedule.error, "generation failed");
});
