"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  parseArgs,
  runMigration
} = require("../scripts/migrate-legacy-research-graph-relations.js");

test("legacy report migration CLI defaults to dry-run and parses guarded execute", () => {
  assert.deepEqual(parseArgs([]), {
    execute: false,
    limit: 100,
    offset: 0,
    expectedCommit: ""
  });
  assert.deepEqual(parseArgs([
    "--execute",
    "--limit", "20",
    "--offset", "4",
    "--expected-commit", "abc"
  ]), {
    execute: true,
    limit: 20,
    offset: 4,
    expectedCommit: "abc"
  });
});

test("legacy report migration dry-run aggregates report previews without writes", async () => {
  let writes = 0;
  let output = "";
  const result = await runMigration({
    service: {
      listTargets: async () => ["report_1", "report_2"],
      previewReport: async (entryId) => ({
        ok: true,
        entryId,
        title: entryId,
        assertions: 3,
        evidence: 3
      }),
      migrateReport: async () => {
        writes += 1;
        return { ok: true };
      }
    },
    options: { execute: false, limit: 100, offset: 0 },
    output: (value) => { output = value; }
  });
  assert.equal(result.dryRun, true);
  assert.equal(result.reports, 2);
  assert.equal(result.assertions, 6);
  assert.equal(writes, 0);
  assert.match(output, /"reports": 2/);
});
