"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { summarizeJobQueueMetrics } = require("../storage/jobs/job-queue-metrics-service.js");

test("job queue metrics report queue age percentiles and one-hour outcomes by type", () => {
  const nowMs = Date.parse("2026-08-04T10:00:00.000Z");
  const metrics = summarizeJobQueueMetrics([
    { type: "wiki-lint", status: "queued", createdAt: "2026-08-04T09:59:00.000Z" },
    { type: "wiki-lint", status: "queued", createdAt: "2026-08-04T09:55:00.000Z" },
    { type: "wiki-lint", status: "completed", completedAt: "2026-08-04T09:30:00.000Z" },
    { type: "wiki-lint", status: "failed", completedAt: "2026-08-04T09:40:00.000Z" },
    { type: "ingest-materials", status: "running", createdAt: "2026-08-04T09:58:00.000Z" }
  ], { nowMs });

  const lint = metrics.find((item) => item.type === "wiki-lint");
  assert.equal(lint.queued, 2);
  assert.deepEqual(lint.queueAgeMs, { p50: 60_000, p95: 300_000, max: 300_000 });
  assert.equal(lint.claimedLastHour, 2);
  assert.equal(lint.completedLastHour, 1);
  assert.equal(lint.failedLastHour, 1);
});

test("deferred jobs remain visible without inflating executable queue ages", () => {
  const jobs = [
    { type: "repair", status: "queued", createdAt: "2026-09-14T02:48:36Z", payload: { notBefore: "2026-09-14T08:48:36Z" } },
    { type: "repair", status: "queued", createdAt: "2026-09-14T07:19:00Z" }
  ];
  const [metrics] = summarizeJobQueueMetrics(jobs, { nowMs: Date.parse("2026-09-14T07:24:00Z") });
  assert.equal(metrics.queued, 2);
  assert.equal(metrics.deferred, 1);
  assert.equal(metrics.runnableQueued, 1);
  assert.deepEqual(metrics.queueAgeMs, { p50: 300000, p95: 300000, max: 300000 });
});

test("retry queue age starts at eligibility and handles absent or invalid dates", () => {
  const job = { type: "repair", status: "queued", createdAt: "2026-09-14T02:48:36Z", payload: { notBefore: "2026-09-14T08:48:36Z" } };
  const summarize = (value, at) => summarizeJobQueueMetrics([value], { nowMs: Date.parse(at) })[0];
  const before = summarize(job, "2026-09-14T08:48:35Z");
  assert.equal(before.deferred, 1);
  assert.equal(before.queueAgeMs.max, 0);
  const due = summarize(job, "2026-09-14T08:48:36Z");
  assert.equal(due.runnableQueued, 1);
  assert.equal(due.deferred, 0);
  assert.equal(due.queueAgeMs.max, 0);
  assert.equal(summarize(job, "2026-09-14T08:53:36Z").queueAgeMs.max, 300000);
  assert.equal(summarize({ ...job, payload: { notBefore: "invalid" } }, "2026-09-14T02:53:36Z").queueAgeMs.max, 300000);
  assert.equal(summarize({ ...job, payload: { notBefore: "2026-09-14T01:00:00Z" } }, "2026-09-14T02:53:36Z").queueAgeMs.max, 300000);
  assert.equal(summarize({ ...job, createdAt: "" }, "2026-09-14T08:53:36Z").queueAgeMs.max, 300000);
});
