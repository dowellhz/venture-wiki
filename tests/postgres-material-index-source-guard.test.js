"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresVectorDocumentRepository } = require("../storage/postgres/postgres-vector-document-repository.js");
const { materialIndexSourceVersion } = require("../ingest/material/material-index-source-version.js");
for (const operation of ["write", "cleanup"]) for (const problem of ["changed", "deleted", "wrong-job", "none"]) {
  test(`material vector ${operation} source guard: ${problem}`, async () => {
    const calls = [], source = { id: "source", title: "new" };
    const client = { release() {}, query: async (sql, params) => {
      calls.push(sql);
      if (sql.includes("WITH execution_owner")) return { rows: [{ id: "job" }] };
      if (sql.includes("SELECT job_type")) return { rows: [{ job_type: "material-vector-index", payload: { sourceId: problem === "wrong-job" ? "other" : "source" } }] };
      if (sql.includes("FROM wiki_sources_core")) {
        assert.match(sql, /FOR SHARE/); assert.deepEqual(params, ["source"]);
        return { rows: problem === "deleted" ? [] : [{ data: source }] };
      }
      if (sql.includes("SELECT id FROM wiki_documents")) return { rows: [{ id: "old" }] };
      return { rows: [], rowCount: 1 };
    } };
    const repo = createPostgresVectorDocumentRepository({ getPool: async () => ({ connect: async () => client }), ensureSchema: async () => true });
    const options = { executionLease: { jobId: "job", leaseId: "lease" },
      sourceVersion: materialIndexSourceVersion(problem === "changed" ? { ...source, title: "old" } : source) };
    const result = operation === "write"
      ? await repo.reconcileDocument({ ...options, document: { id: "doc", sourceId: "source" }, chunks: [] })
      : await repo.deleteUnlistedDocumentsBySourceId("source", [], options);
    assert.equal(result.ok, problem === "none");
    assert.equal(calls.some(sql => /^(INSERT|DELETE)/.test(sql.trim())), problem === "none");
    assert.equal(calls.at(-1), problem === "none" ? "COMMIT" : "ROLLBACK");
    if (problem !== "none") assert.equal(result.code, "INDEX_STATE_SOURCE_CHANGED");
  });
}
