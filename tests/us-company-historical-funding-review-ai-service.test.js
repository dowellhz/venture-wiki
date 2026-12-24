"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { buildHistoricalFundingReviewMessages, createHistoricalFundingReviewAiService, dateEvidenceSupported, hasUnsupportedNamedInvestorEvidence, normalizeHistoricalFundingReviews, participationSupported, quoteSupported } = require("../us-company/funding/historical-funding-review-ai-service.js");

const page = { url: "https://example.com/funding", title: "Funding announcement", text: "July 9, 2026. The Series A was co-led by Hony Capital, an investment firm, with participation from IDG Capital. Kunal Shah, an angel investor, also participated." };
const event = { id: "event_1", type: "financing_round", date: "2026年7月9日", round: "Series A", amount: "$20M", investors: [] };

test("budgeted funding review reuses a durable result after restart without another model request", async () => {
  let saved = {};
  let requests = 0;
  let apiKey = "key";
  const service = createHistoricalFundingReviewAiService({
    getModelConfig: () => ({ apiKey, model: "review-model", baseUrl: "https://model.example/v1" }),
    readRuntimeEnv: () => "", signalWithTimeout: () => ({ clear() {} }),
    appendAuditEvent: async () => {}, recordUsage: async () => {},
    fetchImpl: async () => {
      requests++;
      return { ok: true, json: async () => ({ usage: { total_tokens: 10 },
        choices: [{ message: { content: JSON.stringify({ reviews: [{ eventId: event.id, decision: "reject",
          sourceUrl: page.url, eventEvidenceQuote: "The Series A was co-led by Hony Capital", reason: "duplicate" }] }) } }] }) };
    }
  });
  const context = () => ({ radarBusinessTaskId: "task", modelCallOutputTokenLimit: 64,
    modelCallBudget: { reserve: async () => ({ ok: true, reservationId: "r" }), settle: async () => ({ ok: true }) },
    checkpointData: structuredClone(saved), checkpoint: async patch => { saved = structuredClone(patch); return { ok: true }; } });
  assert.equal((await service.reviewCompanyFunding({ id: "c" }, [event], [page], context())).ok, true);
  apiKey = "";
  const restored = await service.reviewCompanyFunding({ id: "c" }, [event], [page], context());
  assert.equal(restored.checkpointReused, true);
  assert.equal(restored.checkpointReviewedAt, saved.fundingParticipantReview.updatedAt);
  assert.equal(restored.reviews[0].decision, "reject");
  assert.equal(requests, 1);
  apiKey = "key";
  const unconfirmed = await service.reviewCompanyFunding({ id: "changed" }, [event], [page], {
    ...context(), checkpoint: async () => ({ ok: false, error: "storage unavailable" })
  });
  assert.equal(unconfirmed.ok, false);
  assert.equal(requests, 2, "checkpoint failure must not retry the successful model call");
  assert.equal((await service.reviewCompanyFunding({ id: "c" }, [event], [page], context())).checkpointReused, true);
});

test("historical funding review keeps only source-supported named entities and types", () => {
  const reviews = normalizeHistoricalFundingReviews({ reviews: [{
    eventId: "event_1", decision: "repair", date: "2026-07-09", dateEvidenceQuote: "July 9, 2026", round: "Series A", amount: "$20M", sourceUrl: page.url,
    eventEvidenceQuote: "The Series A was co-led by Hony Capital, an investment firm",
    investors: [
      { name: "Hony Capital", isNamedEntity: true, entityType: "organization", role: "lead", participationEvidenceQuote: "co-led by Hony Capital", typeEvidenceQuote: "Hony Capital, an investment firm" },
      { name: "IDG Capital", isNamedEntity: true, entityType: "organization", role: "participant", participationEvidenceQuote: "participation from IDG Capital", typeEvidenceQuote: "" },
      { name: "Kunal Shah", isNamedEntity: true, entityType: "person", role: "participant", participationEvidenceQuote: "Kunal Shah, an angel investor, also participated", typeEvidenceQuote: "Kunal Shah, an angel investor" },
      { name: "a leading US venture capital firm", isNamedEntity: false, entityType: "organization", role: "lead", participationEvidenceQuote: "co-led by Hony Capital", typeEvidenceQuote: "investment firm" }
    ]
  }] }, [event], [page]);
  assert.equal(reviews[0].decision, "repair");
  assert.equal(reviews[0].event.date, "2026-07-09");
  assert.deepEqual(reviews[0].event.investorEntities.map(({ name, entityType, role }) => ({ name, entityType, role })), [
    { name: "Hony Capital", entityType: "organization", role: "lead" },
    { name: "IDG Capital", entityType: "unknown", role: "participant" },
    { name: "Kunal Shah", entityType: "person", role: "participant" }
  ]);
});

test("RevComm review separates closing stage, equity investors and debt providers", () => {
  const revCommPage = {
    url: "https://example.com/revcomm-series-b",
    title: "RevComm Series B first closing",
    text: [
      "RevComm announced the first closing of its Series B financing.",
      "The equity investment included ABC Ventures and Growth Fund.",
      "Debt financing was provided by Sumitomo Mitsui Banking Corporation."
    ].join(" ")
  };
  const revCommEvent = {
    id: "revcomm_b",
    type: "financing_round",
    round: "Series B",
    amount: "JPY 3.35B",
    investors: [{ name: "first closing", entityType: "unknown" }]
  };
  const reviews = normalizeHistoricalFundingReviews({ reviews: [{
    eventId: "revcomm_b",
    decision: "repair",
    round: "Series B",
    amount: "JPY 3.35B",
    transactionQualifier: "first closing",
    sourceUrl: revCommPage.url,
    eventEvidenceQuote: "RevComm announced the first closing of its Series B financing.",
    participants: [
      {
        name: "first closing",
        isNamedEntity: false,
        financingRole: "other",
        participationEvidenceQuote: "first closing of its Series B financing"
      },
      {
        name: "ABC Ventures",
        isNamedEntity: true,
        entityType: "organization",
        financingRole: "equity_investor",
        role: "participant",
        participationEvidenceQuote: "The equity investment included ABC Ventures and Growth Fund.",
        typeEvidenceQuote: ""
      },
      {
        name: "Growth Fund",
        isNamedEntity: true,
        entityType: "unknown",
        financingRole: "equity_investor",
        role: "participant",
        participationEvidenceQuote: "The equity investment included ABC Ventures and Growth Fund.",
        typeEvidenceQuote: ""
      },
      {
        name: "Sumitomo Mitsui Banking Corporation",
        isNamedEntity: true,
        entityType: "organization",
        financingRole: "debt_provider",
        role: "lender",
        participationEvidenceQuote: "Debt financing was provided by Sumitomo Mitsui Banking Corporation.",
        typeEvidenceQuote: ""
      }
    ]
  }] }, [revCommEvent], [revCommPage]);

  assert.equal(reviews[0].event.transactionQualifier, "first closing");
  assert.deepEqual(reviews[0].event.equityInvestors.map((item) => item.name), ["ABC Ventures", "Growth Fund"]);
  assert.deepEqual(reviews[0].event.debtProviders.map((item) => item.name), ["Sumitomo Mitsui Banking Corporation"]);
  assert.deepEqual(reviews[0].event.otherParticipants, []);
  assert.equal(reviews[0].event.investors.includes("first closing"), false);
});

test("historical funding review leaves events unresolved when exact evidence is unavailable", () => {
  const reviews = normalizeHistoricalFundingReviews({ reviews: [{ eventId: "event_1", decision: "accept", sourceUrl: page.url, eventEvidenceQuote: "an invented source sentence", investors: [] }] }, [event], [page]);
  assert.equal(reviews[0].decision, "unresolved");
  assert.equal(reviews[0].event.reviewStatus, "unresolved");
});

test("historical funding review isolates invented date precision without rolling back other repairs", () => {
  const reviews = normalizeHistoricalFundingReviews({ reviews: [{
    eventId: "event_1", decision: "repair", date: "2026-01-01", dateEvidenceQuote: "July 9, 2026",
    round: "Series A repaired", sourceUrl: page.url,
    eventEvidenceQuote: "The Series A was co-led by Hony Capital", investors: []
  }] }, [event], [page]);
  assert.equal(reviews[0].decision, "repair");
  assert.equal(reviews[0].event.date, "2026-07-09");
  assert.equal(reviews[0].event.round, "Series A repaired");
  assert.equal(reviews[0].event.fieldReviewStatuses.date, "pending");
  assert.deepEqual(reviews[0].event.validationWarnings, ["date_evidence_not_verified"]);
  assert.equal(dateEvidenceSupported(page.text, "July 9, 2026", { value: "2026-07-09", precision: "day" }), true);
});

test("historical funding review retains existing investors when no proposed participant has evidence", () => {
  const existing = { ...event, investors: [{ name: "Existing Fund", entityType: "unknown", role: "lead" }] };
  const reviews = normalizeHistoricalFundingReviews({ reviews: [{
    eventId: "event_1", decision: "accept", date: "2026-07-09", dateEvidenceQuote: "July 9, 2026",
    sourceUrl: page.url, eventEvidenceQuote: "The Series A was co-led by Hony Capital",
    investors: [{ name: "Missing Capital", isNamedEntity: true, participationEvidenceQuote: "Missing Capital led the round" }]
  }] }, [existing], [page]);
  assert.equal(reviews[0].decision, "accept");
  assert.equal(reviews[0].event.investorReviewStatus, "unresolved");
  assert.deepEqual(reviews[0].event.investorEntities.map((item) => item.name), ["Existing Fund"]);
  assert.deepEqual(reviews[0].event.validationWarnings, ["unsupported_participant_evidence_dropped"]);
});

test("historical funding review does not clear existing investors when the model omits participants", () => {
  const existing = { ...event, investors: [{ name: "Existing Fund", entityType: "unknown", role: "lead" }] };
  const reviews = normalizeHistoricalFundingReviews({ reviews: [{
    eventId: "event_1", decision: "accept", sourceUrl: page.url,
    eventEvidenceQuote: "The Series A was co-led by Hony Capital", participants: []
  }] }, [existing], [page]);

  assert.equal(reviews[0].event.investorReviewStatus, "unresolved");
  assert.deepEqual(reviews[0].event.investorEntities.map((item) => item.name), ["Existing Fund"]);
});

test("historical funding review drops one unsupported participant without hiding supported investors", () => {
  const reviews = normalizeHistoricalFundingReviews({ reviews: [{
    eventId: "event_1", decision: "repair", date: "2026-07-09", dateEvidenceQuote: "July 9, 2026",
    sourceUrl: page.url, eventEvidenceQuote: "The Series A was co-led by Hony Capital",
    participants: [
      {
        name: "Hony Capital", isNamedEntity: true, financingRole: "equity_investor", role: "lead",
        participationEvidenceQuote: "co-led by Hony Capital"
      },
      {
        name: "Invented Ventures", isNamedEntity: true, financingRole: "equity_investor", role: "participant",
        participationEvidenceQuote: "Invented Ventures participated"
      }
    ]
  }] }, [event], [page]);

  assert.equal(reviews[0].event.participantReviewStatus, "reviewed");
  assert.equal(reviews[0].event.fieldEvidence.equityInvestors.projectionEligible, true);
  assert.deepEqual(reviews[0].event.equityInvestors.map((item) => item.name), ["Hony Capital"]);
  assert.deepEqual(reviews[0].event.validationWarnings, ["unsupported_participant_evidence_dropped"]);
});

test("historical funding review prompt requires evidence-backed entity semantics", () => {
  const text = JSON.stringify(buildHistoricalFundingReviewMessages({ id: "company_1", title: "Acme" }, [event], [page]));
  assert.match(text, /isNamedEntity/);
  assert.match(text, /Never classify from the name alone/);
  assert.match(text, /dateEvidenceQuote/);
  assert.match(text, /Preserve the currency explicitly stated by the source/);
  assert.match(text, /reject the duplicate rows/);
  assert.equal(quoteSupported(page.text, "Hony Capital, an investment firm"), true);
  assert.equal(quoteSupported(page.text, "invented evidence"), false);
  assert.equal(participationSupported(page.text, { name: "Hony Capital", participationEvidenceQuote: "Hony Capital led the round" }), true);
  assert.equal(hasUnsupportedNamedInvestorEvidence({ reviews: [{
    sourceUrl: page.url,
    investors: [{ name: "Missing Capital", isNamedEntity: true, participationEvidenceQuote: "Missing Capital led the round" }]
  }] }, [page]), true);
});
test("historical funding review service handles missing model and source pages", async () => {
  let service = createHistoricalFundingReviewAiService({
    getModelConfig: () => ({ requiresApiKey: true }),
    readRuntimeEnv: () => "",
    appendAuditEvent: async () => {}
  });
  assert.match((await service.reviewCompanyFunding({}, [event], [])).error, /not configured/);

  service = createHistoricalFundingReviewAiService({
    getModelConfig: () => ({ requiresApiKey: false }),
    readRuntimeEnv: () => "",
    appendAuditEvent: async () => {}
  });
  const noPages = await service.reviewCompanyFunding({}, [event], [{ url: "", text: "short" }]);
  assert.equal(noPages.ok, true);
  assert.equal(noPages.reviews[0].reason, "source_page_unavailable");
});

test("historical funding review service calls the model and records usage", async () => {
  const requests = [];
  const usages = [];
  const service = createHistoricalFundingReviewAiService({
    getModelConfig: () => ({ apiKey: "secret", provider: "custom", model: "review-model", baseUrl: "https://model.example/v1" }),
    readRuntimeEnv: (key) => key.includes("TIMEOUT") ? "1234" : "",
    signalWithTimeout: () => ({ signal: undefined, clear() {} }),
    isAbortError: () => false,
    appendAuditEvent: async () => {},
    recordUsage: async (_audit, usage) => usages.push(usage),
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return {
        ok: true,
        json: async () => ({
          usage: { total_tokens: 10 },
          choices: [{ message: { content: JSON.stringify({ reviews: [{
            eventId: "event_1", decision: "reject", sourceUrl: page.url,
            eventEvidenceQuote: "The Series A was co-led by Hony Capital", reason: "duplicate event"
          }] }) } }]
        })
      };
    }
  });
  const result = await service.reviewCompanyFunding({ id: "c1", title: "Acme" }, [event], [page], { actor: "reviewer" });
  assert.equal(result.ok, true);
  assert.equal(result.reviews[0].decision, "reject");
  assert.equal(result.reviews[0].event, null);
  assert.equal(requests[0].url, "https://model.example/v1/chat/completions");
  assert.match(requests[0].options.headers.Authorization, /secret/);
  assert.equal(usages[0].provider, "custom");
});

test("historical funding review converts an internal model abort into an observable failure", async () => {
  const audits = [];
  const service = createHistoricalFundingReviewAiService({
    getModelConfig: () => ({
      apiKey: "secret",
      provider: "deepseek",
      model: "review-model",
      baseUrl: "https://model.example/v1"
    }),
    readRuntimeEnv: (key) => {
      if (key === "DEEPSEEK_MODEL_MAX_ATTEMPTS") return "1";
      if (key === "DEEPSEEK_MODEL_RETRY_DELAY_MS") return "0";
      return "";
    },
    signalWithTimeout: () => ({ signal: undefined, timedOut: () => true, clear() {} }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    recordUsage: async () => {},
    fetchImpl: async () => {
      const error = new Error("This operation was aborted");
      error.name = "AbortError";
      throw error;
    }
  });
  const result = await service.reviewCompanyFunding({ id: "c1", title: "Acme" }, [event], [page]);
  assert.equal(result.ok, false);
  assert.match(result.error, /timeout/);
  assert.equal(result.reviews[0].reason, "model_review_failed");
  assert.ok(audits.some((item) => item.type === "company.funding_participant_review.failed"));
});

test("historical funding review still propagates an outer cancellation", async () => {
  const controller = new AbortController();
  controller.abort();
  const service = createHistoricalFundingReviewAiService({
    getModelConfig: () => ({ requiresApiKey: false, model: "review-model" }),
    readRuntimeEnv: () => "",
    signalWithTimeout: () => ({ signal: controller.signal, timedOut: () => false, clear() {} }),
    appendAuditEvent: async () => {},
    fetchImpl: async () => { throw controller.signal.reason; }
  });
  await assert.rejects(() => service.reviewCompanyFunding(
    { id: "c1", title: "Acme" },
    [event],
    [page],
    { signal: controller.signal }
  ), /aborted/i);
});

test("historical funding normalization covers missing, invalid and fallback review fields", () => {
  const fallbackEvent = {
    id: "fallback", date: "", round: "Seed", amount: "$1M", valuation: "$5M",
    transactionQualifier: "primary", investorEntities: [{ name: "Existing", entityType: "unknown" }]
  };
  let review = normalizeHistoricalFundingReviews({}, [fallbackEvent], [page])[0];
  assert.equal(review.reason, "model_review_missing");

  review = normalizeHistoricalFundingReviews({ reviews: [{
    eventId: "fallback", decision: "bad", sourceUrl: `${page.url}?utm=x#part`,
    eventEvidenceQuote: "The Series A was co-led by Hony Capital"
  }] }, [fallbackEvent], [page])[0];
  assert.equal(review.decision, "unresolved");

  review = normalizeHistoricalFundingReviews({ reviews: [{
    eventId: "fallback", decision: "repair", sourceUrl: page.url,
    eventEvidenceQuote: "The Series A was co-led by Hony Capital", investors: "invalid"
  }] }, [fallbackEvent], [page])[0];
  assert.equal(review.decision, "repair");
  assert.equal(review.event.type, "financing_round");
  assert.equal(review.event.round, "Seed");
  assert.equal(review.event.investorReviewStatus, "unresolved");
  assert.deepEqual(review.event.investorEntities.map((item) => item.name), ["Existing"]);
});

test("historical funding helpers cover quote, participation and prompt fallbacks", () => {
  assert.equal(quoteSupported("abc", "abc"), false);
  assert.equal(quoteSupported("Long enough evidence", "long enough", 4), true);
  assert.equal(participationSupported("XY invested in the round.", { name: "X" }), false);
  assert.equal(participationSupported("Alpha Capital invested in the round.", { name: "Alpha Capital", participationEvidenceQuote: "missing quote" }), true);
  assert.equal(participationSupported("Alpha Capital was mentioned.", { name: "Alpha Capital" }), false);
  assert.equal(dateEvidenceSupported(page.text, "missing", { value: "2026-07-09", precision: "day" }), false);
  assert.equal(dateEvidenceSupported(page.text, "July 9, 2026", { value: "2026-07", precision: "month" }), false);
  assert.equal(hasUnsupportedNamedInvestorEvidence({ reviews: "invalid" }, [page]), false);
  assert.equal(hasUnsupportedNamedInvestorEvidence({ reviews: [{ sourceUrl: "missing", investors: [] }] }, [page]), false);

  const messages = buildHistoricalFundingReviewMessages({ nameEn: "Fallback" }, [{
    id: "e", investors: ["Angel", null], sourceRefs: [null, { url: "https://source.example" }]
  }], [{ url: page.url, title: page.title, text: `${page.text}${"x".repeat(13000)}` }]);
  const payload = JSON.parse(messages[1].content);
  assert.equal(payload.company.title, "Fallback");
  assert.equal(payload.events[0].investors[0].entityType, "unknown");
  assert.deepEqual(payload.events[0].sourceUrls, ["https://source.example"]);
  assert.equal(payload.sources[0].text.length, 12000);
});
