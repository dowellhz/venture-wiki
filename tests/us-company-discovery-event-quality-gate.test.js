"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { assessExtractedDiscoveryEvent } = require("../us-company/discovery-event-quality-gate.js");

test("discovery quality gate requires strong entity and financing evidence", () => {
  const assessment = assessExtractedDiscoveryEvent({
    companyName: "Acme AI",
    isOperatingCompany: true,
    confidence: 0.88,
    evidence: [
      { field: "company_name", quote: "Acme AI is a startup", sourceUrl: "https://example.com/a" },
      { field: "funding_event", quote: "raised a seed round", sourceUrl: "https://example.com/a" }
    ]
  }, { classification: "operating_company_funding" });
  assert.equal(assessment.accepted, true);
});

test("discovery quality gate rejects generic names and low confidence", () => {
  const assessment = assessExtractedDiscoveryEvent({
    companyName: "Startup",
    isOperatingCompany: true,
    confidence: 0.5,
    evidence: []
  }, { classification: "operating_company_funding" });
  assert.equal(assessment.accepted, false);
  assert.ok(assessment.reasons.length >= 3);
});

test("discovery quality gate rejects cumulative totals as standalone financing events", () => {
  const assessment = assessExtractedDiscoveryEvent({
    companyName: "MagicSchool AI",
    isOperatingCompany: true,
    confidence: 0.9,
    fundingAmount: "$65M",
    fundingAmountScope: "cumulative",
    evidence: [
      { field: "company_name", quote: "MagicSchool AI", sourceUrl: "https://example.com/magic" },
      { field: "funding_event", quote: "raised $65M across seed, Series A and Series B", sourceUrl: "https://example.com/magic" }
    ]
  }, { classification: "operating_company_funding" });

  assert.equal(assessment.accepted, false);
  assert.ok(assessment.reasons.includes("累计融资额不是独立融资事件"));
});

test("discovery quality gate accepts a round-scoped amount", () => {
  const assessment = assessExtractedDiscoveryEvent({
    companyName: "MagicSchool AI",
    isOperatingCompany: true,
    confidence: 0.9,
    fundingAmount: "$45M",
    fundingRound: "Series B",
    fundingAmountScope: "round",
    evidence: [
      { field: "company_name", quote: "MagicSchool AI", sourceUrl: "https://example.com/magic" },
      { field: "funding_event", quote: "raised $45M in Series B", sourceUrl: "https://example.com/magic" }
    ]
  }, { classification: "operating_company_funding" });

  assert.equal(assessment.accepted, true);
});
