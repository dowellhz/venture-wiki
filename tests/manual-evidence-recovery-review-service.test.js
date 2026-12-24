"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createManualEvidenceRecoveryReviewService } = require("../radar-company/manual-evidence-recovery-review-service.js");
const { createFinancingRadarAdminService } = require("../radar-company/admin-service.js");
function fixture() {
  const row = { candidate_id: "c", candidate_key: "key", version: 3, business_task_id: "task", observed_at: "now",
    draft_id: "draft", source_snapshot: { version: 1, ref: "source", digest: "hash", byteSize: 10, text: "must not expose" },
    ledger_id: "ledger", owner_type: "radar_candidate", owner_id: "key", ledger_revision: 1,
    model_budget: { version: 1, taskId: "task", startedAt: 100, limits: { maxCalls: 1, maxTokens: 1000, maxDurationMs: 1000 }, calls: [] },
    fetch_budget: { version: 1, attempts: ["https://source.test/"] },
    time_budget: { version: 2, chargedMs: 100, settledMs: 20, uncertainMs: 30, limitMs: 1000, reservation: { status: "reserved", ms: 50 } } };
  const store = { isEnabled: () => true, readManualEvidenceRecoveryReview: async () => [structuredClone(row)] };
  return { row, store, service: createManualEvidenceRecoveryReviewService({ store }) };
}
test("review distinguishes reservations, actual time and unknown history without exposing raw content", async () => {
  const f = fixture(); const before = structuredClone(f.row);
  const result = await f.service.preview({ candidateId: "c" });
  assert.equal(result.ok, true); assert.equal(result.model.state, "recorded");
  assert.equal(result.fetch.chargedAttempts, 1); assert.equal(result.time.uncertainMs, 30);
  assert.equal(result.time.settledMs, 20); assert.equal(result.time.reservedMs, 50);
  assert.equal(result.time.state, "recorded-unverified"); assert.equal(result.automaticGrantAllowed, false);
  assert.equal(result.retained.draftId, "draft"); assert.equal(result.retained.sourceSnapshot.text, undefined);
  assert.equal(result.model_budget, undefined); assert.equal(result.isInvoice, false);
  assert.deepEqual(f.row, before);
  f.row.observed_at = "later";
  assert.equal((await f.service.preview({ candidateId: "c" })).snapshotHash, result.snapshotHash);
  f.row.lease_expires_at = new Date("2026-09-30T00:00:00Z");
  const leased = await f.service.preview({ candidateId: "c" });
  f.row.lease_expires_at = new Date("2026-09-30T00:01:00Z");
  assert.notEqual((await f.service.preview({ candidateId: "c" })).snapshotHash, leased.snapshotHash);
  f.row.ledger_revision++;
  assert.notEqual((await f.service.preview({ candidateId: "c" })).snapshotHash, result.snapshotHash);
});
test("missing ledgers and conflicting owners never become zero usage", async () => {
  const f = fixture(); f.row.owner_id = "other";
  assert.equal((await f.service.preview({ candidateId: "c" })).model.state, "identity-conflict");
  f.row.ledger_id = null; f.row.fetch_budget = null; f.row.time_budget = { version: 1 };
  const result = await f.service.preview({ candidateId: "c" });
  assert.equal(result.model.usage, null); assert.equal(result.fetch.chargedAttempts, null);
  assert.equal(result.time.chargedMs, null); assert.equal(result.time.state, "legacy-history-required");
});
test("invalid identities and failed reads fail closed; management action uses authoritative reader", async () => {
  const f = fixture();
  assert.equal((await f.service.preview({ candidateId: 1 })).ok, false);
  const admin = createFinancingRadarAdminService({ postgresWikiStore: f.store });
  assert.equal((await admin.runAction({ action: "preview-evidence-recovery", candidateId: "c" })).candidateVersion, 3);
  f.store.readManualEvidenceRecoveryReview = async () => [f.row, f.row];
  assert.equal((await f.service.preview({ candidateId: "c" })).code, "RADAR_EVIDENCE_REVIEW_IDENTITY_REQUIRED");
  f.store.readManualEvidenceRecoveryReview = async () => { throw new Error("offline"); };
  assert.equal((await f.service.preview({ candidateId: "c" })).code, "RADAR_EVIDENCE_REVIEW_READ_FAILED");
});
test("confirmation uses authenticated execution actor, requires evidence and never trusts payload actor", async () => {
  let recorded;
  const service = createManualEvidenceRecoveryReviewService({ store: { confirmManualEvidenceRecoveryReview: async input => {
    recorded = input; return { ok: true, budgetChanged: false };
  } } });
  const payload = { candidateId: "c", expectedSnapshotHash: "a".repeat(64), evidence: "report:entry-1", conclusion: "history-unresolved", actor: "forged" };
  assert.equal((await service.confirm(payload)).code, "RADAR_EVIDENCE_REVIEW_INVALID");
  assert.equal(recorded, undefined);
  assert.equal((await service.confirm({ ...payload, evidence: "" }, { actor: "admin" })).ok, false);
  assert.equal((await service.confirm(payload, { actor: "admin" })).ok, true);
  assert.equal(recorded.actor, "admin"); assert.equal(recorded.evidence, payload.evidence);
});
test("confirmation failure remains visible and does not report a committed receipt", async () => {
  const service = createManualEvidenceRecoveryReviewService({ store: { confirmManualEvidenceRecoveryReview: async () => { throw new Error("audit transaction failed"); } } });
  const result = await service.confirm({ candidateId: "c", expectedSnapshotHash: "a".repeat(64), evidence: "report", conclusion: "records-reviewed" }, { actor: "admin" });
  assert.equal(result.ok, false); assert.equal(result.receipt, undefined);
  assert.equal(result.code, "RADAR_EVIDENCE_REVIEW_CONFIRM_FAILED");
});
test("retained source reads only a receipt belonging to the selected candidate and verifies through the source reader", async () => {
  const f = fixture(); let reads = 0;
  const receipt = { id: "retained", candidateKey: "key", sourceSnapshot: { ref: "trusted" } };
  f.row.retained_sources = [receipt];
  const service = createManualEvidenceRecoveryReviewService({ store: f.store, readSourceSnapshot: async snapshot => {
    reads++; assert.deepEqual(snapshot, receipt.sourceSnapshot); return "retained content";
  } });
  const result = await service.readRetainedSource({ candidateId: "c", retentionId: "retained", sourceSnapshot: { ref: "forged" } });
  assert.equal(result.text, "retained content"); assert.equal(result.readOnly, true);
  assert.equal((await service.readRetainedSource({ candidateId: "c", retentionId: "unknown" })).ok, false);
  f.row.retained_sources[0].candidateKey = "other";
  assert.equal((await service.readRetainedSource({ candidateId: "c", retentionId: "retained" })).ok, false);
  assert.equal(reads, 1);
});
test("failed integrity read exposes the retained receipt but never reports source content", async () => {
  const f = fixture(); f.row.retained_sources = [{ id: "retained", candidateKey: "key", sourceSnapshot: {} }];
  const service = createManualEvidenceRecoveryReviewService({ store: f.store, readSourceSnapshot: async () => { throw new Error("digest mismatch"); } });
  const result = await service.readRetainedSource({ candidateId: "c", retentionId: "retained" });
  assert.equal(result.code, "RADAR_RETAINED_SOURCE_UNAVAILABLE"); assert.equal(result.receipt.id, "retained"); assert.equal(result.text, undefined);
});
test("independent list and receipt read survive candidate deletion without falling back from a failed candidate lookup", async () => {
  const receipt = { id: "retained", candidateKey: "deleted", sourceSnapshot: { ref: "original" } };
  let reads = 0;
  const store = { readManualEvidenceRecoveryReview: async () => [],
    readManualEvidenceRetainedSource: async id => { assert.equal(id, receipt.id); return { ok: true, receipt }; },
    listManualEvidenceRetainedSources: async input => { assert.equal(input.candidateKey, "deleted"); return { ok: true, receipts: [receipt], nextCursor: null }; } };
  const service = createManualEvidenceRecoveryReviewService({ store, readSourceSnapshot: async snapshot => {
    reads++; assert.deepEqual(snapshot, receipt.sourceSnapshot); return "preserved";
  } });
  assert.deepEqual((await service.listRetainedSources({ candidateKey: "deleted" })).receipts, [receipt]);
  assert.equal((await service.readRetainedSource({ retentionId: receipt.id })).text, "preserved");
  assert.equal((await service.readRetainedSource({ retentionId: receipt.id, candidateKey: "wrong" })).ok, false);
  assert.equal((await service.readRetainedSource({ retentionId: receipt.id, candidateId: "missing" })).code, "RADAR_EVIDENCE_REVIEW_IDENTITY_REQUIRED");
  assert.equal(reads, 1);
});
test("independent lookup outage fails visibly without reading files", async () => {
  const service = createManualEvidenceRecoveryReviewService({ store: {
    readManualEvidenceRetainedSource: async () => { throw new Error("offline"); },
    listManualEvidenceRetainedSources: async () => { throw new Error("offline"); }
  }, readSourceSnapshot: () => assert.fail("must not read client provided snapshot") });
  assert.equal((await service.readRetainedSource({ retentionId: "receipt", sourceSnapshot: { ref: "forged" } })).code, "RADAR_RETAINED_SOURCE_UNAVAILABLE");
  assert.equal((await service.listRetainedSources()).code, "RADAR_RETAINED_SOURCE_UNAVAILABLE");
});
