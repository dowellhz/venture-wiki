"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresClassificationRetryStore } = require("../storage/postgres/company/postgres-classification-retry-store.js");
const { decideClassificationRetry } = require("../company/company-directory-classification-retry-policy.js");

test("classification retry reads persisted parent, inserts once, preserves terminal child and rolls back lost ownership", async () => {
  for (const expired of [false, true]) {
    const parent = { id: "parent", type: "company-directory-classification", payload: { entryId: "entry", attempt: 1 },
      checkpoint: { companyDirectoryClassification: { taskId: "business" } } };
    let child = null;
    let fences = 0;
    const calls = [];
    const client = { query: async (sql, args) => {
      calls.push(sql);
      if (sql.includes("execution_owner")) return { rows: ++fences > 1 && expired ? [] : [{ id: "parent" }] };
      if (sql.includes("SELECT clock_timestamp")) return { rows: [{ at: "2026-09-29T00:00:00Z" }] };
      if (sql.includes("SELECT *") && args[0] === "parent") return { rows: [parent] };
      if (sql.includes("INSERT INTO")) {
        if (child) return { rows: [] };
        child = { ...JSON.parse(args[3]), job_type: "company-directory-classification" };
        return { rows: [child] };
      }
      if (sql.includes("SELECT *")) return { rows: [child] };
      return { rows: [] };
    } };
    const store = createPostgresClassificationRetryStore({ withClient: fn => fn(client), mapJobRow: row => row });
    const run = () => store.enqueueClassificationRetry({ jobId: "parent", leaseId: "lease" }, { decideRetry: decideClassificationRetry });
    const first = await run();
    assert.equal(first.ok, !expired);
    if (expired) { assert.equal(calls.at(-1), "ROLLBACK"); continue; }
    child.status = "completed";
    const second = await run();
    assert.equal(second.duplicate, true);
    assert.equal(second.job.status, "completed");
    assert.deepEqual(second.job.checkpoint, parent.checkpoint);
    assert.equal(calls.some(sql => sql.includes("UPDATE wiki_jobs")), false);
  }
});

test("classification retry rejects a stable child id with conflicting immutable identity", async () => {
  const parent = { id: "parent", type: "company-directory-classification", payload: {
    entryId: "entry", sourceSignature: "current", attempt: 1, retryLimit: 2
  }, checkpoint: { companyDirectoryClassification: { taskId: "business" } } };
  let expectedChild;
  const conflicting = { id: "child", job_type: "company-directory-classification", status: "completed",
    payload: { entryId: "entry", sourceSignature: "stale", attempt: 2, retryLimit: 99,
      retryOfJobId: "parent" }, checkpoint: { companyDirectoryClassification: { taskId: "other" } } };
  const client = { query: async (sql, args) => {
    if (sql.includes("execution_owner")) return { rows: [{ id: "parent" }] };
    if (sql.includes("SELECT clock_timestamp")) return { rows: [{ at: "2026-09-29T00:00:00Z" }] };
    if (sql.includes("SELECT *") && args[0] === "parent") return { rows: [parent] };
    if (sql.includes("INSERT INTO")) {
      expectedChild = JSON.parse(args[3]);
      return { rows: [] };
    }
    if (sql.includes("SELECT *")) return { rows: [conflicting] };
    return { rows: [] };
  } };
  const store = createPostgresClassificationRetryStore({ withClient: fn => fn(client), mapJobRow: row => row });
  const result = await store.enqueueClassificationRetry({ jobId: "parent", leaseId: "lease" }, {
    decideRetry: decideClassificationRetry
  });
  assert.equal(result.code, "CLASSIFICATION_RETRY_CONFLICT");
  assert.equal(expectedChild.payload.sourceSignature, "current");
  assert.equal(expectedChild.checkpoint.companyDirectoryClassification.taskId, "business");
});
