const assert = require("node:assert/strict");
const test = require("node:test");

test("legacy governance retirement report parses observation options", async () => {
  const { parseArgs } = await import("../scripts/legacy-governance-retirement-report.mjs");

  const options = parseArgs([
    "--domain", "all",
    "--observation-file", "data/observations.jsonl",
    "--observation-window-days", "10",
    "--observation-min-count", "3",
    "--observation-now", "2026-07-08T00:00:00.000Z",
    "--fail-on-blocked"
  ], {});

  assert.equal(options.domain, "all");
  assert.equal(options.observationFile, "data/observations.jsonl");
  assert.equal(options.observationWindowDays, 10);
  assert.equal(options.observationMinCount, 3);
  assert.equal(options.observationNow, "2026-07-08T00:00:00.000Z");
  assert.equal(options.failOnBlocked, true);
});

test("legacy governance retirement report separates ready and blocked domains", async () => {
  const { buildRetirementReport } = await import("../scripts/legacy-governance-retirement-report.mjs");

  const report = buildRetirementReport({
    ok: true,
    exitReadiness: {
      domains: [
        {
          domain: "source-link",
          lifecycleStatus: "observing",
          exitReady: true,
          missingGates: [],
          metrics: { observationCount: 7 }
        },
        {
          domain: "company-profile",
          lifecycleStatus: "observing",
          exitReady: false,
          missingGates: ["observation_window_satisfied"],
          metrics: { observationCount: 1 }
        },
        {
          domain: "report-entry",
          lifecycleStatus: "retired",
          exitReady: true,
          missingGates: [],
          metrics: { observationCount: 7 }
        }
      ]
    }
  });

  assert.equal(report.ok, true);
  assert.equal(report.ready, false);
  assert.deepEqual(report.readyToRetire, ["source-link"]);
  assert.deepEqual(report.alreadyRetired, ["report-entry"]);
  assert.equal(report.blocked[0].domain, "company-profile");
  assert.deepEqual(report.blocked[0].missingGates, ["observation_window_satisfied"]);
});
