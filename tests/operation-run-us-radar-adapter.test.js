"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  adaptUsCompanyRadarRuns
} = require("../operations/operation-run-us-radar-adapter.js");

test("US radar adapter exposes domain scan results without inventing commands", () => {
  const [run] = adaptUsCompanyRadarRuns({
    usCompanyRadar: {
      runs: [{
        id: "us_run_1",
        reason: "schedule",
        status: "succeeded",
        startedAt: "2026-07-31T08:00:00.000Z",
        finishedAt: "2026-07-31T08:02:00.000Z",
        found: 7,
        stored: 5,
        enriched: 4,
        autoLinked: 1,
        autoPublished: 2
      }]
    }
  });

  assert.equal(run.id, "us_company_radar:us_run_1");
  assert.equal(run.state, "completed");
  assert.equal(run.outcome, "completed");
  assert.equal(run.blocking, false);
  assert.match(run.message, /自动入库 2 条/);
  assert.deepEqual(run.metrics, {
    found: 7,
    stored: 5,
    enriched: 4,
    autoLinked: 1,
    autoPublished: 2
  });
  assert.deepEqual(run.actions, [{
    id: "open_view:us-radar",
    type: "open_view",
    targetId: "us-radar",
    label: "查看海外融资雷达"
  }]);
});

test("US radar adapter marks failed scans as execution failures", () => {
  const [run] = adaptUsCompanyRadarRuns({
    runs: [{
      id: "us_run_failed",
      status: "failed",
      error: "Bing request timeout"
    }]
  });

  assert.equal(run.state, "failed");
  assert.equal(run.outcome, "execution_failed");
  assert.equal(run.blocking, true);
  assert.equal(run.message, "Bing request timeout");
});

test("queued overseas scan leaves publication counts to candidate processing", () => {
  const [run] = adaptUsCompanyRadarRuns({
    runs: [{ id: "queued-processing", status: "succeeded", found: 4, autoPublished: 0, processingMode: "queued" }]
  });
  assert.match(run.message, /入库由后台处理/);
  assert.equal(Object.hasOwn(run.metrics, "autoPublished"), false);
});
