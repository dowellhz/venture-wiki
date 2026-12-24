"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createEnrichmentSearchAnalysisService
} = require("../us-company/enrichment/enrichment-search-analysis-service.js");

test("US enrichment runs a bounded Agent correction search with prior failure context", async () => {
  const searchCalls = [];
  let plannerAnalysis;
  let plannerCalls = 0;
  const checkpoints = [];
  const initialPage = {
    url: "https://investing.com/acme",
    title: "Acme funding",
    fetchStatus: "failed",
    fetchError: "HTTP 403"
  };
  const correctedPages = [
    {
      url: "https://acme.example/news/series-a",
      title: "Acme Series A",
      rawText: "Acme raised a $20M Series A led by Example Ventures."
    },
    {
      url: "https://news.example/acme-series-a",
      title: "Acme raises $20M",
      rawText: "Example Ventures led Acme's $20M Series A."
    }
  ];
  const service = createEnrichmentSearchAnalysisService({
    buildUsCompanyEnrichmentQueries: () => [{
      key: "funding",
      section: "funding",
      query: "\"Acme\" funding"
    }],
    classifySearchPages: (pages) => pages.map((page) => ({
      url: page.url,
      title: page.title,
      blocked: !page.rawText,
      hasRawText: Boolean(page.rawText)
    })),
    filterPagesForAiNormalization: (pages) => pages.filter((page) => page.rawText),
    filterAiPatchBlockedSources: (patch) => patch,
    applyAiCandidatePatch: (candidate, patch) => ({ ...candidate, ...(patch || {}) }),
    mergeCandidateSourcePage: (_candidate, pages) => pages,
    mergeSourcePages: (...groups) => {
      const byUrl = new Map();
      for (const page of groups.flat()) byUrl.set(page.url, page);
      return Array.from(byUrl.values());
    },
    sourceCorrectionPlanner: async (_candidate, analysis) => {
      plannerAnalysis = analysis;
      plannerCalls += 1;
      if (plannerCalls > 1) {
        return {
          diagnosis: "evidence_gap",
          terminalAction: "ready_for_gate",
          nextQueries: []
        };
      }
      return {
        diagnosis: "fetch_blocked",
        terminalAction: "retry",
        nextQueries: [{
          query: "\"Acme\" \"$20M\" \"Example Ventures\" funding",
          purpose: "alternative_source"
        }]
      };
    },
    log: () => {},
    normalizeText: (value) => String(value || "").trim()
  });
  const result = await service.runEnrichmentSearchAnalysis({
    candidate: {
      id: "candidate_1",
      nameEn: "Acme",
      enrichmentAttempts: 2
    },
    name: "Acme",
    searchPort: {
      search: async (_name, queries) => {
        searchCalls.push(queries);
        return searchCalls.length === 1
          ? { pages: [initialPage], providers: ["BingDirect"] }
          : { pages: correctedPages, providers: ["BingDirect"] };
      }
    },
    aiNormalizer: async (_candidate, pages) => ({
      nameEn: "Acme",
      relevantSourceUrls: pages.map((page) => page.url),
      confidence: pages.length >= 2 ? 0.9 : 0.2
    }),
    now: () => "2026-07-31T00:00:00.000Z",
    context: {
      onEnrichmentAnalysisCheckpoint: async (checkpoint) => checkpoints.push(checkpoint.stage)
    }
  });

  assert.equal(searchCalls.length, 2);
  assert.equal(searchCalls[1][0].key, "agentic_correction_1");
  assert.equal(plannerCalls, 2);
  assert.equal(plannerAnalysis.pages[0].fetchError, "HTTP 403");
  assert.equal(result.pages.length, 3);
  assert.equal(result.sourceCorrectionPlan.terminalAction, "ready_for_gate");
  assert.deepEqual(result.sourceCorrectionPlans.map((item) => item.terminalAction), ["retry", "ready_for_gate"]);
  assert.deepEqual(checkpoints, [
    "primary_analysis",
    "correction_planned",
    "correction_sources_acquired",
    "correction_analysis",
    "correction_finalized"
  ]);
  assert.deepEqual(result.searchResult.providers, ["BingDirect"]);
});

test("evidence refresh fetches only the new URL and reviews it with retained materials", async () => {
  const fetchedUrls = [];
  const checkpoints = [];
  const newUrl = "https://techcrunch.com/acme-funding";
  const oldUrl = "https://acme.example/press";
  const now = "2026-08-03T00:00:00.000Z";
  const service = createEnrichmentSearchAnalysisService({
    buildUsCompanyEnrichmentQueries: () => assert.fail("refresh must not build general searches"),
    classifySearchPages: pages => pages.map(page => ({ url: page.url, blocked: false })),
    filterPagesForAiNormalization: pages => pages,
    filterAiPatchBlockedSources: patch => patch,
    applyAiCandidatePatch: (candidate, patch) => ({ ...candidate, ...patch }),
    mergeSourcePages: (...groups) => groups.flat(),
    sourceCorrectionPlanner: async () => assert.fail("refresh must use one model pass"),
    normalizeText: value => String(value || "").trim()
  });
  const analysis = await service.runEnrichmentSearchAnalysis({
    name: "Acme",
    candidate: { id: "held", evidenceRefresh: { sourceUrl: newUrl, startedAt: now },
      enrichmentStartedAt: now, sourceMaterials: [{ sourceUrl: oldUrl, text: "Retained company source" }] },
    searchPort: {
      search: async () => assert.fail("refresh must not search"),
      async fetchPublicPage(url) {
        fetchedUrls.push(url);
        return { text: "Acme announced its Series A funding with newly disclosed investors and company information. ".repeat(2) };
      }
    },
    aiNormalizer: async (_, pages) => ({ relevantSourceUrls: pages.map(page => page.url) }),
    context: { onEnrichmentAnalysisCheckpoint: async checkpoint => checkpoints.push(checkpoint.stage) }
  });
  assert.deepEqual(fetchedUrls, [newUrl]);
  assert.deepEqual(analysis.aiPatch.relevantSourceUrls, [newUrl, oldUrl]);
  assert.deepEqual(checkpoints, ["primary_analysis"]);
});
