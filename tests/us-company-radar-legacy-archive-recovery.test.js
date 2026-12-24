"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createUsCompanyRadarAutomationService } = require("../us-company/radar-automation-service.js");
const {
  recoverInsufficientEvidenceCandidate,
  recoverLegacyOverseasCandidate,
  recoverRadarCandidates
} = require("../us-company/radar-candidate-recovery-service.js");

test("US radar automation restores evidence-only legacy archives even when archive reason is missing", async () => {
  const service = createUsCompanyRadarAutomationService();
  const result = await service.applyAutomation([{
    id: "candidate_legacy_empty_reason",
    status: "archived_low_confidence",
    archiveReason: "",
    archivedAt: "2026-07-28T00:00:00.000Z",
    automationDecision: {
      action: "hold",
      missing: ["至少 2 个独立来源", "公司定位仅描述融资事件"]
    }
  }], {});

  assert.equal(result.candidates[0].status, "evidence_pending");
  assert.equal(result.candidates[0].archivedAt, "");
});

test("US radar automation does not restore verified invalid-event archives", async () => {
  const service = createUsCompanyRadarAutomationService();
  const result = await service.applyAutomation([{
    id: "candidate_contract",
    status: "archived_low_confidence",
    automationDecision: { action: "hold", missing: ["至少 2 个融资字段"] },
    sourceCorrection: {
      diagnosis: "wrong_event",
      confidence: 0.95,
      evidenceUrls: ["https://example.com/compute-contract"],
      eventFingerprint: {},
      terminalAction: "archive_invalid"
    }
  }], {});

  assert.equal(result.candidates[0].status, "archived_low_confidence");
});

test("US radar recovery restores the dedicated legacy evidence status immediately", () => {
  const recovered = recoverInsufficientEvidenceCandidate({
    id: "candidate_archived_evidence",
    status: "archived_insufficient_evidence",
    archivedAt: "2026-07-01T00:00:00.000Z",
    archiveReason: "legacy",
    sourceGateRetryCount: 2
  }, "2026-08-06T00:00:00.000Z");

  assert.equal(recovered.status, "evidence_pending");
  assert.equal(recovered.archivedAt, "");
  assert.equal(recovered.archiveReason, "");
  assert.equal(recovered.sourceGateRetryCount, 0);
  assert.equal(recovered.evidenceNextRetryAt, "2026-08-06T00:00:00.000Z");
});

test("US radar recovery recognizes every historical evidence-only archive reason", () => {
  for (const archiveReason of [
    "自动抓取失败：未取得可用来源",
    "未通过自动入库门禁：至少 2 个独立来源",
    "自动处理后可信度不足，已忽略"
  ]) {
    const candidate = {
      id: archiveReason,
      status: "archived_low_confidence",
      archiveReason
    };
    assert.equal(recoverInsufficientEvidenceCandidate(candidate).status, "evidence_pending", archiveReason);
  }
});

test("US radar recovery never reopens China, invalid-event, or semantic archives", () => {
  const candidates = [
    {
      id: "china",
      status: "archived_low_confidence",
      archiveReason: "未通过自动入库门禁：至少 2 个独立来源",
      isChineseCompany: true,
      chinaCompanyConfidence: 0.97,
      chinaCompanyEvidenceUrls: ["https://a.example/china", "https://b.example/china"]
    },
    {
      id: "verified_invalid",
      status: "archived_low_confidence",
      archiveReason: "未通过自动入库门禁：至少 2 个独立来源",
      sourceCorrection: {
        diagnosis: "entity_mismatch",
        confidence: 0.95,
        evidenceUrls: ["https://example.com/wrong-company"]
      }
    },
    {
      id: "terminal_invalid",
      status: "archived_low_confidence",
      archiveReason: "未通过自动入库门禁：至少 2 个独立来源",
      sourceCorrection: { terminalAction: "archive_invalid" }
    },
    {
      id: "semantic_gap",
      status: "archived_low_confidence",
      archiveReason: "",
      automationDecision: { missing: ["实体身份存在高风险冲突"] }
    },
    {
      id: "no_gap",
      status: "archived_low_confidence",
      archiveReason: "",
      automationDecision: { missing: [] }
    },
    {
      id: "active",
      status: "enriched",
      archiveReason: "未通过自动入库门禁：至少 2 个独立来源"
    },
    {
      id: "entity_review",
      status: "archived_insufficient_evidence",
      entityReviewStatus: "required",
      automationBlocked: true,
      existingCompanyId: "wrong_company",
      existingCompanyTitle: "Wrong Company"
    }
  ];

  for (const candidate of candidates) {
    assert.equal(recoverInsufficientEvidenceCandidate(candidate), candidate, candidate.id);
  }
});

test("US radar legacy overseas recovery requires every structured identity condition", () => {
  const validAi = {
    isUsCompany: false,
    companyNameEn: "Overseas AI",
    confidence: 0.95,
    positioningAssessment: {
      kind: "business_definition",
      confidence: 0.95,
      evidenceUrls: ["https://example.com/overseas"]
    }
  };
  const base = {
    id: "candidate_overseas",
    nameEn: "Overseas AI",
    status: "archived_low_confidence",
    failureCategory: "not_target_company",
    confidence: 0.95,
    fundingAmount: "$20M",
    fundingRound: "Series A",
    oneLinerEn: "Overseas AI builds enterprise software.",
    sourceUrls: ["https://example.com/overseas", "https://news.example.com/overseas"],
    sourceEvidence: [{
      field: "fundingAmount",
      sourceUrl: "https://example.com/overseas",
      sourceStrength: "strong"
    }],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 },
    aiNormalization: validAi
  };
  const rejected = [
    { ...base, status: "enriched" },
    { ...base, failureCategory: "identity_mismatch" },
    { ...base, aiNormalization: null },
    { ...base, aiNormalization: { ...validAi, isTargetOperatingCompany: true } },
    { ...base, aiNormalization: { ...validAi, isUsCompany: true } },
    { ...base, aiNormalization: { isUsCompany: false, confidence: 0.4 } }
  ];

  for (const candidate of rejected) {
    assert.equal(recoverLegacyOverseasCandidate(candidate), candidate);
  }

  const insufficient = {
    ...base,
    fundingAmount: "",
    fundingRound: "",
    sourceUrls: []
  };
  assert.equal(recoverLegacyOverseasCandidate(insufficient), insufficient);
});

test("US radar recovery reports each recovery category and deduplicates ids", () => {
  const result = recoverRadarCandidates([{
    id: "same",
    status: "archived_insufficient_evidence"
  }, {
    id: "same",
    status: "archived_low_confidence",
    archiveReason: "自动抓取失败：未取得可用来源"
  }], {}, "2026-08-06T00:00:00.000Z");

  assert.deepEqual(result.insufficientEvidenceRecoveredIds, ["same", "same"]);
  assert.deepEqual(result.legacyOverseasRecoveredIds, []);
  assert.deepEqual(result.recoveredIds, ["same"]);
});

test("US radar legacy overseas recovery preserves prior decision history", () => {
  const sourceUrl = "https://example.com/history-ai";
  const priorDecision = { action: "hold", missing: ["legacy geography check"] };
  const candidate = {
    id: "candidate_history",
    nameEn: "History AI",
    status: "archived_low_confidence",
    failureCategory: "not_target_company",
    confidence: 0.95,
    fundingAmount: "$20M",
    fundingRound: "Series A",
    oneLinerEn: "History AI builds enterprise software.",
    sourceUrls: [sourceUrl, "https://news.example.com/history-ai"],
    sourceEvidence: [
      { field: "fundingAmount", sourceUrl, sourceStrength: "strong" },
      { field: "businessPositioning", sourceUrl, sourceStrength: "strong" }
    ],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 },
    decisions: [priorDecision],
    aiNormalization: {
      isUsCompany: false,
      confidence: 0.95,
      positioningAssessment: {
        kind: "business_definition",
        confidence: 0.95,
        evidenceUrls: [sourceUrl]
      }
    }
  };

  const recovered = recoverLegacyOverseasCandidate(candidate);
  assert.notEqual(recovered, candidate);
  assert.equal(recovered.automationDecision.passed, true);
  assert.equal(recovered.decisions[1], priorDecision);
});

test("automation compares workflow objects without serializing the complete evidence array", async () => {
  const service = createUsCompanyRadarAutomationService();
  const evidence = { toJSON() { assert.fail("automation should not serialize candidate evidence"); } };
  const result = await service.applyAutomation([{ id: "published", status: "published_new", publishedUsCompanyId: "id",
    evidence }], {});
  assert.equal(result.candidates[0].evidence, evidence);
});
