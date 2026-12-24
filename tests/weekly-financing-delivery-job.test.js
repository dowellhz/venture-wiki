"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  WEEKLY_FINANCING_DELIVERY_JOB_TYPE,
  createWeeklyFinancingDeliveryEnqueueAdapter,
  prepareWeeklyFinancingDeliveryJob,
  runWeeklyFinancingDeliveryJob
} = require("../weekly-financing/weekly-financing-delivery-job.js");

test("weekly delivery job identity is stable per entry revision", () => {
  const first = prepareWeeklyFinancingDeliveryJob({
    entryId: "weekly/world 1",
    entryRevision: 3,
    eventId: "event_1",
    now: () => "2026-10-05T00:00:00.000Z"
  });
  const retry = prepareWeeklyFinancingDeliveryJob({
    entryId: "weekly/world 1",
    entryRevision: 3,
    eventId: "event_1",
    now: () => "2026-10-05T00:01:00.000Z"
  });
  assert.equal(first.jobId, retry.jobId);
  assert.equal(first.type, WEEKLY_FINANCING_DELIVERY_JOB_TYPE);
  assert.equal(first.payload.queuedAt, "2026-10-05T00:00:00.000Z");
});

test("weekly delivery enqueue adapter writes one typed persisted job", async () => {
  const calls = [];
  const enqueue = createWeeklyFinancingDeliveryEnqueueAdapter({
    enqueuePersistedJob: async (...args) => { calls.push(args); return { ok: true, queued: true }; }
  });
  const result = await enqueue({ entryId: "weekly_1", entryRevision: 4, eventId: "event_4" });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0][0], /weekly_1_revision_4$/);
  assert.equal(calls[0][1].type, WEEKLY_FINANCING_DELIVERY_JOB_TYPE);
  assert.equal(calls[0][1].retryFailed, true);
});

test("weekly delivery runner delegates the frozen entry reference", async () => {
  const calls = [];
  const progress = [];
  const result = await runWeeklyFinancingDeliveryJob({
    job: {
      type: WEEKLY_FINANCING_DELIVERY_JOB_TYPE,
      payload: { entryId: "weekly_1", entryRevision: 4, eventId: "event_4" }
    },
    deliver: async (message) => { calls.push(message); return { ok: true, sent: 2 }; },
    context: { reportProgress: (event) => progress.push(event) }
  });
  assert.deepEqual(result, { ok: true, sent: 2 });
  assert.deepEqual(calls, [{ entryId: "weekly_1", entryRevision: 4, eventId: "event_4" }]);
  assert.equal(progress[0].stage, "deliver");
});

test("weekly delivery runner retries a failed Result within its explicit budget", async () => {
  let attempts = 0;
  const result = await runWeeklyFinancingDeliveryJob({
    job: {
      type: WEEKLY_FINANCING_DELIVERY_JOB_TYPE,
      payload: { entryId: "weekly_1", entryRevision: 4, eventId: "event_4" }
    },
    deliver: async () => {
      attempts += 1;
      return attempts < 3 ? { ok: false, error: "temporary" } : { ok: true, sent: 1 };
    },
    retryPolicy: { maxAttempts: 3, baseDelayMs: 0, maxDelayMs: 0 }
  });
  assert.equal(attempts, 3);
  assert.deepEqual(result, { ok: true, sent: 1 });
});
