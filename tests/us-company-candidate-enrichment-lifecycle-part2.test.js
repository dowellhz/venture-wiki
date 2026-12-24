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
  recoverInterruptedCandidateEnrichment,
  shouldDeferExhaustedCandidate,
  startCandidateEnrichment
} = require("../us-company/candidate-enrichment-lifecycle.js");

const { shouldEnrichCandidate } = require("../us-company/candidate-workflow-service.js");

const { buildBlockingReasonMetrics } = require("../us-company/admin-directory-candidate-service.js");

const { createUsCompanyRadarAutomationService } = require("../us-company/radar-automation-service.js");

test("US candidate checkpoint merge preserves prior fields when a partial checkpoint arrives", () => {
  const candidate = {
    searchStrategyVersion: "v16",
    enrichmentQueries: [{ query: "prior" }],
    enrichmentProviders: ["BingDirect"],
    sourceAcquisition: { discovered: 2 },
    sourceCorrection: { diagnosis: "fetch_blocked" },
    sourceCorrectionHistory: [{ diagnosis: "fetch_blocked" }]
  };

  assert.equal(applyCandidateEnrichmentCheckpoint(candidate, null), candidate);
  const merged = applyCandidateEnrichmentCheckpoint(candidate, {
    stage: "",
    checkpointAt: ""
  });
  assert.equal(merged.searchStrategyVersion, "v16");
  assert.equal(merged.enrichmentQueries, candidate.enrichmentQueries);
  assert.equal(merged.enrichmentProviders, candidate.enrichmentProviders);
  assert.equal(merged.sourceAcquisition, candidate.sourceAcquisition);
  assert.equal(merged.sourceCorrection, candidate.sourceCorrection);
  assert.equal(merged.sourceCorrectionHistory, candidate.sourceCorrectionHistory);
  assert.deepEqual(merged.enrichmentCheckpoint, {
    stage: "",
    checkpointAt: "",
    discovered: 0,
    fetched: 0,
    evidenceAccepted: 0
  });
});

test("US candidate immediately re-evaluates evidence holds created by an older retry policy", () => {
  const futureRetry = {
    status: "evidence_pending",
    evidenceNextRetryAt: "2026-08-30T00:00:00.000Z"
  };
  const nowMs = Date.parse("2026-08-01T00:00:00.000Z");

  assert.equal(shouldEnrichCandidate(futureRetry, {}, nowMs), true);
  assert.equal(shouldEnrichCandidate({
    ...futureRetry,
    evidenceRetryPolicyVersion: US_COMPANY_EVIDENCE_RETRY_POLICY_VERSION
  }, {}, nowMs), false);
});

test("US candidate retains its best evidence draft after the configured automatic budget", () => {
  const candidate = {
    id: "candidate_1",
    status: "enriched",
    enrichmentAttempts: 2,
    enrichmentCompletedAt: "2026-07-10T00:00:00.000Z",
    automationDecision: { action: "hold", missing: ["公司定位缺少来源证据"] }
  };
  const config = {
    autoArchiveInsufficientEvidenceEnabled: "1",
    maxEnrichmentAttempts: "2",
    lowConfidenceRetentionDays: "3"
  };
  assert.equal(shouldDeferExhaustedCandidate(candidate, config, Date.parse("2026-07-12T00:00:00.000Z")), false);
  assert.equal(shouldDeferExhaustedCandidate(candidate, config, Date.parse("2026-07-14T00:00:00.000Z")), true);
  const deferred = deferCandidateForEvidence(candidate, { now: "2026-07-14T00:00:00.000Z" });
  assert.equal(deferred.status, "evidence_pending");
  assert.equal(deferred.archiveReason, "");
  assert.match(deferred.evidencePendingReason, /公司定位缺少来源证据/);
  assert.equal(deferred.evidenceNextRetryAt, "");
  assert.equal(deferred.evidenceRetryExhaustedAt, "2026-07-14T00:00:00.000Z");
  assert.match(deferred.evidencePendingReason, /可补充来源后手动重试/);
});

test("US candidate treats zero evidence-retention days as immediate deferral after retries are exhausted", () => {
  const config = {
    autoArchiveInsufficientEvidenceEnabled: "1",
    maxEnrichmentAttempts: "2",
    lowConfidenceRetentionDays: "0"
  };
  const exhausted = {
    id: "candidate_exhausted",
    status: "enriched",
    enrichmentAttempts: 2,
    enrichmentCompletedAt: "2026-07-14T00:00:00.000Z",
    automationDecision: { action: "hold", missing: ["至少 2 个独立来源"] }
  };
  const retryable = { ...exhausted, enrichmentAttempts: 1 };
  assert.equal(shouldDeferExhaustedCandidate(retryable, config, Date.parse("2026-07-14T00:00:00.000Z")), false);
  assert.equal(shouldDeferExhaustedCandidate(exhausted, config, Date.parse("2026-07-14T00:00:00.000Z")), true);
});

test("US candidate treats exhausted source retries as terminal even when legacy attempt count drifted", () => {
  const candidate = {
    id: "candidate_source_exhausted",
    status: "enriched",
    enrichmentAttempts: 1,
    sourceGateRetryCount: 2,
    enrichmentCompletedAt: "2026-07-10T00:00:00.000Z",
    decisions: [{ action: "hold", missing: ["至少 2 个独立来源"] }]
  };
  const config = {
    autoArchiveInsufficientEvidenceEnabled: "1",
    maxEnrichmentAttempts: "2",
    lowConfidenceRetentionDays: "3"
  };
  assert.equal(shouldDeferExhaustedCandidate(candidate, config, Date.parse("2026-07-14T00:00:00.000Z")), true);
});

test("US candidate retries when its current evidence hold survives only in decision history", () => {
  const candidate = {
    id: "candidate_history_hold",
    status: "enriched",
    enrichmentStatus: "succeeded",
    enrichmentSchemaVersion: US_COMPANY_ENRICHMENT_SCHEMA_VERSION,
    positioningAssessment: { kind: "business_definition" },
    searchStrategyVersion: "us-bing-en-v15",
    aiNormalization: {},
    enrichmentAttempts: 1,
    automationDecision: null,
    decisions: [{ action: "hold", missing: ["至少 2 个融资字段"] }, null]
  };
  assert.equal(shouldEnrichCandidate(candidate, { maxEnrichmentAttempts: "2" }), true);
});

test("US radar metrics expose actionable blocking reason buckets", () => {
  const metrics = buildBlockingReasonMetrics([
    { automationDecision: { missing: ["公司定位缺少来源证据"] }, enrichmentAttempts: 2 },
    { automationDecision: { missing: ["至少 2 个融资字段"] }, enrichmentAttempts: 1 },
    { automationDecision: { missing: ["至少 2 个独立来源", "至少 1 个强来源"] }, enrichmentAttempts: 2 },
    {
      status: "published_new",
      publishedUsCompanyId: "published_1",
      automationDecision: { missing: ["公司定位缺少来源证据", "至少 2 个融资字段"] },
      enrichmentAttempts: 3
    }
  ]);
  assert.deepEqual(metrics, {
    positioning: 1,
    funding: 1,
    sources: 1,
    retryExhausted: 2,
    staleRunning: 0
  });
});

test("US radar automation refreshes and publishes a retained high-confidence single-source candidate", async () => {
  const published = [];
  const sourceUrl = "https://techcrunch.com/2026/07/24/prentis";
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true,
    publishCandidateNatively: async (candidate) => {
      published.push(candidate);
      return { ok: true, companyId: `published_${candidate.id}` };
    }
  });
  const result = await service.applyAutomation([{
    id: "candidate_prentis",
    nameEn: "Prentis",
    status: "evidence_pending",
    enrichmentStatus: "succeeded",
    enrichmentAttempts: 3,
    confidence: 0.9,
    fundingAmount: "$100M",
    oneLinerEn: "Prentis builds computer-use AI systems.",
    positioningAssessment: {
      kind: "business_definition",
      confidence: 0.95,
      evidenceUrls: [sourceUrl]
    },
    sourceUrls: [sourceUrl],
    sourceEvidence: [
      {
        field: "fundingAmount",
        value: "$100M",
        sourceUrl,
        sourceStrength: "strong"
      },
      {
        field: "businessPositioning",
        value: "Prentis builds computer-use AI systems.",
        sourceUrl,
        sourceStrength: "strong"
      }
    ],
    enrichmentSummary: { sourceCount: 1, strongSources: 1 },
    sourceCorrection: {
      diagnosis: "evidence_gap",
      terminalAction: "retry"
    },
    automationDecision: {
      action: "hold",
      passed: false,
      missing: ["至少 2 个独立来源"],
      evaluatedAt: "2026-07-25T00:00:00.000Z"
    }
  }], {
    autoPublishEnabled: "1",
    autoPublishMinConfidence: "0.86",
    minSources: "2",
    minStrongSources: "1"
  });

  assert.equal(result.decisionRefreshed, 1);
  assert.equal(result.published, 1);
  assert.equal(published[0].enrichmentAttempts, 3);
  assert.equal(published[0].automationDecision.action, "auto_publish_ready");
  assert.equal(result.candidates[0].status, "published_new");
});

test("US radar automation projects normalized funding before a retained candidate is published", async () => {
  let publishedCandidate;
  const sourceUrl = "https://www.boringcompany.com/seriescround";
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true,
    publishCandidateNatively: async (candidate) => {
      publishedCandidate = candidate;
      return { ok: true, companyId: `published_${candidate.id}` };
    }
  });
  const result = await service.applyAutomation([{
    id: "candidate_boring",
    nameEn: "The Boring Company",
    status: "enriched",
    enrichmentStatus: "succeeded",
    enrichmentAttempts: 2,
    confidence: 0.9,
    oneLinerEn: "The Boring Company builds low-cost transportation tunnels.",
    positioningAssessment: {
      kind: "business_definition",
      confidence: 0.95,
      evidenceUrls: [sourceUrl]
    },
    sourceUrls: [sourceUrl, "https://example.com/boring-company"],
    sourceEvidence: [{
      field: "businessPositioning",
      value: "The Boring Company builds low-cost transportation tunnels.",
      sourceUrl,
      sourceStrength: "strong"
    }],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 },
    automationDecision: {
      action: "hold",
      passed: false,
      missing: ["至少 2 个融资字段"]
    },
    aiNormalization: {
      fundingEvents: [{
        round: "Series C",
        amount: "$675M",
        investors: "Vy Capital, Sequoia Capital",
        sourceUrl
      }]
    }
  }], { autoPublishEnabled: "1" });

  assert.equal(result.published, 1);
  assert.equal(publishedCandidate.fundingAmount, "$675M");
  assert.equal(publishedCandidate.fundingRound, "Series C");
  assert.equal(publishedCandidate.investors, "Vy Capital, Sequoia Capital");
});

test("US radar automation does not rewrite an unchanged refreshed decision", async () => {
  const sourceUrl = "https://techcrunch.com/acme";
  const service = createUsCompanyRadarAutomationService();
  const first = await service.applyAutomation([{
    id: "candidate_idempotent",
    nameEn: "Acme",
    status: "enriched",
    confidence: 0.9,
    fundingAmount: "$12M",
    oneLinerEn: "Acme builds enterprise AI software.",
    sourceUrls: [sourceUrl, "https://acme.example"],
    sourceEvidence: [{
      field: "fundingAmount",
      value: "$12M",
      sourceUrl,
      sourceStrength: "strong"
    }],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 },
    automationDecision: { action: "hold", missing: ["至少 2 个融资字段"] }
  }], { autoPublishEnabled: "0" });
  const second = await service.applyAutomation(first.candidates, { autoPublishEnabled: "0" });

  assert.equal(first.changed, true);
  assert.equal(first.decisionRefreshed, 1);
  assert.equal(second.changed, false);
});

test("expired overseas evidence holds archive only after their evidence window ends", () => {
  const { shouldArchiveExpiredEvidenceCandidate } = require("../us-company/candidate-workflow-service.js");
  const held = {
    status: "evidence_pending", firstSeenAt: "2026-08-01T00:00:00Z",
    evidenceRetryExhaustedAt: "2026-08-12T00:00:00Z"
  };
  const config = { autoArchiveInsufficientEvidenceEnabled: "1", lookbackDays: "14", lowConfidenceRetentionDays: "3" };
  assert.equal(shouldArchiveExpiredEvidenceCandidate(held, config, Date.parse("2026-08-14T00:00:00Z")), false);
  const now = Date.parse("2026-08-16T00:00:00Z");
  assert.equal(shouldArchiveExpiredEvidenceCandidate(held, config, now), true);
  assert.equal(shouldArchiveExpiredEvidenceCandidate({ ...held, evidenceRefresh: { sourceUrl: "https://example.com" } }, config, now), false);
  assert.equal(shouldArchiveExpiredEvidenceCandidate({ ...held, publishedUsCompanyId: "existing" }, config, now), false);
  assert.equal(shouldArchiveExpiredEvidenceCandidate({ ...held, entityReviewStatus: "required" }, config, now), false);
});
