"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  countCurrentIdentityConfirmations,
  evaluateSourceCorrectionGate,
  hasCurrentStructuredIdentityConfirmation,
  isVerifiedInvalidSourceCorrection,
  shouldHoldForSourceCorrection
} = require("../us-company/source-correction-gate-service.js");
const {
  stampSourceCorrectionEvidenceRevision
} = require("../us-company/source-correction-evidence-revision.js");

function fishAudioCandidate(overrides = {}) {
  return {
    isChineseCompany: false,
    chinaCompanyConfidence: 0,
    aiNormalization: {
      isTargetOperatingCompany: true,
      sourceIdentityAssessments: [
        { url: "https://techcrunch.com/fish-audio", sameEntity: true, confidence: 0.98 },
        { url: "https://finance.yahoo.com/fish-audio", sameEntity: true, confidence: 0.98 }
      ]
    },
    sourceCorrection: {
      diagnosis: "ambiguous_identity",
      confidence: 0.7,
      terminalAction: "retry"
    },
    ...overrides
  };
}

test("US source correction gate resolves low-confidence geography ambiguity with current identity evidence", () => {
  const gate = evaluateSourceCorrectionGate(fishAudioCandidate());

  assert.equal(gate.passed, true);
  assert.equal(gate.resolution, "current_identity_confirmed");
  assert.equal(gate.identityConfirmationCount, 2);
  assert.equal(gate.warning, true);
  assert.equal(shouldHoldForSourceCorrection(fishAudioCandidate()), false);
});

test("US source correction gate preserves high-confidence or weakly-supported identity blocks", () => {
  assert.equal(evaluateSourceCorrectionGate(fishAudioCandidate({
    sourceCorrection: {
      diagnosis: "ambiguous_identity",
      confidence: 0.85,
      terminalAction: "retry"
    }
  })).passed, false);
  assert.equal(evaluateSourceCorrectionGate(fishAudioCandidate({
    aiNormalization: {
      isTargetOperatingCompany: true,
      sourceIdentityAssessments: [
        { url: "https://techcrunch.com/fish-audio", sameEntity: true, confidence: 0.98 }
      ]
    }
  })).passed, false);
  assert.equal(evaluateSourceCorrectionGate(fishAudioCandidate({
    aiNormalization: {
      isTargetOperatingCompany: true,
      sourceIdentityAssessments: [
        { url: "https://techcrunch.com/fish-audio", sameEntity: true, confidence: 0.98 },
        { url: "https://finance.yahoo.com/fish-audio", sameEntity: true, confidence: 0.98 },
        { url: "https://example.com/different-company", sameEntity: false, confidence: 0.95 }
      ]
    }
  })).passed, false);
});

test("US source correction gate never overrides the dedicated high-confidence China boundary", () => {
  const candidate = fishAudioCandidate({
    isChineseCompany: true,
    chinaCompanyConfidence: 0.96,
    chinaCompanyEvidenceUrls: ["https://a.example/china", "https://b.example/china"],
    aiNormalization: {
      isTargetOperatingCompany: true,
      isChineseCompany: true,
      chinaCompanyConfidence: 0.96,
      chinaCompanyEvidenceUrls: ["https://a.example/china", "https://b.example/china"],
      sourceIdentityAssessments: [
        { url: "https://a.example/china", sameEntity: true, confidence: 0.98 },
        { url: "https://b.example/china", sameEntity: true, confidence: 0.98 }
      ]
    }
  });

  assert.equal(evaluateSourceCorrectionGate(candidate).passed, false);
});

test("US source correction identifies verified invalid events independently of the suggested action", () => {
  assert.equal(isVerifiedInvalidSourceCorrection({
    diagnosis: "wrong_event",
    confidence: 0.9,
    evidenceUrls: ["https://example.com/compute-contract"],
    eventFingerprint: {},
    terminalAction: "retry"
  }), true);
  assert.equal(isVerifiedInvalidSourceCorrection({
    diagnosis: "wrong_event",
    confidence: 0.95,
    evidenceUrls: ["https://example.com/series-a"],
    eventFingerprint: { amount: "$20M" },
    terminalAction: "archive_invalid"
  }), false);
  assert.equal(isVerifiedInvalidSourceCorrection({
    diagnosis: "entity_mismatch",
    confidence: 0.89,
    evidenceUrls: ["https://example.com/mismatch"]
  }), false);
  assert.equal(isVerifiedInvalidSourceCorrection({
    diagnosis: "invalid_candidate",
    confidence: 0.98,
    evidenceUrls: ["manual-source://unsupported"]
  }), false);
});

test("US source correction treats acquisition noise as a warning after the current quality gate passes", () => {
  for (const diagnosis of ["evidence_gap", "search_noise", "fetch_blocked"]) {
    const candidate = {
      sourceCorrection: { diagnosis, confidence: 0.8, terminalAction: "retry" }
    };
    const gate = evaluateSourceCorrectionGate(candidate, { passed: true, sourceGateMode: "standard" });
    assert.equal(gate.passed, true, diagnosis);
    assert.equal(gate.warning, true, diagnosis);
    assert.equal(shouldHoldForSourceCorrection(candidate, { passed: true }), false, diagnosis);
  }
});

test("US source correction keeps stale semantic contradictions blocked until AI refresh", () => {
  const gate = evaluateSourceCorrectionGate({
    sourceCorrection: {
      diagnosis: "wrong_event",
      confidence: 0.85,
      terminalAction: "retry"
    }
  }, { passed: true });

  assert.equal(gate.passed, false);
  assert.equal(gate.code, "source_correction_refresh_required");
  assert.equal(gate.resolution, "evidence_revision_changed");
});

test("US source correction gate skips absent and already-resolved corrections", () => {
  assert.equal(evaluateSourceCorrectionGate({}).resolution, "not_required");
  assert.equal(evaluateSourceCorrectionGate({ sourceCorrection: "invalid" }).resolution, "not_required");
  assert.equal(evaluateSourceCorrectionGate({
    sourceCorrection: { diagnosis: "evidence_gap" }
  }).resolution, "ready_for_gate");
  assert.equal(evaluateSourceCorrectionGate({
    sourceCorrection: { diagnosis: "evidence_gap", terminalAction: "ready_for_gate" }
  }).resolution, "ready_for_gate");
});

test("US source correction gate applies the source-backed high-confidence waiver", () => {
  const gate = evaluateSourceCorrectionGate({
    sourceCorrection: {
      diagnosis: "evidence_gap",
      confidence: 0.8,
      terminalAction: "retry"
    }
  }, {
    passed: true,
    sourceGateMode: "high_confidence_source_backed_funding"
  });

  assert.equal(gate.passed, true);
  assert.equal(gate.resolution, "superseded_acquisition_gap");
  assert.equal(gate.warning, true);
});

test("US source correction gate reports current unresolved semantic categories", () => {
  const cases = [
    ["historical_event", "funding_event_unresolved"],
    ["entity_mismatch", "entity_identity_unresolved"],
    ["manual_review", "source_correction_pending"]
  ];
  for (const [diagnosis, expectedCode] of cases) {
    const candidate = {};
    candidate.sourceCorrection = stampSourceCorrectionEvidenceRevision({
      diagnosis,
      confidence: 2,
      terminalAction: "manual_review"
    }, candidate);
    const gate = evaluateSourceCorrectionGate(candidate);
    assert.equal(gate.passed, false, diagnosis);
    assert.equal(gate.code, expectedCode, diagnosis);
    assert.equal(gate.confidence, 1, diagnosis);
    assert.equal(gate.resolution, "unresolved", diagnosis);
  }
});

test("US source correction identity evidence deduplicates URLs and rejects weak or contradictory rows", () => {
  const candidate = {
    aiNormalization: {
      isTargetOperatingCompany: true,
      sourceIdentityAssessments: [
        { url: "https://EXAMPLE.com/company/#about", sameEntity: true, confidence: 0.9 },
        { url: "https://example.com/company", sameEntity: true, confidence: 0.99 },
        { url: "not a URL", sameEntity: true, confidence: 0.99 },
        { url: "https://example.com/weak", sameEntity: true, confidence: 0.5 }
      ]
    }
  };

  assert.equal(countCurrentIdentityConfirmations(candidate), 1);
  assert.equal(hasCurrentStructuredIdentityConfirmation(candidate, 1), true);
  assert.equal(hasCurrentStructuredIdentityConfirmation({
    ...candidate,
    aiNormalization: {
      ...candidate.aiNormalization,
      sourceIdentityAssessments: [
        ...candidate.aiNormalization.sourceIdentityAssessments,
        { url: "https://example.com/conflict", sameEntity: false, confidence: 0.95 }
      ]
    }
  }, 1), false);
  assert.equal(hasCurrentStructuredIdentityConfirmation({ sourceIdentityAssessments: [] }, 0), false);
});

test("US source correction invalidity requires a supported diagnosis, confidence and public evidence", () => {
  assert.equal(isVerifiedInvalidSourceCorrection(null), false);
  assert.equal(isVerifiedInvalidSourceCorrection({
    diagnosis: "evidence_gap",
    confidence: 1,
    evidenceUrls: ["https://example.com/evidence"]
  }), false);
  assert.equal(isVerifiedInvalidSourceCorrection({
    diagnosis: "entity_mismatch",
    confidence: 0.95,
    evidenceUrls: ["https://example.com/mismatch"]
  }), true);
  assert.equal(isVerifiedInvalidSourceCorrection({
    diagnosis: "invalid_candidate",
    confidence: 0.95,
    evidenceUrls: ["%%%"]
  }), false);
  assert.equal(isVerifiedInvalidSourceCorrection({
    diagnosis: "wrong_event",
    confidence: 0.95,
    evidenceUrls: ["https://example.com/series-a"],
    eventFingerprint: { round: "Series A", investors: "Example Ventures" }
  }), false);
});

test("US source correction distinguishes current acquisition warnings from stale ones", () => {
  const candidate = {
    confidence: 0.9,
    sourceUrls: ["https://example.com/current"]
  };
  candidate.sourceCorrection = stampSourceCorrectionEvidenceRevision({
    diagnosis: "fetch_blocked",
    confidence: 0.6,
    terminalAction: "wait_fetch"
  }, candidate);

  const current = evaluateSourceCorrectionGate(candidate, { passed: true });
  assert.equal(current.resolution, "current_gate_satisfied");
  assert.equal(current.warning, true);

  const unresolved = evaluateSourceCorrectionGate(candidate, { passed: false });
  assert.equal(unresolved.code, "source_correction_pending");
  assert.equal(unresolved.resolution, "unresolved");
});

test("US source correction identity helpers support direct normalized records and weak contradictions", () => {
  const direct = {
    isTargetOperatingCompany: true,
    sourceIdentityAssessments: [
      { url: "https://example.com/a#identity", sameEntity: true, confidence: 0.85 },
      { url: "https://example.com/b/", sameEntity: true, confidence: 1.5 },
      { url: "https://example.com/weak-conflict", sameEntity: false, confidence: 0.2 },
      { url: "invalid-conflict", sameEntity: false, confidence: 0.99 }
    ]
  };

  assert.equal(countCurrentIdentityConfirmations(direct), 2);
  assert.equal(hasCurrentStructuredIdentityConfirmation(direct), true);
  assert.equal(countCurrentIdentityConfirmations({ sourceIdentityAssessments: "invalid" }), 0);
  assert.equal(hasCurrentStructuredIdentityConfirmation({
    isTargetOperatingCompany: true,
    sourceIdentityAssessments: "invalid"
  }), false);
});

test("US source correction identity ambiguity keeps non-retry and unrelated diagnoses unresolved", () => {
  const confirmations = fishAudioCandidate().aiNormalization;
  for (const sourceCorrection of [
    { diagnosis: "ambiguous_identity", confidence: 0.2, terminalAction: "manual_review" },
    { diagnosis: "entity_mismatch", confidence: 0.2, terminalAction: "retry" }
  ]) {
    const candidate = { aiNormalization: confirmations };
    candidate.sourceCorrection = stampSourceCorrectionEvidenceRevision(sourceCorrection, candidate);
    const gate = evaluateSourceCorrectionGate(candidate);
    assert.equal(gate.passed, false);
    assert.equal(gate.code, "entity_identity_unresolved");
  }
});

test("US source correction invalidity rejects missing evidence arrays and accepts verified empty events", () => {
  assert.equal(isVerifiedInvalidSourceCorrection({
    diagnosis: "entity_mismatch",
    confidence: 0.95
  }), false);
  assert.equal(isVerifiedInvalidSourceCorrection({
    diagnosis: "entity_mismatch",
    confidence: 0.95,
    evidenceUrls: []
  }), false);
  assert.equal(isVerifiedInvalidSourceCorrection({
    diagnosis: "wrong_event",
    confidence: 0.95,
    evidenceUrls: ["https://example.com/contract"]
  }), true);
  assert.equal(isVerifiedInvalidSourceCorrection({
    diagnosis: "wrong_event",
    confidence: Number.NaN,
    evidenceUrls: ["https://example.com/contract"],
    eventFingerprint: { investors: "Example Capital" }
  }), false);
});
