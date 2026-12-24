"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresSourceIndexStateStore } = require("../storage/postgres/indexing/postgres-source-index-state-store.js");
const { runMaterialVectorIndexJob } = require("../ingest/material/material-vector-index-job.js");
const { materialIndexSourceVersion } = require("../ingest/material/material-index-source-version.js");
const sourceSnapshot = { id: "source", title: "concurrent edit", unrelated: 42, archivePath: "/archive" };
const lease = { jobId: "job", leaseId: "lease" };
const state = { sourceVersion: materialIndexSourceVersion(sourceSnapshot), jobId: "job", sourceId: "source", archivePath: "/archive", status: "running" };
function fixture({ lostAt = 0, missing = false, target = "source", previous = undefined } = {}) {
  let checks = 0;
  const calls = [], hashes = [];
  const store = createPostgresSourceIndexStateStore({
    stableHash: source => { hashes.push(source); return "hash"; },
    withClient: async fn => fn({ query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes("WITH execution_owner")) return { rows: ++checks === lostAt ? [] : [{ id: "job" }] };
      if (sql.includes("SELECT job_type")) return { rows: [{ job_type: "material-vector-index", payload: { sourceId: target, archivePath: "/archive" } }] };
      if (sql.includes("SELECT data")) return { rows: missing ? [] : [{ data: { id: "source", title: "concurrent edit", unrelated: 42, vectorIndex: previous, archivePath: "/archive" } }] };
      return { rows: [{ id: "source" }], rowCount: 1 };
    } })
  });
  return { store, calls, hashes };
}
test("source index state preserves concurrent source fields and updates only index state", async () => {
  const f = fixture();
  assert.equal((await f.store.writeSourceVectorIndexState("source", state, lease)).ok, true);
  assert.equal(f.hashes[0].title, "concurrent edit");
  assert.equal(f.hashes[0].unrelated, 42);
  assert.deepEqual(f.hashes[0].vectorIndex, { ...state, executionLeaseId: lease.leaseId });
  const update = f.calls.find(call => call.sql.startsWith("UPDATE"));
  assert.match(update.sql, /jsonb_set/);
  assert.deepEqual(JSON.parse(update.params[1]), { ...state, executionLeaseId: lease.leaseId });
  assert.equal(f.calls.at(-1).sql, "COMMIT");
});
for (const lostAt of [1, 2, 3]) test(`source state rolls back lease loss at check ${lostAt}`, async () => {
  const f = fixture({ lostAt });
  assert.equal((await f.store.writeSourceVectorIndexState("source", state, lease)).code, "JOB_EXECUTION_LEASE_LOST");
  assert.equal(f.calls.at(-1).sql, "ROLLBACK");
  assert.equal(f.calls.some(call => call.sql.startsWith("UPDATE")), lostAt === 3);
});
for (const options of [{ missing: true }, { target: "different" }]) test(`source state rejects missing or mismatched target ${JSON.stringify(options)}`, async () => {
  const f = fixture(options);
  assert.equal((await f.store.writeSourceVectorIndexState("source", state, lease)).code, "INDEX_STATE_TARGET_CHANGED");
  assert.equal(f.calls.some(call => call.sql.startsWith("UPDATE")), false);
});
test("source state requires a lease and matching status identity", async () => {
  const f = fixture();
  assert.equal((await f.store.writeSourceVectorIndexState("source", state)).ok, false);
  assert.equal((await f.store.writeSourceVectorIndexState("source", { ...state, sourceId: "other" }, lease)).ok, false);
  assert.equal(f.calls.length, 0);
});
test("worker stops before embedding when source state persistence is rejected", async () => {
  let calls = 0;
  await assert.rejects(runMaterialVectorIndexJob({
    job: { id: "job", payload: { sourceId: "source", archivePath: "/archive" } }, context: { executionLease: lease },
    materialVectorIndexer: { indexArchivedMaterial: async () => { calls++; } },
    writeSourceVectorIndexState: async () => ({ ok: false, error: "lost", code: "JOB_EXECUTION_LEASE_LOST" })
  }), error => error.code === "JOB_EXECUTION_LEASE_LOST");
  assert.equal(calls, 0);
});
test("worker does not overwrite failed state after completion write loses ownership", async () => {
  const writes = [];
  await assert.rejects(runMaterialVectorIndexJob({
    job: { id: "job", payload: { sourceId: "source", archivePath: "/archive" } }, context: { executionLease: lease },
    materialVectorIndexer: { indexArchivedMaterial: async () => ({ ok: true }) },
    writeSourceVectorIndexState: async (_id, value, supplied) => {
      assert.equal(supplied, lease); writes.push(value.status);
      return writes.length === 1 ? { ok: true } : { ok: false, error: "lost", code: "JOB_EXECUTION_LEASE_LOST" };
    }
  }), error => error.code === "JOB_EXECUTION_LEASE_LOST");
  assert.deepEqual(writes, ["running", "succeeded"]);
});

test("source state store rejects terminal regression and replays identical result without UPDATE", async () => {
  const completed = { ...state, status: "succeeded", executionLeaseId: lease.leaseId };
  const f = fixture({ previous: completed });
  assert.equal((await f.store.writeSourceVectorIndexState("source", { ...state, status: "failed" }, lease)).code, "INDEX_STATE_TERMINAL");
  assert.equal(f.calls.at(-1).sql, "ROLLBACK");
  assert.equal((await f.store.writeSourceVectorIndexState("source", completed, lease)).replayed, true);
  assert.equal(f.calls.some(call => call.sql.startsWith("UPDATE")), false);
});

test("source version change rejects state updates before mutation", async () => {
  const f = fixture();
  const result = await f.store.writeSourceVectorIndexState("source", { ...state,
    sourceVersion: materialIndexSourceVersion({ ...sourceSnapshot, title: "old title" }) }, lease);
  assert.equal(result.code, "INDEX_STATE_SOURCE_CHANGED");
  assert.equal(f.calls.some(call => call.sql.startsWith("UPDATE")), false);
});
