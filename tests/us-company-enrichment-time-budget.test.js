"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  CORRECTION_STAGE_BUDGETS_MS,
  createEnrichmentStageContext,
  needsCorrectionBudget,
  resolveEnrichmentTimeBudget,
  runEnrichmentWithTimeout
} = require("../us-company/enrichment-time-budget.js");

test("US enrichment derives a larger staged budget for correction retries", () => {
  const standard = resolveEnrichmentTimeBudget(
    { status: "discovered", enrichmentAttempts: 1 },
    { enrichmentTimeoutSeconds: "180" },
    0
  );
  const correction = resolveEnrichmentTimeBudget(
    { status: "evidence_pending", enrichmentAttempts: 4 },
    { enrichmentTimeoutSeconds: "180" },
    0
  );

  assert.equal(standard.correctionEnabled, false);
  assert.equal(standard.totalTimeoutMs, 195000);
  assert.equal(correction.correctionEnabled, true);
  assert.equal(
    correction.totalTimeoutMs,
    Object.values(CORRECTION_STAGE_BUDGETS_MS).reduce((total, value) => total + value, 0)
  );
  assert.ok(correction.totalTimeoutMs > 600000);
  assert.equal(createEnrichmentStageContext({}, correction, "correctedNormalization").modelMaxAttempts, 1);
  assert.equal(
    createEnrichmentStageContext({}, correction, "correctedNormalization").modelTimeoutMs,
    CORRECTION_STAGE_BUDGETS_MS.correctedNormalization
  );
});

test("US enrichment budget honors larger runtime configuration and correction history signals", () => {
  const configured = resolveEnrichmentTimeBudget(
    { status: "discovered", sourceGateRetryCount: 1 },
    { enrichmentTimeoutSeconds: "900" },
    1000
  );

  assert.equal(configured.correctionEnabled, true);
  assert.equal(configured.totalTimeoutMs, 900000);
  assert.equal(configured.deadlineAt, new Date(901000).toISOString());
  assert.equal(needsCorrectionBudget({ enrichmentAttempts: 2 }), true);
  assert.equal(needsCorrectionBudget({ sourceCorrection: { terminalAction: "retry" } }), true);
  assert.equal(needsCorrectionBudget({ sourceCorrectionHistory: [{}] }), true);
  assert.equal(needsCorrectionBudget({ sourceCorrectionHistory: [] }), false);
});

test("US enrichment stage context falls back to caller timeouts for an unbudgeted stage", () => {
  const context = createEnrichmentStageContext(
    { modelTimeoutMs: 1234, pageFetchTimeoutMs: 5678 },
    { stages: {} },
    "unknown"
  );

  assert.equal(context.enrichmentStage, "unknown");
  assert.equal(context.enrichmentDeadlineAt, "");
  assert.equal(context.enrichmentStageTimeoutMs, 0);
  assert.equal(context.modelTimeoutMs, 1234);
  assert.equal(context.pageFetchTimeoutMs, 5678);
  assert.equal(context.modelMaxAttempts, 1);
});

test("US enrichment timeout wrapper returns successful enrichment and forwards checkpoints", async () => {
  const forwarded = [];
  let cancelledTimer;
  const result = await runEnrichmentWithTimeout(
    {
      enrichCandidate: async (_candidate, context) => {
        await context.onEnrichmentCheckpoint({ stage: "primary_analysis" });
        return { candidate: { id: "us_1" } };
      }
    },
    { status: "discovered" },
    {},
    {
      context: {
        onEnrichmentCheckpoint: async (checkpoint) => forwarded.push(checkpoint.stage)
      },
      scheduleTimeout: () => 42,
      cancelTimeout: (timer) => {
        cancelledTimer = timer;
      }
    }
  );

  assert.deepEqual(result, { candidate: { id: "us_1" } });
  assert.deepEqual(forwarded, ["primary_analysis"]);
  assert.equal(cancelledTimer, 42);
});

test("US enrichment timeout wrapper annotates ordinary errors without replacing existing metadata", async () => {
  const originalCheckpoint = { stage: "upstream" };
  const originalBudget = { totalTimeoutMs: 1 };
  const failure = Object.assign(new Error("model failed"), {
    enrichmentCheckpoint: originalCheckpoint,
    enrichmentBudget: originalBudget
  });

  await assert.rejects(
    runEnrichmentWithTimeout(
      { enrichCandidate: async () => { throw failure; } },
      { status: "discovered" },
      {},
      {
        scheduleTimeout: () => 7,
        cancelTimeout: () => {}
      }
    ),
    (error) => {
      assert.equal(error.enrichmentCheckpoint, originalCheckpoint);
      assert.equal(error.enrichmentBudget, originalBudget);
      return true;
    }
  );
});

test("US enrichment timeout carries the latest durable checkpoint", async () => {
  let triggerTimeout;
  const checkpoint = {
    stage: "correction_sources_acquired",
    searchStrategyVersion: "v17",
    sourceAcquisition: { discovered: 8, fetched: 4, evidenceAccepted: 2 }
  };
  const enrichmentService = {
    enrichCandidate: async (_candidate, context) => {
      await context.onEnrichmentCheckpoint(checkpoint);
      triggerTimeout();
      return new Promise(() => {});
    }
  };

  await assert.rejects(
    runEnrichmentWithTimeout(
      enrichmentService,
      { status: "evidence_pending", enrichmentAttempts: 2 },
      { enrichmentTimeoutSeconds: "180" },
      {
        scheduleTimeout: (callback) => {
          triggerTimeout = callback;
          return 1;
        },
        cancelTimeout: () => {}
      }
    ),
    (error) => {
      assert.equal(error.name, "AbortError");
      assert.equal(error.enrichmentCheckpoint, checkpoint);
      assert.ok(error.enrichmentBudget.totalTimeoutMs > 600000);
      return true;
    }
  );
});
