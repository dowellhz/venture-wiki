"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const {
  createPostgresContentRelationCleanupRepository
} = require("../storage/postgres/content-relation/postgres-content-relation-cleanup-repository.js");
const {
  parseArgs,
  runCleanup
} = require("../scripts/migrations/20260717-cleanup-content-relation-non-entities.js");

test("content relation cleanup is dry-run by default", async () => {
  assert.deepEqual(parseArgs([]), { execute: false, expectedCommit: "" });
  assert.deepEqual(parseArgs([
    "--execute", "--expected-commit", "abc"
  ]), { execute: true, expectedCommit: "abc" });

  const result = await runCleanup({
    repository: {
      inspectDisallowedEntities: async () => Result.ok({
        counts: { assertions: 2, candidates: 1, projectionRuns: 1, nodes: 3 }
      }),
      removeDisallowedEntities: async () => assert.fail("dry-run must not delete")
    },
    options: { execute: false }
  });

  assert.equal(result.dryRun, true);
  assert.equal(result.counts.assertions, 2);
});

test("content relation cleanup deletes through one repository transaction", async () => {
  const calls = [];
  const client = {
    query: async (sql) => {
      calls.push(String(sql).trim());
      if (/^DELETE FROM/.test(String(sql).trim())) return { rowCount: 1, rows: [{ id: "x" }] };
      return { rows: [] };
    }
  };
  const repository = createPostgresContentRelationCleanupRepository({
    postgresWikiStore: {
      withClient: async (callback) => callback(client)
    }
  });

  const result = await runCleanup({
    repository,
    options: { execute: true }
  });

  assert.equal(result.dryRun, false);
  assert.deepEqual(result.counts, {
    assertions: 1,
    candidates: 1,
    projectionRuns: 1,
    nodes: 1
  });
  assert.equal(calls[0], "BEGIN");
  assert.equal(calls.at(-1), "COMMIT");
});
