const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyEnrichmentService } = require("../us-company/enrichment-service.js");


test("US radar enrichment sends round supplement queries to crawler", async () => {
  let captured = null;
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async (subject, queries, context) => {
        captured = { subject, queries, context };
        return { providers: ["BingDirect"], pages: [] };
      }
    },
    aiNormalizer: async () => ({})
  });

  await service.enrichCandidate({
    id: "candidate_orderful",
    nameEn: "Orderful",
    companyName: "Orderful",
    fundingRound: "Series C",
    fundingAmount: "$35M"
  });

  assert.equal(captured.subject, "Orderful");
  assert.equal(captured.context.queryLimit, captured.queries.length);
  assert.equal(captured.context.maxCandidatePages, 12);
  assert.equal(captured.context.maxHydratedPages, 12);
  assert.equal(captured.context.targetUsablePages, 8);
  assert.equal(captured.context.searchResultLimit, 6);
  assert.ok(captured.queries.some((item) => item.key === "round_supplement_C轮补搜"));
});

test("US enrichment blocks game portal noise returned by search", async () => {
  const pages = [
    {
      url: "https://siliconangle.com/2026/06/24/agentic-infrastructure-startup-seltz-raises-12-5m-help-ai-agents-search-web-answers/",
      title: "Agentic infrastructure startup Seltz raises $12.5M",
      rawText: "Seltz raises $12.5M seed funding.",
      query: "\"Seltz\" $12.5M seed"
    },
    {
      url: "https://www.4399.com/",
      title: "小游戏,4399小游戏",
      rawText: "4399小游戏大全。",
      query: "\"Seltz\" $12.5M seed"
    }
  ];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({ urls: pages.map((item) => item.url), providers: ["BingDirect"], pages })
    },
    aiNormalizer: async () => ({
      nameEn: "Seltz",
      fundingAmount: "$12.5M",
      fundingRound: "seed",
      relevantSourceUrls: [pages[0].url],
      strongSourceUrls: [pages[0].url],
      confidence: 0.82
    }),
    now: () => "2026-06-30T00:00:00.000Z"
  });
  const candidate = await service.enrichCandidate({
    id: "candidate_seltz",
    nameEn: "Seltz",
    status: "discovered",
    confidence: 0.6
  });
  const noise = candidate.sourceClassifications.find((item) => new URL(item.url).hostname === "www.4399.com");
  assert.equal(noise.sourceType, "search_noise");
  assert.equal(noise.blocked, true);
  assert.equal(noise.relevant, false);
  assert.equal(noise.query, "\"Seltz\" $12.5M seed");
  assert.deepEqual(candidate.sourceUrls, [pages[0].url]);
});
