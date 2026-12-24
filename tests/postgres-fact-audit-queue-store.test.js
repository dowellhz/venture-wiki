"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createPostgresFactAuditQueueStore } = require("../storage/postgres/quality/postgres-fact-audit-queue-store.js");
const { decideFactAuditQueueAction } = require("../quality/wiki-lint-fact-audit-queue-policy.js");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { semanticScopeRevision } = require("../quality/wiki-lint-semantic-review-projection.js");
const { FACT_REVIEW_DESIGN_VERSION } = require("../quality/wiki-lint-fact-review-contract.js");
function fixture({ missingJob = false, failMarker = false, retainedRecord = null } = {}) {
  let marker = missingJob ? { version: 1, entryId: "e", businessTaskId: "original", headJobId: "gone" } : {};
  let row;
  const calls = [];
  const entry = { id: "e", type: "公司", status: "已发布", sourceIds: ["s"] };
  const sources = [{ id: "s", parsedText: "body" }];
  const client = { query: async (sql, values) => {
    calls.push(sql);
    if (sql.startsWith("SELECT value")) return { rows: [{ value: marker }] };
    if (sql.startsWith("SELECT * FROM wiki_jobs")) return { rows: row ? [row] : [] };
    if (sql.includes("FROM wiki_financing_radar_candidates")) return { rows: [{ workflow_outcome: "published", data: { autoIngestTaskId: "original" } }] };
    if (sql.includes("FROM wiki_entries")) return { rows: [{ data: entry }] };
    if (sql.includes("FROM wiki_sources_core")) return { rows: sources.map(data => ({ data })) };
    if (sql.includes("clock_timestamp() AS at")) return { rows: [{ at: "2026-09-29T00:00:00Z" }] };
    if (sql.includes("FROM wiki_pipeline_stage_checkpoints")) return { rows: retainedRecord ? [{
      namespace: "wiki-lint-fact-audit-result-v1", owner_type: "entry", owner_id: "e", status: "completed",
      input_revision: retainedRecord.inputRevision, design_version: "1", data: retainedRecord
    }] : [] };
    if (sql.includes("INSERT INTO wiki_jobs")) { row = JSON.parse(values[3]); return { rows: [row] }; }
    if (sql.startsWith("UPDATE wiki_app_state")) { marker = JSON.parse(values[1]); return { rows: failMarker ? [] : [{ key: values[0] }] }; }
    return { rows: [] };
  } };
  return { calls, entry, sources,
    store: createPostgresFactAuditQueueStore({ withClient: fn => fn(client), mapJobRow: value => value }) };
}
test("fact audit queue records one persistent head and deduplicates repeat requests", async () => {
  const f = fixture();
  assert.equal((await f.store.enqueueFactAuditJob("e", { decideNext: decideFactAuditQueueAction })).queued, true);
  assert.equal((await f.store.enqueueFactAuditJob("e", { decideNext: decideFactAuditQueueAction })).duplicate, true);
  assert.equal(f.calls.filter(sql => sql.includes("INSERT INTO wiki_jobs")).length, 1);
});
test("retired head history stays visible without creating an unbudgeted replacement chain", async () => {
  const f = fixture({ missingJob: true });
  const result = await f.store.enqueueFactAuditJob("e", { decideNext: decideFactAuditQueueAction });
  assert.equal(result.ok, true);
  assert.equal(result.allowed, false);
  assert.equal(result.reason, "history_retired");
  assert.equal(f.calls.some(sql => sql.includes("INSERT INTO wiki_jobs")), false);
});
test("retained completion resolves an orphaned head without repeating model work", async () => {
  const current = fixture({ missingJob: true });
  const inputRevision = createHash("sha256")
    .update(stableSerialize({ entry: current.entry, sources: current.sources })).digest("hex");
  const record = { version: 1, jobId: "gone", entryId: "e", inputRevision,
    reviewDesignVersion: FACT_REVIEW_DESIGN_VERSION, semanticRevision: semanticScopeRevision([]) };
  const f = fixture({ missingJob: true, retainedRecord: record });
  const result = await f.store.enqueueFactAuditJob("e", { decideNext: decideFactAuditQueueAction });
  assert.equal(result.ok, true);
  assert.equal(result.reason, "completed");
  assert.equal(result.retained, true);
  assert.equal(f.calls.some(sql => sql.includes("INSERT INTO wiki_jobs")), false);
});
test("missing marker acknowledgement cannot create a replacement chain", async () => {
  const f = fixture({ failMarker: true });
  assert.equal((await f.store.enqueueFactAuditJob("e", { decideNext: decideFactAuditQueueAction })).ok, false);
  assert.equal(f.calls.at(-1), "ROLLBACK");
});
