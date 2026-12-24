const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildPublishedCandidatePatch,
  canAutoPublishCandidate,
  isGeneratedUsCompany,
  shouldAutoArchiveRejectedCandidate,
  shouldEnrichCandidate,
  shouldProcessExistingCandidatesAfterConfigChange
} = require("../us-company/candidate-workflow-service.js");
const { US_COMPANY_SEARCH_STRATEGY_VERSION } = require("../us-company/search-query-builder.js");
const {
  US_COMPANY_ENRICHMENT_SCHEMA_VERSION,
  US_COMPANY_EVIDENCE_RETRY_POLICY_VERSION
} = require("../us-company/candidate-enrichment-lifecycle.js");

function currentEnrichment(candidate = {}) {
  return {
    enrichmentSchemaVersion: US_COMPANY_ENRICHMENT_SCHEMA_VERSION,
    positioningAssessment: { kind: "business_definition" },
    ...candidate
  };
}

test("US candidate workflow allows ready candidates without active ingest jobs", () => {
  assert.equal(canAutoPublishCandidate({ status: "auto_publish_ready" }), true);
  assert.equal(canAutoPublishCandidate({ status: "auto_publish_ready", ingestStatus: "running" }), false);
  assert.equal(canAutoPublishCandidate({ status: "auto_publish_ready", ingestJobId: "job_1", ingestStatus: "queued" }), false);
  assert.equal(canAutoPublishCandidate({ status: "auto_publish_ready", ingestJobId: "job_1", ingestStatus: "failed" }), true);
  assert.equal(canAutoPublishCandidate({
    status: "auto_publish_ready",
    ingestStatus: "failed",
    ingestAttempts: 1,
    ingestNextRetryAt: "2026-08-20T00:00:00.000Z"
  }, { maxPublishAttempts: "2" }, Date.parse("2026-08-19T00:00:00.000Z")), false);
  assert.equal(canAutoPublishCandidate({
    status: "auto_publish_ready",
    ingestStatus: "failed",
    ingestAttempts: 2
  }, { maxPublishAttempts: "2" }), false);
  assert.equal(canAutoPublishCandidate({ status: "auto_publish_ready", publishedUsCompanyId: "us_1" }), false);
  assert.equal(canAutoPublishCandidate({
    status: "auto_publish_ready",
    sourceCorrection: { terminalAction: "retry" }
  }), false);
  assert.equal(canAutoPublishCandidate({
    status: "auto_publish_ready",
    sourceCorrection: { terminalAction: "ready_for_gate" }
  }), true);
  assert.equal(canAutoPublishCandidate({
    status: "auto_publish_ready",
    sourceCorrection: { diagnosis: "evidence_gap", terminalAction: "retry" },
    automationDecision: {
      action: "auto_publish_ready",
      passed: true,
      sourceGateMode: "high_confidence_source_backed_funding"
    }
  }), true);
  assert.equal(canAutoPublishCandidate({
    status: "auto_publish_ready",
    sourceCorrection: { diagnosis: "ambiguous_identity", terminalAction: "retry" },
    automationDecision: {
      action: "auto_publish_ready",
      passed: true,
      sourceGateMode: "high_confidence_source_backed_funding"
    }
  }), false);
  assert.equal(canAutoPublishCandidate({
    status: "auto_publish_ready",
    isChineseCompany: false,
    aiNormalization: {
      isTargetOperatingCompany: true,
      sourceIdentityAssessments: [
        { url: "https://techcrunch.com/fish-audio", sameEntity: true, confidence: 0.98 },
        { url: "https://finance.yahoo.com/fish-audio", sameEntity: true, confidence: 0.98 }
      ]
    },
    sourceCorrection: {
      diagnosis: "ambiguous_identity",
      confidence: 0.7,
      terminalAction: "retry"
    },
    automationDecision: {
      action: "auto_publish_ready",
      passed: true,
      sourceGateMode: "standard"
    }
  }), true);
});

test("published candidate patch clears stale enrichment lifecycle state", () => {
  const patch = buildPublishedCandidatePatch(
    { id: "us-1", title: "Acme", type: "US公司" },
    {
      nameEn: "Acme",
      enrichmentStatus: "running",
      enrichmentStartedAt: "2026-07-14T00:00:00.000Z",
      enrichmentRunId: "run-1",
      enrichmentError: "stale",
      verificationIssues: ["官网待核验", "官网待核验"]
    }
  );

  assert.equal(patch.status, "published_new");
  assert.equal(patch.publishedUsCompanyId, "us-1");
  assert.equal(patch.enrichmentStatus, "succeeded");
  assert.equal(patch.enrichmentStartedAt, "");
  assert.equal(patch.enrichmentRunId, "");
  assert.equal(patch.enrichmentError, "");
  assert.deepEqual(patch.verificationIssues, ["官网待核验"]);
});

test("US candidate workflow enriches only unresolved candidates", () => {
  assert.equal(shouldEnrichCandidate({ status: "discovered" }), true);
  assert.equal(shouldEnrichCandidate({ status: "discovered_weak" }), true);
  assert.equal(shouldEnrichCandidate({ status: "enriched" }), true);
  assert.equal(shouldEnrichCandidate(currentEnrichment({ status: "enriched", enrichmentStatus: "succeeded" })), false);
  assert.equal(shouldEnrichCandidate({ status: "enriched", searchStrategyVersion: "legacy", aiNormalization: { companyName: "Acme" } }), true);
  assert.equal(shouldEnrichCandidate(currentEnrichment({ status: "enriched", searchStrategyVersion: US_COMPANY_SEARCH_STRATEGY_VERSION, aiNormalization: { companyName: "Acme" } })), false);
  assert.equal(shouldEnrichCandidate(currentEnrichment({
    status: "enriched",
    searchStrategyVersion: US_COMPANY_SEARCH_STRATEGY_VERSION,
    aiNormalization: { companyName: "Acme" },
    fundingRound: "Series C",
    fundingAmount: "$35M",
    enrichmentQueries: [{ key: "company_name", query: "\"Acme\" startup company official website" }]
  })), true);
  assert.equal(shouldEnrichCandidate(currentEnrichment({
    status: "enriched",
    enrichmentStatus: "succeeded",
    searchStrategyVersion: US_COMPANY_SEARCH_STRATEGY_VERSION,
    aiNormalization: { companyName: "Acme" },
    fundingRound: "Series C",
    fundingAmount: "$35M",
    enrichmentQueries: [{ key: "company_name", query: "\"Acme\" startup company official website" }]
  })), false);
  assert.equal(shouldEnrichCandidate(currentEnrichment({
    status: "enriched",
    searchStrategyVersion: US_COMPANY_SEARCH_STRATEGY_VERSION,
    aiNormalization: { companyName: "Acme" },
    fundingRound: "Series C",
    fundingAmount: "$35M",
    enrichmentQueries: [{ key: "round_supplement_C轮补搜", query: "Acme Series C funding investors amount valuation" }]
  })), false);
  assert.equal(shouldEnrichCandidate(currentEnrichment({
    status: "enriched",
    searchStrategyVersion: US_COMPANY_SEARCH_STRATEGY_VERSION,
    aiNormalization: { companyName: "Acme" },
    decisions: [{ action: "hold", missing: ["至少 2 个独立来源"] }]
  })), true);
  assert.equal(shouldEnrichCandidate(currentEnrichment({
    status: "enriched",
    searchStrategyVersion: US_COMPANY_SEARCH_STRATEGY_VERSION,
    aiNormalization: { companyName: "Acme" },
    sourceGateRetryCount: 2,
    decisions: [{ action: "hold", missing: ["至少 2 个独立来源"] }]
  })), false);
  assert.equal(shouldEnrichCandidate({ status: "enriched", ingestJobId: "job_1" }), false);
});

test("US candidate workflow enforces max attempts across every automatic enrichment reason", () => {
  const config = { maxEnrichmentAttempts: "2" };
  const exhaustedCandidate = currentEnrichment({
    status: "enriched",
    enrichmentStatus: "succeeded",
    enrichmentAttempts: 2,
    searchStrategyVersion: US_COMPANY_SEARCH_STRATEGY_VERSION,
    aiNormalization: { companyName: "Acme" },
    fundingRound: "Series C",
    fundingAmount: "$35M",
    enrichmentQueries: [{ key: "company_name", query: "\"Acme\" startup company official website" }],
    decisions: [{ action: "hold", missing: ["至少 2 个独立来源"] }]
  });

  assert.equal(shouldEnrichCandidate(exhaustedCandidate, config), false);
  assert.equal(shouldEnrichCandidate({
    status: "enrichment_pending",
    enrichmentStatus: "failed",
    enrichmentAttempts: 2
  }, config), false);
});

test("US candidate workflow stops automatic evidence retries at the configured attempt cap", () => {
  const candidate = currentEnrichment({
    status: "evidence_pending",
    enrichmentStatus: "succeeded",
    enrichmentAttempts: 5,
    searchStrategyVersion: US_COMPANY_SEARCH_STRATEGY_VERSION,
    evidenceRetryPolicyVersion: US_COMPANY_EVIDENCE_RETRY_POLICY_VERSION,
    evidenceNextRetryAt: "2026-07-31T00:00:00.000Z"
  });

  assert.equal(shouldEnrichCandidate(candidate, { maxEnrichmentAttempts: "2" }, Date.parse("2026-07-30T23:59:59.000Z")), false);
  assert.equal(shouldEnrichCandidate(candidate, { maxEnrichmentAttempts: "2" }, Date.parse("2026-07-31T00:00:00.000Z")), false);
});

test("US candidate workflow does not let a stale source correction bypass the evidence budget", () => {
  const candidate = currentEnrichment({
    status: "evidence_pending",
    enrichmentStatus: "succeeded",
    enrichmentAttempts: 5,
    evidenceRetryPolicyVersion: US_COMPANY_EVIDENCE_RETRY_POLICY_VERSION,
    evidenceNextRetryAt: "2026-08-07T00:00:00.000Z",
    sourceCorrection: { diagnosis: "wrong_event", terminalAction: "retry" }
  });

  assert.equal(shouldEnrichCandidate(candidate, {}, Date.parse("2026-08-01T00:00:00.000Z")), false);
});

test("US candidate workflow never lets a strategy version change bypass evidence backoff", () => {
  const candidate = currentEnrichment({
    status: "evidence_pending",
    enrichmentStatus: "failed",
    searchStrategyVersion: "legacy",
    evidenceRetryPolicyVersion: US_COMPANY_EVIDENCE_RETRY_POLICY_VERSION,
    evidenceNextRetryAt: "2026-08-07T00:00:00.000Z"
  });

  assert.equal(shouldEnrichCandidate(candidate, {}, Date.parse("2026-08-01T00:00:00.000Z")), false);
  assert.equal(shouldEnrichCandidate(candidate, {}, Date.parse("2026-08-07T00:00:00.000Z")), true);
});

test("US candidate workflow does not auto archive overseas discovery signals", () => {
  assert.equal(shouldAutoArchiveRejectedCandidate({
    status: "discovered_weak",
    failureCategory: "possible_non_us_company",
    nonUsSignalStrength: "weak",
    sourceTitle: "Acme AI raises seed funding from London Ventures"
  }), false);
  assert.equal(shouldAutoArchiveRejectedCandidate({
    status: "failed",
    failureCategory: "not_us_company",
    nonUsSignalStrength: "strong",
    sourceTitle: "Israeli startup Acme AI raises seed funding"
  }), false);
  assert.equal(shouldAutoArchiveRejectedCandidate({
    status: "failed",
    failureCategory: "not_target_company",
    enrichmentError: "AI 整理判断为非目标公司或实体不匹配"
  }), false);
  assert.equal(shouldAutoArchiveRejectedCandidate({
    status: "failed",
    failureCategory: "not_target_company",
    sourceCorrection: {
      diagnosis: "entity_mismatch",
      confidence: 0.96,
      evidenceUrls: ["https://example.com/mismatch"],
      terminalAction: "archive_invalid"
    }
  }), true);
  assert.equal(shouldAutoArchiveRejectedCandidate({
    status: "evidence_pending",
    sourceCorrection: {
      diagnosis: "wrong_event",
      confidence: 0.9,
      evidenceUrls: ["https://example.com/compute-contract"],
      eventFingerprint: {},
      terminalAction: "retry"
    }
  }), true);
  assert.equal(shouldAutoArchiveRejectedCandidate({
    status: "evidence_pending",
    sourceCorrection: {
      diagnosis: "wrong_event",
      confidence: 0.95,
      evidenceUrls: ["https://example.com/series-a"],
      eventFingerprint: { amount: "$20M" },
      terminalAction: "retry"
    }
  }), false);
  assert.equal(shouldAutoArchiveRejectedCandidate({
    status: "enriched",
    isChineseCompany: true,
    chinaCompanyConfidence: 0.96,
    chinaCompanyEvidenceUrls: ["https://example.com/a", "https://example.com/b"]
  }), true);
  assert.equal(shouldAutoArchiveRejectedCandidate({
    status: "enriched",
    isChineseCompany: true,
    chinaCompanyConfidence: 0.96,
    chinaCompanyEvidenceUrls: ["https://example.com/weak-only"]
  }), false);
});

test("US candidate workflow blocks linking and publishing Chinese companies", () => {
  const candidate = {
    status: "auto_publish_ready",
    linkedEntryId: "entry_1",
    matchStatus: "linked_existing_candidate",
    matchConfidence: 0.99,
    isChineseCompany: true,
    chinaCompanyConfidence: 0.98,
    chinaCompanyEvidenceUrls: ["https://example.com/a", "https://example.com/b"]
  };

  assert.equal(canAutoPublishCandidate(candidate), false);
});

test("US candidate workflow detects generated directory items", () => {
  assert.equal(isGeneratedUsCompany({ publishedUsCompanyId: "us_1" }), true);
  assert.equal(isGeneratedUsCompany({ linkedEntryId: "entry_1", matchStatus: "linked_existing_candidate" }), false);
  assert.equal(isGeneratedUsCompany({ linkedEntryId: "entry_1", matchStatus: "linked_existing" }), true);
  assert.equal(isGeneratedUsCompany({ status: "archived_low_confidence", publishedUsCompanyId: "us_1" }), false);
});

test("US candidate workflow processes existing candidates only when automation is active", () => {
  assert.equal(shouldProcessExistingCandidatesAfterConfigChange({ enabled: "1", autoPublishEnabled: "1" }), true);
  assert.equal(shouldProcessExistingCandidatesAfterConfigChange({ enabled: "1", autoEnrichEnabled: "1" }), true);
  assert.equal(shouldProcessExistingCandidatesAfterConfigChange({ enabled: "0", autoPublishEnabled: "1" }), false);
  assert.equal(shouldProcessExistingCandidatesAfterConfigChange({ enabled: "1" }), false);
});
