"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildSourceCorrectionInput,
  buildSourceCorrectionMessages,
  createUsCompanySourceCorrectionPlannerService,
  normalizeSourceCorrectionPlan,
  shouldRunSourceCorrection
} = require("../us-company/source-correction-planner-service.js");
const { shouldHoldForSourceCorrection } = require("../us-company/source-correction-gate-service.js");

test("US source correction separates geography uncertainty from funding-event evidence", () => {
  const prompt = buildSourceCorrectionMessages({})[0].content;

  assert.match(prompt, /Unknown headquarters/);
  assert.match(prompt, /compute\/cloud agreement/);
  assert.match(prompt, /private-equity investment/);
  assert.match(prompt, /Use wait_fetch only/);
});

test("US source correction treats a policy-resolved evidence gap as non-blocking", () => {
  const decision = {
    action: "auto_publish_ready",
    passed: true,
    sourceGateMode: "high_confidence_source_backed_funding"
  };

  assert.equal(shouldHoldForSourceCorrection({
    sourceCorrection: { diagnosis: "evidence_gap", terminalAction: "retry" }
  }, decision), false);
  assert.equal(shouldHoldForSourceCorrection({
    sourceCorrection: { diagnosis: "ambiguous_identity", terminalAction: "retry" }
  }, decision), true);
  assert.equal(shouldHoldForSourceCorrection({
    sourceCorrection: { diagnosis: "historical_event", terminalAction: "historical_verified" }
  }, decision), true);
});

test("US source correction rejects unsafe archive decisions and repeated queries", () => {
  const plan = normalizeSourceCorrectionPlan({
    diagnosis: "entity_mismatch",
    confidence: 0.72,
    terminalAction: "archive_invalid",
    evidenceUrls: [],
    nextQueries: [
      { query: "Acme Series A funding", purpose: "verify" },
      { query: "Acme $20M Example Ventures", purpose: "refute" },
      { query: "Acme $20M Example Ventures", purpose: "verify" }
    ]
  }, {
    previousQueries: ["Acme Series A funding"],
    plannedAt: "2026-07-31T00:00:00.000Z"
  });

  assert.equal(plan.terminalAction, "retry");
  assert.deepEqual(plan.nextQueries, [{
    query: "Acme $20M Example Ventures",
    purpose: "refute"
  }]);
});

test("US source correction trigger covers evidence state, retry counts, attempts and plan history", () => {
  assert.equal(shouldRunSourceCorrection({}, {}), false);
  assert.equal(shouldRunSourceCorrection({ enrichmentAttempts: 2 }, {}), true);
  assert.equal(shouldRunSourceCorrection({ status: "evidence_pending" }, { pages: [{}] }), true);
  assert.equal(shouldRunSourceCorrection({ sourceGateRetryCount: 1 }, { pages: [{}] }), true);
  assert.equal(shouldRunSourceCorrection({ enrichmentAttempts: 2 }, { pages: [{}] }), true);
  assert.equal(shouldRunSourceCorrection({ sourceCorrectionHistory: [{}] }, { pages: [{}] }), true);
  assert.equal(shouldRunSourceCorrection({ sourceCorrectionHistory: [] }, { pages: [{}] }), false);
});

test("US source correction input captures fetch and identity outcomes without trusting malformed URLs", () => {
  const input = buildSourceCorrectionInput({
    companyName: " Example  Company ",
    domain: "https://example.com",
    automationDecision: { missing: [" funding ", "funding"] },
    rejectedSourceAttempts: [{
      sourceUrl: "https://wrong.example/item",
      reason: "wrong entity",
      matchedEntity: "Other"
    }],
    sourceCorrectionHistory: [{
      diagnosis: "ambiguous_identity",
      terminalAction: "retry",
      nextQueries: ["Example funding"],
      reason: "ambiguous"
    }]
  }, {
    aiPatch: {
      sourceIdentityAssessments: [
        { url: "https://example.com/a#top", sameEntity: true, confidence: 2, reason: "match" },
        { url: "https://example.com/b", sameEntity: false, confidence: -1, reason: "other" },
        { url: "not a URL", sameEntity: true }
      ]
    },
    pages: [
      { url: "https://example.com/a", rawText: "body" },
      { url: "https://example.com/b/", rawMarkdown: "markdown" },
      { url: "not a URL", fetchStatus: "failed", error: "invalid" }
    ]
  });

  assert.equal(input.candidate.name, "Example Company");
  assert.deepEqual(input.gateMissing, ["funding"]);
  assert.equal(input.sourceAttempts[0].identityDecision, "accepted");
  assert.equal(input.sourceAttempts[0].identityConfidence, 1);
  assert.equal(input.sourceAttempts[0].fetchStatus, "fetched");
  assert.equal(input.sourceAttempts[1].identityDecision, "rejected");
  assert.equal(input.sourceAttempts[1].identityConfidence, 0);
  assert.equal(input.sourceAttempts[2].identityDecision, "unknown");
  assert.equal(input.sourceAttempts[2].fetchStatus, "failed");
  assert.equal(input.sourceAttempts[2].fetchError, "invalid");
  assert.equal(input.rejectedSources.length, 1);
  assert.equal(input.previousPlans.length, 1);
});

test("US source correction normalization constrains actions, URLs and query shape", () => {
  const fallback = normalizeSourceCorrectionPlan({
    diagnosis: "unsupported",
    confidence: "not-a-number",
    terminalAction: "unsupported",
    nextQueries: [
      "Example Company financing announcement",
      { query: "short", purpose: "unsupported" },
      { query: "Example Company official press release", purpose: "unsupported" },
      { query: "Example Company official press release", purpose: "refute" }
    ],
    evidenceUrls: ["javascript:alert(1)", "https://example.com/evidence"],
    excludedUrls: ["invalid", "http://example.com/excluded"],
    eventFingerprint: null
  });

  assert.equal(fallback.diagnosis, "evidence_gap");
  assert.equal(fallback.confidence, 0);
  assert.equal(fallback.terminalAction, "retry");
  assert.deepEqual(fallback.nextQueries, [
    { query: "Example Company financing announcement", purpose: "verify" },
    { query: "Example Company official press release", purpose: "verify" }
  ]);
  assert.deepEqual(fallback.evidenceUrls, ["https://example.com/evidence"]);
  assert.deepEqual(fallback.excludedUrls, ["http://example.com/excluded"]);
  assert.deepEqual(fallback.eventFingerprint, { date: "", round: "", amount: "", investors: "" });

  assert.equal(normalizeSourceCorrectionPlan({
    terminalAction: "archive_invalid",
    confidence: 0.95,
    evidenceUrls: ["https://example.com/proof"]
  }).terminalAction, "archive_invalid");
  assert.equal(normalizeSourceCorrectionPlan({
    terminalAction: "historical_verified",
    confidence: 0.9,
    evidenceUrls: ["https://example.com/history"]
  }).terminalAction, "historical_verified");
  assert.equal(normalizeSourceCorrectionPlan({
    terminalAction: "historical_verified",
    confidence: 0.2
  }).terminalAction, "retry");
  assert.equal(normalizeSourceCorrectionPlan({
    terminalAction: "retry"
  }).terminalAction, "retry");
  assert.equal(normalizeSourceCorrectionPlan({
    terminalAction: "wait_fetch"
  }, { hasPendingPublicSource: true }).terminalAction, "wait_fetch");
});

test("US source correction planner degrades cleanly when the model is unavailable or fails", async () => {
  assert.equal(
    await createUsCompanySourceCorrectionPlannerService().planSourceCorrection(),
    null
  );
  assert.equal(
    await createUsCompanySourceCorrectionPlannerService({
      structuredJsonModelService: { generateJson: async () => ({ ok: false }) }
    }).planSourceCorrection(),
    null
  );
});

test("US source correction planner sends bounded failure context to the structured model", async () => {
  let request;
  const service = createUsCompanySourceCorrectionPlannerService({
    structuredJsonModelService: {
      generateJson: async (value) => {
        request = value;
        return {
          ok: true,
          value: {
            diagnosis: "fetch_blocked",
            confidence: 0.93,
            reason: "The only event page returned HTTP 403.",
            nextQueries: [{
              query: "\"Acme\" \"$20M\" \"Example Ventures\" funding",
              purpose: "alternative_source"
            }],
            excludedUrls: ["https://investing.com/acme"],
            evidenceUrls: [],
            terminalAction: "retry"
          }
        };
      }
    },
    now: () => "2026-07-31T00:00:00.000Z"
  });

  const plan = await service.planSourceCorrection({
    id: "candidate_1",
    nameEn: "Acme",
    fundingAmount: "$20M",
    investors: "Example Ventures",
    enrichmentQueries: [{ query: "\"Acme\" funding" }]
  }, {
    pages: [{
      url: "https://investing.com/acme",
      query: "\"Acme\" funding",
      fetchStatus: "failed",
      fetchError: "HTTP 403"
    }]
  }, {
    modelTimeoutMs: 45000,
    modelMaxAttempts: 1
  });

  assert.equal(request.operation, "us_company_radar_source_correction");
  assert.equal(request.timeoutMs, 45000);
  assert.equal(request.maxAttempts, 1);
  assert.match(request.messages[1].content, /HTTP 403/);
  assert.equal(plan.diagnosis, "fetch_blocked");
  assert.equal(plan.terminalAction, "retry");
  assert.equal(plan.nextQueries.length, 1);
});

test("US source correction trigger covers exhausted and explicitly pending evidence paths", () => {
  assert.equal(shouldRunSourceCorrection({ enrichmentAttempts: 0 }, {}), false);
  assert.equal(shouldRunSourceCorrection({ enrichmentAttempts: 2 }, {}), true);
  assert.equal(shouldRunSourceCorrection({ status: "evidence_pending" }, { pages: [{}] }), true);
  assert.equal(shouldRunSourceCorrection({ sourceGateRetryCount: 1 }, { pages: [{}] }), true);
  assert.equal(shouldRunSourceCorrection({ enrichmentAttempts: 2 }, { pages: [{}] }), true);
  assert.equal(shouldRunSourceCorrection({
    sourceCorrectionHistory: [{ diagnosis: "evidence_gap" }]
  }, { pages: [{}] }), true);
  assert.equal(shouldRunSourceCorrection({}, { pages: [{}] }), false);
});

test("US source correction normalizes safe terminal actions and malformed model output", () => {
  const acceptedArchive = normalizeSourceCorrectionPlan({
    diagnosis: "invalid_candidate",
    confidence: 2,
    terminalAction: "archive_invalid",
    evidenceUrls: ["not-a-url", "https://example.com/proof"],
    excludedUrls: ["ftp://example.com", "https://example.com/noise"],
    eventFingerprint: null,
    nextQueries: [
      "Acme alternative funding source",
      { query: "short", purpose: "invalid" }
    ]
  });
  assert.equal(acceptedArchive.confidence, 1);
  assert.equal(acceptedArchive.terminalAction, "archive_invalid");
  assert.deepEqual(acceptedArchive.evidenceUrls, ["https://example.com/proof"]);
  assert.deepEqual(acceptedArchive.excludedUrls, ["https://example.com/noise"]);
  assert.deepEqual(acceptedArchive.eventFingerprint, {
    date: "",
    round: "",
    amount: "",
    investors: ""
  });

  const downgradedHistorical = normalizeSourceCorrectionPlan({
    diagnosis: "unknown",
    confidence: "unknown",
    terminalAction: "historical_verified",
    nextQueries: []
  });
  assert.equal(downgradedHistorical.diagnosis, "evidence_gap");
  assert.equal(downgradedHistorical.confidence, 0);
  assert.equal(downgradedHistorical.terminalAction, "retry");

  const defaultRetry = normalizeSourceCorrectionPlan({
    terminalAction: "unknown",
    nextQueries: [{ query: "Acme verified Series B announcement", purpose: "unknown" }]
  });
  assert.equal(defaultRetry.terminalAction, "retry");
  assert.equal(defaultRetry.nextQueries[0].purpose, "verify");

  const emptyRetry = normalizeSourceCorrectionPlan({
    terminalAction: "retry",
    nextQueries: []
  });
  assert.equal(emptyRetry.terminalAction, "retry");
});

test("US source correction archives a verified wrong event instead of waiting without a pending URL", async () => {
  const planner = createUsCompanySourceCorrectionPlannerService({
    structuredJsonModelService: {
      generateJson: async () => ({
        ok: true,
        value: {
          diagnosis: "wrong_event",
          confidence: 0.9,
          terminalAction: "wait_fetch",
          evidenceUrls: ["https://example.com/compute-contract"],
          eventFingerprint: {},
          nextQueries: []
        }
      })
    }
  });
  const result = await planner.planSourceCorrection({ companyName: "Recursive AI" }, {
    pages: [{
      url: "https://example.com/compute-contract",
      rawText: "Recursive AI signed a compute agreement."
    }]
  });

  assert.equal(result.diagnosis, "wrong_event");
  assert.equal(result.terminalAction, "archive_invalid");
});

test("US source correction overrides retry when evidence verifies an invalid funding event", () => {
  const result = normalizeSourceCorrectionPlan({
    diagnosis: "wrong_event",
    confidence: 0.9,
    terminalAction: "retry",
    evidenceUrls: ["https://example.com/compute-contract"],
    eventFingerprint: {},
    nextQueries: []
  });

  assert.equal(result.terminalAction, "archive_invalid");
});

test("US source correction does not archive a wrong-event plan that identifies an alternative funding event", () => {
  const result = normalizeSourceCorrectionPlan({
    diagnosis: "wrong_event",
    confidence: 0.95,
    terminalAction: "archive_invalid",
    evidenceUrls: ["https://example.com/series-a"],
    eventFingerprint: { amount: "$20M", round: "Series A" }
  });

  assert.equal(result.terminalAction, "retry");
});

test("US source correction input records fetched and rejected entity assessments", () => {
  const input = buildSourceCorrectionInput({
    companyName: "Acme",
    domain: "acme.example",
    companyAliases: ["Acme AI", "Acme AI"],
    rejectedSourceAttempts: [{
      sourceUrl: "https://wrong.example",
      reason: "wrong entity",
      matchedEntity: "Other Acme"
    }],
    sourceCorrectionHistory: [{
      diagnosis: "search_noise",
      terminalAction: "retry",
      nextQueries: [{ query: "Acme prior query", purpose: "verify" }],
      reason: "Prior results were noisy."
    }]
  }, {
    aiPatch: {
      sourceIdentityAssessments: [
        { url: "https://acme.example/news#funding", sameEntity: true, confidence: 0.9 },
        { url: "https://wrong.example", sameEntity: false, confidence: 0.8 }
      ]
    },
    pages: [
      { url: "https://acme.example/news#funding", rawText: "Funding announcement" },
      { url: "https://wrong.example", fetchStatus: "failed" },
      { url: "invalid-url" }
    ]
  });

  assert.equal(input.candidate.name, "Acme");
  assert.deepEqual(input.candidate.aliases, ["Acme AI"]);
  assert.equal(input.sourceAttempts[0].fetchStatus, "fetched");
  assert.equal(input.sourceAttempts[0].identityDecision, "accepted");
  assert.equal(input.sourceAttempts[1].identityDecision, "rejected");
  assert.equal(input.sourceAttempts[2].identityDecision, "unknown");
  assert.deepEqual(input.previousPlans, [{
    diagnosis: "search_noise",
    terminalAction: "retry",
    nextQueries: [{ query: "Acme prior query", purpose: "verify" }],
    reason: "Prior results were noisy."
  }]);
});

test("US source correction planner fails closed when its model is absent or unavailable", async () => {
  const disabled = createUsCompanySourceCorrectionPlannerService();
  assert.equal(await disabled.planSourceCorrection(), null);

  const unavailable = createUsCompanySourceCorrectionPlannerService({
    structuredJsonModelService: {
      generateJson: async () => ({ ok: false, error: "unavailable" })
    }
  });
  assert.equal(await unavailable.planSourceCorrection(), null);
});
