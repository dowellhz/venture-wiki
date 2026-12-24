"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  applyRadarAutoIngestSuppressions,
  restoreRadarCandidateSuppression,
  suppressRadarCandidatesForDeletedEntry
} = require("../radar-company/auto-ingest-suppression.js");
const { inspectAutoIngestAdmission } = require("../radar-company/auto-ingest-admission.js");

function linkedCandidate() {
  return {
    id: "candidate_1",
    companyName: "Acme",
    sourceUrl: "https://example.com/financing?id=1",
    status: "已存在，已入库",
    entryId: "entry_1",
    entryTitle: "Acme",
    autoIngestStatus: "succeeded",
    autoIngestEntryId: "entry_1"
  };
}

test("entry deletion records a durable source-identity suppression", () => {
  const result = suppressRadarCandidatesForDeletedEntry({
    candidates: [linkedCandidate()],
    autoIngestSuppressions: {}
  }, {
    id: "entry_1",
    title: "Acme",
    type: "公司"
  }, {
    now: "2026-07-17T10:00:00.000Z",
    reason: "人工删除错误实体"
  });

  assert.equal(result.changed, true);
  const candidate = result.financingRadar.candidates[0];
  assert.equal(candidate.status, "已归档");
  assert.equal(candidate.autoIngestStatus, "suppressed");
  assert.equal(candidate.entryId, "");
  assert.equal(candidate.autoIngestSuppression.entryId, "entry_1");
  assert.equal(candidate.autoIngestSuppression.reason, "人工删除错误实体");
  assert.equal(candidate.workflow.stage, "archived");
  assert.equal(Object.keys(result.financingRadar.autoIngestSuppressions).length, 1);
});

test("rediscovered candidate inherits deletion suppression and fails admission", () => {
  const suppressed = suppressRadarCandidatesForDeletedEntry({
    candidates: [linkedCandidate()]
  }, { id: "entry_1", title: "Acme" }, {
    now: "2026-07-17T10:00:00.000Z"
  }).financingRadar;
  const rediscovered = {
    id: "candidate_2",
    companyName: "Acme",
    sourceUrl: "https://example.com/financing?id=1",
    financingDate: new Date().toISOString(),
    round: "A轮",
    amount: "1亿元",
    investors: "示例资本",
    sourceTitle: "Acme完成A轮融资",
    sourceText: "Acme是一家企业软件公司，近日完成A轮融资，示例资本领投。"
  };

  const [candidate] = applyRadarAutoIngestSuppressions(
    [rediscovered],
    suppressed.autoIngestSuppressions
  );
  const admission = inspectAutoIngestAdmission(candidate, [], { lookbackDays: 30 }, () => null);

  assert.equal(candidate.autoIngestStatus, "suppressed");
  assert.equal(candidate.autoIngestSuppression.entryId, "entry_1");
  assert.equal(admission.ok, false);
  assert.equal(admission.reason, "entry-deleted");
});

test("explicit restore removes durable suppression", () => {
  const suppressed = suppressRadarCandidatesForDeletedEntry({
    candidates: [linkedCandidate()]
  }, { id: "entry_1", title: "Acme" }, {
    now: "2026-07-17T10:00:00.000Z"
  }).financingRadar;

  const restored = restoreRadarCandidateSuppression(suppressed, "candidate_1");

  assert.equal(restored.changed, true);
  assert.equal(restored.financingRadar.candidates[0].autoIngestStatus, "");
  assert.equal(restored.financingRadar.candidates[0].autoIngestSuppression, undefined);
  assert.equal(restored.financingRadar.candidates[0].workflow.stage, "discovered");
  assert.deepEqual(restored.financingRadar.autoIngestSuppressions, {});
});

test("rediscovery retains the original task identity from durable deletion suppression", () => {
  const candidate = { ...linkedCandidate(), autoIngestJobId: "original-job" };
  const suppressed = suppressRadarCandidatesForDeletedEntry({ candidates: [candidate] }, { id: candidate.entryId });
  const rediscovered = { companyName: candidate.companyName, sourceUrl: candidate.sourceUrl };
  const [restoredProtection] = applyRadarAutoIngestSuppressions([rediscovered], suppressed.financingRadar.autoIngestSuppressions);
  assert.equal(restoredProtection.autoIngestSuppression.previousJobId, "original-job");
});
