"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createCrawlerService } = require("../crawler/crawler-service.js");

function createService({ searchPages, events = [] } = {}) {
  return createCrawlerService({
    companySearchIntents: [],
    minParsedTextLength: 20,
    defaultSearchTimeoutMs: 1000,
    noEvidenceText: "无证据",
    cleanPublicPageText: (text) => String(text || "").trim(),
    webContentExtractor: null,
    webPageCacheService: {
      search: searchPages
    },
    appendAuditEvent: async (type, detail) => events.push({ type, detail }),
    getCrawlerConfig: () => ({
      enabled: "1",
      chromiumSearchEnabled: "1",
      chromiumSearchBaseUrl: "http://127.0.0.1:8090"
    }),
    throwIfAborted: () => {},
    isAbortError: () => false,
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
  });
}

test("company research reuses global web corpus and skips external search when coverage is enough", async () => {
  const originalFetch = global.fetch;
  let externalCalls = 0;
  global.fetch = async () => {
    externalCalls += 1;
    throw new Error("external search should not run");
  };
  const events = [];
  try {
    const service = createService({
      events,
      searchPages: async () => [{
        url: "https://example.com/acme",
        title: "Acme company",
        text: "Acme 公司提供企业级人工智能产品，并披露了创始团队与融资历史。",
        rawMarkdown: "Acme 公司提供企业级人工智能产品，并披露了创始团队与融资历史。",
        fetchedAt: "2026-07-30T00:00:00.000Z",
        quality: { verdict: "good", score: 100, signals: [] }
      }]
    });
    const result = await service.fetchCompanyInfoByQueries("Acme", [
      {
        key: "overview",
        intendedFields: ["公司简介", "核心业务"],
        query: "Acme company overview"
      }
    ], { targetUsablePages: 1 });
    assert.equal(result.pages.length, 1);
    assert.equal(result.pages[0].fullText, true);
    assert.equal(result.pages[0].queryKey, "overview");
    assert.deepEqual(result.pages[0].queryKeys, ["overview"]);
    assert.equal(externalCalls, 0);
    assert.equal(
      events.some((event) => (
        event.type === "crawler.web_page_corpus.reused"
        && event.detail.externalSearchSkipped === true
      )),
      true
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test("company research continues externally when corpus misses a requested field group", async () => {
  const originalFetch = global.fetch;
  let externalCalls = 0;
  global.fetch = async (url) => {
    externalCalls += 1;
    assert.match(String(url), /^http:\/\/127\.0\.0\.1:8090\/search/);
    return {
      ok: true,
      json: async () => ({ results: [] })
    };
  };
  const events = [];
  try {
    const service = createService({
      events,
      searchPages: async (query) => query.includes("overview") ? [{
        url: "https://example.com/acme",
        title: "Acme company",
        text: "Acme builds enterprise artificial intelligence software.",
        rawMarkdown: "Acme builds enterprise artificial intelligence software.",
        fetchedAt: "2026-07-30T00:00:00.000Z",
        quality: { verdict: "good", score: 100, signals: [] }
      }] : []
    });
    const result = await service.fetchCompanyInfoByQueries("Acme", [{
      key: "overview",
      intendedFields: ["公司简介"],
      query: "Acme overview"
    }, {
      key: "leadership",
      intendedFields: ["CEO", "创始团队"],
      query: "Acme leadership"
    }], {
      targetUsablePages: 1,
      queryLimit: 2
    });

    assert.equal(result.pages.length, 1);
    assert.equal(externalCalls > 0, true);
    assert.equal(
      events.some((event) => (
        event.type === "crawler.web_page_corpus.reused"
        && event.detail.externalSearchSkipped === false
      )),
      true
    );
  } finally {
    global.fetch = originalFetch;
  }
});
