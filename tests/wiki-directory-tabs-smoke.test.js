"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("wiki directory smoke waits for a bounded person readiness window", async () => {
  const { collectPersonReadinessSamples } = await import("../scripts/smoke-wiki-directory-tabs.mjs");
  const delays = [];

  const samples = await collectPersonReadinessSamples(null, "人物", {
    clickIndex: 1,
    initialWaitMs: 1800,
    timeoutMs: 3000,
    pollIntervalMs: 500,
    samples: [{ personReady: false }]
  }, {
    async sampleAfter(_page, clickedType, delayMs, options) {
      delays.push(delayMs);
      return {
        clickedType,
        clickIndex: options.clickIndex,
        personReady: delays.length === 2,
        backendDisconnected: false
      };
    }
  });

  assert.deepEqual(delays, [500, 500]);
  assert.equal(samples.length, 2);
  assert.equal(samples[1].personReady, true);
  assert.equal(samples.every((sample) => sample.readinessProbe), true);
});

test("wiki directory smoke accepts a loaded empty person directory", async () => {
  const { evaluateDirectorySample } = await import("../scripts/smoke-wiki-directory-tabs.mjs");

  const sample = evaluateDirectorySample({
    clickedType: "人物",
    stateType: "人物",
    activeType: "人物",
    detailHasClickedType: true,
    revisiting: false,
    companyListLoading: false,
    personLoading: false,
    personSummaryPresent: true,
    personTotal: 0,
    personListPresent: false,
    personRows: 0,
    backendDisconnected: false
  });

  assert.equal(sample.personReady, true);
  assert.equal(sample.ok, true);
});

test("wiki directory smoke marks the final person sample when readiness times out", async () => {
  const { markPersonReadiness } = await import("../scripts/smoke-wiki-directory-tabs.mjs");
  const samples = [
    { clickedType: "人物", clickIndex: 1, personReady: false, ok: true },
    { clickedType: "人物", clickIndex: 1, personReady: false, ok: true }
  ];

  markPersonReadiness(samples);

  assert.equal(samples[0].ok, true);
  assert.equal(samples[1].personReadinessTimeout, true);
  assert.equal(samples[1].ok, false);
});

test("wiki directory smoke exposes configurable person readiness timing", async () => {
  const { readOptions } = await import("../scripts/smoke-wiki-directory-tabs.mjs");

  const options = readOptions([], {
    WIKI_SMOKE_PERSON_READINESS_TIMEOUT_MS: "12000",
    WIKI_SMOKE_PERSON_READINESS_POLL_INTERVAL_MS: "750"
  });

  assert.equal(options.personReadinessTimeoutMs, 12000);
  assert.equal(options.personReadinessPollIntervalMs, 750);
});
