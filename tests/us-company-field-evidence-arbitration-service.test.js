"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createUsCompanyFieldEvidenceArbitrationService
} = require("../us-company/field-evidence-arbitration-service.js");

const service = createUsCompanyFieldEvidenceArbitrationService();

test("field evidence arbitration replaces an unsupported website with a stronger current source", () => {
  assert.equal(service.shouldReplaceWebsite({
    website: "https://studio-obsidian.com"
  }, {
    website: "https://www.obsidiansecurity.com/",
    strongSourceUrls: ["https://www.obsidiansecurity.com/company"],
    sourceIdentityAssessments: [{
      url: "https://www.obsidiansecurity.com/company",
      sameEntity: true,
      confidence: 0.98
    }]
  }), true);
});

test("field evidence arbitration preserves an equally strong supported website", () => {
  assert.equal(service.shouldReplaceWebsite({
    website: "https://acme.ai",
    sourceEvidence: [{ field: "website", sourceUrl: "https://acme.ai/about", sourceStrength: "strong" }]
  }, {
    website: "https://acme.com",
    strongSourceUrls: ["https://acme.com/about"]
  }), false);
});

test("field evidence arbitration lets stronger official funding evidence correct a later-looking round", () => {
  assert.equal(service.shouldAcceptFundingPatch({
    fundingRound: "Series C",
    fundingAmount: "$20M",
    sourceEvidence: [{ field: "fundingRound", sourceUrl: "https://blog.example/olix", sourceStrength: "medium" }]
  }, {
    fundingRound: "Series B",
    fundingAmount: "$20M",
    fundingEvents: [{ round: "Series B", amount: "$20M", sourceUrl: "https://olix.example/press/series-b" }],
    strongSourceUrls: ["https://olix.example/press/series-b"]
  }), true);
});

test("field evidence arbitration does not downgrade strong funding evidence from an unsupported patch", () => {
  assert.equal(service.shouldAcceptFundingPatch({
    fundingRound: "Series B",
    sourceEvidence: [{ field: "fundingRound", sourceUrl: "https://acme.ai/press/series-b", sourceStrength: "strong" }]
  }, {
    fundingRound: "Series A",
    relevantSourceUrls: ["https://blog.example/acme"]
  }), false);
});

test("field evidence arbitration keeps an older round in history instead of making it current", () => {
  assert.equal(service.shouldAcceptFundingPatch({
    fundingRound: "Series C",
    fundingEvents: [{ date: "2026-06", round: "Series C", sourceUrl: "https://news.example/series-c" }]
  }, {
    fundingRound: "Series A",
    fundingEvents: [{ date: "2024-07", round: "Series A", sourceUrl: "https://acme.ai/press/series-a" }],
    strongSourceUrls: ["https://acme.ai/press/series-a"]
  }), false);
});

test("field evidence arbitration does not treat omitted funding as a refutation", () => {
  assert.equal(service.shouldAcceptFundingPatch({
    fundingRound: "Series D",
    fundingAmount: "$85M"
  }, {
    fundingRound: "",
    fundingAmount: "",
    investors: "",
    strongSourceUrls: ["https://www.obsidiansecurity.com/company"]
  }, { allowFundingClear: false }), false);
});

test("field evidence arbitration rejects new funding values without supporting source authority", () => {
  assert.equal(service.shouldAcceptFundingPatch({}, {
    fundingRound: "Series D",
    fundingAmount: "$85M",
    relevantSourceUrls: []
  }), false);
});
