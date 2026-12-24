"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRadarModelBudgetStore } = require("../storage/postgres/radar/postgres-radar-model-budget-store.js");

function fixture(overrides = {}) {
  const identity = { kind: "classification-job", jobId: "classify", leaseId: "lease", entryId: "entry",
    candidateKey: "candidate", taskId: "original-task" };
  const candidate = { candidate_key: "candidate", workflow_outcome: "published",
    data: { autoIngestTaskId: "original-task", autoIngestJobId: "old-ingest-job", autoIngestEntryId: "entry" } };
  const state = { job: { job_type: "company-directory-classification", payload: { entryId: "entry" } },
    candidates: [candidate], entry: { type: "公司", status: "已发布" },
    ledger: { owner_id: "candidate", owner_type: "radar_candidate", namespace: "radar-model-budget-v1", revision: 4,
      data: { taskId: "original-task", calls: [{ id: "historical-call" }] } }, ...overrides };
  const calls = [];
  let fences = 0;
  const client = { query: async (sql, values) => {
    calls.push({ sql, values });
    if (sql.includes("execution_owner")) return { rows: ++fences > 1 && state.expired ? [] : [{ id: "classify" }] };
    if (sql.includes("SELECT job_type")) return { rows: [state.job] };
    if (sql.includes("FROM wiki_financing_radar_candidates")) return { rows: state.candidates };
    if (sql.includes("SELECT data FROM wiki_entries")) return { rows: state.entry ? [{ data: state.entry }] : [] };
    if (sql.includes("SELECT data, revision")) return { rows: state.ledger ? [state.ledger] : [] };
    if (sql.includes("UPDATE wiki_pipeline_stage_checkpoints")) return { rows: [{ revision: 5 }] };
    return { rows: [] };
  } };
  return { identity, state, calls, store: createPostgresRadarModelBudgetStore({ withClient: fn => fn(client) }) };
}

test("published classification uses original candidate ledger with its own current job lease", async () => {
  const f = fixture();
  const result = await f.store.readRadarModelBudget(f.identity);
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.checkpoint.calls, [{ id: "historical-call" }]);
  assert.equal(result.revision, 4);
  assert.equal((await f.store.writeRadarModelBudget(f.identity, result.checkpoint, { expectedRevision: 4 })).revision, 5);
  assert.ok(f.calls.some(call => call.sql.includes("FOR SHARE")));
  assert.equal(f.calls.filter(call => call.sql.includes("execution_owner")).length, 4);
  assert.equal(f.calls.some(call => call.sql.includes("INSERT INTO wiki_pipeline")), false);
});

test("classification rejects forged job, ambiguous ownership, deleted entries, missing ledger and lease loss", async () => {
  const base = fixture();
  for (const overrides of [ { job: { ...base.state.job, job_type: "ingest-materials" } },
    { job: { ...base.state.job, payload: { entryId: "other" } } },
    { candidates: [] }, { candidates: [...base.state.candidates, ...base.state.candidates] },
    { candidates: [{ ...base.state.candidates[0], workflow_outcome: "failed" }] },
    { candidates: [{ ...base.state.candidates[0], candidate_key: "other" }] },
    { candidates: [{ ...base.state.candidates[0], data: { ...base.state.candidates[0].data, autoIngestTaskId: "other-task" } }] },
    { entry: null }, { entry: { type: "公司", status: "草稿" } }, { ledger: null },
    { ledger: { ...base.state.ledger, owner_id: "other" } },
    { ledger: { ...base.state.ledger, owner_type: "radar_scan" } }, { expired: true } ]) {
    const f = fixture(overrides);
    const result = await f.store.writeRadarModelBudget(f.identity, { taskId: "original-task" }, { expectedRevision: 4 });
    assert.equal(result.ok, false, JSON.stringify(overrides));
    assert.equal(f.calls.some(call => /(?:INSERT INTO|UPDATE) wiki_pipeline/.test(call.sql)), false);
  }
  const unknown = fixture();
  assert.equal((await unknown.store.readRadarModelBudget({ ...unknown.identity, kind: "forged" })).ok, false);
  assert.equal(unknown.calls.length, 0);
});

test("classification binding lookup returns authoritative identity or verified unbound provenance", async () => {
  const linked = fixture();
  const result = await linked.store.readRadarClassificationBudgetBinding(linked.identity);
  assert.equal(result.candidate.autoIngestTaskId, "original-task");
  assert.equal(result.candidate.storageKey, "candidate");
  const ordinary = fixture({ candidates: [] });
  assert.equal((await ordinary.store.readRadarClassificationBudgetBinding(ordinary.identity)).candidate, null);
  const missing = fixture({ candidates: [], entry: { type: "公司", status: "已发布", sourceIds: ["missing"] } });
  assert.equal((await missing.store.readRadarClassificationBudgetBinding(missing.identity)).ok, false);
  const expired = fixture({ expired: true });
  assert.equal((await expired.store.readRadarClassificationBudgetBinding(expired.identity)).code, "JOB_EXECUTION_LEASE_LOST");
});
