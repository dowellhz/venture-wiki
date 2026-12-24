"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresRelationLintSnapshotRepository
} = require("../storage/postgres/content-relation/postgres-relation-lint-snapshot-repository.js");

test("relation lint repository reads active assertions and pending candidates for exact entry ids", async () => {
  const calls = [];
  const repository = createPostgresRelationLintSnapshotRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        calls.push({ sql, params });
        return { rows: [] };
      }
    }
  });

  const result = await repository.readLintRelationRecords({
    entryIds: ["entry_1", "entry_1", "entry_2"]
  });

  assert.deepEqual(result, { relations: [], candidates: [] });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].params, [["entry_1", "entry_2"]]);
  assert.match(calls[0].sql, /assertion\.lifecycle_status = 'active'/);
  assert.match(calls[1].sql, /status = 'pending'/);
  assert.match(calls[1].sql, /owner_id = ANY\(\$1::text\[\]\)/);
});

test("relation lint repository retracts only selected assertions connected to the target entry", async () => {
  let call = null;
  const repository = createPostgresRelationLintSnapshotRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        call = { sql, params };
        return { rows: [{ id: "relation_1" }] };
      }
    }
  });

  const result = await repository.retractEntryAssertionsByIds({
    entryId: "entry_1",
    assertionIds: ["relation_1"]
  });

  assert.equal(result.retracted, 1);
  assert.deepEqual(call.params, ["entry_1", ["relation_1"]]);
  assert.match(call.sql, /node\.canonical_ref_id = \$1/);
  assert.match(call.sql, /assertion\.id = ANY\(\$2::text\[\]\)/);
});
