const assert = require("node:assert/strict");
const test = require("node:test");

test("legacy governance observe parses defaults and overrides", async () => {
  const { parseArgs } = await import("../scripts/legacy-data-governance-observe.mjs");

  const options = parseArgs([
    "--domain", "source-link",
    "--limit", "20",
    "--fail-on", "repairable",
    "--max-repairable", "0",
    "--output", "tmp/observations.jsonl",
    "--window-days", "10",
    "--min-count", "3",
    "--now", "2026-07-08T00:00:00.000Z",
    "--no-append"
  ], {});

  assert.equal(options.domain, "source-link");
  assert.equal(options.limit, 20);
  assert.equal(options.failOn, "repairable");
  assert.equal(options.maxRepairable, 0);
  assert.equal(options.output, "tmp/observations.jsonl");
  assert.equal(options.windowDays, 10);
  assert.equal(options.minCount, 3);
  assert.equal(options.now, "2026-07-08T00:00:00.000Z");
  assert.equal(options.append, false);
});

test("legacy governance observe appends current check and evaluates readiness", async () => {
  const { runLegacyDataGovernanceObserve } = await import("../scripts/legacy-data-governance-observe.mjs");
  const appended = [];
  const ensured = [];

  const result = await runLegacyDataGovernanceObserve({
    domain: "source-link",
    limit: 10,
    output: "data/observations.jsonl",
    now: "2026-07-08T00:00:00.000Z",
    windowDays: 14,
    minCount: 1,
    readText: async () => "",
    appendText: async (file, text) => appended.push({ file, text }),
    ensureDir: async (dir) => ensured.push(dir),
    governanceRunner: async (options) => ({
      ok: true,
      domain: options.domain,
      checked: 3,
      blockingDebt: 0,
      repairableDebt: 0,
      dryRunChanged: 0,
      audit: {
        ok: true,
        checked: 3,
        summary: { blocking: 0, repairable: 0, info: 0, repairs: 0 },
        domains: [{ domain: "source-link", ok: true, checked: 3, summary: { blocking: 0, repairable: 0, info: 0, repairs: 0 } }]
      },
      backfillDryRun: {
        ok: true,
        checked: 3,
        changed: 0,
        domains: [{ domain: "source-link", ok: true, checked: 3, changed: 0 }]
      },
      exitReadiness: {
        ready: false,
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
    })
  });

  assert.equal(result.ok, true);
  assert.equal(result.executionOk, true);
  assert.equal(result.appended, 1);
  assert.equal(result.observation.ready, true);
  assert.equal(result.exitReadiness.ready, true);
  assert.deepEqual(ensured, ["data"]);
  assert.equal(appended[0].file, "data/observations.jsonl");
  assert.match(appended[0].text, /source-link/);
});

test("legacy governance observe can evaluate without writing", async () => {
  const { runLegacyDataGovernanceObserve } = await import("../scripts/legacy-data-governance-observe.mjs");

  const result = await runLegacyDataGovernanceObserve({
    domain: "company-profile",
    output: "data/observations.jsonl",
    now: "2026-07-08T00:00:00.000Z",
    windowDays: 14,
    minCount: 1,
    append: false,
    readText: async () => "",
    appendText: async () => {
      throw new Error("append should not run");
    },
    governanceRunner: async () => ({
      ok: true,
      domain: "company-profile",
      audit: { ok: true, checked: 1, summary: { blocking: 0, repairable: 0, info: 0, repairs: 0 } },
      backfillDryRun: { ok: true, checked: 1, changed: 0 },
      exitReadiness: {
        domains: [{
          domain: "company-profile",
          metrics: { blockingDebt: 0, repairableDebt: 0, dryRunChanged: 0 },
          exitCriteria: {
            no_blocking_debt: true,
            no_repairable_debt: true,
            no_dry_run_changes: true
          }
        }]
      }
    })
  });

  assert.equal(result.appended, 0);
  assert.equal(result.observation.ready, true);
  assert.equal(result.executionOk, true);
});

test("legacy governance observation execution succeeds before retirement readiness is met", async () => {
  const { runLegacyDataGovernanceObserve } = await import("../scripts/legacy-data-governance-observe.mjs");
  const appended = [];
  const result = await runLegacyDataGovernanceObserve({
    domain: "company-profile",
    output: "data/observations.jsonl",
    now: "2026-07-08T00:00:00.000Z",
    windowDays: 14,
    minCount: 7,
    readText: async () => "",
    appendText: async (_file, text) => appended.push(text),
    ensureDir: async () => {},
    governanceRunner: async () => ({
      ok: true,
      domain: "company-profile",
      audit: { ok: true, checked: 1, summary: { blocking: 0, repairable: 0, info: 0, repairs: 0 } },
      backfillDryRun: { ok: true, checked: 1, changed: 0 },
      exitReadiness: {
        domains: [{
          domain: "company-profile",
          metrics: { blockingDebt: 0, repairableDebt: 0, dryRunChanged: 0 },
          exitCriteria: {
            no_blocking_debt: true,
            no_repairable_debt: true,
            no_dry_run_changes: true
          }
        }]
      }
    })
  });

  assert.equal(result.ok, false, "retirement readiness remains false until the observation window matures");
  assert.equal(result.executionOk, true, "a recorded observation is a successful timer execution");
  assert.equal(result.appended, 1);
  assert.equal(appended.length, 1);
});
