"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildSourceCorrectionEvidenceDescriptor,
  isSourceCorrectionOutdated,
  stampSourceCorrectionEvidenceRevision
} = require("../us-company/source-correction-evidence-revision.js");

function candidate(overrides = {}) {
  return {
    nameEn: "Acme AI",
    confidence: 0.92,
    fundingAmount: "$20M",
    fundingRound: "Series A",
    sourceUrls: ["https://example.com/acme-series-a"],
    aiNormalization: {
      isTargetOperatingCompany: true,
      sourceIdentityAssessments: [{
        url: "https://example.com/acme-series-a",
        sameEntity: true,
        confidence: 0.98
      }]
    },
    ...overrides
  };
}

test("US source correction evidence revision is stable across source ordering", () => {
  const first = candidate({ sourceUrls: ["https://example.com/b", "https://example.com/a"] });
  const second = candidate({ sourceUrls: ["https://example.com/a/", "https://example.com/b"] });

  assert.equal(
    buildSourceCorrectionEvidenceDescriptor(first).revision,
    buildSourceCorrectionEvidenceDescriptor(second).revision
  );
});

test("US source correction evidence revision detects material evidence changes", () => {
  const initial = candidate();
  const sourceCorrection = stampSourceCorrectionEvidenceRevision({
    diagnosis: "ambiguous_identity",
    terminalAction: "retry"
  }, initial);

  assert.equal(isSourceCorrectionOutdated({ ...initial, sourceCorrection }), false);
  assert.equal(isSourceCorrectionOutdated({
    ...initial,
    sourceUrls: [...initial.sourceUrls, "https://example.com/acme-official"],
    sourceCorrection
  }), true);
});

test("legacy unresolved source corrections are refreshed but verified archives stay terminal", () => {
  assert.equal(isSourceCorrectionOutdated(candidate({
    sourceCorrection: { diagnosis: "evidence_gap", terminalAction: "retry" }
  })), true);
  assert.equal(isSourceCorrectionOutdated(candidate({
    sourceCorrection: { diagnosis: "wrong_event", terminalAction: "archive_invalid" }
  })), false);
});

test("US source correction evidence revision normalizes structured funding and identity variants", () => {
  const value = candidate({
    nameEn: "",
    companyName: " Structured  Co ",
    confidence: 2,
    fundingAmount: { value: "$30M" },
    fundingRound: { name: "Series B" },
    investors: ["Beta Ventures", "Alpha Ventures"],
    fundingEvents: [{
      fundingDate: "2026-08",
      stage: "Series B",
      fundingAmount: "$30M",
      investors: [{ name: "Alpha Ventures" }],
      sourceUrl: "https://example.com/round#details"
    }, {}],
    positioningAssessment: null,
    sourceUrl: "manual-source://ignored",
    sourceUrls: "not-an-array",
    sourceEvidence: "not-an-array",
    aiNormalization: {
      isTargetOperatingCompany: false,
      oneLinerZh: "结构化公司提供企业软件。",
      positioningAssessment: {
        kind: "business_definition",
        confidence: -1,
        evidenceUrls: ["https://example.com/about/", "ftp://example.com/ignored"]
      },
      fundingEvents: [{ date: "2026-08", round: "Series B", amount: "$30M" }],
      relevantSourceUrls: ["https://example.com/about#team"],
      sourceIdentityAssessments: [
        { url: "https://example.com/about", sameEntity: false, confidence: 0.9 },
        { url: "https://example.com/unknown", confidence: "bad" },
        { url: "not-a-url", sameEntity: true, confidence: 0.9 }
      ]
    }
  });

  const descriptor = buildSourceCorrectionEvidenceDescriptor(value);
  assert.equal(descriptor.artifactType, "us-company-source-correction-evidence");
  assert.match(descriptor.revision, /^[a-f0-9]{64}$/);
});

test("US source correction evidence revision handles absent and completed corrections", () => {
  assert.equal(stampSourceCorrectionEvidenceRevision(null, candidate()), null);
  assert.equal(isSourceCorrectionOutdated(candidate()), false);
  assert.equal(isSourceCorrectionOutdated(candidate({
    sourceCorrection: { diagnosis: "evidence_gap", terminalAction: "ready_for_gate" }
  })), false);

  const stamped = stampSourceCorrectionEvidenceRevision({
    diagnosis: "evidence_gap",
    terminalAction: "retry"
  }, candidate({ confidence: Number.NaN, sourceUrls: ["ftp://example.com", "invalid"] }));
  assert.equal(stamped.evidenceRevisionVersion, 1);
});
