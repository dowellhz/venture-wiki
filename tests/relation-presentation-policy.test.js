"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  deriveRelationPresentation,
  evaluateVisibility,
  resolveQueryGroup
} = require("../content-relation/relation-presentation-policy.js");

test("domain records are displayable with one authoritative evidence record", () => {
  const result = evaluateVisibility({
    trustTier: "authoritative",
    evidence: [{
      evidenceType: "domain_record",
      entryId: "entry_1"
    }]
  }, "domain_record");

  assert.deepEqual(result, {
    eligible: true,
    reason: "eligible_domain_record"
  });
});

test("single quote policy requires a quote tied to a stable evidence anchor", () => {
  assert.equal(evaluateVisibility({
    evidence: [{ quote: "报告明确提及示例公司", entryId: "report_1" }]
  }, "single_quote").eligible, true);
  assert.equal(evaluateVisibility({
    evidence: [{ quote: "没有来源锚点" }]
  }, "single_quote").eligible, false);
});

test("extracted high-risk facts still require independent evidence", () => {
  const single = evaluateVisibility({
    trustTier: "extracted",
    evidence: [{ sourceId: "source_1" }],
    sourceCoverage: { sourceCount: 1 }
  }, "authoritative_or_independent");
  const independent = evaluateVisibility({
    trustTier: "extracted",
    evidence: [{ sourceId: "source_1" }, { sourceId: "source_2" }],
    sourceCoverage: { sourceCount: 2 }
  }, "authoritative_or_independent");

  assert.equal(single.eligible, false);
  assert.equal(independent.eligible, true);
});

test("incoming content relations use the incoming content group", () => {
  assert.equal(resolveQueryGroup("related_content", "incoming"), "incoming_content");
  assert.deepEqual(deriveRelationPresentation({
    evidence: [{ evidenceType: "domain_record", entryId: "brief_1" }]
  }, {
    relationClass: "fact",
    queryGroup: "related_content",
    visibilityPolicy: "domain_record",
    sourceSubtype: "weekly_financing"
  }, "incoming"), {
    relationClass: "fact",
    queryGroup: "incoming_content",
    visibilityPolicy: "domain_record",
    displayEligible: true,
    displayReason: "eligible_domain_record",
    sourceSubtype: "weekly_financing"
  });
});
