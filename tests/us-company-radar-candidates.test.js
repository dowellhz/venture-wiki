const test = require("node:test");
const assert = require("node:assert/strict");
const { candidateIdentityKey, mergeCandidates } = require("../us-company/candidate-utils.js");


test("mergeCandidates keeps stable source-url identity", () => {
  const oldCandidate = { id: "old", nameEn: "Acme AI", sourceUrl: "https://example.com/acme", status: "discovered", discoveredAt: "2026-06-29T00:00:00.000Z" };
  const nextCandidate = { id: "next", nameEn: "Acme AI", sourceUrl: "https://example.com/acme", status: "discovered", fundingAmount: "$12M", updatedAt: "2026-06-30T00:00:00.000Z" };
  assert.equal(candidateIdentityKey(oldCandidate), "url:https://example.com/acme");
  const merged = mergeCandidates([nextCandidate], [oldCandidate], 10);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, "old");
  assert.equal(merged[0].fundingAmount, "$12M");
});

test("mergeCandidates reconciles funding candidates through overlapping evidence URLs", () => {
  const oldCandidate = {
    id: "iceye_old",
    nameEn: "ICEYE",
    sourceUrl: "",
    sourceUrls: [
      "https://tech.eu/2026/06/01/iceye-funding/",
      "https://ventureburn.com/iceye"
    ],
    status: "evidence_pending",
    discoveredAt: "2026-08-11T17:41:49.000Z"
  };
  const rediscovered = {
    id: "iceye_new",
    nameEn: "Iceye",
    sourceUrl: "https://tech.eu/2026/06/01/iceye-funding?utm_source=bing",
    sourceUrls: ["https://finance.yahoo.com/iceye"],
    status: "discovered",
    fundingAmount: "€1bn",
    fundingRound: "Series F",
    fundingDate: "2026-06-01"
  };

  const merged = mergeCandidates([rediscovered], [oldCandidate], 10);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, "iceye_old");
  assert.equal(merged[0].fundingAmount, "€1bn");
  assert.equal(merged[0].fundingRound, "Series F");
  assert.equal(merged[0].sourceUrls.length, 4);
});

test("mergeCandidates keeps separate funding rounds without shared evidence", () => {
  const merged = mergeCandidates([{
    id: "acme_b",
    nameEn: "Acme",
    sourceUrl: "https://example.com/acme-series-b",
    fundingAmount: "$30M",
    fundingRound: "Series B"
  }], [{
    id: "acme_a",
    nameEn: "Acme",
    sourceUrl: "https://example.com/acme-series-a",
    fundingAmount: "$10M",
    fundingRound: "Series A"
  }], 10);

  assert.equal(merged.length, 2);
});

test("mergeCandidates combines same company and amount when one source lacks round", () => {
  const oldCandidate = {
    id: "old_even",
    nameEn: "Even Realities",
    sourceUrl: "https://techcrunch.com/even-realities",
    status: "auto_publish_ready",
    fundingAmount: "$150 million",
    fundingRound: "",
    confidence: 0.82
  };
  const rediscovered = {
    id: "new_even",
    nameEn: "Even Realities",
    sourceUrl: "https://finance.yahoo.com/even-realities",
    status: "discovered",
    fundingAmount: "$150M",
    fundingRound: "Pre-B",
    confidence: 0.9
  };

  const merged = mergeCandidates([rediscovered], [oldCandidate], 10);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, "old_even");
  assert.equal(merged[0].status, "auto_publish_ready");
  assert.equal(merged[0].fundingRound, "Pre-B");
  assert.deepEqual(merged[0].sourceUrls.sort(), [
    "https://finance.yahoo.com/even-realities",
    "https://techcrunch.com/even-realities"
  ]);
});

test("mergeCandidates does not regress enriched workflow status on rediscovery", () => {
  const enriched = {
    id: "old",
    nameEn: "Coval",
    sourceUrl: "https://techcrunch.com/coval-series-a",
    status: "auto_publish_ready",
    fundingAmount: "$28M",
    fundingRound: "Series A",
    automationDecision: { action: "auto_publish_ready", passed: true },
    updatedAt: "2026-06-30T00:00:00.000Z"
  };
  const rediscovered = {
    id: "next",
    nameEn: "Coval",
    sourceUrl: "https://techcrunch.com/coval-series-a",
    status: "discovered_weak",
    fundingAmount: "$28M",
    fundingRound: "Series A",
    updatedAt: "2026-07-01T00:00:00.000Z"
  };

  const merged = mergeCandidates([rediscovered], [enriched], 10);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, "old");
  assert.equal(merged[0].status, "auto_publish_ready");
  assert.equal(merged[0].automationDecision.action, "auto_publish_ready");
});

test("mergeCandidates restores a historical decision instead of losing it on rediscovery", () => {
  const decision = {
    action: "hold",
    passed: false,
    missing: ["至少 2 个融资字段"],
    evaluatedAt: "2026-07-14T00:00:00.000Z"
  };
  const enriched = {
    id: "old",
    nameEn: "Citizen Health",
    sourceUrl: "https://example.com/citizen",
    status: "enriched",
    enrichmentStatus: "succeeded",
    decisions: [decision, null]
  };
  const rediscovered = {
    id: "new",
    nameEn: "Citizen Health",
    sourceUrl: "https://example.com/citizen",
    status: "discovered"
  };

  const [merged] = mergeCandidates([rediscovered], [enriched], 10);

  assert.equal(merged.automationDecision, decision);
  assert.deepEqual(merged.decisions, [decision]);
  assert.equal(merged.status, "enriched");
});

test("mergeCandidates repairs persisted ready decision with regressed discovery status", () => {
  const inconsistent = {
    id: "old",
    nameEn: "Coval",
    sourceUrl: "https://techcrunch.com/coval-series-a",
    status: "discovered_weak",
    confidence: 0.62,
    fundingAmount: "$28M",
    fundingRound: "Series A",
    automationDecision: {
      action: "auto_publish_ready",
      passed: true,
      confidence: 0.9,
      missing: []
    }
  };
  const rediscovered = {
    id: "next",
    nameEn: "Coval",
    sourceUrl: "https://techcrunch.com/coval-series-a",
    status: "discovered_weak",
    confidence: 0.62,
    fundingAmount: "$28M",
    fundingRound: "Series A"
  };

  const merged = mergeCandidates([rediscovered], [inconsistent], 10);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].status, "auto_publish_ready");
  assert.equal(merged[0].confidence, 0.9);
});

test("mergeCandidates still upgrades discovery status when enrichment advances", () => {
  const discovered = {
    id: "old",
    nameEn: "Omen AI",
    sourceUrl: "https://techcrunch.com/omen-ai",
    status: "discovered",
    fundingAmount: "$31M",
    fundingRound: "Series A"
  };
  const enriched = {
    id: "next",
    nameEn: "Omen AI",
    sourceUrl: "https://techcrunch.com/omen-ai",
    status: "enriched",
    fundingAmount: "$31M",
    fundingRound: "Series A"
  };

  const merged = mergeCandidates([enriched], [discovered], 10);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, "old");
  assert.equal(merged[0].status, "enriched");
});

test("mergeCandidates does not merge different companies from one funding roundup page", () => {
  const roundupUrl = "https://www.alleywatch.com/2026/08/nyc-startup-funding-roundup/";
  const merged = mergeCandidates([{
    id: "simile",
    nameEn: "Simile",
    sourceUrl: roundupUrl,
    sourceUrls: [roundupUrl, "https://simile.ai/news/seed"]
  }], [{
    id: "antares",
    nameEn: "Antares",
    sourceUrl: roundupUrl,
    sourceUrls: [roundupUrl, "https://antaresindustries.com/news/series-a"]
  }], 10);

  assert.equal(merged.length, 2);
  assert.deepEqual(new Set(merged.map((candidate) => candidate.id)), new Set(["antares", "simile"]));
});

test("mergeCandidates reconciles legal company suffixes for the same funding event", () => {
  const merged = mergeCandidates([{
    id: "river_new",
    nameEn: "River AI Inc.",
    sourceUrl: "https://example.com/river-ai-valuation",
    fundingAmount: "$1.1B",
    fundingRound: "Series C",
    fundingDate: "2026-08-11"
  }], [{
    id: "river_old",
    nameEn: "River AI",
    sourceUrl: "https://example.org/river-ai-series-c",
    fundingAmount: "$1.1 billion",
    fundingRound: "Series C",
    fundingDate: "2026-08-11"
  }], 10);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, "river_old");
  assert.equal(merged[0].sourceUrls.length, 2);
});

test("mergeCandidates keeps same-name candidates separate when company ids disagree", () => {
  const merged = mergeCandidates([{
    id: "next",
    nameEn: "Acme AI",
    sourceUrl: "https://example.com/acme",
    publishedUsCompanyId: "us_acme_2"
  }], [{
    id: "old",
    nameEn: "Acme AI",
    sourceUrl: "https://example.com/acme",
    linkedEntryId: "us_acme_1",
    linkedEntryTitle: "Acme AI"
  }], 10);

  assert.equal(merged.length, 2);
});

test("mergeCandidates marks an internally conflicting candidate for entity review", () => {
  const [candidate] = mergeCandidates([{
    id: "mixed",
    nameEn: "Simile",
    linkedEntryId: "us_antares",
    linkedEntryTitle: "Antares",
    publishedUsCompanyId: "us_simile",
    publishedEntryTitle: "Simile",
    sourceUrl: "https://example.com/funding-roundup"
  }], [], 10);

  assert.equal(candidate.status, "entity_review_required");
  assert.equal(candidate.automationBlocked, true);
  assert.equal(candidate.entityIdentityConflict.code, "conflicting_company_ids");
  assert.deepEqual(candidate.entityIdentityConflict.ids.sort(), ["us_antares", "us_simile"]);
  assert.equal(candidate.entityReviewCheckpoint.previousStatus, "discovered");
  assert.equal(candidate.entityReviewCheckpoint.candidateSnapshot.sourceUrl, "https://example.com/funding-roundup");
});
