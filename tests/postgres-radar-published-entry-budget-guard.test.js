"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRadarModelBudgetStore } = require("../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { readRadarPublishedEntryBudgetOwner } = require("../storage/postgres/radar/postgres-radar-published-entry-budget-guard.js");
const { remediationJobId } = require("../quality/wiki-lint-remediation-chain.js");

function fixture(overrides = {}) {
  const identity = { kind: "fact-audit-job", jobId: "audit", leaseId: "lease", entryId: "entry", candidateKey: "candidate", taskId: "original" };
  const candidate = { candidate_key: "candidate", workflow_outcome: "published", data: { autoIngestTaskId: "original", autoIngestEntryId: "entry" } };
  const state = { jobType: "wiki-lint-fact-audit", entryId: "entry", candidates: [candidate],
    findingId: "finding", finding: { status: "open", data: { id: "finding", status: "open", targetType: "entry", targetId: "entry" } },
    entry: { id: "entry", type: "公司", status: "已发布" },
    ledger: { owner_id: "candidate", owner_type: "radar_candidate", namespace: "radar-model-budget-v1", revision: 7,
      data: { taskId: "original", calls: [{ id: "previous-call" }] } }, ...overrides };
  state.payload = { entryId: state.entryId, findingId: state.findingId, targetField: "summary", businessTaskId: "original",
    inputRevision: "a".repeat(64), attempt: 1, retryLimit: 3, retryDeadline: "2026-09-30T00:00:00.000Z", notBefore: "", retryOfJobId: "" };
  if (state.jobType === "wiki-lint-remediation") identity.jobId = remediationJobId(state.payload);
  state.chain = { version: 1, ...state.payload, rootJobId: identity.jobId, headJobId: identity.jobId, startedAt: "2026-09-29T00:00:00.000Z" };
  const calls = [];
  let fences = 0;
  const client = { query: async (sql, values) => {
    calls.push({ sql, values });
    if (sql.includes("execution_owner")) return { rows: ++fences > 1 && state.expired ? [] : [{ id: "audit" }] };
    if (sql.includes("SELECT job_type")) return { rows: [{ job_type: state.jobType, payload: state.payload }] };
    if (sql.includes("FROM wiki_app_state")) return { rows: [{ value: state.chain, now: state.now || "2026-09-29T01:00:00.000Z" }] };
    if (sql.includes("FROM wiki_lint_findings")) return { rows: state.finding ? [state.finding] : [] };
    if (sql.includes("FROM wiki_financing_radar_candidates")) return { rows: state.candidates };
    if (sql.includes("SELECT data, revision FROM wiki_entries")) return { rows: state.entry ? [{ data: state.entry, revision: state.entryRevision }] : [] };
    if (sql.includes("SELECT data FROM wiki_entries")) return { rows: state.entry ? [{ data: state.entry }] : [] };
    if (sql.includes("SELECT data, revision")) return { rows: state.ledger ? [state.ledger] : [] };
    if (sql.includes("UPDATE wiki_pipeline_stage_checkpoints")) {
      if (state.expireAfterWrite) state.now = state.payload.retryDeadline;
      if (state.loseLeaseAfterWrite) state.expired = true;
      return { rows: [{ revision: 8 }] };
    }
    return { rows: [] };
  } };
  return { identity, state, client, calls, store: createPostgresRadarModelBudgetStore({ withClient: fn => fn(client) }) };
}

test("fact audit reads and updates the original ledger using its own persistent job lease", async () => {
  const f = fixture();
  const binding = await f.store.readRadarFactAuditBudgetBinding(f.identity);
  assert.equal(binding.candidate.storageKey, "candidate");
  const loaded = await f.store.readRadarModelBudget(f.identity);
  assert.deepEqual(loaded.checkpoint.calls, [{ id: "previous-call" }]);
  assert.equal((await f.store.writeRadarModelBudget(f.identity, loaded.checkpoint, { expectedRevision: 7 })).revision, 8);
  assert.equal(f.calls.filter(call => call.sql.includes("execution_owner")).length, 6);
  assert.equal(f.calls.some(call => call.sql.includes("INSERT INTO wiki_pipeline")), false);
  assert.equal((await f.store.readRadarClassificationBudgetBinding(f.identity)).ok, false);
});

test("remediation uses its persistent finding and the original ledger, including on subsequent reservations", async () => {
  const f = fixture({ jobType: "wiki-lint-remediation" });
  f.identity.kind = "remediation-job";
  assert.equal((await f.store.readRadarRemediationBudgetBinding(f.identity)).candidate.storageKey, "candidate");
  const loaded = await f.store.readRadarModelBudget(f.identity);
  assert.deepEqual(loaded.checkpoint.calls, [{ id: "previous-call" }]);
  assert.equal((await f.store.writeRadarModelBudget(f.identity, loaded.checkpoint, { expectedRevision: 7 })).revision, 8);
  assert.equal((await f.store.readRadarFactAuditBudgetBinding(f.identity)).ok, false);
  assert.equal(f.calls.some(call => call.sql.includes("INSERT INTO wiki_pipeline")), false);
  f.state.finding.status = "resolved";
  f.state.finding.data.status = "resolved";
  const writes = f.calls.filter(call => call.sql.includes("UPDATE wiki_pipeline")).length;
  assert.equal((await f.store.writeRadarModelBudget(f.identity, loaded.checkpoint, { expectedRevision: 8 })).ok, false);
  assert.equal(f.calls.filter(call => call.sql.includes("UPDATE wiki_pipeline")).length, writes);
});

test("remediation rejects wrong finding, owner, job type, missing ledger and expired lease before budget mutation", async () => {
  const base = fixture();
  for (const overrides of [{ jobType: "wiki-lint-fact-audit" }, { entryId: "other" }, { candidates: [] },
    { candidates: [...base.state.candidates, ...base.state.candidates] }, { entry: null }, { ledger: null },
    { ledger: { ...base.state.ledger, owner_id: "other" } }, { expired: true }, { findingId: "" },
    { finding: null }, { finding: { ...base.state.finding, status: "wontfix" } },
    ...[{ id: "other" }, { targetId: "other" }, { targetType: "source" }, { status: "resolved" }].map(patch => ({
      finding: { status: "open", data: { ...base.state.finding.data, ...patch } }
    }))]) {
    const f = fixture({ jobType: "wiki-lint-remediation", ...overrides });
    f.identity.kind = "remediation-job";
    assert.equal((await f.store.writeRadarModelBudget(f.identity, { taskId: "original" }, { expectedRevision: 7 })).ok, false, JSON.stringify(overrides));
    assert.equal(f.calls.some(call => /(?:INSERT INTO|UPDATE) wiki_pipeline/.test(call.sql)), false);
  }
});

test("fact audit refuses forged job types and never grants a replacement budget", async () => {
  const base = fixture();
  for (const overrides of [{ jobType: "company-directory-classification" }, { jobType: "ingest-materials" },
    { entryId: "other" }, { candidates: [] }, { candidates: [...base.state.candidates, ...base.state.candidates] },
    { candidates: [{ ...base.state.candidates[0], workflow_outcome: "failed" }] },
    { entry: null }, { entry: { type: "公司", status: "草稿" } }, { ledger: null },
    { ledger: { ...base.state.ledger, owner_id: "other" } },
    { ledger: { ...base.state.ledger, owner_type: "radar_scan" } }, { expired: true }]) {
    const f = fixture(overrides);
    const result = await f.store.writeRadarModelBudget(f.identity, { taskId: "original" }, { expectedRevision: 7 });
    assert.equal(result.ok, false, JSON.stringify(overrides));
    assert.equal(f.calls.some(call => /(?:INSERT INTO|UPDATE) wiki_pipeline/.test(call.sql)), false);
  }
  const unknown = fixture();
  assert.equal((await readRadarPublishedEntryBudgetOwner(unknown.client, { ...unknown.identity, kind: "unknown" })).ok, false);
  assert.equal(unknown.calls.length, 0);
});

test("repair budget refuses rewritten chain payloads and rolls back expiry after ledger writes", async () => {
  for (const patch of [{ attempt: 2 }, { inputRevision: "b".repeat(64) }, { retryLimit: 9 }]) {
    const f = fixture({ jobType: "wiki-lint-remediation" });
    f.identity.kind = "remediation-job";
    Object.assign(f.state.payload, patch);
    assert.equal((await f.store.readRadarModelBudget(f.identity)).code, "REMEDIATION_HISTORY_REQUIRED");
  }
  for (const options of [{ expireAfterWrite: true }, { loseLeaseAfterWrite: true }]) {
    const f = fixture({ jobType: "wiki-lint-remediation", ...options });
    f.identity.kind = "remediation-job";
    const result = await f.store.writeRadarModelBudget(f.identity, { taskId: "original" }, { expectedRevision: 7 });
    assert.equal(result.code, options.expireAfterWrite ? "REMEDIATION_DEADLINE_EXCEEDED" : "JOB_EXECUTION_LEASE_LOST");
    assert.ok(f.calls.some(call => call.sql.includes("UPDATE wiki_pipeline")));
    assert.equal(f.calls.at(-1).sql, "ROLLBACK");
  }
});

function ceoFixture() {
  const f = fixture({ jobType: "company-ceo-recovery", entry: { id: "entry", type: "公司", status: "已发布" }, entryRevision: 4 });
  f.identity.kind = "ceo-recovery-job";
  Object.assign(f.state.payload, { ceoRecoveryVersion: 1, entryRevision: 4 });
  return f;
}

test("CEO recovery uses the original ledger with a leased version-bound published job", async () => {
  const f = ceoFixture();
  assert.equal((await f.store.readRadarCeoRecoveryBudgetBinding(f.identity)).candidate.storageKey, "candidate");
  const loaded = await f.store.readRadarModelBudget(f.identity);
  assert.deepEqual(loaded.checkpoint.calls, [{ id: "previous-call" }]);
  assert.equal((await f.store.writeRadarModelBudget(f.identity, loaded.checkpoint, { expectedRevision: 7 })).revision, 8);
  assert.equal(f.calls.some(call => call.sql.includes("INSERT INTO wiki_pipeline")), false);
  f.state.entryRevision++;
  const writes = f.calls.filter(call => call.sql.includes("UPDATE wiki_pipeline")).length;
  assert.equal((await f.store.writeRadarModelBudget(f.identity, loaded.checkpoint, { expectedRevision: 8 })).code, "CEO_RECOVERY_INPUT_CHANGED");
  assert.equal(f.calls.filter(call => call.sql.includes("UPDATE wiki_pipeline")).length, writes);
});

test("CEO recovery rejects legacy admission, missing or ambiguous owners and replacement budgets", async () => {
  for (const change of [
    f => { delete f.state.payload.ceoRecoveryVersion; },
    f => { f.state.payload.entryRevision = "4"; },
    f => { f.state.entryRevision = 5; },
    f => { f.state.entry = null; },
    f => { f.state.entryRevision = undefined; },
    f => { f.state.candidates = []; },
    f => { f.state.candidates.push(f.state.candidates[0]); },
    f => { f.state.ledger = null; },
    f => { f.state.ledger.owner_id = "other"; },
    f => { f.state.expired = true; },
    f => { f.state.jobType = "entry-publication-effects"; }
  ]) {
    const f = ceoFixture(); change(f);
    const result = await f.store.writeRadarModelBudget(f.identity, { taskId: "original" }, { expectedRevision: 7 });
    assert.equal(result.ok, false);
    assert.equal(f.calls.some(call => /(?:INSERT INTO|UPDATE) wiki_pipeline/.test(call.sql)), false);
  }
});

test("person CEO enrichment binds its company payload to the original radar ledger", async () => {
  const f = fixture({ jobType: "person-ceo-enrichment" });
  f.identity.kind = "person-enrichment-job";
  f.state.payload = { personId: "person", companyId: "entry" };
  assert.equal((await f.store.readRadarPersonEnrichmentBudgetBinding(f.identity)).candidate.storageKey, "candidate");
  const loaded = await f.store.readRadarModelBudget(f.identity);
  assert.deepEqual(loaded.checkpoint.calls, [{ id: "previous-call" }]);
  assert.equal((await f.store.writeRadarModelBudget(f.identity, loaded.checkpoint, { expectedRevision: 7 })).revision, 8);
  f.state.payload.companyId = "other";
  assert.equal((await f.store.writeRadarModelBudget(f.identity, loaded.checkpoint, { expectedRevision: 8 })).ok, false);
});
