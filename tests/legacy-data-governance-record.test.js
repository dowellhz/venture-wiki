const assert = require("node:assert/strict");
const test = require("node:test");

test("legacy governance record builds records from exit readiness output", async () => {
  const { buildObservationRecords } = await import("../scripts/legacy-data-governance-record.mjs");

  const records = buildObservationRecords({
    exitReadiness: {
      domains: [{
        domain: "source-link",
        metrics: { blockingDebt: 0, repairableDebt: 0, dryRunChanged: 0 },
        exitCriteria: {
          no_blocking_debt: true,
          no_repairable_debt: true,
          no_dry_run_changes: true
        }
      }]
    }
  }, { now: "2026-07-08T00:00:00.000Z" });

  assert.deepEqual(records, [{
    at: "2026-07-08T00:00:00.000Z",
    domain: "source-link",
    blockingDebt: 0,
    repairableDebt: 0,
    dryRunChanged: 0,
    ok: true
  }]);
});

test("legacy governance record does not count repair entries twice", async () => {
  const { buildObservationRecords } = await import("../scripts/legacy-data-governance-record.mjs");

  const records = buildObservationRecords({
    domain: "person-derived",
    audit: { summary: { blocking: 0, repairable: 4, info: 0, repairs: 4 } },
    backfillDryRun: { changed: 4 }
  }, { now: "2026-07-08T00:00:00.000Z" });

  assert.equal(records[0].repairableDebt, 4);
});

test("legacy governance observation window detects insufficient records", async () => {
  const { evaluateObservationWindow } = await import("../scripts/legacy-data-governance-record.mjs");

  const result = evaluateObservationWindow([
    { at: "2026-07-08T00:00:00.000Z", domain: "source-link", blockingDebt: 0, repairableDebt: 0, dryRunChanged: 0, ok: true }
  ], { now: "2026-07-08T00:00:00.000Z", windowDays: 14, minCount: 2 });

  assert.equal(result.ready, false);
  assert.equal(result.domains[0].satisfied, false);
  assert.equal(result.domains[0].count, 1);
});

test("legacy governance observation window fails when debt appears in window", async () => {
  const { evaluateObservationWindow } = await import("../scripts/legacy-data-governance-record.mjs");

  const result = evaluateObservationWindow([
    { at: "2026-07-07T00:00:00.000Z", domain: "source-link", blockingDebt: 0, repairableDebt: 0, dryRunChanged: 0, ok: true },
    { at: "2026-07-08T00:00:00.000Z", domain: "source-link", blockingDebt: 0, repairableDebt: 1, dryRunChanged: 0, ok: false }
  ], { now: "2026-07-08T00:00:00.000Z", windowDays: 14, minCount: 2 });

  assert.equal(result.ready, false);
  assert.equal(result.domains[0].failing, 1);
});

test("legacy governance observation window passes with enough clean records", async () => {
  const { evaluateObservationWindow } = await import("../scripts/legacy-data-governance-record.mjs");

  const result = evaluateObservationWindow([
    { at: "2026-07-07T00:00:00.000Z", domain: "source-link", blockingDebt: 0, repairableDebt: 0, dryRunChanged: 0, ok: true },
    { at: "2026-07-08T00:00:00.000Z", domain: "source-link", blockingDebt: 0, repairableDebt: 0, dryRunChanged: 0, ok: true }
  ], { now: "2026-07-08T00:00:00.000Z", windowDays: 14, minCount: 2 });

  assert.equal(result.ready, true);
  assert.equal(result.domains[0].satisfied, true);
});

test("legacy governance record appends observations through injected IO", async () => {
  const { runLegacyDataGovernanceRecord } = await import("../scripts/legacy-data-governance-record.mjs");
  const files = new Map([
    ["input.json", JSON.stringify({
      domain: "source-link",
      audit: { summary: { blocking: 0, repairable: 0, info: 0, repairs: 0 } },
      backfillDryRun: { changed: 0 }
    })]
  ]);
  const appended = [];

  const result = await runLegacyDataGovernanceRecord({
    input: "input.json",
    output: "observations.jsonl",
    now: "2026-07-08T00:00:00.000Z",
    windowDays: 14,
    minCount: 1,
    readText: async (file) => files.get(file) || "",
    appendText: async (file, text) => appended.push({ file, text })
  });

  assert.equal(result.appended, 1);
  assert.equal(result.ok, true);
  assert.equal(appended[0].file, "observations.jsonl");
  assert.match(appended[0].text, /source-link/);
});
