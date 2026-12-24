"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { lockIndexBudgetTarget } = require("../storage/postgres/indexing/postgres-index-budget-execution-guard.js");
const execution = { jobId: "job", leaseId: "lease" };
function fixture({ type = "entry-search-index", candidates = [], target, missingSource = false, expire = false, changed = false } = {}) {
  let guards = 0, candidateReads = 0;
  const calls = [];
  const client = { query: async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes("WITH execution_owner")) return { rows: ++guards > 1 && expire ? [] : [{ id: "job" }] };
    if (sql.startsWith("SELECT job_type")) return { rows: [{ job_type: type, payload: { entryId: "entry", sourceId: "source" } }] };
    if (sql.includes("wiki_financing_radar_candidates")) return { rows: ++candidateReads > 1 && changed ? [] : candidates };
    if (sql.includes("wiki_entries")) return { rows: target === null ? [] : [{ data: target || { id: "entry", status: "已发布", sourceIds: ["source"] } }] };
    if (sql.includes("wiki_sources_core")) return { rows: missingSource ? [] : [{ data: { id: "source" } }] };
    assert.fail(sql);
  } };
  return { client, calls };
}
test("index identity derives target from the locked persisted job", async () => {
  const f = fixture();
  const result = await lockIndexBudgetTarget(f.client, { ...execution, entryId: "forged" });
  assert.equal(result.ok, true);
  assert.equal(result.targetId, "entry");
  assert.deepEqual(result.sourceIds, ["source"]);
  assert.equal(f.calls.filter(call => call.sql.includes("WITH execution_owner")).length, 2);
});
test("material indexing resolves only explicit entry/draft source links", async () => {
  const candidate = { candidate_key: "candidate", data: { autoIngestTaskId: "original" } };
  const f = fixture({ type: "material-vector-index", candidates: [candidate] });
  const result = await lockIndexBudgetTarget(f.client, execution);
  assert.equal(result.ok, true);
  assert.deepEqual(result.candidate, candidate);
  const sql = f.calls.find(call => call.sql.includes("wiki_financing_radar_candidates")).sql;
  assert.match(sql, /wiki_drafts/);
  assert.equal(sql.match(/COALESCE\(data->'sourceIds', '\[\]'::jsonb\) \? \$1/g).length, 2);
  assert.match(sql, /WITH linked AS MATERIALIZED/);
  assert.match(sql, /UNION\s+SELECT candidate_key/);
  assert.match(sql, /LIMIT 2 FOR UPDATE OF c/);
  assert.doesNotMatch(sql, /companyName|title|ILIKE/);
});
for (const [name, options] of [
  ["multiple candidate owners", { candidates: [{}, {}] }],
  ["missing business identity", { candidates: [{ candidate_key: "candidate", data: {} }] }],
  ["deleted target", { target: null }],
  ["unpublished entry", { target: { id: "entry", status: "草稿" } }],
  ["missing source", { missingSource: true }],
  ["wrong job type", { type: "ingest-materials" }],
  ["lease expiration", { expire: true }],
  ["changed owner during lock wait", { changed: true, candidates: [{ candidate_key: "candidate", data: { autoIngestTaskId: "task" } }] }]
]) {
  test(`index ownership rejects ${name}`, async () => {
    const f = fixture(options);
    assert.equal((await lockIndexBudgetTarget(f.client, execution)).ok, false);
  });
}
test("missing lease cannot use the generic optional execution guard", async () => {
  await assert.doesNotReject(async () => {
    const result = await lockIndexBudgetTarget({ query: () => assert.fail("no database access") });
    assert.equal(result.ok, false);
  });
});
