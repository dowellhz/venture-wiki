const assert = require("node:assert/strict");
const test = require("node:test");

test("legacy data governance parses budgets and domains", async () => {
  const { parseArgs } = await import("../scripts/legacy-data-governance-check.mjs");

  const options = parseArgs([
    "--domain", "all",
    "--limit", "20",
    "--fail-on", "repairable",
    "--max-repairable", "0",
    "--exit-readiness",
    "--observation-file", "data/legacy.jsonl",
    "--observation-window-days", "10",
    "--observation-min-count", "3",
    "--observation-now", "2026-07-08T00:00:00.000Z",
    "--summary-only"
  ], {});

  assert.equal(options.domain, "all");
  assert.equal(options.limit, 20);
  assert.equal(options.failOn, "repairable");
  assert.equal(options.maxRepairable, 0);
  assert.equal(options.exitReadiness, true);
  assert.equal(options.observationFile, "data/legacy.jsonl");
  assert.equal(options.observationWindowDays, 10);
  assert.equal(options.observationMinCount, 3);
  assert.equal(options.observationNow, "2026-07-08T00:00:00.000Z");
  assert.equal(options.summaryOnly, true);
});

test("legacy data governance counts repairable repairs once when enforcing budget", async () => {
  const { evaluateLegacyGovernance } = await import("../scripts/legacy-data-governance-check.mjs");

  const result = evaluateLegacyGovernance({
    options: { domain: "all", limit: 100, failOn: "blocking", maxRepairable: 1 },
    audit: {
      ok: true,
      checked: 10,
      summary: { blocking: 0, repairable: 2, info: 0, repairs: 1 }
    },
    dryRun: { ok: true, checked: 10, changed: 1 }
  });

  assert.equal(result.ok, false);
  assert.equal(result.repairableDebt, 2);
  assert.equal(result.debtOverBudget, true);
  assert.match(result.guidance, /backfill/i);
});

test("legacy data governance prefers dry-run planned repairs over applied changes", async () => {
  const { evaluateLegacyGovernance } = await import("../scripts/legacy-data-governance-check.mjs");

  const result = evaluateLegacyGovernance({
    options: { domain: "source-link", limit: 100, failOn: "blocking" },
    audit: {
      ok: true,
      checked: 10,
      summary: { blocking: 0, repairable: 2, info: 0, repairs: 2 }
    },
    dryRun: { ok: true, checked: 10, planned: 2, changed: 0 }
  });

  assert.equal(result.dryRunChanged, 2);
  assert.equal(result.backfillDryRun.planned, 2);
});

test("legacy data governance uses injected runners and returns compact summary", async () => {
  const { runLegacyDataGovernanceCheck } = await import("../scripts/legacy-data-governance-check.mjs");
  const calls = [];

  const result = await runLegacyDataGovernanceCheck({
    domain: "all",
    limit: 5,
    summaryOnly: true,
    auditRunner: async (options) => {
      calls.push(["audit", options]);
      return { ok: true, domain: "all", checked: 1, domains: [{ domain: "company-profile", ok: true, checked: 1, summary: { blocking: 0, repairable: 0, info: 0, repairs: 0 } }] };
    },
    backfillRunner: async (options) => {
      calls.push(["backfill", options]);
      return { ok: true, domain: "all", checked: 1, changed: 0, domains: [{ domain: "company-profile", ok: true, checked: 1, changed: 0 }] };
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.audit.domains[0].domain, "company-profile");
  assert.equal(result.backfillDryRun.changed, 0);
  assert.equal(calls[0][1].summaryOnly, true);
  assert.equal(calls[1][1].apply, false);
});

test("legacy data governance check can read observation file for exit readiness", async () => {
  const { runLegacyDataGovernanceCheck } = await import("../scripts/legacy-data-governance-check.mjs");
  const observationLines = [
    JSON.stringify({ at: "2026-07-07T00:00:00.000Z", domain: "company-profile", blockingDebt: 0, repairableDebt: 0, dryRunChanged: 0, ok: true }),
    JSON.stringify({ at: "2026-07-08T00:00:00.000Z", domain: "company-profile", blockingDebt: 0, repairableDebt: 0, dryRunChanged: 0, ok: true })
  ].join("\n");

  const result = await runLegacyDataGovernanceCheck({
    domain: "company-profile",
    exitReadiness: true,
    observationFile: "observations.jsonl",
    observationWindowDays: 14,
    observationMinCount: 2,
    observationNow: "2026-07-08T00:00:00.000Z",
    readText: async () => observationLines,
    auditRunner: async () => ({ ok: true, domain: "company-profile", checked: 2, summary: { blocking: 0, repairable: 0, info: 0, repairs: 0 } }),
    backfillRunner: async () => ({ ok: true, domain: "company-profile", checked: 2, changed: 0 })
  });

  assert.equal(result.exitReadiness.domains[0].exitReady, true);
});

test("legacy data governance reports exit readiness gates per domain", async () => {
  const { evaluateLegacyGovernance } = await import("../scripts/legacy-data-governance-check.mjs");

  const result = evaluateLegacyGovernance({
    options: {
      domain: "source-link",
      limit: 100,
      failOn: "blocking",
      exitReadiness: true,
      observation: { "source-link": { satisfied: false, windowDays: 14, count: 4 } }
    },
    audit: {
      ok: true,
      domain: "source-link",
      checked: 10,
      summary: { blocking: 0, repairable: 0, info: 0, repairs: 0 }
    },
    dryRun: { ok: true, domain: "source-link", checked: 10, changed: 0 }
  });

  assert.equal(result.ok, true);
  assert.equal(result.exitReadiness.ready, false);
  assert.equal(result.exitReadiness.domains[0].lifecycleStatus, "observing");
  assert.deepEqual(result.exitReadiness.domains[0].missingGates, ["observation_window_satisfied"]);
});

test("legacy data governance exit readiness fails on deterministic debt", async () => {
  const { evaluateDomainExitReadiness } = await import("../scripts/legacy-data-governance-check.mjs");

  const result = evaluateDomainExitReadiness({
    domain: "company-profile",
    audit: { summary: { blocking: 1, repairable: 2, info: 0, repairs: 3 } },
    dryRun: { changed: 4 },
    observation: { satisfied: true, windowDays: 14, count: 7 }
  });

  assert.equal(result.exitReady, false);
  assert.ok(result.missingGates.includes("no_blocking_debt"));
  assert.ok(result.missingGates.includes("no_repairable_debt"));
  assert.ok(result.missingGates.includes("no_dry_run_changes"));
});

test("legacy data governance exit readiness can pass when all gates are satisfied", async () => {
  const { evaluateDomainExitReadiness } = await import("../scripts/legacy-data-governance-check.mjs");

  const result = evaluateDomainExitReadiness({
    domain: "legacy-job-state",
    audit: { summary: { blocking: 0, repairable: 0, info: 0, repairs: 0 } },
    dryRun: { changed: 0 },
    observation: { satisfied: true, windowDays: 14, count: 7 }
  });

  assert.equal(result.exitReady, true);
  assert.deepEqual(result.missingGates, []);
});
