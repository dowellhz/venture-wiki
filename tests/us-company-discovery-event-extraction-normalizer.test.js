"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  normalizeDiscoveryEventExtraction
} = require("../us-company/ai/discovery-event-extraction-normalizer.js");

test("discovery extraction keeps only operating-company events with cited entity and financing evidence", () => {
  const result = normalizeDiscoveryEventExtraction({
    classification: "operating_company_funding",
    events: [{
      companyName: "Acme AI",
      website: "https://acme.example",
      isOperatingCompany: true,
      confidence: 0.91,
      fundingAmount: "$12M",
      fundingAmountScope: "round",
      evidence: [
        { field: "company_name", quote: "Acme AI, a robotics startup", sourceUrl: "https://news.example/acme" },
        { field: "funding_event", quote: "raised $12 million", sourceUrl: "https://news.example/acme" }
      ]
    }]
  }, {
    sourceUrl: "https://news.example/acme",
    sourcePublishedAt: "2026-07-18T00:00:00.000Z"
  });

  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].companyName, "Acme AI");
  assert.equal(result.events[0].domain, "acme.example");
  assert.equal(result.events[0].fundingDate, "");
  assert.equal(result.events[0].fundingAmountScope, "round");
});

test("discovery extraction does not use the article publication date as financing date", () => {
  const result = normalizeDiscoveryEventExtraction({
    classification: "operating_company_funding",
    events: [{
      companyName: "Acme AI",
      isOperatingCompany: true,
      confidence: 0.9,
      fundingRound: "Series A",
      fundingAmount: "$12M",
      fundingAmountScope: "round",
      evidence: [
        { field: "company_name", quote: "Acme AI", sourceUrl: "https://news.example/acme" },
        { field: "funding_event", quote: "raised a $12M Series A", sourceUrl: "https://news.example/acme" }
      ]
    }]
  }, {
    sourceUrl: "https://news.example/acme",
    sourcePublishedAt: "2026-07-18T00:00:00.000Z"
  });

  assert.equal(result.events[0].fundingDate, "");
});

test("discovery extraction excludes high-confidence Chinese company classifications", () => {
  const result = normalizeDiscoveryEventExtraction({
    classification: "operating_company_funding",
    isChineseCompany: true,
    chinaCompanyConfidence: 0.95,
    events: [{ companyName: "Acme", isOperatingCompany: true, confidence: 1 }]
  }, { sourceUrl: "https://example.com/a" });

  assert.equal(result.events.length, 0);
  assert.equal(result.classification, "insufficient_evidence");
});
