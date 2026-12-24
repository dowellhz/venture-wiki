"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { lockRadarDraftApproval, verifyRadarDraftApprovalDeadline, readRadarDraftApprovalBinding } = require("../storage/postgres/radar/postgres-radar-draft-approval-guard.js");

test("approval binding uses exact draft linkage, rejects ambiguity and fingerprints the persisted record", async () => {
  const draft = { id: "d", companyIntro: "正文" };
  let rows = [{ draft, candidate_key: "key", candidate: { autoIngestDraftId: "d" } }];
  const client = { query: async (sql, params) => {
    assert.deepEqual(params, ["d"]);
    assert.match(sql, /autoIngestDraftId/);
    assert.match(sql, /LIMIT 2/);
    assert.doesNotMatch(sql, /company_name|ILIKE/);
    return { rows };
  } };
  const binding = await readRadarDraftApprovalBinding(client, "d");
  assert.equal(binding.candidate.storageKey, "key");
  assert.equal(binding.draftRevision, createHash("sha256").update(stableSerialize(draft)).digest("hex"));
  rows = [rows[0], rows[0]];
  assert.equal((await readRadarDraftApprovalBinding(client, "d")).code, "RADAR_DRAFT_APPROVAL_CONFLICT");
  rows = [{ draft, candidate_key: null }];
  assert.equal((await readRadarDraftApprovalBinding(client, "d")).candidate, null);
  rows = [];
  assert.equal((await readRadarDraftApprovalBinding(client, "d")).code, "RADAR_DRAFT_NOT_FOUND");
});

function fixture() {
  const draft = { id: "d", type: "公司", companyIntro: "保留的正文" };
  const row = { data: { autoIngestDraftId: "d", autoIngestTaskId: "task" },
    work_checkpoint: { purpose: "review_retained_draft" }, lease_expires_at: "2026-09-29T00:00:00Z" };
  const execution = { candidateKey: "c", leaseId: "lease", version: 3, taskId: "task",
    draftRevision: createHash("sha256").update(stableSerialize(draft)).digest("hex") };
  const calls = [];
  const client = { query: async (sql, params) => {
    calls.push({ sql, params });
    return { rows: sql.includes("candidate_execution_owner") ? [row]
      : sql.includes("wiki_drafts") ? [{ data: draft }] : [{ radar_draft_approval_live: false }] };
  } };
  return { row, draft, execution, calls, client };
}

test("draft approval requires exact business, purpose, binding and content revision", async () => {
  for (const mutate of [f => { f.row.work_checkpoint.purpose = "correct_name"; },
    f => { f.row.data.autoIngestTaskId = "another"; }, f => { f.row.data.autoIngestDraftId = "another"; },
    f => { f.draft.companyIntro = "新版正文"; }]) {
    const f = fixture(); mutate(f);
    const result = await lockRadarDraftApproval(f.client, f.execution, "d");
    assert.equal(result.code, "RADAR_DRAFT_APPROVAL_CONFLICT");
    assert.equal(result.ok, false);
  }
  const f = fixture();
  const result = await lockRadarDraftApproval(f.client, f.execution, "d");
  assert.equal(result.ok, true);
  assert.equal(result.receipt.expiresAt, f.row.lease_expires_at);
  assert.match(f.calls.find(c => c.sql.includes("wiki_drafts")).sql, /FOR UPDATE/);
  assert.equal((await verifyRadarDraftApprovalDeadline(f.client, result.receipt)).ok, false);
  assert.equal(f.calls.at(-1).params[0], f.row.lease_expires_at);
});

test("missing candidate ownership stops before reading the draft; legacy approvals skip this guard", async () => {
  const f = fixture();
  assert.equal((await lockRadarDraftApproval({ query: async () => ({ rows: [] }) }, f.execution, "d")).code, "RADAR_CANDIDATE_LEASE_LOST");
  assert.equal((await lockRadarDraftApproval(f.client, null, "d")).receipt, null);
  assert.equal(f.calls.length, 0);
  assert.equal((await verifyRadarDraftApprovalDeadline(f.client, null)).ok, true);
});
