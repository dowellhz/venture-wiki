"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { buildUsCompanyVersionSnapshot, summarizeUsCompanyVersionDiff } = require("../us-company/funding/funding-version-service.js");

test("US company version snapshot stores financing facts without display projections", () => {
  const snapshot = buildUsCompanyVersionSnapshot({
    id: "us_1",
    title: "Acme",
    sections: { 公司简介: "Acme", 融资历史: "table" },
    formattedSections: { 融资历史: { rounds: [{ amount: "$10M" }] } },
    companyIntroData: { basicInfo: { 公司名称: "Acme" }, financing: { amount: "$10M" } },
    fundingClaims: [{ id: "claim_1" }],
    canonicalFundingEvents: [{ id: "event_1", amount: "$10M" }],
    fundingProjection: { sourceRevision: "funding:1:a" }
  });
  assert.equal(snapshot.sections.融资历史, undefined);
  assert.equal(snapshot.formattedSections.融资历史, undefined);
  assert.equal(snapshot.companyIntroData.financing, undefined);
  assert.equal(snapshot.fundingFacts.canonicalEvents.length, 1);
});

test("US company version snapshot preserves cumulative funding evidence", () => {
  const snapshot = buildUsCompanyVersionSnapshot({
    id: "magic_school",
    cumulativeFundingAmount: "$65M",
    cumulativeFundingEvidence: { sourceUrl: "https://example.com/magic-total" }
  });

  assert.equal(snapshot.fundingFacts.cumulativeAmount, "$65M");
  assert.equal(snapshot.fundingFacts.cumulativeEvidence.sourceUrl, "https://example.com/magic-total");
});

test("US company version diff reports fact changes and ignores projection-only changes", () => {
  const previous = buildUsCompanyVersionSnapshot({ id: "us_1", canonicalFundingEvents: [{ amount: "$10M" }], fundingProjection: { sourceRevision: "a" }, formattedSections: { 融资历史: { old: true } } });
  const projectionOnly = buildUsCompanyVersionSnapshot({ id: "us_1", canonicalFundingEvents: [{ amount: "$10M" }], fundingProjection: { sourceRevision: "a" }, formattedSections: { 融资历史: { new: true } } });
  const factChange = buildUsCompanyVersionSnapshot({ id: "us_1", canonicalFundingEvents: [{ amount: "$12M" }], fundingProjection: { sourceRevision: "b" } });
  assert.equal(summarizeUsCompanyVersionDiff(previous, projectionOnly).type, "unchanged");
  assert.ok(summarizeUsCompanyVersionDiff(previous, factChange).changedFields.includes("fundingFacts"));
});
