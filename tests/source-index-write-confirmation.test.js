"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresSourceIndexStateStore } = require("../storage/postgres/indexing/postgres-source-index-state-store.js");
const { materialIndexSourceVersion } = require("../ingest/material/material-index-source-version.js");
for (const mode of ["committed", "rolled-back", "changed", "lease-lost", "target-changed", "read-failed"]) {
  test(`index write receipt loss: ${mode}`, async () => {
    let persisted = { id: "source", archivePath: "/archive" };
    let clients = 0, writes = 0;
    const store = createPostgresSourceIndexStateStore({ stableHash: () => "hash", withClient: async fn => {
      const attempt = ++clients;
      let pending;
      return fn({ query: async (sql, params) => {
        if (attempt === 2 && mode === "read-failed") throw new Error("read unavailable");
        if (sql.includes("WITH execution_owner")) return { rows: attempt === 2 && mode === "lease-lost" ? [] : [{ id: "job" }] };
        if (sql.includes("SELECT job_type")) return { rows: [{ job_type: "material-vector-index", payload: {
          sourceId: attempt === 2 && mode === "target-changed" ? "other" : "source", archivePath: "/archive"
        } }] };
        if (sql.includes("SELECT data")) return { rows: [{ data: structuredClone(persisted) }] };
        if (sql.startsWith("UPDATE")) { writes++; pending = { ...persisted, vectorIndex: JSON.parse(params[1]) }; }
        if (sql === "COMMIT" && attempt === 1) {
          if (mode !== "rolled-back") persisted = pending;
          if (mode === "changed") persisted.vectorIndex.documents = 999;
          throw new Error("commit response lost");
        }
        return { rows: [], rowCount: 1 };
      } });
    } });
    const result = await store.writeSourceVectorIndexState("source", {
      sourceVersion: materialIndexSourceVersion({ id: "source", archivePath: "/archive" }),
      sourceId: "source", jobId: "job", archivePath: "/archive", status: "succeeded", documents: 1, omitted: undefined
    }, { jobId: "job", leaseId: "lease" });
    assert.equal(clients, 2);
    assert.equal(writes, 1, "confirmation must never repeat a write");
    assert.equal(result.ok, mode === "committed");
    if (mode === "committed") assert.equal(result.confirmedByRead, true);
    else assert.equal(result.code, mode === "lease-lost" ? "JOB_EXECUTION_LEASE_LOST"
      : mode === "target-changed" ? "INDEX_STATE_TARGET_CHANGED" : "INDEX_STATE_WRITE_UNCONFIRMED");
  });
}
