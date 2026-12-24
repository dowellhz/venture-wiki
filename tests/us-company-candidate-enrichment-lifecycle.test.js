/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
"use strict";

const assert = require("node:assert/strict");

const test = require("node:test");

const {
  US_COMPANY_EVIDENCE_RETRY_POLICY_VERSION,
  US_COMPANY_ENRICHMENT_SCHEMA_VERSION,
  applyCandidateEnrichmentCheckpoint,
  clearCandidateEvidenceDeferral,
  completeCandidateEnrichment,
  deferCandidateForEvidence,
  failCandidateEnrichment,
  hasRetryableEvidenceHold,
  isCandidateEnrichmentOutdated,
  isRetryDue,
  markCandidateEntityAmbiguous,
  recoverInterruptedCandidateEnrichment,
  shouldDeferExhaustedCandidate,
  startCandidateEnrichment
} = require("../us-company/candidate-enrichment-lifecycle.js");

const { shouldEnrichCandidate } = require("../us-company/candidate-workflow-service.js");

const { buildBlockingReasonMetrics } = require("../us-company/admin-directory-candidate-service.js");

const { createUsCompanyRadarAutomationService } = require("../us-company/radar-automation-service.js");

test("US candidate enrichment lifecycle persists a lease and current schema", () => {
  const running = startCandidateEnrichment({ id: "candidate_1", enrichmentAttempts: 1 }, {
    now: "2026-07-14T00:00:00.000Z",
    runId: "run_1"
  });
  assert.equal(running.enrichmentStatus, "running");
  assert.equal(running.enrichmentAttempts, 2);
  assert.equal(running.enrichmentStartedAt, "2026-07-14T00:00:00.000Z");
  assert.equal(running.enrichmentRunId, "run_1");

  const completed = completeCandidateEnrichment({ ...running, status: "enriched" }, {
    now: "2026-07-14T00:01:00.000Z"
  });
  assert.equal(completed.enrichmentSchemaVersion, US_COMPANY_ENRICHMENT_SCHEMA_VERSION);
  assert.equal(completed.enrichmentStartedAt, "");
  assert.equal(isCandidateEnrichmentOutdated(completed), true);

  const assessed = { ...completed, positioningAssessment: { kind: "business_definition" } };
  assert.equal(isCandidateEnrichmentOutdated(assessed), false);
});

test("US candidate ambiguous identity transition is immutable and preserves issues", () => {
  const candidate = { id: "candidate_1", status: "discovered", verificationIssues: ["existing"] };
  const transitioned = markCandidateEntityAmbiguous(candidate, { now: "2026-08-11T00:00:00.000Z" });
  assert.equal(candidate.status, "discovered");
  assert.equal(transitioned.status, "enriched");
  assert.deepEqual(transitioned.verificationIssues, [
    "existing",
    "实体匹配存在多个候选，需要补充官网或别名证据。"
  ]);
});

test("US candidate enrichment failure retries only within the configured attempt budget", () => {
  const first = failCandidateEnrichment({ id: "candidate_1", enrichmentAttempts: 1 }, new Error("network"), {
    now: "2026-07-14T00:00:00.000Z",
    maxAttempts: 2,
    retryDelayMs: 0
  });
  assert.equal(first.status, "enrichment_pending");
  assert.equal(shouldEnrichCandidate(first, { maxEnrichmentAttempts: "2" }, Date.parse("2026-07-14T00:00:01.000Z")), true);

  const exhausted = failCandidateEnrichment({ id: "candidate_1", enrichmentAttempts: 2 }, new Error("network"), {
    now: "2026-07-14T00:00:00.000Z",
    maxAttempts: 2
  });
  assert.equal(exhausted.status, "failed");
  assert.equal(shouldEnrichCandidate(exhausted, { maxEnrichmentAttempts: "2" }), false);
});

test("US candidate interrupted lease returns the unfinished attempt to the retry budget", () => {
  const recovered = recoverInterruptedCandidateEnrichment({
    id: "candidate_interrupted",
    status: "evidence_pending",
    enrichmentStatus: "running",
    enrichmentAttempts: 2,
    enrichmentStartedAt: "2026-08-02T09:47:00.000Z",
    enrichmentRunId: "run_interrupted"
  }, new Error("worker restarted"), {
    now: "2026-08-02T09:52:00.000Z"
  });

  assert.equal(recovered.status, "enrichment_pending");
  assert.equal(recovered.enrichmentStatus, "failed");
  assert.equal(recovered.enrichmentAttempts, 1);
  assert.equal(recovered.enrichmentFailureCategory, "interrupted");
  assert.equal(recovered.enrichmentNextRetryAt, "2026-08-02T09:52:00.000Z");
  assert.equal(recovered.enrichmentStartedAt, "");
  assert.equal(recovered.enrichmentRunId, "");
  assert.equal(shouldEnrichCandidate(recovered, { maxEnrichmentAttempts: "2" }), true);
});

test("US candidate timeout preserves source and correction checkpoints", () => {
  const checkpointed = applyCandidateEnrichmentCheckpoint({
    id: "candidate_1",
    searchStrategyVersion: "v16"
  }, {
    stage: "correction_sources_acquired",
    checkpointAt: "2026-07-31T00:00:00.000Z",
    searchStrategyVersion: "v17",
    enrichmentQueries: [{ key: "agentic_correction_1", query: "Acme funding" }],
    enrichmentProviders: ["BingDirect"],
    sourceAcquisition: { discovered: 8, fetched: 4, evidenceAccepted: 2 },
    sourceCorrection: { diagnosis: "evidence_gap", terminalAction: "retry" },
    sourceCorrectionHistory: [{ diagnosis: "evidence_gap", terminalAction: "retry" }]
  });

  assert.equal(checkpointed.searchStrategyVersion, "v17");
  assert.equal(checkpointed.sourceAcquisition.fetched, 4);
  assert.equal(checkpointed.sourceCorrection.terminalAction, "retry");
  assert.equal(checkpointed.enrichmentCheckpoint.stage, "correction_sources_acquired");
  assert.equal(checkpointed.enrichmentCheckpoint.evidenceAccepted, 2);
});

test("US candidate lifecycle classifies timeout, retry timing and evidence cleanup", () => {
  const timedOut = failCandidateEnrichment(
    { enrichmentAttempts: 0 },
    Object.assign(new Error("timed out"), { name: "AbortError" }),
    {
      now: "2026-07-31T00:00:00.000Z",
      maxAttempts: 0,
      retryDelayMs: 60000
    }
  );
  assert.equal(timedOut.enrichmentFailureCategory, "timeout");
  assert.equal(timedOut.enrichmentNextRetryAt, "2026-07-31T00:01:00.000Z");
  assert.equal(isRetryDue(timedOut, Date.parse("2026-07-31T00:00:30.000Z")), false);
  assert.equal(isRetryDue(timedOut, Date.parse("2026-07-31T00:01:00.000Z")), true);
  assert.equal(isRetryDue({}, 0), true);

  const clean = {};
  assert.equal(clearCandidateEvidenceDeferral(clean), clean);
  assert.deepEqual(clearCandidateEvidenceDeferral({
    evidencePendingReason: "waiting",
    evidenceNextRetryAt: "later",
    evidenceDeferredAt: "now"
  }), {
    evidencePendingReason: "",
    evidenceNextRetryAt: "",
    evidenceDeferredAt: "",
    evidenceRetryExhaustedAt: ""
  });
  assert.equal(hasRetryableEvidenceHold({ automationDecision: { missing: "invalid" } }), false);
  assert.equal(hasRetryableEvidenceHold({
    automationDecision: { missing: ["实体不匹配"] }
  }), true);
});

test("US candidate evidence deferral respects immediate retry and bounded backoff", () => {
  const now = "2026-07-31T00:00:00.000Z";
  const immediate = deferCandidateForEvidence({}, {
    now,
    reason: "manual evidence URL added",
    immediate: true
  });
  assert.equal(immediate.evidenceNextRetryAt, now);
  assert.equal(immediate.evidencePendingReason, "manual evidence URL added");

  const capped = deferCandidateForEvidence({ evidenceRetryCount: 9 }, { now });
  assert.equal(capped.evidenceRetryCount, 10);
  assert.equal(capped.evidenceRetryPolicyVersion, US_COMPANY_EVIDENCE_RETRY_POLICY_VERSION);
  assert.equal(capped.evidenceNextRetryAt, "");
  assert.equal(capped.evidenceRetryExhaustedAt, now);
  assert.match(capped.evidencePendingReason, /已保留当前最佳内容/);
});

test("US candidate with a stale enrichment schema is selected for one structured refresh", () => {
  const candidate = {
    id: "candidate_legacy",
    status: "enriched",
    enrichmentStatus: "succeeded",
    searchStrategyVersion: "us-bing-en-v15",
    aiNormalization: {},
    enrichmentAttempts: 0
  };
  assert.equal(shouldEnrichCandidate(candidate, { maxEnrichmentAttempts: "2" }), true);
});

test("US radar automation retains exhausted evidence holds without scheduling unbounded retries", async () => {
  const service = createUsCompanyRadarAutomationService();
  const result = await service.applyAutomation([{
    id: "candidate_exhausted",
    status: "enriched",
    enrichmentAttempts: 2,
    enrichmentCompletedAt: "2000-01-01T00:00:00.000Z",
    automationDecision: { action: "hold", missing: ["至少 2 个独立来源"] }
  }], {
    autoArchiveInsufficientEvidenceEnabled: "1",
    maxEnrichmentAttempts: "2",
    lowConfidenceRetentionDays: "3"
  });
  assert.equal(result.archived, 0);
  assert.equal(result.deferred, 1);
  assert.equal(result.candidates[0].status, "evidence_pending");
  assert.equal(result.candidates[0].archivedAt, "");
  assert.equal(result.candidates[0].evidenceNextRetryAt, "");
  assert.ok(result.candidates[0].evidenceRetryExhaustedAt);
  assert.equal(shouldEnrichCandidate(result.candidates[0], { maxEnrichmentAttempts: "2" }), false);
});

test("US radar automation restores legacy low-confidence archives that only lacked evidence", async () => {
  const service = createUsCompanyRadarAutomationService();
  const result = await service.applyAutomation([{
    id: "candidate_legacy_archive",
    status: "archived_low_confidence",
    archiveReason: "未通过自动入库门禁：至少 2 个独立来源",
    archivedAt: "2026-07-28T00:00:00.000Z",
    automationDecision: { action: "hold", missing: ["至少 2 个独立来源"] }
  }], {});

  assert.equal(result.candidates[0].status, "evidence_pending");
  assert.equal(result.candidates[0].archivedAt, "");
  assert.equal(result.candidates[0].sourceGateRetryCount, 0);
  assert.match(result.candidates[0].evidencePendingReason, /历史证据不足归档已恢复/);
});

test("US radar automation recovers legacy non-US false positives and publishes them", async () => {
  const published = [];
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true,
    publishCandidateNatively: async (candidate) => {
      published.push(candidate.id);
      return { ok: true, companyId: `published_${candidate.id}` };
    }
  });
  const result = await service.applyAutomation([{
    id: "candidate_lucis",
    nameEn: "Lucis",
    status: "archived_low_confidence",
    failureCategory: "not_target_company",
    enrichmentError: "AI 整理判断为非目标公司或实体不匹配",
    confidence: 0.95,
    fundingAmount: "$20M",
    fundingRound: "Series A",
    oneLinerEn: "Lucis provides AI-assisted preventive healthcare.",
    sourceUrls: ["https://example.com/lucis", "https://example.com/lucis-funding"],
    sourceEvidence: [{
      field: "businessPositioning",
      sourceUrl: "https://example.com/lucis",
      sourceStrength: "strong"
    }],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 },
    aiNormalization: {
      isUsCompany: false,
      confidence: 0.95,
      positioningAssessment: {
        kind: "business_definition",
        confidence: 0.95,
        evidenceUrls: ["https://example.com/lucis"]
      },
      relevantSourceUrls: ["https://example.com/lucis-funding"],
      verificationIssues: ["公司为法国初创企业，非美国公司。"]
    }
  }], { autoPublishEnabled: "1" });

  assert.deepEqual(published, ["candidate_lucis"]);
  assert.equal(result.recovered, 1);
  assert.equal(result.published, 1);
  assert.equal(result.candidates[0].status, "published_new");
  assert.equal(result.candidates[0].failureCategory, "");
});

test("US radar automation republishes a retained candidate after structured identity resolves a negated warning", async () => {
  const sourceA = "https://www.forbes.com/corgi";
  const sourceB = "https://techcrunch.com/corgi";
  const published = [];
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true,
    publishCandidateNatively: async (candidate) => {
      published.push(candidate.id);
      return { ok: true, companyId: `published_${candidate.id}` };
    }
  });
  const result = await service.applyAutomation([{
    id: "candidate_corgi",
    nameEn: "Corgi",
    status: "evidence_pending",
    enrichmentStatus: "failed",
    enrichmentAttempts: 2,
    confidence: 0.9,
    fundingAmount: "$106M",
    fundingRound: "Series B1",
    investors: "TCV",
    oneLinerEn: "Corgi is an AI-powered commercial insurance platform.",
    sourceUrls: [sourceA, sourceB],
    sourceEvidence: [
      { field: "fundingAmount", value: "$106M", sourceUrl: sourceA, sourceStrength: "strong" },
      { field: "fundingRound", value: "Series B1", sourceUrl: sourceA, sourceStrength: "strong" },
      { field: "investors", value: "TCV", sourceUrl: sourceB, sourceStrength: "strong" },
      {
        field: "businessPositioning",
        value: "Corgi is an AI-powered commercial insurance platform.",
        sourceUrl: sourceA,
        sourceStrength: "strong"
      }
    ],
    enrichmentSummary: { sourceCount: 2, strongSources: 2 },
    positioningAssessment: {
      kind: "business_definition",
      confidence: 0.95,
      evidenceUrls: [sourceA, sourceB]
    },
    aiNormalization: {
      isTargetOperatingCompany: true,
      sourceIdentityAssessments: [
        { url: sourceA, sameEntity: true, confidence: 0.97 },
        { url: sourceB, sameEntity: true, confidence: 0.99 }
      ],
      verificationIssues: ["所有来源都指向同一家公司，没有公司名称混淆问题。"]
    },
    automationDecision: {
      action: "hold",
      passed: false,
      missing: ["AI 判断非目标公司或实体不匹配"],
      policyVersion: 5,
      evaluatedAt: "2026-08-02T09:47:05.000Z"
    }
  }], {
    autoPublishEnabled: "1",
    autoPublishMinConfidence: "0.86",
    minSources: "2",
    minStrongSources: "1"
  });

  assert.equal(result.decisionRefreshed, 1);
  assert.equal(result.published, 1);
  assert.deepEqual(published, ["candidate_corgi"]);
  assert.equal(result.candidates[0].status, "published_new");
  assert.equal(result.candidates[0].enrichmentStatus, "succeeded");
});
