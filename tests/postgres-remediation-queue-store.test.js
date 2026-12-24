"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRemediationQueueStore, remediationRetentionSql } = require("../storage/postgres/quality/postgres-remediation-queue-store.js");
const { decideRemediationQueueAction } = require("../quality/wiki-lint-remediation-queue-policy.js");

function fixture(overrides = {}) {
  const state = { marker: {}, row: null, legacy: false, legacyExecution: false, failMarker: false, sources: [{ id: "s", parsedText: "body" }],
    finding: { id: "f", targetType: "entry", targetId: "e", category: "citation_missing", status: "open" }, ...overrides };
  const calls = [];
  let fences = 0;
  const client = { query: async (sql, values) => {
    calls.push(sql);
    if (sql.includes("AS incompatible_history")) return { rows: [{ incompatible_history: state.oldCeoHistory === true }] };
    if (sql.includes("execution_owner")) return { rows: (state.expireAfterWrite && ++fences > 1) || state.lostLease ? [] : [{ id: "parent" }] };
    if (sql.startsWith("SELECT id,job_type,payload")) return { rows: [{ id: "parent", job_type: "wiki-lint", payload: { entryIds: ["e"] } }] };
    if (sql.startsWith("SELECT value")) return { rows: [{ value: state.marker }] };
    if (sql.includes("status IN ('queued','running')")) return { rows: state.busy ? [state.busy] : [] };
    if (sql.startsWith("SELECT * FROM wiki_jobs")) return { rows: state.row ? [state.row] : [] };
    if (sql.startsWith("SELECT id FROM wiki_jobs")) return { rows: state.legacy ? [{ id: "old" }] : [] };
    if (sql.includes("FROM wiki_lint_executions")) return { rows: state.legacyExecution ? [{ id: "old-execution" }] : [] };
    if (sql.includes("FROM wiki_financing_radar_candidates")) return { rows: [{ workflow_outcome: "published", data: { autoIngestTaskId: "original" } }] };
    if (sql.includes("FROM wiki_entries")) return { rows: [{ data: { id: "e", type: "公司", status: "已发布", sourceIds: ["s"] } }] };
    if (sql.includes("FROM wiki_lint_findings")) return { rows: state.finding ? [{ status: state.finding.status, data: state.finding }] : [] };
    if (sql.includes("FROM wiki_sources_core")) return { rows: state.sources.map(data => ({ data })) };
    if (sql.includes("clock_timestamp() AS at")) return { rows: [{ at: "2026-09-29T00:00:00Z" }] };
    if (sql.includes("INSERT INTO wiki_jobs")) { state.row = JSON.parse(values[3]); return { rows: [state.row] }; }
    if (sql.startsWith("UPDATE wiki_app_state")) { state.marker = JSON.parse(values[1]); return { rows: state.failMarker ? [] : [{ key: values[0] }] }; }
    return { rows: [] };
  } };
  const store = createPostgresRemediationQueueStore({ withClient: fn => fn(client), mapJobRow: value => value });
  return { state, calls, store, enqueue: (options = {}) => store.enqueueRemediationJob({ entryId: "e", findingId: "f", targetField: "citations" }, { decideNext: decideRemediationQueueAction, ...options }) };
}

test("repair queue records a frozen permanent chain, deduplicates and preserves only repair stages", async () => {
  const f = fixture();
  const root = await f.enqueue();
  assert.equal(root.queued, true);
  assert.equal((await f.enqueue()).duplicate, true);
  assert.equal(f.calls.filter(sql => sql.includes("INSERT INTO wiki_jobs")).length, 1);
  f.state.row.status = "failed";
  f.state.row.checkpoint = { wikiLintResearch: { saved: true }, wikiLintPatch: { saved: true }, other: "discard" };
  const next = await f.enqueue();
  assert.equal(next.job.payload.attempt, 2);
  assert.equal(f.state.marker.rootJobId, root.job.id);
  assert.equal(f.state.marker.retryDeadline, root.job.payload.retryDeadline);
  assert.deepEqual(next.job.checkpoint, { wikiLintResearch: { saved: true }, wikiLintPatch: { saved: true } });
  f.state.row = null;
  assert.equal((await f.enqueue()).code, "REMEDIATION_HISTORY_REQUIRED");
  assert.equal(f.calls.at(-1), "ROLLBACK");
});

test("repair queue rejects legacy roots, changed targets, incomplete evidence and uncertain marker save", async () => {
  for (const overrides of [{ legacy: true }, { legacyExecution: true }, { finding: null }, { sources: [] }, { failMarker: true },
    { finding: { id: "f", status: "open", targetType: "entry", targetId: "other" } }]) {
    const f = fixture(overrides);
    assert.equal((await f.enqueue()).ok, false);
    assert.equal(f.calls.at(-1), "ROLLBACK");
  }
  assert.equal((await fixture().store.enqueueRemediationJob()).ok, false);
});

test("repair retention requires a known expired deadline and leaves unrelated types unchanged", () => {
  assert.match(remediationRetentionSql(), /job_type <> 'wiki-lint-remediation'/);
  assert.match(remediationRetentionSql(), /retryDeadline/);
  assert.match(remediationRetentionSql(), /<= \$5::text/);
});


test("repair admission preserves another active field without creating a competing chain", async () => {
  const busy = { id: "other", status: "running", payload: { entryId: "e", targetField: "summary" } };
  const f = fixture({ busy });
  const result = await f.enqueue();
  assert.equal(result.reason, "entry_busy");
  assert.equal(result.job.id, "other");
  assert.equal(f.calls.at(-1), "ROLLBACK");
  assert.equal(f.calls.some(sql => sql.includes("INSERT INTO wiki_jobs")), false);
  assert.ok(f.calls.some(sql => sql.includes("ORDER BY candidate_key LIMIT 2 FOR UPDATE")));
});


test("owned repair admission rejects lost parents and rolls back ownership expiry after saving the chain", async () => {
  const executionLease = { jobId: "parent", leaseId: "lease" };
  for (const overrides of [{ lostLease: true }, { expireAfterWrite: true }, {}]) {
    const f = fixture(overrides);
    const result = await f.enqueue({ executionLease });
    if (overrides.lostLease || overrides.expireAfterWrite) {
      assert.equal(result.code, "JOB_EXECUTION_LEASE_LOST");
      assert.equal(f.calls.at(-1), "ROLLBACK");
      assert.equal(f.calls.some(sql => sql.includes("INSERT INTO wiki_jobs")), Boolean(overrides.expireAfterWrite));
    } else {
      assert.equal(result.queued, true);
      assert.equal(result.job.payload.dispatchParentJobId, "parent");
      assert.ok(f.calls[1].includes("execution_owner"));
    }
  }
});

test("CEO target correction cannot grant a fresh chain after legacy team repairs", async () => {
  const finding = { id: "f", targetType: "entry", targetId: "e", category: "thin_ceo_profile", status: "open" };
  for (const oldCeoHistory of [true, false]) {
    const f = fixture({ finding, oldCeoHistory });
    const result = await f.store.enqueueRemediationJob({ entryId: "e", findingId: "f", targetField: "sections.CEO" }, { decideNext: decideRemediationQueueAction });
    if (oldCeoHistory) {
      assert.equal(result.code, "REMEDIATION_HISTORY_REQUIRED");
      assert.equal(f.calls.some(sql => sql.includes("INSERT INTO wiki_jobs")), false);
    } else {
      assert.equal(result.job.payload.targetField, "sections.CEO");
      assert.equal(result.job.payload.businessTaskId, "original");
    }
  }
});
