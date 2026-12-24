"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createConfiguredCrawlerService,
  withMockedFetch
} = require("./helpers/crawler-configured-search-fixtures.js");

test("configured external search excludes saved URL variants before hydration", async () => {
  const auditEvents = [];
  const service = createConfiguredCrawlerService({
    searchLimits: {
      maxCandidatePages: 3,
      maxHydratedPages: 3,
      targetUsablePages: 3
    },
    getCrawlerConfig: () => ({
      provider: "custom",
      scope: "company",
      startupSiteEnabled: "0"
    }),
    configuredSearchProvider: {
      label: "MockConfigured",
      shouldUseConfiguredSearch: () => true,
      fetchConfiguredSearchPages: async () => [{
        url: "https://example.com/saved/?utm_source=engine#top",
        title: "Saved result",
        searchSnippet: "already saved",
        rawText: "Existing saved source body that must be excluded.",
        fullText: true
      }, {
        url: "https://example.com/new",
        title: "New result",
        searchSnippet: "new evidence",
        rawText: "New evidence for the company and its latest financing.",
        fullText: true
      }]
    },
    appendAuditEvent: async (event, payload) => auditEvents.push({ event, payload })
  });

  const result = await service.fetchConfiguredSearchInfo("Example", [{
    id: "funding",
    group: "financing",
    section: "融资历史",
    fields: ["融资历史"],
    query: "Example latest financing"
  }], {
    excludedUrls: ["https://EXAMPLE.com/saved"]
  });

  assert.deepEqual(result.urls, ["https://example.com/new"]);
  assert.equal(result.pages[0].queryId, "funding");
  assert.equal(result.pages[0].researchGroup, "financing");
  assert.deepEqual(result.pages[0].intendedFields, ["融资历史"]);
  assert.equal(result.pages[0].provider, "MockConfigured");
  assert.equal(result.pages[0].evidenceState, "fetched_source");

  const baseline = auditEvents.find(({ event }) => event === "crawler.external_search.baseline");
  assert.ok(baseline);
  assert.equal(baseline.payload.scope, "configured_search");
  assert.equal(baseline.payload.resultPages, 1);
  assert.deepEqual(baseline.payload.intendedFields, ["融资历史"]);
  assert.deepEqual(baseline.payload.hydratedIntendedFields, ["融资历史"]);
  assert.deepEqual(baseline.payload.uncoveredIntendedFields, []);
  assert.equal(baseline.payload.intendedFieldCoverageRate, 1);
  assert.equal(baseline.payload.budget.mode, "observe");
  assert.equal(baseline.payload.budget.usage.excludedUrls, 1);
  assert.equal(baseline.payload.budget.usage.hydrationAttempts, 0);
  assert.equal(baseline.payload.budget.usage.hydratedPages, 1);
});

test("external search observation never truncates results when limits are exceeded", async () => {
  const auditEvents = [];
  const pages = Array.from({ length: 3 }, (_, index) => ({
    url: `https://example.com/result-${index + 1}`,
    title: `Result ${index + 1}`,
    rawText: `Full source body for result number ${index + 1}.`,
    fullText: true
  }));
  const service = createConfiguredCrawlerService({
    searchLimits: {
      maxCandidatePages: 3,
      maxHydratedPages: 3,
      targetUsablePages: 3,
      observationBudget: {
        candidateUrls: 1,
        hydratedPages: 1
      }
    },
    getCrawlerConfig: () => ({
      provider: "custom",
      scope: "company",
      startupSiteEnabled: "0"
    }),
    configuredSearchProvider: {
      label: "MockConfigured",
      shouldUseConfiguredSearch: () => true,
      fetchConfiguredSearchPages: async () => pages
    },
    appendAuditEvent: async (event, payload) => auditEvents.push({ event, payload })
  });

  const result = await service.fetchConfiguredSearchInfo("Example", [{
    query: "Example evidence"
  }]);

  assert.equal(result.pages.length, 3);
  const baseline = auditEvents.find(({ event }) => event === "crawler.external_search.baseline");
  assert.equal(baseline.payload.budget.wouldBlock, true);
  assert.deepEqual(
    baseline.payload.budget.exceeded.map((item) => item.metric),
    ["candidateUrls", "hydratedPages"]
  );
});

test("company public info budget counts only logical queries actually sent to search", async () => {
  const auditEvents = [];
  await withMockedFetch(async (url) => {
    const value = String(url);
    if (value.startsWith("http://127.0.0.1:8090/search")) {
      return {
        ok: true,
        json: async () => ({
          results: [1, 2, 3].map((index) => ({
            url: `https://example.com/acme-${index}`,
            title: `Acme AI ${index}`,
            content: "Acme AI builds enterprise software."
          }))
        })
      };
    }
    if (value.startsWith("https://example.com/acme-")) {
      return {
        ok: true,
        text: async () => "<html><title>Acme AI</title><article>Acme AI builds enterprise software for business customers.</article></html>"
      };
    }
    throw new Error(`unexpected request: ${value}`);
  }, async () => {
    const service = createConfiguredCrawlerService({
      companySearchIntents: [
        { key: "profile", query: "{company} profile" },
        { key: "funding", query: "{company} funding" },
        { key: "team", query: "{company} founders" },
        { key: "product", query: "{company} products" }
      ],
      searchLimits: {
        maxSearchQueries: 3,
        maxCandidatePages: 3,
        maxHydratedPages: 3
      },
      getCrawlerConfig: () => ({
        provider: "chromium",
        chromiumSearchBaseUrl: "http://127.0.0.1:8090",
        startupSiteEnabled: "0"
      }),
      appendAuditEvent: async (event, payload) => auditEvents.push({ event, payload })
    });

    await service.fetchCompanyPublicInfo("Acme AI");
  });

  const baseline = auditEvents.find(({ event }) => event === "crawler.external_search.baseline");
  assert.equal(baseline.payload.scope, "company_public_info");
  assert.equal(baseline.payload.queryCount, 1);
  assert.equal(baseline.payload.budget.usage.queries, 1);
  assert.equal(baseline.payload.budget.wouldBlock, false);
});

test("company research preserves all field intents when different queries return the same URL", async () => {
  const auditEvents = [];
  await withMockedFetch(async (url) => {
    const value = String(url);
    if (value.startsWith("http://127.0.0.1:8090/search")) {
      return {
        ok: true,
        json: async () => ({
          results: [{
            url: "https://example.com/acme-profile",
            title: "Acme AI profile",
            content: "Acme AI leadership and financing profile."
          }]
        })
      };
    }
    if (value === "https://example.com/acme-profile") {
      return {
        ok: true,
        text: async () => "<html><title>Acme AI profile</title><article>Acme AI CEO and founders. Acme AI completed its Series B financing.</article></html>"
      };
    }
    throw new Error(`unexpected request: ${value}`);
  }, async () => {
    const service = createConfiguredCrawlerService({
      searchLimits: {
        maxSearchQueries: 3,
        maxCandidatePages: 3,
        maxHydratedPages: 3,
        targetUsablePages: 1
      },
      getCrawlerConfig: () => ({
        provider: "chromium",
        chromiumSearchBaseUrl: "http://127.0.0.1:8090",
        startupSiteEnabled: "0"
      }),
      appendAuditEvent: async (event, payload) => auditEvents.push({ event, payload })
    });

    const result = await service.fetchCompanyInfoByQueries("Acme AI", [{
      queryId: "leadership",
      section: "leadership",
      query: "Acme AI CEO founders",
      intendedFields: ["CEO", "创始团队"]
    }, {
      queryId: "financing",
      section: "financing",
      query: "Acme AI financing",
      intendedFields: ["本轮融资", "融资历史"]
    }]);

    assert.deepEqual(result.pages[0].intendedFields, [
      "CEO", "创始团队", "本轮融资", "融资历史"
    ]);
  });

  const baseline = auditEvents.find(({ event }) => event === "crawler.external_search.baseline");
  assert.deepEqual(baseline.payload.uncoveredIntendedFields, []);
  assert.equal(baseline.payload.intendedFieldCoverageRate, 1);
});
