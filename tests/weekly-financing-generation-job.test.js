"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  WEEKLY_FINANCING_GENERATE_JOB_TYPE,
  WEEKLY_FINANCING_RESEARCH_JOB_TYPE,
  createWeeklyFinancingJobRunner,
  prepareWeeklyFinancingJob
} = require("../weekly-financing/weekly-financing-generation-job.js");

test("weekly financing job preparation produces stable bounded queue metadata", () => {
  const now = () => new Date("2026-10-05T12:00:00.000Z");
  const first = prepareWeeklyFinancingJob("generate", {
    from: "2026-09-28",
    to: "2026-10-04",
    variant: "overseas",
    filters: { stage: "seed", regions: ["EU", "US"] },
    retryFailed: true,
    maxFailedRetries: 99
  }, { now });
  const second = prepareWeeklyFinancingJob("generate", {
    filters: { regions: ["EU", "US"], stage: "seed" },
    variant: "overseas",
    to: "2026-10-04",
    from: "2026-09-28",
    maxFailedRetries: 99,
    retryFailed: true
  }, { now });

  assert.equal(first.ok, true);
  assert.equal(first.jobId, second.jobId);
  assert.equal(first.type, WEEKLY_FINANCING_GENERATE_JOB_TYPE);
  assert.equal(first.payload.runResearch, false);
  assert.equal(first.payload.variant, "overseas");
  assert.equal(first.payload.retryFailed, undefined);
  assert.equal(first.maxFailedRetries, 3);
});

test("weekly financing job preparation validates explicit operation IDs", () => {
  const valid = prepareWeeklyFinancingJob("research", {
    operationId: "manual:overseas:2026w40",
    from: "2026-09-28",
    to: "2026-10-04"
  });
  const invalid = prepareWeeklyFinancingJob("research", { operationId: "contains spaces" });

  assert.equal(valid.jobId, "job_weekly_financing_manual:overseas:2026w40");
  assert.equal(valid.type, WEEKLY_FINANCING_RESEARCH_JOB_TYPE);
  assert.equal(valid.payload.runResearch, true);
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /operationId/);
});

test("weekly financing job runner checkpoints results and fails the Job on failed results", async () => {
  const calls = [];
  const checkpoints = [];
  const progress = [];
  const createRunner = createWeeklyFinancingJobRunner({
    weeklyFinancingService: {
      generateDigest: async (options) => {
        calls.push(["generate", options]);
        return { ok: true, digestId: "weekly_ok", outputDir: "/reports/ok" };
      },
      runResearchForDigest: async (options) => {
        calls.push(["research", options]);
        return { ok: false, error: "quality gate blocked", digestId: "weekly_failed", outputDir: "/reports/failed" };
      }
    }
  });
  const context = {
    checkpointData: {},
    checkpoint: async (patch) => checkpoints.push(patch),
    reportProgress: (event) => progress.push(event)
  };

  const generated = await createRunner({ type: WEEKLY_FINANCING_GENERATE_JOB_TYPE, payload: { variant: "cn" } })(context);
  await assert.rejects(
    createRunner({ type: WEEKLY_FINANCING_RESEARCH_JOB_TYPE, payload: { variant: "overseas" } })(context),
    /quality gate blocked/
  );

  assert.equal(generated.digestId, "weekly_ok");
  assert.deepEqual(calls.map(([action]) => action), ["generate", "research"]);
  assert.equal(calls[0][1].context, context);
  assert.equal(calls[1][1].runResearch, true);
  assert.deepEqual(checkpoints.map((item) => item.weeklyFinancing.status), ["completed", "failed"]);
  assert.deepEqual(progress.map((item) => item.status), ["running", "completed", "running", "failed"]);
  assert.equal(createRunner({ type: "other" }), null);
});
