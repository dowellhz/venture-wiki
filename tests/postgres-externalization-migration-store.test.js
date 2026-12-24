"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresExternalizationMigrationStore
} = require("../storage/postgres/migration/postgres-externalization-migration-store.js");

test("job result externalization migration can read only jobs", async () => {
  const store = createPostgresExternalizationMigrationStore({
    collection: "jobs",
    readJobs: async () => [{ id: "job_1" }],
    isEnabled: () => true
  });

  assert.deepEqual(await store.readMaintenanceCollection("jobs"), [{ id: "job_1" }]);
  await assert.rejects(
    store.readMaintenanceCollection("sources"),
    { code: "MIGRATION_COLLECTION_OUT_OF_SCOPE" }
  );
  assert.equal(store.query, undefined);
  assert.equal(store.readState, undefined);
});

test("source content externalization migration reads only the declared table", async () => {
  const calls = [];
  const store = createPostgresExternalizationMigrationStore({
    collection: "sources",
    query: async (sql) => {
      calls.push(sql);
      return { rows: [{ data: { id: "source_1" } }] };
    },
    isEnabled: () => true
  });

  assert.deepEqual(await store.readMaintenanceCollection("sources"), [{ id: "source_1" }]);
  assert.match(calls[0], /FROM wiki_sources_core/);
  assert.doesNotMatch(calls[0], /wiki_entries|wiki_jobs/);
  assert.equal(store.query, undefined);
  assert.equal(store.readState, undefined);
});
