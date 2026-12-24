const test = require("node:test");
const assert = require("node:assert/strict");
const {
  applyCandidateFundingSnapshot,
  evaluateUsCompanyCandidate,
  resolveCandidateFundingSnapshot
} = require("../us-company/decision-service.js");
const { normalizeUsCompanyRadarCandidateResult } = require("../us-company/ai/radar-normalizer.js");

test("US candidate decision marks publish-ready only when gates pass", () => {
  const hold = evaluateUsCompanyCandidate({ nameEn: "Acme AI", confidence: 0.75, fundingAmount: "$12M" });
  assert.equal(hold.decision.action, "hold");
  assert.ok(hold.decision.missing.includes("至少 2 个独立来源"));

  const ready = evaluateUsCompanyCandidate({
    nameEn: "Acme AI",
    confidence: 0.9,
    fundingAmount: "$12M",
    fundingRound: "seed",
    oneLinerEn: "Acme AI is an AI software platform.",
    sourceUrls: ["https://acmeai.com", "https://techcrunch.com/acme"],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 }
  });
  assert.equal(ready.status, "auto_publish_ready");
  assert.equal(ready.decision.passed, true);
});

test("US candidate decision accepts one strong source-backed core funding field at confidence 0.9", () => {
  const sourceUrl = "https://techcrunch.com/acme";
  const ready = evaluateUsCompanyCandidate({
    nameEn: "Acme AI",
    confidence: 0.9,
    fundingAmount: "$12M",
    oneLinerEn: "Acme AI is an AI software platform.",
    sourceUrls: [sourceUrl],
    sourceEvidence: [{
      field: "fundingAmount",
      value: "$12M",
      sourceUrl,
      sourceStrength: "strong"
    }],
    enrichmentSummary: { sourceCount: 1, strongSources: 1 }
  });

  assert.equal(ready.status, "auto_publish_ready");
  assert.equal(ready.decision.passed, true);
  assert.deepEqual(ready.decision.sourceBackedFundingFields, ["fundingAmount"]);
  assert.equal(ready.decision.fundingGateMode, "high_confidence_single_source_backed");
  assert.equal(ready.decision.sourceGateWaived, true);
  assert.equal(ready.decision.sourceGateMode, "high_confidence_source_backed_funding");
});

test("US candidate decision keeps the two-source gate below confidence 0.9", () => {
  const sourceUrl = "https://techcrunch.com/acme";
  const decision = evaluateUsCompanyCandidate({
    nameEn: "Acme AI",
    confidence: 0.89,
    fundingAmount: "$12M",
    fundingRound: "seed",
    oneLinerEn: "Acme AI is an AI software platform.",
    sourceUrls: [sourceUrl],
    sourceEvidence: [{
      field: "fundingAmount",
      value: "$12M",
      sourceUrl,
      sourceStrength: "strong"
    }],
    enrichmentSummary: { sourceCount: 1, strongSources: 1 }
  });

  assert.equal(decision.decision.action, "hold");
  assert.ok(decision.decision.missing.includes("至少 2 个独立来源"));
  assert.equal(decision.decision.sourceGateWaived, false);
});

test("US candidate decision does not relax to one unverified field or a date-only field", () => {
  const base = {
    nameEn: "Acme AI",
    confidence: 0.9,
    oneLinerEn: "Acme AI is an AI software platform.",
    sourceUrls: ["https://acmeai.com", "https://techcrunch.com/acme"],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 }
  };
  const unverified = evaluateUsCompanyCandidate({ ...base, fundingAmount: "$12M" });
  assert.equal(unverified.decision.action, "hold");

  const dateOnly = evaluateUsCompanyCandidate({
    ...base,
    fundingDate: "2026-07-26",
    sourceEvidence: [{
      field: "fundingDate",
      value: "2026-07-26",
      sourceUrl: "https://techcrunch.com/acme",
      sourceStrength: "strong"
    }]
  });
  assert.equal(dateOnly.decision.action, "hold");
  assert.deepEqual(dateOnly.decision.sourceBackedFundingFields, []);
});

test("US candidate decision projects source-backed normalized funding events into the gate", () => {
  const sourceUrl = "https://www.boringcompany.com/seriescround";
  const candidate = {
    nameEn: "The Boring Company",
    confidence: 0.9,
    oneLinerEn: "The Boring Company builds low-cost transportation tunnels.",
    positioningAssessment: {
      kind: "business_definition",
      confidence: 0.95,
      evidenceUrls: [sourceUrl]
    },
    sourceUrls: [sourceUrl, "https://example.com/boring-company"],
    sourceEvidence: [{
      field: "businessPositioning",
      value: "The Boring Company builds low-cost transportation tunnels.",
      sourceUrl,
      sourceStrength: "strong"
    }],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 },
    aiNormalization: {
      fundingEvents: [{
        round: "Series C",
        amount: "$675M",
        investors: "Vy Capital, Sequoia Capital",
        sourceUrl
      }]
    }
  };

  const snapshot = resolveCandidateFundingSnapshot(candidate);
  const projected = applyCandidateFundingSnapshot(candidate);
  const decision = evaluateUsCompanyCandidate(candidate);

  assert.equal(snapshot.fundingAmount, "$675M");
  assert.equal(projected.fundingRound, "Series C");
  assert.equal(projected.investors, "Vy Capital, Sequoia Capital");
  assert.deepEqual(decision.decision.sourceBackedFundingFields, [
    "fundingAmount",
    "fundingRound",
    "investors"
  ]);
  assert.equal(decision.status, "auto_publish_ready");
});

test("US candidate decision demotes stale ready candidates when gates fail", () => {
  const decision = evaluateUsCompanyCandidate({
    nameEn: "Orderful",
    status: "auto_publish_ready",
    confidence: 0.84,
    fundingAmount: "$35M",
    fundingRound: "Series C",
    oneLinerEn: "Orderful is an AI platform for supply chain data management.",
    sourceUrls: ["https://example.com/orderful", "https://techcrunch.com/orderful"],
    enrichmentSummary: { sourceCount: 3, strongSources: 2 }
  }, { autoPublishMinConfidence: "0.86" });

  assert.equal(decision.status, "enriched");
  assert.equal(decision.decision.action, "hold");
  assert.ok(decision.decision.missing.includes("置信度 0.84 < 0.86"));
});

test("US radar normalizer clears funding headline names and positioning", () => {
  const normalized = normalizeUsCompanyRadarCandidateResult({
    nameEn: "Acme AI raises $12M seed round",
    oneLinerEn: "Acme AI raised $12 million in seed funding led by Example Ventures.",
    oneLinerZh: "Acme AI 完成 1200 万美元种子轮融资，由 Example Ventures 领投。",
    descriptionZh: "本轮融资将用于扩大团队。",
    fundingAmount: "$12M",
    fundingRound: "seed",
    confidence: 0.82
  });

  assert.equal(normalized.nameEn, "");
  assert.equal(normalized.oneLinerEn, "");
  assert.equal(normalized.oneLinerZh, "");
  assert.equal(normalized.descriptionZh, "");
  assert.ok(normalized.verificationIssues.some((item) => item.includes("新闻标题")));
  assert.ok(normalized.verificationIssues.some((item) => item.includes("业务定位")));
});

test("US radar normalizer clears generic funding round labels", () => {
  const normalized = normalizeUsCompanyRadarCandidateResult({
    nameEn: "Generalist AI",
    oneLinerEn: "Generalist AI builds general-purpose robots.",
    fundingAmount: "$400M",
    fundingRound: "Funding Round",
    fundingEvents: [
      { date: "2026-04", round: "Funding Round", amount: "$400M", investors: "Radical Ventures", sourceUrl: "https://example.com/generalist" }
    ],
    confidence: 0.82
  });

  assert.equal(normalized.fundingRound, "");
  assert.equal(normalized.fundingEvents[0].round, "");
});

test("US radar normalizer separates investor entities from transaction qualifiers", () => {
  const normalized = normalizeUsCompanyRadarCandidateResult({
    nameEn: "Quaise Energy",
    oneLinerEn: "Quaise Energy develops millimeter-wave geothermal drilling systems.",
    fundingEvents: [{
      date: "2026-07-07",
      round: "Series B",
      amount: "$134M",
      investors: [
        { name: "Prelude Ventures", entityType: "organization", role: "lead" },
        { name: "JERA", entityType: "organization", role: "participant" }
      ],
      transactionQualifier: "first close",
      sourceUrl: "https://example.com/quaise"
    }]
  });
  assert.equal(normalized.fundingEvents[0].investors, "Prelude Ventures, JERA");
  assert.deepEqual(normalized.fundingEvents[0].investorEntities.map(({ name, entityType, role }) => ({ name, entityType, role })), [
    { name: "Prelude Ventures", entityType: "organization", role: "lead" },
    { name: "JERA", entityType: "organization", role: "participant" }
  ]);
  assert.equal(normalized.fundingEvents[0].transactionQualifier, "first close");
});

test("US candidate decision holds financing-only positioning", () => {
  const sourceUrl = "https://techcrunch.com/acme";
  const decision = evaluateUsCompanyCandidate({
    nameEn: "Acme AI",
    confidence: 0.9,
    fundingAmount: "$12M",
    fundingRound: "seed",
    oneLinerZh: "Acme AI 完成 1200 万美元种子轮融资，由 Example Ventures 领投。",
    positioningAssessment: {
      kind: "financing_only",
      confidence: 0.95,
      evidenceUrls: [sourceUrl],
      reason: "材料只描述融资事件。"
    },
    sourceUrls: ["https://acmeai.com", sourceUrl],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 }
  });

  assert.equal(decision.decision.action, "hold");
  assert.ok(decision.decision.missing.includes("公司定位仅描述融资事件"));
});

test("US candidate decision accepts source-backed app positioning without fixed sentence patterns", () => {
  const sourceUrl = "https://wwd.com/business-news/technology/whering-styling-app-investment";
  const decision = evaluateUsCompanyCandidate({
    nameEn: "Whering",
    confidence: 0.9,
    fundingAmount: "$7M",
    fundingRound: "seed",
    investors: "eBay Ventures, Google AI Futures Fund",
    oneLinerEn: "Fashion technology app that digitizes your wardrobe for styling and outfit creation.",
    oneLinerZh: "数字化衣柜的时尚科技应用，用于搭配和创建服装。",
    positioningAssessment: {
      kind: "business_definition",
      confidence: 0.92,
      evidenceUrls: [sourceUrl],
      reason: "来源明确说明产品形态和用途。"
    },
    sourceUrls: [sourceUrl, "https://whering.co.uk"],
    sourceEvidence: [{
      field: "businessPositioning",
      value: "Fashion technology app that digitizes your wardrobe for styling and outfit creation.",
      sourceUrl,
      sourceStrength: "strong",
      confidence: "high"
    }],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 }
  });

  assert.equal(decision.status, "auto_publish_ready");
  assert.equal(decision.decision.passed, true);
  assert.equal(decision.decision.businessPositioning.legacy, false);
});

test("US candidate decision rejects positioning assessment without matching source evidence", () => {
  const decision = evaluateUsCompanyCandidate({
    nameEn: "Acme AI",
    confidence: 0.9,
    fundingAmount: "$12M",
    fundingRound: "seed",
    oneLinerEn: "AI infrastructure for industrial teams.",
    positioningAssessment: {
      kind: "business_definition",
      confidence: 0.9,
      evidenceUrls: ["https://example.com/acme-business"]
    },
    sourceUrls: ["https://example.com/acme-business", "https://example.com/acme-funding"],
    sourceEvidence: [{
      field: "businessPositioning",
      value: "AI infrastructure for industrial teams.",
      sourceUrl: "https://example.com/different-company"
    }],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 }
  });

  assert.equal(decision.decision.action, "hold");
  assert.ok(decision.decision.missing.includes("公司定位缺少相关来源支持"));
});

test("US candidate decision matches positioning evidence after removing tracking parameters", () => {
  const canonicalUrl = "https://techcrunch.com/2023/11/15/martian";
  const decision = evaluateUsCompanyCandidate({
    nameEn: "Martian",
    confidence: 0.9,
    fundingAmount: "$9M",
    fundingRound: "Seed",
    oneLinerEn: "Martian builds a model router for large language models.",
    positioningAssessment: {
      kind: "business_definition",
      confidence: 0.95,
      evidenceUrls: [canonicalUrl]
    },
    sourceUrls: [canonicalUrl, "https://www.nea.com/portfolio/martian"],
    sourceEvidence: [{
      field: "businessPositioning",
      value: "Martian builds a model router for large language models.",
      sourceUrl: `${canonicalUrl}?utm_source=newsletter&utm_medium=email`,
      sourceStrength: "strong"
    }],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 }
  });

  assert.equal(decision.decision.businessPositioning.passed, true);
  assert.equal(decision.status, "auto_publish_ready");
});

test("US candidate decision rejects a source-backed slogan assessment", () => {
  const sourceUrl = "https://example.com/acme";
  const decision = evaluateUsCompanyCandidate({
    nameEn: "Acme AI",
    confidence: 0.9,
    fundingAmount: "$12M",
    fundingRound: "seed",
    oneLinerEn: "A brighter future for everyone.",
    positioningAssessment: {
      kind: "slogan",
      confidence: 0.96,
      evidenceUrls: [sourceUrl]
    },
    sourceUrls: [sourceUrl, "https://example.com/acme-funding"],
    sourceEvidence: [{ field: "businessPositioning", value: "A brighter future for everyone.", sourceUrl }],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 }
  });

  assert.equal(decision.decision.action, "hold");
  assert.ok(decision.decision.missing.includes("公司定位是宣传口号，未说明业务/产品"));
});

test("US candidate decision accepts robotics foundation model positioning", () => {
  const decision = evaluateUsCompanyCandidate({
    nameEn: "Skild AI",
    confidence: 0.9,
    fundingAmount: "$1.4B",
    fundingRound: "Series C",
    oneLinerEn: "Building a general-purpose AI brain for any robot.",
    descriptionZh: "Skild AI 致力于开发跨硬件形态、跨任务的通用机器人基础模型，使机器人能够适应物理世界。",
    sourceUrls: ["https://www.skild.ai", "https://example.com/skild"],
    enrichmentSummary: { sourceCount: 2, strongSources: 1 }
  });

  assert.equal(decision.status, "auto_publish_ready");
  assert.equal(decision.decision.passed, true);
});

test("US radar normalizer accepts robotics model business definition", () => {
  const normalized = normalizeUsCompanyRadarCandidateResult({
    nameEn: "Skild AI",
    oneLinerEn: "Building a general-purpose AI brain for any robot.",
    descriptionZh: "Skild AI 致力于开发跨硬件形态、跨任务的通用机器人基础模型。",
    confidence: 0.9
  });

  assert.equal(normalized.oneLinerEn, "Building a general-purpose AI brain for any robot.");
  assert.match(normalized.descriptionZh, /通用机器人基础模型/);
});

test("US radar normalizer keeps cumulative funding as a metric and removes it from events", () => {
  const normalized = normalizeUsCompanyRadarCandidateResult({
    nameEn: "MagicSchool AI",
    cumulativeFundingAmount: "$65M",
    fundingEvents: [{
      amount: "$65M",
      amountScope: "cumulative",
      sourceUrl: "https://example.com/magic-total"
    }]
  });

  assert.equal(normalized.cumulativeFundingAmount, "$65M");
  assert.deepEqual(normalized.fundingEvents, []);
});

test("US radar normalizer clears a cumulative top-level amount even if the model repeats it", () => {
  const normalized = normalizeUsCompanyRadarCandidateResult({
    nameEn: "MagicSchool AI",
    fundingAmount: "$65M",
    fundingAmountScope: "cumulative",
    fundingRound: "Series B",
    cumulativeFundingAmount: "$65M",
    investors: "Bain Capital Ventures"
  });

  assert.equal(normalized.fundingAmount, "");
  assert.equal(normalized.fundingRound, "");
  assert.equal(normalized.investors, "");
  assert.equal(normalized.cumulativeFundingAmount, "$65M");
});

test("US radar normalizer cleans structured positioning assessment", () => {
  const normalized = normalizeUsCompanyRadarCandidateResult({
    nameEn: "Whering",
    oneLinerEn: "Fashion technology app that digitizes your wardrobe.",
    positioningAssessment: {
      kind: "business_definition",
      confidence: 1.4,
      evidenceUrls: ["https://example.com/whering/", "javascript:alert(1)"],
      reason: "  来源明确说明产品。  "
    }
  });

  assert.deepEqual(normalized.positioningAssessment, {
    kind: "business_definition",
    confidence: 1,
    evidenceUrls: ["https://example.com/whering"],
    reason: "来源明确说明产品。"
  });
});

test("US candidate decision respects configurable source gates", () => {
  const relaxed = evaluateUsCompanyCandidate({
    nameEn: "Acme AI",
    confidence: 0.8,
    fundingAmount: "$12M",
    fundingRound: "seed",
    oneLinerEn: "Acme AI is an AI software platform.",
    enrichmentSummary: { sourceCount: 1, strongSources: 0 }
  }, {
    requireWebsite: "0",
    minSources: "1",
    minStrongSources: "0",
    autoPublishMinConfidence: "0.75"
  });
  assert.equal(relaxed.status, "auto_publish_ready");
  assert.equal(relaxed.decision.passed, true);

  const strict = evaluateUsCompanyCandidate({
    nameEn: "Acme AI",
    website: "https://acmeai.com",
    confidence: 0.9,
    fundingAmount: "$12M",
    fundingRound: "seed",
    oneLinerEn: "Acme AI is an AI software platform.",
    enrichmentSummary: { sourceCount: 2, strongSources: 1 }
  }, { requireUsLocation: "1" });
  assert.equal(strict.decision.action, "auto_publish_ready");
  assert.equal(strict.decision.passed, true);
});
