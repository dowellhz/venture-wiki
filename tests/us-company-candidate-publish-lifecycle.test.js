"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  completeCandidatePublishAttempt,
  failCandidatePublishAttempt,
  isCandidatePublishRetryBudgetExhausted,
  isCandidatePublishRetryDue,
  startCandidatePublishAttempt
} = require("../us-company/candidate-publish-lifecycle.js");

test("US publish lifecycle persists retry budget, backoff, and reusable checkpoint", () => {
  const candidate = {
    id: "candidate_1",
    updatedAt: "2026-08-19T00:00:00.000Z",
    enrichmentStatus: "succeeded",
    sourceUrl: "https://example.com/funding",
    sourceUrls: ["https://example.com/funding", "https://company.example"]
  };
  const started = { ...candidate, ...startCandidatePublishAttempt(candidate, {
    maxPublishAttempts: "2"
  }, "2026-08-19T01:00:00.000Z") };
  const failed = { ...started, ...failCandidatePublishAttempt(started, new Error("complex timeout"), {
    maxPublishAttempts: "2",
    publishRetryDelaySeconds: "1800"
  }, "2026-08-19T01:10:00.000Z") };

  assert.equal(failed.ingestAttempts, 1);
  assert.equal(failed.ingestStatus, "failed");
  assert.equal(failed.ingestNextRetryAt, "2026-08-19T01:40:00.000Z");
  assert.equal(failed.ingestRetryExhaustedAt, "");
  assert.equal(failed.publishCheckpoint.status, "failed");
  assert.equal(failed.publishCheckpoint.nextStep, "generate_complex_profile");
  assert.deepEqual(failed.publishCheckpoint.completedSteps, ["enrichment", "source_collection"]);
  assert.equal(failed.publishCheckpoint.sourceUrls.length, 2);
  assert.equal(isCandidatePublishRetryDue(failed, { maxPublishAttempts: "2" }, Date.parse("2026-08-19T01:39:59.000Z")), false);
  assert.equal(isCandidatePublishRetryDue(failed, { maxPublishAttempts: "2" }, Date.parse("2026-08-19T01:40:00.000Z")), true);
});

test("US publish lifecycle stops automatically after the configured attempt budget", () => {
  const firstFailure = {
    id: "candidate_2",
    ingestStatus: "failed",
    ingestAttempts: 1,
    ingestLastAttemptAt: "2026-08-19T01:00:00.000Z"
  };
  const second = { ...firstFailure, ...startCandidatePublishAttempt(firstFailure, {
    maxPublishAttempts: "2"
  }, "2026-08-19T02:00:00.000Z") };
  const exhausted = { ...second, ...failCandidatePublishAttempt(second, "model unavailable", {
    maxPublishAttempts: "2"
  }, "2026-08-19T02:05:00.000Z") };

  assert.equal(exhausted.ingestAttempts, 2);
  assert.equal(exhausted.ingestNextRetryAt, "");
  assert.equal(exhausted.ingestRetryExhaustedAt, "2026-08-19T02:05:00.000Z");
  assert.equal(exhausted.publishCheckpoint.status, "retry_exhausted");
  assert.equal(exhausted.publishCheckpoint.nextStep, "manual_retry");
  assert.equal(isCandidatePublishRetryBudgetExhausted(exhausted, { maxPublishAttempts: "2" }), true);
  assert.equal(isCandidatePublishRetryDue(exhausted, { maxPublishAttempts: "2" }, Date.now()), false);
});

test("US publish lifecycle records successful completion without discarding attempt history", () => {
  const candidate = {
    id: "candidate_3",
    ingestAttempts: 2,
    ingestStartedAt: "2026-08-19T02:00:00.000Z",
    ingestLastAttemptAt: "2026-08-19T02:00:00.000Z",
    sourceUrl: "https://example.com/company"
  };
  const completed = completeCandidatePublishAttempt(candidate, "us_3", {
    maxPublishAttempts: "3"
  }, "2026-08-19T02:08:00.000Z");

  assert.equal(completed.ingestAttempts, 2);
  assert.equal(completed.publishCheckpoint.status, "completed");
  assert.equal(completed.publishCheckpoint.companyId, "us_3");
  assert.equal(completed.publishCheckpoint.completedSteps.includes("publish"), true);
});

test("US publish lifecycle falls back from invalid retry policy values", () => {
  const candidate = { id: "candidate_4", enrichmentStatus: "succeeded" };
  const started = { ...candidate, ...startCandidatePublishAttempt(candidate, {
    maxPublishAttempts: "invalid"
  }, "2026-08-19T12:00:00.000Z") };
  const failed = failCandidatePublishAttempt(started, new Error("timeout"), {
    maxPublishAttempts: "invalid",
    publishRetryDelaySeconds: "invalid"
  }, "2026-08-19T12:00:00.000Z");

  assert.equal(failed.publishCheckpoint.maxAttempts, 2);
  assert.equal(failed.ingestNextRetryAt, "2026-08-19T12:30:00.000Z");
});

test("connection timeout grants one bounded recovery and preserves the reusable checkpoint", () => {
  const config = { maxPublishAttempts: "2", publishRetryDelaySeconds: "1800" };
  const now = "2026-08-19T02:30:00.000Z";
  const error = "timeout exceeded when trying to connect";
  const checkpoint = { status: "retry_exhausted", checkpointId: "retained-profile", retainedDraft: true };
  const candidate = { ingestStatus: "failed", ingestError: error, ingestAttempts: 2,
    ingestRetryExhaustedAt: "2026-08-19T02:00:00.000Z", publishCheckpoint: checkpoint };

  assert.equal(isCandidatePublishRetryDue(candidate, config, Date.parse(now) - 1), false);
  assert.equal(isCandidatePublishRetryDue(candidate, config, Date.parse(now)), true);
  assert.equal(isCandidatePublishRetryDue({
    ...candidate, ingestError: "逐字段生成未返回有效字段", publishCheckpoint: { ...checkpoint, checkpointId: "" }
  }, config, Date.parse(now)), false);
  const profileRecovery = startCandidatePublishAttempt({ ...candidate, ingestError: "逐字段生成未返回有效字段" }, config, now);
  assert.equal(profileRecovery.publishRecovery.reason, "empty_profile_checkpoint");
  const started = { ...candidate, ...startCandidatePublishAttempt(candidate, config, now) };
  assert.deepEqual(started.publishRecovery, { reason: "connection_timeout", startedAt: now });
  assert.equal(started.publishCheckpoint.checkpointId, checkpoint.checkpointId);
  assert.equal(started.publishCheckpoint.retainedDraft, true);
  const failed = { ...started, ...failCandidatePublishAttempt(started, error, config, now) };
  assert.equal(isCandidatePublishRetryDue(failed, config, Date.parse(now) + 3600000), false);
});
