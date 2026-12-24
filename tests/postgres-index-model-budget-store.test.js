"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresIndexModelBudgetStore } = require("../storage/postgres/indexing/postgres-index-model-budget-store.js");
const { RADAR_MODEL_BUDGET_NAMESPACE: namespace } = require("../shared/pipeline-checkpoint-contract.js");
function fixture() {
  const state = { candidate: { candidate_key: "candidate", data: { autoIngestTaskId: "original" } },
    row: { data: { version: 1, taskId: "original", startedAt: 1, calls: [],
      limits: { maxCalls: 2, maxTokens: 100, maxDurationMs: 1000 }, requestOutputTokenLimit: 50 }, revision: 4, owner_type: "radar_candidate", owner_id: "candidate", namespace },
    expire: false, ownershipChecks: 0, failCommit: false, writes: 0, sql: [] };
  const client = { query: async (sql, params) => {
    state.sql.push(sql);
    if (sql.startsWith("SELECT data,owner_type")) return { rows: state.binding ? [state.binding] : [] };
    if (sql.startsWith("INSERT INTO wiki_pipeline") && params[1] === "index-model-budget-binding-v1") {
      state.binding = { data: JSON.parse(params[4]), namespace: params[1], owner_type: params[2], owner_id: params[3] };
      return { rows: [state.binding] };
    }
    if (sql === "COMMIT" && state.commitErrors?.length) {
      throw Object.assign(new Error("commit failed"), { code: state.commitErrors.shift() });
    }
    if (sql === "COMMIT" && state.failCommit) throw Object.assign(new Error("serialization failed"), { code: "40001" });
    if (["BEGIN", "COMMIT", "ROLLBACK", "SET TRANSACTION ISOLATION LEVEL SERIALIZABLE"].includes(sql)) return {};
    if (sql.includes("WITH execution_owner")) return { rows: state.expire && ++state.ownershipChecks > 2 ? [] : [{ id: "job" }] };
    if (sql.startsWith("SELECT job_type")) return { rows: [{ job_type: "entry-search-index", payload: { entryId: "entry" } }] };
    if (sql.includes("wiki_financing_radar_candidates")) return { rows: state.candidate ? [state.candidate] : [] };
    if (sql.includes("wiki_entries")) return { rows: [{ data: { id: "entry", status: "已发布", sourceIds: [] } }] };
    if (sql.includes("wiki_sources_core")) return { rows: [] };
    if (sql.startsWith("SELECT data,revision")) return { rows: state.row ? [state.row] : [] };
    if (sql.startsWith("UPDATE wiki_pipeline")) { state.writes++; assert.equal(params[0], `${namespace}:original`); return { rows: [{ revision: 5 }] }; }
    assert.fail(sql);
  } };
  return { state, store: createPostgresIndexModelBudgetStore({ withClient: fn => fn(client) }) };
}
const execution = { jobId: "job", leaseId: "lease" };

test("index budget opens original radar ledger and writes using its revision", async () => {
  const { state, store } = fixture();
  const opened = await store.openIndexModelBudget(execution);
  assert.equal(opened.ok, true);
  assert.equal(opened.identity.taskId, "original");
  assert.equal(opened.revision, 4);
  assert.equal(typeof opened.modelArtifactStore.find, "function");
  assert.equal((await store.writeIndexModelBudget(opened.identity, opened.checkpoint, { expectedRevision: 4 })).revision, 5);
  assert.equal(state.writes, 1);
  assert.ok(state.sql.includes("SET TRANSACTION ISOLATION LEVEL SERIALIZABLE"));
});
for (const [name, mutate] of [
  ["missing ledger", state => { state.row = null; }],
  ["wrong owner", state => { state.row.owner_id = "other"; }],
  ["retired ledger", state => { state.row.data.kind = "retired-model-budget"; }],
  ["unresolved standalone admission", state => { state.candidate = null; }]
]) test(`index budget refuses ${name} without creating a ledger`, async () => {
  const { state, store } = fixture(); mutate(state);
  assert.equal((await store.openIndexModelBudget(execution)).ok, false);
  assert.ok(state.sql.includes("ROLLBACK"));
  assert.equal(state.writes, 0);
});
test("stale revisions and changed candidate identities cannot write", async () => {
  const { state, store } = fixture();
  const opened = await store.openIndexModelBudget(execution);
  assert.equal((await store.writeIndexModelBudget(opened.identity, opened.checkpoint, { expectedRevision: 3 })).ok, false);
  state.candidate.data.autoIngestTaskId = "changed";
  assert.equal((await store.writeIndexModelBudget(opened.identity, opened.checkpoint, { expectedRevision: 4 })).ok, false);
  assert.equal(state.writes, 0);
});
test("lease loss after budget update rolls back the transaction", async () => {
  const { state, store } = fixture();
  const opened = await store.openIndexModelBudget(execution);
  state.expire = true;
  assert.equal((await store.writeIndexModelBudget(opened.identity, opened.checkpoint, { expectedRevision: 4 })).ok, false);
  assert.equal(state.writes, 1);
  assert.equal(state.sql.at(-1), "ROLLBACK");
});
test("serialization commit failure is explicit and retryable, never success", async () => {
  const { state, store } = fixture(); state.failCommit = true;
  const result = await store.openIndexModelBudget(execution);
  assert.equal(result.ok, false);
  assert.equal(result.retryable, true);
  assert.equal(result.causeCode, "40001");
});

test("index repository refuses policy rewriting even with the current revision", async () => {
  const { state, store } = fixture();
  const opened = await store.openIndexModelBudget(execution);
  const next = structuredClone(opened.checkpoint);
  next.limits.maxCalls = 100;
  const result = await store.writeIndexModelBudget(opened.identity, next, { expectedRevision: 4 });
  assert.equal(result.code, "MODEL_BUDGET_WRITE_INVALID");
  assert.equal(state.writes, 0);
  assert.equal(state.sql.at(-1), "ROLLBACK");
});

test("a rolled back ledger transaction retries the same revision while uncertain commits never replay", async () => {
  for (const code of ["40001", "40P01", "ECONNRESET"]) {
    const { state, store } = fixture();
    const opened = await store.openIndexModelBudget(execution);
    state.commitErrors = [code];
    const result = await store.writeIndexModelBudget(opened.identity, opened.checkpoint, { expectedRevision: 4 });
    assert.equal(result.ok, code !== "ECONNRESET");
    assert.equal(state.writes, code === "ECONNRESET" ? 1 : 2);
    assert.equal(state.sql.filter(sql => sql === "ROLLBACK").length, 1);
    if (!result.ok) assert.equal(result.causeCode, code);
  }
});
