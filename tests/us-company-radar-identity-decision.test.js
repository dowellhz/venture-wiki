const test = require("node:test");
const assert = require("node:assert/strict");
const {
  evaluateUsCompanyCandidate,
  hasExplicitIdentityRejection,
  hasNonUsLocationSignal
} = require("../us-company/decision-service.js");
const { normalizeUsCompanyRadarCandidateResult } = require("../us-company/ai/radar-normalizer.js");

test("US candidate decision allows overseas company location signals", () => {
  const decision = evaluateUsCompanyCandidate({
    nameEn: "Arato",
    website: "https://arato.example",
    confidence: 0.91,
    fundingAmount: "$10M",
    fundingRound: "seed",
    oneLinerEn: "Arato is an AI software platform that provides testing tools for developers.",
    sourceUrls: ["https://arato.example", "https://example.com/arato"],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 },
    sourceExcerpt: "Israeli startup Arato Software Ltd. is developing tools for developers."
  });
  assert.equal(hasNonUsLocationSignal({ sourceExcerpt: "Israeli startup Arato Software Ltd." }), true);
  assert.equal(hasNonUsLocationSignal({ sourceTitle: "Chinese robotics outfits AI2 Robotics and X Square Robots each secure funding" }), true);
  assert.equal(decision.decision.action, "auto_publish_ready");
  assert.equal(decision.decision.passed, true);
});

test("US radar normalizer treats legacy non-US output as a valid overseas company", () => {
  const normalized = normalizeUsCompanyRadarCandidateResult({
    nameEn: "Lucis",
    isUsCompany: false,
    confidence: 0.95,
    positioningAssessment: {
      kind: "business_definition",
      confidence: 0.95,
      evidenceUrls: ["https://example.com/lucis"]
    },
    relevantSourceUrls: ["https://example.com/lucis-funding"],
    verificationIssues: ["公司为法国初创企业，非美国公司。"]
  });

  assert.equal(normalized.isTargetOperatingCompany, true);
  assert.equal(normalized.isUsCompany, true);
});

test("US candidate decision blocks AI identity mismatch even with enough funding evidence", () => {
  const candidate = {
    nameEn: "Tripo AI",
    confidence: 0.9,
    fundingAmount: "$150M",
    fundingRound: "Series A3",
    oneLinerEn: "Tripo AI builds a 3D AI platform for creators.",
    sourceUrls: [
      "https://www.globenewswire.com/news-release/tripo-ai",
      "https://www.cbinsights.com/company/tripo-ai/people"
    ],
    enrichmentSummary: { sourceCount: 2, strongSources: 2 },
    aiNormalization: {
      isUsCompany: false,
      verificationIssues: ["来源中存在名称混淆，无法确认 Tripo AI 是否为真实运营公司。"]
    }
  };

  const decision = evaluateUsCompanyCandidate(candidate);

  assert.equal(hasExplicitIdentityRejection(candidate), true);
  assert.equal(decision.decision.action, "hold");
  assert.ok(decision.decision.missing.includes("AI 判断非目标公司或实体不匹配"));
});

test("US candidate decision trusts corroborated structured identity over a negated ambiguity warning", () => {
  const sourceA = "https://www.forbes.com/corgi";
  const sourceB = "https://techcrunch.com/corgi";
  const candidate = {
    nameEn: "Corgi",
    confidence: 0.9,
    fundingAmount: "$106M",
    fundingRound: "Series B1",
    investors: "TCV",
    oneLinerEn: "Corgi is an AI-powered commercial insurance platform.",
    sourceUrls: [sourceA, sourceB],
    sourceEvidence: [
      { field: "fundingAmount", value: "$106M", sourceUrl: sourceA, sourceStrength: "strong" },
      { field: "fundingRound", value: "Series B1", sourceUrl: sourceA, sourceStrength: "strong" },
      { field: "investors", value: "TCV", sourceUrl: sourceB, sourceStrength: "strong" },
      {
        field: "businessPositioning",
        value: "Corgi is an AI-powered commercial insurance platform.",
        sourceUrl: sourceA,
        sourceStrength: "strong"
      }
    ],
    enrichmentSummary: { sourceCount: 2, strongSources: 2 },
    positioningAssessment: {
      kind: "business_definition",
      confidence: 0.95,
      evidenceUrls: [sourceA, sourceB]
    },
    aiNormalization: {
      isTargetOperatingCompany: true,
      sourceIdentityAssessments: [
        { url: sourceA, sameEntity: true, confidence: 0.97 },
        { url: sourceB, sameEntity: true, confidence: 0.99 }
      ],
      verificationIssues: ["所有来源都指向同一家公司，没有公司名称混淆问题；但名称也是犬种名。"]
    }
  };
  const decision = evaluateUsCompanyCandidate(candidate);

  assert.equal(hasExplicitIdentityRejection(candidate), false);
  assert.equal(decision.status, "auto_publish_ready");
  assert.equal(decision.decision.passed, true);
  assert.doesNotMatch(decision.decision.missing.join(" "), /实体不匹配/);
});

test("US candidate decision keeps unresolved source-correction identity ambiguity out of publish-ready", () => {
  const sourceUrl = "https://techcrunch.com/acme";
  const decision = evaluateUsCompanyCandidate({
    nameEn: "Acme AI",
    confidence: 0.9,
    fundingAmount: "$12M",
    oneLinerEn: "Acme AI builds enterprise AI software.",
    sourceUrls: [sourceUrl],
    sourceEvidence: [{
      field: "fundingAmount",
      value: "$12M",
      sourceUrl,
      sourceStrength: "strong"
    }],
    enrichmentSummary: { sourceCount: 1, strongSources: 1 },
    sourceCorrection: {
      diagnosis: "ambiguous_identity",
      terminalAction: "retry"
    }
  });

  assert.equal(decision.decision.action, "hold");
  assert.ok(decision.decision.missing.includes("来源纠错仍存在实体身份或融资事件歧义"));
});

test("US candidate decision lets current structured identity evidence override low-confidence geography ambiguity", () => {
  const sourceA = "https://techcrunch.com/fish-audio";
  const sourceB = "https://finance.yahoo.com/fish-audio";
  const decision = evaluateUsCompanyCandidate({
    nameEn: "Fish Audio",
    confidence: 0.9,
    fundingAmount: "$52M",
    fundingRound: "Seed",
    investors: "Coreline Ventures",
    oneLinerEn: "Fish Audio builds AI voice models for creators and enterprises.",
    sourceUrls: [sourceA, sourceB],
    sourceEvidence: [
      { field: "fundingAmount", value: "$52M", sourceUrl: sourceA, sourceStrength: "strong" },
      { field: "fundingRound", value: "Seed", sourceUrl: sourceA, sourceStrength: "strong" },
      { field: "investors", value: "Coreline Ventures", sourceUrl: sourceB, sourceStrength: "strong" },
      {
        field: "businessPositioning",
        value: "Fish Audio builds AI voice models for creators and enterprises.",
        sourceUrl: sourceA,
        sourceStrength: "strong"
      }
    ],
    enrichmentSummary: { sourceCount: 2, strongSources: 2 },
    positioningAssessment: {
      kind: "business_definition",
      confidence: 0.95,
      evidenceUrls: [sourceA],
      reason: "来源明确描述公司业务。"
    },
    isChineseCompany: false,
    aiNormalization: {
      isTargetOperatingCompany: true,
      sourceIdentityAssessments: [
        { url: sourceA, sameEntity: true, confidence: 0.98 },
        { url: sourceB, sameEntity: true, confidence: 0.98 }
      ]
    },
    sourceCorrection: {
      diagnosis: "ambiguous_identity",
      confidence: 0.7,
      terminalAction: "retry"
    }
  });

  assert.equal(decision.status, "auto_publish_ready");
  assert.equal(decision.decision.passed, true);
  assert.equal(decision.decision.sourceCorrectionGate.resolution, "current_identity_confirmed");
  assert.equal(decision.decision.sourceCorrectionGate.warning, true);
});

test("US candidate decision does not let search noise veto source-backed financing", () => {
  const sourceUrl = "https://techcrunch.com/moove-funding";
  const decision = evaluateUsCompanyCandidate({
    nameEn: "Moove",
    confidence: 0.9,
    fundingAmount: "$250M",
    fundingDate: "2026-08-05",
    oneLinerEn: "Moove provides financing and fleet infrastructure for mobility businesses.",
    positioningAssessment: {
      kind: "business_definition",
      confidence: 0.9,
      evidenceUrls: [sourceUrl]
    },
    sourceUrls: [sourceUrl],
    sourceEvidence: [
      { field: "fundingAmount", value: "$250M", sourceUrl, sourceStrength: "strong" },
      { field: "businessPositioning", value: "Moove provides mobility infrastructure.", sourceUrl, sourceStrength: "strong" }
    ],
    enrichmentSummary: { sourceCount: 1, strongSources: 1 },
    sourceCorrection: {
      diagnosis: "search_noise",
      confidence: 0.8,
      terminalAction: "retry"
    }
  });

  assert.equal(decision.status, "auto_publish_ready");
  assert.equal(decision.decision.passed, true);
  assert.equal(decision.decision.sourceCorrectionGate.warning, true);
});

test("US candidate decision preserves independent positioning and wrong-event blockers", () => {
  const sourceUrl = "https://example.com/executive-exteriors-investment";
  const missingPositioning = evaluateUsCompanyCandidate({
    nameEn: "MagicSchool AI",
    confidence: 0.9,
    fundingAmount: "$63M",
    fundingDate: "2026-08-05",
    sourceUrls: [sourceUrl],
    sourceEvidence: [{ field: "fundingAmount", value: "$63M", sourceUrl, sourceStrength: "strong" }],
    enrichmentSummary: { sourceCount: 1, strongSources: 1 },
    positioningAssessment: { kind: "financing_only", confidence: 0.8, evidenceUrls: [sourceUrl] },
    sourceCorrection: { diagnosis: "evidence_gap", terminalAction: "retry" }
  });
  const wrongEvent = evaluateUsCompanyCandidate({
    nameEn: "Executive Exteriors",
    confidence: 0.9,
    investors: "Example Capital",
    oneLinerEn: "Executive Exteriors provides residential exterior services.",
    sourceUrls: [sourceUrl],
    sourceEvidence: [
      { field: "investors", value: "Example Capital", sourceUrl, sourceStrength: "strong" },
      { field: "businessPositioning", value: "Residential exterior services.", sourceUrl, sourceStrength: "strong" }
    ],
    enrichmentSummary: { sourceCount: 1, strongSources: 1 },
    positioningAssessment: { kind: "business_definition", confidence: 0.9, evidenceUrls: [sourceUrl] },
    sourceCorrection: { diagnosis: "wrong_event", confidence: 0.85, terminalAction: "retry" }
  });

  assert.match(missingPositioning.decision.missing.join(" "), /公司定位/);
  assert.equal(missingPositioning.decision.passed, false);
  assert.equal(wrongEvent.decision.passed, false);
  assert.match(wrongEvent.decision.missing.join(" "), /来源纠错/);
});
