"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizePersonClaimAudit
} = require("../meeting-prep/meeting-prep-person-claim-normalizer.js");

test("person claim normalizer downgrades evidence-required statuses without allowed URLs", () => {
  const audit = normalizePersonClaimAudit({
    claims: [{
      personName: "陈思衡",
      claimType: "education",
      text: "CMU 博士，已核实",
      status: "supported",
      sourceUrls: [],
      blocking: true
    }, {
      personName: "鄂维南",
      claimType: "company_relationship",
      text: "与目标公司的关系待确认",
      status: "relationship_unresolved",
      sourceUrls: []
    }]
  }, {
    sources: [{ url: "https://example.com/official" }]
  });

  assert.equal(audit.claims[0].status, "public_evidence_insufficient");
  assert.equal(audit.claims[0].blocking, false);
  assert.equal(audit.claims[0].statusAdjustedFrom, "supported");
  assert.equal(audit.claims[0].statusAdjustmentReason, "source_required_for_status");
  assert.equal(audit.claims[1].status, "relationship_unresolved");
  assert.equal(audit.claims[1].statusAdjustmentReason, undefined);
});

test("person claim normalizer keeps supported and conflict statuses with allowed URLs", () => {
  const sourceUrl = "https://example.com/official";
  const audit = normalizePersonClaimAudit({
    claims: [{
      personName: "陈思衡",
      text: "官方履历支持该事实",
      status: "supported",
      sourceUrls: [sourceUrl, "https://invented.example"]
    }, {
      personName: "张林峰",
      text: "权威来源与报告冲突",
      status: "authoritative_conflict",
      sourceUrls: [sourceUrl],
      blocking: true
    }]
  }, {
    sources: [{ url: sourceUrl }]
  });

  assert.equal(audit.claims[0].status, "supported");
  assert.deepEqual(audit.claims[0].sourceUrls, [sourceUrl]);
  assert.equal(audit.claims[1].status, "authoritative_conflict");
  assert.equal(audit.claims[1].blocking, true);
});

test("person claim normalizer downgrades a conflict after invented URLs are removed", () => {
  const audit = normalizePersonClaimAudit({
    claims: [{
      personName: "张林峰",
      text: "两个权威来源冲突",
      status: "conflicting",
      sourceUrls: ["https://invented.example"],
      blocking: true
    }]
  }, {
    sources: [{ url: "https://example.com/allowed" }]
  });

  assert.equal(audit.claims[0].status, "public_evidence_insufficient");
  assert.deepEqual(audit.claims[0].sourceUrls, []);
  assert.equal(audit.claims[0].blocking, false);
});
