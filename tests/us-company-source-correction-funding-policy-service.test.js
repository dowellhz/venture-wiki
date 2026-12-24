"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  applySourceCorrectionFundingPolicy
} = require("../us-company/source-correction-funding-policy-service.js");

test("US source correction funding policy clears a source-backed compute contract misread as funding", () => {
  const result = applySourceCorrectionFundingPolicy({
    candidate: {
      fundingAmount: "$650 million",
      fundingDate: "2026-05",
      fundingEvents: [{ amount: "$650 million", sourceUrl: "https://example.com/compute" }],
      fundingClaims: [{ field: "fundingAmount" }]
    },
    aiPatch: {
      fundingAmount: "$650 million",
      fundingEvents: [{ amount: "$650 million", sourceUrl: "https://example.com/compute" }]
    },
    sourceCorrection: {
      diagnosis: "wrong_event",
      confidence: 0.9,
      evidenceUrls: ["https://example.com/compute"],
      eventFingerprint: {}
    }
  });

  assert.equal(result.invalidated, true);
  assert.equal(result.candidate.fundingAmount, "");
  assert.equal(result.candidate.fundingDate, "");
  assert.deepEqual(result.candidate.fundingEvents, []);
  assert.deepEqual(result.aiPatch.fundingEvents, []);
  assert.match(result.aiPatch.verificationIssues[0], /不是融资事件/);
});

test("US source correction funding policy preserves data without verified wrong-event evidence", () => {
  const candidate = { fundingAmount: "$20M" };
  const result = applySourceCorrectionFundingPolicy({
    candidate,
    sourceCorrection: {
      diagnosis: "wrong_event",
      confidence: 0.6,
      evidenceUrls: ["https://example.com/uncertain"],
      eventFingerprint: {}
    }
  });

  assert.equal(result.invalidated, false);
  assert.equal(result.candidate, candidate);
});
