const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createUsCompanyDiscoveryService,
  selectStructuredDiscoveryItems,
  shouldUseStructuredResults
} = require("../us-company/discovery-service.js");


test("structured discovery falls back only when every claimed extraction fails", () => {
  assert.equal(shouldUseStructuredResults({ enabled: true, claimed: 3, failed: 3 }, {}), false);
  assert.equal(shouldUseStructuredResults({ enabled: true, claimed: 3, failed: 2 }, {}), true);
  assert.equal(shouldUseStructuredResults({ enabled: true, claimed: 0, failed: 0 }, {}), true);
  assert.equal(shouldUseStructuredResults({ enabled: true, claimed: 3, failed: 0 }, {
    discoveryStructuredEventEnabled: "0"
  }), false);
});

test("discovery service builds US company candidates from funding items", async () => {
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    text: async () => `
      <rss><channel><item>
        <title>Acme AI raises $12M seed round led by Example Ventures</title>
        <link>https://example.com/acme-ai-seed</link>
        <pubDate>Mon, 29 Jun 2026 10:00:00 GMT</pubDate>
        <description>Acme AI funding item.</description>
      </item></channel></rss>
    `
  });
  const service = createUsCompanyDiscoveryService({
    fetchImpl,
    now: () => "2026-06-30T00:00:00.000Z",
    id: () => "candidate_1"
  });
  const result = await service.discover({
    sources: [{ id: "source", label: "Source", type: "rss", url: "https://example.com/feed", sourceStrength: "strong" }],
    lookbackDays: 7,
    maxCandidates: 10
  });
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].nameEn, "Acme AI");
  assert.equal(result.candidates[0].fundingAmount, "$12M");
  assert.equal(result.candidates[0].fundingRound, "seed");
  assert.equal(result.candidates[0].investors, "Example Ventures");
  assert.equal(result.candidates[0].sourceTier, "tier1");
  assert.equal(result.candidates[0].discoveryEvidenceStatus, "strong");
  assert.deepEqual(result.candidates[0].discoveryFacts, {
    nameEn: "Acme AI",
    fundingAmount: "$12M",
    fundingRound: "seed",
    investors: "Example Ventures",
    sourceUrl: "https://example.com/acme-ai-seed",
    sourceTitle: "Acme AI raises $12M seed round led by Example Ventures",
    sourcePublishedAt: "2026-06-29T10:00:00.000Z"
  });
  assert.equal(result.sourceResults[0].url, "https://example.com/feed");
  assert.equal(result.sourceResults[0].type, "rss");
  assert.equal(result.sourceResults[0].sourceStrength, "strong");
  assert.equal(result.sourceResults[0].sourceTier, "tier1");
  assert.equal(result.sourceResults[0].fundingItems, 1);
  assert.equal(result.sourceResults[0].rejected, 0);
});

test("discovery service shadow-records recent non-funding items without promoting them", async () => {
  const recorded = [];
  const service = createUsCompanyDiscoveryService({
    fetchImpl: async () => ({
      ok: true,
      text: async () => `
        <rss><channel>
          <item>
            <title>Acme AI raises $12M seed round</title>
            <link>https://example.com/acme</link>
            <pubDate>Sat, 18 Jul 2026 10:00:00 GMT</pubDate>
          </item>
          <item>
            <title>Weekly startup market overview</title>
            <link>https://example.com/overview</link>
            <pubDate>Sat, 18 Jul 2026 09:00:00 GMT</pubDate>
          </item>
        </channel></rss>
      `
    }),
    eventRecorder: {
      recordItems: async (items) => {
        recorded.push(...items);
        return { enabled: true, observed: items.length, stored: items.length, failed: 0 };
      }
    },
    now: () => "2026-07-19T00:00:00.000Z",
    id: () => "candidate_1"
  });

  const result = await service.discover({
    sources: [{ id: "source", type: "rss", url: "https://example.com/feed", sourceStrength: "strong" }],
    lookbackDays: 7,
    discoverySearchEnabled: "0"
  });

  assert.equal(recorded.length, 2);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.sourceResults[0].shadow.stored, 2);
});

test("structured discovery bounds semantic exploration without relying only on the funding heuristic", () => {
  const funding = { title: "Acme raises $12M" };
  const nonFunding = Array.from({ length: 10 }, (_, index) => ({ title: `Industry item ${index}` }));

  assert.deepEqual(
    selectStructuredDiscoveryItems([funding, ...nonFunding], [funding], {}),
    [funding, nonFunding[0], nonFunding[1]]
  );
  assert.equal(selectStructuredDiscoveryItems([funding, ...nonFunding], [funding], {
    discoveryStructuredExplorationLimit: 0
  }).length, 1);
  assert.equal(selectStructuredDiscoveryItems([funding, ...nonFunding], [funding], {
    discoveryStructuredEventEnabled: "0"
  }).length, 11);
});

test("structured discovery does not persist heuristic entity shadow candidates", async () => {
  const entityCandidates = [];
  const service = createUsCompanyDiscoveryService({
    fetchImpl: async () => ({
      ok: true,
      text: async () => `
        <rss><channel><item>
          <title>Fresh off its payout, Acme raises $12M seed round</title>
          <link>https://example.com/acme</link>
          <pubDate>Sat, 18 Jul 2026 10:00:00 GMT</pubDate>
        </item></channel></rss>
      `
    }),
    eventRecorder: {
      recordItems: async (items) => ({ enabled: true, observed: items.length, stored: items.length }),
      recordCandidates: async (items) => {
        entityCandidates.push(...items);
        return { enabled: true, observed: items.length, stored: items.length };
      }
    },
    now: () => "2026-07-19T00:00:00.000Z"
  });

  const structured = await service.discover({
    sources: [{ id: "source", type: "rss", url: "https://example.com/feed", sourceStrength: "strong" }],
    discoverySearchEnabled: "0"
  });
  assert.equal(entityCandidates.length, 0);
  assert.equal(structured.sourceResults[0].entityShadow.skipped, "structured-event-authority");

  await service.discover({
    sources: [{ id: "source", type: "rss", url: "https://example.com/feed", sourceStrength: "strong" }],
    discoverySearchEnabled: "0",
    discoveryStructuredEventEnabled: "0"
  });
  assert.equal(entityCandidates.length, 1);
});

test("discovery service keeps weak non-US signals for enrichment instead of failing", async () => {
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    text: async () => `
      <rss><channel><item>
        <title>Acme AI raises $12M seed round led by London Ventures</title>
        <link>https://example.com/acme-ai-seed</link>
        <pubDate>Mon, 29 Jun 2026 10:00:00 GMT</pubDate>
        <description>Investors include London Ventures and Example Angels.</description>
      </item></channel></rss>
    `
  });
  const service = createUsCompanyDiscoveryService({
    fetchImpl,
    now: () => "2026-06-30T00:00:00.000Z",
    id: () => "candidate_weak_non_us"
  });
  const result = await service.discover({
    sources: [{ id: "source", label: "Source", type: "rss", url: "https://example.com/feed", sourceStrength: "medium" }],
    lookbackDays: 7,
    maxCandidates: 10,
    discoverySearchEnabled: "0"
  });

  assert.equal(result.candidates[0].status, "discovered");
  assert.equal(result.candidates[0].failureCategory, "");
  assert.equal(result.candidates[0].nonUsSignalStrength, "weak");
});

test("discovery service keeps obvious overseas candidates for enrichment", async () => {
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    text: async () => `
      <rss><channel><item>
        <title>Software testing startup Arato gets $10M to stop businesses deploying AI systems blind</title>
        <link>https://example.com/arato-seed</link>
        <pubDate>Mon, 29 Jun 2026 10:00:00 GMT</pubDate>
        <description>Israeli startup Arato Software Ltd. is developing AI testing tools.</description>
      </item></channel></rss>
    `
  });
  const service = createUsCompanyDiscoveryService({
    fetchImpl,
    now: () => "2026-06-30T00:00:00.000Z",
    id: () => "candidate_1"
  });
  const result = await service.discover({
    sources: [{ id: "source", label: "Source", type: "rss", url: "https://example.com/feed", sourceStrength: "medium" }],
    lookbackDays: 7,
    maxCandidates: 10
  });
  assert.equal(result.candidates[0].nameEn, "Arato");
  assert.notEqual(result.candidates[0].status, "failed");
  assert.equal(result.candidates[0].failureCategory, "");
  assert.equal(result.candidates[0].nonUsSignalStrength, "strong");
});

test("US radar discovery keeps Europe funding headlines as overseas candidates", async () => {
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    text: async () => `
      <rss><channel><item>
        <title>Largest robotics Series A ever raised in Europe: How THEKER pulled CRV, Samsung, and LVMH to Barcelona with $85M</title>
        <link>https://techfundingnews.com/theker-85m-series-a-robotics-europe-crv-samsung-lvmh/</link>
        <pubDate>Thu, 25 Jun 2026 13:00:43 GMT</pubDate>
        <description>THEKER is based in Barcelona and raised a robotics Series A in Europe.</description>
      </item></channel></rss>
    `
  });
  const service = createUsCompanyDiscoveryService({
    fetchImpl,
    now: () => "2026-06-30T00:00:00.000Z",
    id: () => "candidate_theker"
  });
  const result = await service.discover({
    sources: [{ id: "source", label: "Source", type: "rss", url: "https://example.com/feed", sourceStrength: "medium" }],
    lookbackDays: 7,
    maxCandidates: 10
  });

  assert.equal(result.candidates[0].nameEn, "THEKER");
  assert.notEqual(result.candidates[0].status, "failed");
  assert.equal(result.candidates[0].failureCategory, "");
  assert.equal(result.candidates[0].nonUsSignalStrength, "strong");
});

test("discovery service prefers funding headline for candidate name", async () => {
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    text: async () => `
      <rss><channel><item>
        <title>Warp lands $60M to automate payroll, compliance and HR with AI</title>
        <link>https://siliconangle.com/warp-funding</link>
        <pubDate>Thu, 25 Jun 2026 13:00:43 GMT</pubDate>
        <description>Warp today announced new funding for its HR automation platform.</description>
      </item></channel></rss>
    `
  });
  const service = createUsCompanyDiscoveryService({
    fetchImpl,
    now: () => "2026-06-30T00:00:00.000Z",
    id: () => "candidate_1"
  });
  const result = await service.discover({
    sources: [{ id: "siliconangle-ai-rss", label: "SiliconANGLE AI RSS", type: "rss", url: "https://example.com/feed", sourceStrength: "medium" }],
    lookbackDays: 7,
    maxCandidates: 10,
    discoverySearchEnabled: "0"
  });
  assert.equal(result.candidates[0].nameEn, "Warp");
});

test("discovery service can use AI normalizer to correct discovery company name", async () => {
  const service = createUsCompanyDiscoveryService({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => "<rss><channel></channel></rss>"
    }),
    searchPort: {
      search: async () => ({
        pages: [{
          title: "https://example.com/wrong-funding-title",
          url: "https://example.com/wrong-funding-title",
          searchSummary: "Wrong AI raises $20M Series A led by Example Ventures",
          publishedAt: "2026-06-29T12:00:00.000Z"
        }]
      })
    },
    candidateNormalizer: async () => ({
      nameEn: "Nimble Robotics",
      isUsCompany: true,
      confidence: 0.91
    }),
    now: () => "2026-06-30T00:00:00.000Z",
    id: () => "candidate_search_ai"
  });

  const result = await service.discover({
    sources: [{ id: "source", label: "Source", type: "rss", url: "https://example.com/feed", sourceStrength: "strong" }],
    lookbackDays: 7,
    maxCandidates: 10
  });

  assert.equal(result.candidates[0].nameEn, "Nimble Robotics");
  assert.equal(result.candidates[0].discoveryAiNormalization.applied, true);
});

test("discovery search filters stale dated results", async () => {
  const service = createUsCompanyDiscoveryService({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => "<rss><channel></channel></rss>"
    }),
    searchPort: {
      search: async () => ({
        pages: [{
          title: "Old AI raises $18M Series A led by Example Ventures",
          url: "https://techcrunch.com/2026/01/06/old-ai-series-a/",
          searchSummary: "Old AI raises $18M Series A led by Example Ventures"
        }]
      })
    },
    now: () => "2026-06-30T00:00:00.000Z",
    id: () => "candidate_old_search"
  });

  const result = await service.discover({
    sources: [{ id: "source", label: "Source", type: "rss", url: "https://example.com/feed", sourceStrength: "strong" }],
    lookbackDays: 14,
    maxCandidates: 10
  });

  assert.equal(result.candidates.length, 0);
  assert.equal(result.sourceResults.at(-1).type, "search");
  assert.equal(result.sourceResults.at(-1).candidates, 0);
});

test("discovery search drops generic company names unless AI corrects them", async () => {
  const service = createUsCompanyDiscoveryService({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => "<rss><channel></channel></rss>"
    }),
    searchPort: {
      search: async () => ({
        pages: [
          {
            title: "Private AI raises $65M",
            url: "https://example.com/2026/06/29/private-ai-raises-65m/",
            searchSummary: "Private AI raises $65M led by Example Ventures",
            publishedAt: "2026-06-29T12:00:00.000Z"
          },
          {
            title: "Wrong AI raises $20M Series A",
            url: "https://example.com/2026/06/29/wrong-ai-series-a/",
            searchSummary: "Wrong AI raises $20M Series A led by Example Ventures",
            publishedAt: "2026-06-29T12:00:00.000Z"
          }
        ]
      })
    },
    candidateNormalizer: async (candidate) => {
      if (/Wrong AI/i.test(candidate.nameEn || "")) return { nameEn: "Nimble Robotics", isUsCompany: true, confidence: 0.91 };
      return null;
    },
    now: () => "2026-06-30T00:00:00.000Z",
    id: (prefix) => `${prefix}_generic`
  });

  const result = await service.discover({
    sources: [{ id: "source", label: "Source", type: "rss", url: "https://example.com/feed", sourceStrength: "strong" }],
    lookbackDays: 7,
    maxCandidates: 10
  });

  assert.deepEqual(result.candidates.map((item) => item.nameEn), ["Nimble Robotics"]);
});
