const assert = require("node:assert/strict");
const test = require("node:test");

const { createCandidatePatchService } = require("../us-company/enrichment/candidate-patch-service.js");
const { createUsCompanyFieldEvidenceArbitrationService } = require("../us-company/field-evidence-arbitration-service.js");
const {
  createCanonicalSearchSupplementService,
  isWeakCanonicalSearchName,
  mergeAiPatches,
  shouldRunCanonicalNameSupplement
} = require("../us-company/enrichment/canonical-search-supplement-service.js");
const { createEnrichmentEvidenceService } = require("../us-company/enrichment/evidence-service.js");
const { createFundingEventBuilder } = require("../us-company/enrichment/funding-event-builder.js");
const { createSourceRelevanceService } = require("../us-company/enrichment/source-relevance-service.js");

function normalizeText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

test("candidate patch service accepts mock normalization dependency", () => {
  const service = createCandidatePatchService({
    normalizeText,
    fieldEvidenceArbitrationService: createUsCompanyFieldEvidenceArbitrationService()
  });
  const patched = service.applyAiCandidatePatch(
    { nameEn: "Acme AI", companyAliases: ["Acme Labs"], oneLinerZh: "中文表述需由 AI 整理补全" },
    {
      nameEn: "Acme",
      descriptionZh: "Acme 是一家美国软件公司。",
      fundingAmount: "$12M",
      confidence: 0.95
    }
  );

  assert.equal(patched.nameEn, "Acme AI");
  assert.deepEqual(patched.companyAliases, ["Acme Labs", "Acme"]);
  assert.equal(patched.descriptionZh, "Acme 是一家美国软件公司。");
  assert.equal(patched.fundingAmount || "", "");
  assert.equal(patched.confidence, 0.9);
  assert.equal(service.isCleanCompanyName("Acme raises $12M"), false);
});

test("candidate patch keeps existing display name when AI only changes spacing", () => {
  const service = createCandidatePatchService({
    normalizeText,
    fieldEvidenceArbitrationService: createUsCompanyFieldEvidenceArbitrationService()
  });
  const patched = service.applyAiCandidatePatch(
    { nameEn: "Twelve Labs", companyName: "Twelve Labs" },
    { nameEn: "TwelveLabs", website: "https://www.twelvelabs.io" }
  );

  assert.equal(patched.nameEn, "Twelve Labs");
  assert.equal(patched.companyName, "Twelve Labs");
  assert.deepEqual(patched.companyAliases, ["TwelveLabs"]);
  assert.equal(patched.website, "https://www.twelvelabs.io");
});

test("candidate patch replaces a stale cumulative funding metric with sourced AI output", () => {
  const service = createCandidatePatchService({
    normalizeText,
    fieldEvidenceArbitrationService: createUsCompanyFieldEvidenceArbitrationService()
  });
  const patched = service.applyAiCandidatePatch(
    { nameEn: "MagicSchool AI", cumulativeFundingAmount: "$63M" },
    { cumulativeFundingAmount: "$65M" }
  );

  assert.equal(patched.cumulativeFundingAmount, "$65M");
});

test("canonical supplement skips spacing-only company name changes", () => {
  assert.equal(shouldRunCanonicalNameSupplement(
    { nameEn: "Twelve Labs" },
    { nameEn: "TwelveLabs" },
    "Twelve Labs",
    normalizeText
  ), false);
});

test("canonical supplement decision rejects weak and equivalent names", () => {
  assert.equal(shouldRunCanonicalNameSupplement({}, {}, "", normalizeText), false);
  assert.equal(shouldRunCanonicalNameSupplement({ nameEn: "Acme" }, { nameEn: "Acme" }, "", normalizeText), false);
  assert.equal(shouldRunCanonicalNameSupplement({ nameEn: "Acme Labs" }, { nameEn: "AcmeLabs" }, "", normalizeText), false);
  assert.equal(shouldRunCanonicalNameSupplement({ nameEn: "Acme Labs" }, { nameEn: "startup" }, "", normalizeText), false);
  assert.equal(shouldRunCanonicalNameSupplement({ nameEn: "startup" }, { nameEn: "Acme Labs" }, "", normalizeText), true);
  assert.equal(shouldRunCanonicalNameSupplement({ nameEn: "Acme" }, { nameEn: "Acme Labs" }, "", normalizeText), false);
  assert.equal(shouldRunCanonicalNameSupplement({ nameEn: "Old Robotics" }, { nameEn: "Acme Labs" }, "", normalizeText), true);
  for (const value of ["", "robotaxis", "general", "sector", "scaled", "sail", "ai", "a new", "this new startup", "company", "snapshot", "video search startup", "san francisco video search startup", "ai search engine startup", "search engine startup"]) {
    assert.equal(isWeakCanonicalSearchName(value, normalizeText), true, value);
  }
  assert.equal(isWeakCanonicalSearchName("Acme Robotics", normalizeText), false);
});

test("canonical supplement merges valid AI patches and ignores failed patches", () => {
  const first = {
    aiNormalizationError: "old failure",
    relevantSourceUrls: ["https://old.test"],
    founders: ["Alice"]
  };
  const second = {
    nameEn: "Acme",
    relevantSourceUrls: ["https://new.test", "https://new.test", ""],
    strongSourceUrls: ["https://strong.test"],
    companyAliases: ["Acme Labs"],
    verificationIssues: ["issue"],
    founders: ["Alice", "Bob"],
    fundingEvents: [{ round: "Seed" }, { round: "Seed" }, null],
    founderProfiles: [{ name: "Alice" }]
  };
  assert.equal(mergeAiPatches(first, { aiNormalizationError: "new failure" }), first);
  assert.equal(mergeAiPatches(first, null), first);
  assert.equal(mergeAiPatches(null, second), second);
  const merged = mergeAiPatches({ relevantSourceUrls: ["https://old.test"], founders: ["Alice"], fundingEvents: [{ round: "Seed" }] }, second);
  assert.deepEqual(merged.relevantSourceUrls, ["https://old.test", "https://new.test"]);
  assert.deepEqual(merged.founders, ["Alice", "Bob"]);
  assert.deepEqual(merged.fundingEvents, [{ round: "Seed" }]);
});

test("canonical supplement reruns search after a material canonical name correction", async () => {
  const logs = [];
  const service = createCanonicalSearchSupplementService({
    buildUsCompanyEnrichmentQueries: (candidate) => [{ query: `${candidate.nameEn} funding` }, { query: "shared" }],
    classifySearchPages: (pages) => pages.map((page) => ({ url: page.url, blocked: false })),
    filterPagesForAiNormalization: (pages) => pages.filter((page) => !page.skip),
    filterAiPatchBlockedSources: (patch) => patch,
    applyAiCandidatePatch: (candidate, patch) => ({ ...candidate, ...patch }),
    mergeCandidateSourcePage: (_candidate, pages) => pages,
    normalizeCandidateWithAi: async (_normalizer, candidate, pages) => ({ nameEn: candidate.nameEn, relevantSourceUrls: pages.map((page) => page.url), founders: ["Bob"] }),
    log: (message) => logs.push(message),
    normalizeText
  });
  const result = await service.runCanonicalNameSupplement({
    candidate: { id: "c1", nameEn: "startup" },
    normalizedCandidate: { nameEn: "Acme Robotics" },
    originalName: "startup",
    queries: [{ query: "shared" }, { query: "old" }],
    searchResult: { pages: [{ url: "https://old.test", title: "old" }], urls: ["https://old.test"], text: "old", providers: ["bing"] },
    pages: [{ url: "https://old.test" }],
    aiPatch: { founders: ["Alice"], relevantSourceUrls: ["https://old.test"] },
    searchPort: { search: async (_name, _queries, options) => ({
      pages: [{ url: "https://new.test" }], urls: ["https://new.test"], text: "new", providers: ["bing", "direct"], options
    }) }
  });
  assert.deepEqual(result.queries.map(({ query }) => query), ["shared", "old", "Acme Robotics funding"]);
  assert.deepEqual(result.searchResult.urls, ["https://old.test", "https://new.test"]);
  assert.equal(result.searchResult.text, "old\nnew");
  assert.deepEqual(result.searchResult.providers, ["bing", "direct"]);
  assert.deepEqual(result.aiPatch.founders, ["Alice", "Bob"]);
  assert.equal(result.normalizedCandidate.nameEn, "Acme Robotics");
  assert.equal(logs.length, 4);
});

test("canonical supplement skips unchanged names and supports missing crawler", async () => {
  const dependencies = {
    buildUsCompanyEnrichmentQueries: () => [],
    classifySearchPages: () => [],
    filterPagesForAiNormalization: () => [],
    filterAiPatchBlockedSources: (patch) => patch,
    applyAiCandidatePatch: (candidate, patch) => ({ ...candidate, ...patch }),
    mergeCandidateSourcePage: (_candidate, pages) => pages,
    normalizeCandidateWithAi: async () => null,
    normalizeText
  };
  const service = createCanonicalSearchSupplementService(dependencies);
  const skipped = await service.runCanonicalNameSupplement({ candidate: { nameEn: "Acme" }, normalizedCandidate: { nameEn: "Acme" }, queries: [1] });
  assert.deepEqual(skipped.queries, [1]);
  const supplemented = await service.runCanonicalNameSupplement({ candidate: { nameEn: "startup" }, normalizedCandidate: { nameEn: "Acme" } });
  assert.deepEqual(supplemented.searchResult, { pages: [], urls: [], text: "", providers: [] });
  assert.throws(() => createCanonicalSearchSupplementService({}), /normalizeText dependency/);
});

test("source relevance service accepts mock classifier and candidate utilities", () => {
  const calls = { classify: 0, extract: 0, hostname: 0 };
  const service = createSourceRelevanceService({
    classifyUsCompanySource: (page) => {
      calls.classify += 1;
      return page.blocked ? { blocked: true } : { blocked: false };
    },
    hostname: (url) => {
      calls.hostname += 1;
      return new URL(url).hostname;
    },
    extractCompanyNameFromFundingTitle: (title) => {
      calls.extract += 1;
      return title.includes("Series A") ? "Acme Robotics" : "";
    },
    normalizeText
  });

  assert.equal(service.isCandidateRelevantPage(
    { nameEn: "Acme Robotics" },
    { url: "https://news.example/acme", title: "Acme Robotics raises Series A" },
    { relevantSourceUrls: ["https://news.example/acme?utm=1"] }
  ), true);
  assert.equal(service.isCandidateRelevantPage(
    { nameEn: "Acme Robotics" },
    { blocked: true, url: "https://spam.example/acme", title: "Acme Robotics" }
  ), false);
  assert.ok(service.candidateNameAliases({
    sourceTitle: "Acme Robotics raises Series A"
  }).includes("acme robotics"));
  assert.equal(service.candidateNameAliases({
    nameEn: "Twelve Labs",
    sourceTitle: "Video search startup raises $100 million from Amazon and VCs"
  }).includes("video search startup"), false);
  assert.deepEqual(calls, { classify: 2, extract: 3, hostname: 1 });
});

test("source relevance ignores stale title-extracted alias after canonical name correction", () => {
  const service = createSourceRelevanceService({
    classifyUsCompanySource: (page) => page.blocked ? { blocked: true } : { blocked: false },
    hostname: (url) => new URL(url).hostname,
    extractCompanyNameFromFundingTitle: () => "Smart",
    normalizeText
  });

  const candidate = {
    nameEn: "Even Realities",
    companyName: "Even Realities",
    sourceTitle: "Smart glasses maker Even Realities hits $1B valuation with $150M funding"
  };

  assert.equal(service.isCandidateRelevantPage(
    candidate,
    {
      url: "https://www.smart.co/who-we-are/our-leadership-team",
      title: "Smart leadership team",
      rawText: "Smart is led by a CEO and leadership team."
    }
  ), false);
  assert.equal(service.isCandidateRelevantPage(
    candidate,
    {
      url: "https://techcrunch.com/even-realities",
      title: "Smart glasses maker Even Realities hits $1B valuation with $150M funding",
      rawText: "Even Realities makes smart glasses and raised new funding."
    }
  ), true);
  assert.deepEqual(service.candidateNameAliases(candidate), [
    "even realities",
    "evenrealities"
  ]);
});

test("funding event builder accepts mock ranking and normalization dependencies", () => {
  const service = createFundingEventBuilder({
    sourceStrengthRank: (value) => ({ strong: 3, medium: 2, weak: 1 }[value] || 0),
    normalizeText
  });
  const events = service.buildFundingEvents(
    { nameEn: "Acme Robotics", updatedAt: "2026-07-03T00:00:00.000Z" },
    [
      { field: "fundingAmount", value: "$10M", sourceStrength: "weak", sourceUrl: "https://weak.example", extractedAt: "2026-07-01" },
      { field: "fundingRound", value: "Seed", sourceStrength: "strong", sourceUrl: "https://strong.example", extractedAt: "2026-07-02" },
      { field: "investors", value: ["Example Ventures"], sourceStrength: "medium", sourceUrl: "https://medium.example", extractedAt: "2026-07-03" }
    ]
  );

  assert.equal(events.length, 1);
  assert.equal(events[0].amount, "$10M");
  assert.equal(events[0].round, "Seed");
  assert.equal(events[0].investors, "Example Ventures");
  assert.equal(events[0].sourceUrl, "https://strong.example");
  assert.equal(events[0].confidence, "high");
});

test("funding event builder ignores AI funding events without source URLs", () => {
  const service = createFundingEventBuilder({
    sourceStrengthRank: (value) => ({ strong: 3, medium: 2, weak: 1 }[value] || 0),
    normalizeText
  });
  const events = service.buildFundingEvents(
    {
      nameEn: "Anthropic",
      sourceUrl: "us-company-radar://manual/anthropic",
      fundingRound: "Series H",
      fundingAmount: "$65B"
    },
    [],
    {
      fundingEvents: [
        { round: "Series H", amount: "$65B", sourceUrl: "" }
      ]
    }
  );

  assert.equal(events.length, 1);
  assert.equal(events[0].sourceUrl, "");
});

test("funding event builder does not use manual add time as funding date", () => {
  const service = createFundingEventBuilder({
    sourceStrengthRank: (value) => ({ strong: 3, medium: 2, weak: 1 }[value] || 0),
    normalizeText
  });
  const events = service.buildFundingEvents({
    nameEn: "Skild AI",
    sourceUrl: "us-company-radar://manual/skildai",
    sourceTitle: "Manual US radar company: Skild AI",
    sourcePublishedAt: "2026-07-04T04:14:31.145Z",
    fundingRound: "Series C",
    fundingAmount: "$1.4B",
    investors: "SoftBank"
  }, [
    {
      field: "fundingAmount",
      value: "$1.4B",
      sourceUrl: "https://example.com/skild-series-c",
      sourceTitle: "Skild AI raises Series C",
      sourceStrength: "strong",
      extractedAt: "2026-07-04T04:16:00.000Z"
    }
  ]);

  assert.equal(events.length, 1);
  assert.equal(events[0].date, "");
  assert.equal(events[0].sourceUrl, "https://example.com/skild-series-c");
  assert.equal(events[0].sourceTitle, "Skild AI raises Series C");
});

test("funding event builder excludes cumulative funding totals from events", () => {
  const service = createFundingEventBuilder({
    sourceStrengthRank: (value) => ({ strong: 3, medium: 2, weak: 1 }[value] || 0),
    normalizeText
  });
  const events = service.buildFundingEvents({
    nameEn: "MagicSchool AI",
    sourceUrl: "https://example.com/magic",
    sourcePublishedAt: "2026-06-24T00:00:00.000Z",
    fundingAmount: "$65M",
    fundingAmountScope: "cumulative"
  }, [{
    field: "fundingAmount",
    value: "$65M",
    sourceUrl: "https://example.com/magic",
    sourceStrength: "strong"
  }], {
    fundingEvents: [{
      amount: "$65M",
      amountScope: "cumulative",
      sourceUrl: "https://example.com/magic"
    }]
  }, {
    pages: [{
      url: "https://example.com/magic",
      rawText: "MagicSchool has raised $65M across seed, Series A and Series B."
    }]
  });

  assert.deepEqual(events, []);
});

test("enrichment evidence stores cumulative funding as a separate metric", () => {
  const service = createEnrichmentEvidenceService({
    classifyUsCompanySource: () => ({ blocked: false, sourceType: "external_article", sourceStrength: "medium" }),
    hasCompanyDefinition: () => false,
    inferWebsite: () => "",
    isNewsHeadlineLike: () => false,
    normalizeText,
    normalizeUrlForCompare: (value) => value,
    sourceStrengthRank: () => 1
  });
  const evidence = service.buildEvidence({}, [{
    url: "https://example.com/magic-total",
    title: "MagicSchool funding",
    rawText: "MagicSchool has raised $65M across seed, Series A and Series B."
  }], "2026-08-13T00:00:00.000Z", {
    cumulativeFundingAmount: "$65M",
    relevantSourceUrls: ["https://example.com/magic-total"]
  });

  assert.equal(evidence.find((item) => item.field === "cumulativeFundingAmount")?.value, "$65M");
  assert.equal(evidence.some((item) => item.field === "fundingAmount"), false);
});

test("funding event builder clears generic round labels from merged history", () => {
  const service = createFundingEventBuilder({
    sourceStrengthRank: (value) => ({ strong: 3, medium: 2, weak: 1 }[value] || 0),
    normalizeText
  });
  const events = service.mergeFundingEvents(
    [
      {
        date: "2026-04-06",
        round: "Funding Round",
        amount: "$400M",
        investors: "Radical Ventures",
        sourceUrl: "https://example.com/generalist-funding"
      }
    ],
    []
  );

  assert.equal(events.length, 1);
  assert.equal(events[0].round, "");
});

test("funding event builder dedupes same-source funding events without round labels", () => {
  const service = createFundingEventBuilder({
    sourceStrengthRank: (value) => ({ strong: 3, medium: 2, weak: 1 }[value] || 0),
    normalizeText
  });
  const events = service.mergeFundingEvents(
    [
      {
        date: "2026-04-06",
        round: "",
        amount: "$400M",
        investors: "Radical Ventures",
        sourceUrl: "https://example.com/generalist-funding?utm=old"
      }
    ],
    [
      {
        date: "2025-03-19",
        round: "Funding Round",
        amount: "$400M",
        investors: "Radical Ventures",
        sourceUrl: "https://example.com/generalist-funding"
      }
    ]
  );

  assert.equal(events.length, 1);
  assert.equal(events[0].round, "");
  assert.equal(events[0].sourceUrl, "https://example.com/generalist-funding");
});

test("funding event builder rejects AI events unsupported by their source page", () => {
  const service = createFundingEventBuilder({
    sourceStrengthRank: (value) => ({ strong: 3, medium: 2, weak: 1 }[value] || 0),
    normalizeText
  });
  const events = service.buildFundingEvents(
    { nameEn: "Generalist AI" },
    [],
    {
      fundingEvents: [
        {
          date: "2025-03-19",
          amount: "$400M",
          investors: "Nvidia",
          sourceUrl: "https://techcrunch.com/generalist"
        }
      ]
    },
    {
      pages: [{
        url: "https://techcrunch.com/generalist",
        title: "Generalist AI launches from stealth",
        rawText: "Generalist AI has already obtained investment from Nvidia."
      }]
    }
  );

  assert.deepEqual(events, []);
});

test("funding event builder clears dates unsupported by their source page", () => {
  const service = createFundingEventBuilder({
    sourceStrengthRank: (value) => ({ strong: 3, medium: 2, weak: 1 }[value] || 0),
    normalizeText
  });
  const events = service.mergeFundingEvents(
    service.filterFundingEventsBySourceSupport([
      {
        date: "2025-03-19",
        amount: "$400M",
        investors: "Radical Ventures",
        sourceUrl: "https://example.com/generalist-funding"
      }
    ], [{
      url: "https://example.com/generalist-funding",
      title: "Generalist AI valuation hits $2 billion on $400M funding",
      rawText: "Generalist AI valuation hits $2 billion on $400M funding from Radical Ventures."
    }]),
    []
  );

  assert.equal(events.length, 1);
  assert.equal(events[0].date, "");
});
