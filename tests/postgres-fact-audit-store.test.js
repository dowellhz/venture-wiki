"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresFactAuditStore } = require("../storage/postgres/quality/postgres-fact-audit-store.js");
function fixture(overrides = {}) {
  const snapshot = { entry: { id: "e", type: "公司", status: "已发布", sourceIds: ["s"] }, sources: [{ id: "s", parsedText: "evidence" }] };
  const calls = [];
  const state = { snapshot, jobType: "wiki-lint-fact-audit", late: false, expired: false, ...overrides };
  let fences = 0;
  const client = { query: async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes("execution_owner")) return { rows: ++fences > 1 && state.expired ? [] : [{ id: "j" }] };
    if (sql.includes("SELECT job_type")) return { rows: [{ job_type: state.jobType,
      payload: { entryId: "e", retryDeadline: "2030-01-01T00:00:00Z" }, now: "2026-01-01T00:00:00Z" }] };
    if (sql.includes("entry.data AS entry")) return { rows: [state.snapshot] };
    if (sql.includes("SELECT data FROM wiki_entries")) return { rows: state.snapshot.entry ? [{ data: state.snapshot.entry }] : [] };
    if (sql.includes("SELECT data FROM wiki_sources_core")) return { rows: state.snapshot.sources.map(data => ({ data })) };
    if (sql.includes("INSERT INTO wiki_pipeline")) return { rows: [{ task_id: "result" }] };
    if (sql.includes("AS valid")) return { rows: [{ valid: !state.late }] };
    return { rows: [] };
  } };
  const input = { expectedSnapshot: snapshot, reviews: [{ entryId: "e", hasConflict: false, conflicts: [] }],
    executionLease: { jobId: "j", leaseId: "l" }, jobId: "j" };
  return { calls, input, store: createPostgresFactAuditStore({ withClient: fn => fn(client) }) };
}
test("fact audit stores a completed immutable record with bounded retention and no body rewrite", async () => {
  const f = fixture();
  assert.deepEqual(await f.store.readFactAuditSnapshot("e"), f.input.expectedSnapshot);
  const result = await f.store.persistFactAuditReview(f.input);
  assert.equal(result.ok, true);
  assert.equal(result.record.reviews[0].hasConflict, false);
  assert.equal(result.record.reviewDesignVersion, "wiki-lint-fact-review-v4");
  assert.ok(f.calls.some(call => call.sql.includes("expires_at")));
  assert.equal(f.calls.some(call => /UPDATE wiki_entries|DELETE FROM/.test(call.sql)), false);
});
test("fact audit rejects stale evidence and forged jobs and rolls back post-write lease/deadline expiry", async () => {
  for (const overrides of [{ jobType: "company-directory-classification" }, { expired: true }, { late: true },
    { snapshot: { entry: { id: "e", type: "公司", status: "已发布", sourceIds: ["s"] }, sources: [{ id: "s", parsedText: "changed" }] } }]) {
    const f = fixture(overrides);
    const result = await f.store.persistFactAuditReview(f.input);
    assert.equal(result.ok, false);
    if (overrides.expired || overrides.late) assert.equal(f.calls.at(-1).sql, "ROLLBACK");
    else assert.equal(f.calls.some(call => call.sql.includes("INSERT INTO wiki_pipeline")), false);
  }
});

test("wiki store exposes fact audit snapshot and persistence through its assembled API without opening a database", () => {
  const { createPostgresWikiStore } = require("../storage/postgres/postgres-wiki-store.js");
  const store = createPostgresWikiStore({ databaseUrl: "" });
  assert.equal(typeof store.enqueueFactAuditJob, "function");
  assert.equal(typeof store.readFactAuditTargets, "function");
  assert.equal(typeof store.readFactAuditRouting, "function");
  assert.equal(typeof store.readFactAuditStatusSnapshot, "function");
  assert.equal(typeof store.commitFactAuditFindingReview, "function");
  assert.equal(typeof store.readFactAuditSnapshot, "function");
  assert.equal(typeof store.persistFactAuditReview, "function");
});


test("completed audit reads reject inconsistent durable metadata instead of pretending no result exists", async () => {
  let row = { namespace: "wiki-lint-fact-audit-result-v1", owner_type: "entry", owner_id: "e", status: "completed",
    design_version: "1", input_revision: "revision", data: { jobId: "j", entryId: "e", inputRevision: "revision" } };
  const store = createPostgresFactAuditStore({ withClient: fn => fn({ query: async () => ({ rows: row ? [row] : [] }) }) });
  assert.deepEqual(await store.readFactAuditResult("j"), row.data);
  row.owner_id = "other";
  await assert.rejects(store.readFactAuditResult("j"), error => error.code === "FACT_AUDIT_RESULT_CONFLICT");
  row = null; assert.equal(await store.readFactAuditResult("j"), null);
});

test("fact audit persistence independently rejects invalid model decisions", async () => {
  const f = fixture();
  const result = await f.store.persistFactAuditReview({ ...f.input, reviews: [{ entryId: "e", hasConflict: true, conflicts: [] }] });
  assert.equal(result.code, "FACT_AUDIT_REVIEW_INVALID");
  assert.equal(f.calls.length, 0);
});
