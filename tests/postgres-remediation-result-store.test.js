"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRemediationResultStore } = require("../storage/postgres/quality/postgres-remediation-result-store.js");
const { remediationInputRevision } = require("../quality/wiki-lint-remediation-queue-policy.js");
const { remediationJobId } = require("../quality/wiki-lint-remediation-chain.js");
function fixture(overrides = {}) {
  const snapshot = { entry: { id: "e", type: "公司", status: "已发布", summary: "old", sourceIds: ["s"] },
    finding: { id: "f", targetType: "entry", targetId: "e", status: "open" }, sources: [{ id: "s", parsedText: "evidence" }] };
  const input = { jobId: "j", executionLease: { jobId: "j", leaseId: "l" }, expectedSnapshot: structuredClone(snapshot), targetField: "summary",
    entry: { ...snapshot.entry, summary: "new" }, finding: { ...snapshot.finding, updatedAt: "2026-09-29T00:00:00Z", detail: { saved: true } },
    execution: { id: "exec", findingId: "f", targetId: "e", targetField: "summary", status: "succeeded" }, entryChanged: true, outcome: { ok: true } };
  const state = { snapshot, expired: false, late: false, ignoredWrite: false, failExecution: false, ...overrides };
  const payload = { entryId: "e", findingId: "f", targetField: "summary", businessTaskId: "original",
    inputRevision: remediationInputRevision({ ...input.expectedSnapshot, targetField: "summary" }), retryDeadline: "2026-09-30T00:00:00.000Z",
    attempt: 1, retryLimit: 3, notBefore: "", retryOfJobId: "" };
  input.jobId = remediationJobId(payload);
  input.executionLease.jobId = input.jobId;
  const chain = { version: 1, ...payload, rootJobId: input.jobId, headJobId: input.jobId, startedAt: "2026-09-29T00:00:00.000Z" };
  const calls = [];
  let fences = 0;
  const client = { query: async (sql, _values) => {
    calls.push(sql);
    if (sql.includes("execution_owner")) return { rows: ++fences > 1 && state.expired ? [] : [{ id: "j" }] };
    if (sql.includes("SELECT job_type")) return { rows: [{ job_type: state.jobType || "wiki-lint-remediation", payload, now: "2026-09-29T00:00:00Z" }] };
    if (sql.includes("FROM wiki_app_state")) return { rows: [{ value: chain, now: "2026-09-29T01:00:00.000Z" }] };
    if (sql.includes("FROM wiki_financing_radar_candidates")) return { rows: [{ candidate_key: "c", workflow_outcome: "published", data: { autoIngestTaskId: "original" } }] };
    if (sql.includes("entry.data AS entry")) return { rows: [snapshot] };
    if (sql.includes("SELECT data FROM wiki_entries")) return { rows: [{ data: state.snapshot.entry }] };
    if (sql.includes("FROM wiki_lint_findings")) return { rows: [{ data: state.snapshot.finding, status: state.snapshot.finding.status }] };
    if (sql.includes("SELECT data FROM wiki_sources_core")) return { rows: state.snapshot.sources.map(data => ({ data })) };
    if (sql.includes("UPDATE wiki_lint_findings")) return { rows: [{ id: "f" }] };
    if (sql.includes("INSERT INTO wiki_lint_executions")) return { rows: state.failExecution ? [] : [{ id: "exec" }] };
    if (sql.includes("INSERT INTO wiki_pipeline")) return { rows: [{ task_id: "result" }] };
    if (sql.includes("AS valid")) return { rows: [{ valid: !state.late }] };
    return { rows: [] };
  } };
  const store = createPostgresRemediationResultStore({ withClient: fn => fn(client), prepareEntryForStorage: async entry => ({ entry }),
    upsertEntryWithClient: async (_client, entry) => { calls.push("write-entry"); if (!state.ignoredWrite) state.snapshot.entry = structuredClone(entry); } });
  return { input, store, state, calls };
}
test("repair result stores body, finding, execution and immutable record in one transaction", async () => {
  const f = fixture();
  assert.deepEqual(await f.store.readRemediationSnapshot({ entryId: "e", findingId: "f" }), f.input.expectedSnapshot);
  const result = await f.store.persistRemediationResult(f.input);
  assert.equal(result.ok, true);
  assert.equal(result.record.requestRevision, remediationInputRevision({ ...f.input.expectedSnapshot, targetField: "summary" }));
  assert.notEqual(result.record.inputRevision, result.record.requestRevision);
  assert.equal(f.calls.at(-1), "COMMIT");
  assert.ok(f.calls.indexOf("write-entry") < f.calls.findIndex(sql => sql.includes("INSERT INTO wiki_pipeline")));
});
test("repair rejects changed snapshots and rolls back write uncertainty, execution conflicts and expiry", async () => {
  for (const overrides of [{ jobType: "wiki-lint-fact-audit" }, { expired: true }, { late: true }, { ignoredWrite: true }, { failExecution: true }]) {
    const f = fixture(overrides);
    assert.equal((await f.store.persistRemediationResult(f.input)).ok, false);
    if (!overrides.jobType) assert.equal(f.calls.at(-1), "ROLLBACK");
  }
  for (const mutate of [snapshot => { snapshot.sources[0].parsedText = "changed"; },
    snapshot => { snapshot.entry.summary = "user edit"; }, snapshot => { snapshot.finding.detail = { edited: true }; }]) {
    const f = fixture(); mutate(f.state.snapshot);
    assert.equal((await f.store.persistRemediationResult(f.input)).ok, false);
    assert.equal(f.calls.includes("write-entry"), false);
  }
});
test("wiki store exposes repair snapshot, result and atomic persistence without database access", () => {
  const { createPostgresWikiStore } = require("../storage/postgres/postgres-wiki-store.js");
  const store = createPostgresWikiStore({ databaseUrl: "" });
  for (const method of ["readRemediationSnapshot", "readRemediationResult", "persistRemediationResult"]) assert.equal(typeof store[method], "function");
});


test("repair result reader distinguishes missing records from conflicting durable metadata", async () => {
  const data = { jobId: "j", entryId: "e", inputRevision: "revision" };
  const valid = { namespace: "wiki-lint-remediation-result-v1", owner_type: "entry", owner_id: "e",
    status: "completed", design_version: "1", input_revision: "revision", data };
  let row = valid;
  const store = createPostgresRemediationResultStore({ withClient: fn => fn({ query: async (_sql, values) => {
    assert.deepEqual(values, ["wiki-lint-remediation-result-v1:j"]);
    return { rows: row ? [row] : [] };
  } }) });
  assert.deepEqual(await store.readRemediationResult("j"), data);
  for (const change of [{ namespace: "other" }, { owner_type: "job" }, { owner_id: "other" }, { status: "running" },
    { design_version: "2" }, { input_revision: "other" }, { data: null }, { data: { ...data, jobId: "other" } }]) {
    row = { ...valid, ...change };
    await assert.rejects(store.readRemediationResult("j"), { code: "REMEDIATION_RESULT_CONFLICT" });
  }
  row = null;
  assert.equal(await store.readRemediationResult("j"), null);
});
