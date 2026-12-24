"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { composeApplicationModules } = require("../core/application-composition.js");
const {
  RESEARCH_MODULE_CAPABILITIES,
  createResearchModule
} = require("../research/module.js");

test("research module keeps CN Chromium and overseas Bing contracts independent", async () => {
  const calls = [];
  const capability = RESEARCH_MODULE_CAPABILITIES;
  const provider = (region) => ({
    fetchConfiguredSearchInfo: async (...args) => {
      calls.push([region, ...args]);
      return { pages: [], providers: [region] };
    }
  });
  const catalog = await composeApplicationModules({
    capabilities: {
      [capability.CN_SEARCH]: provider("cn-chromium"),
      [capability.OVERSEAS_SEARCH]: provider("overseas-bing")
    },
    modules: [createResearchModule()]
  });

  await catalog.executeContract({
    kind: "query", name: "research.search.cn", version: 1,
    message: { subject: "中文企业", queries: [{ query: "融资" }], context: { queryLimit: 1 } }
  });
  await catalog.executeContract({
    kind: "query", name: "research.search.overseas", version: 1,
    message: { subject: "Global Startup", queries: [{ query: "funding" }] }
  });

  assert.deepEqual(calls.map(([region]) => region), ["cn-chromium", "overseas-bing"]);
  assert.notEqual(calls[0][1], calls[1][1]);
});

test("research module preserves provider-specific strict company search", async () => {
  const calls = [];
  const capability = RESEARCH_MODULE_CAPABILITIES;
  const catalog = await composeApplicationModules({
    capabilities: {
      [capability.CN_SEARCH]: {
        fetchConfiguredSearchInfo: async () => ({ pages: [] }),
        fetchCompanyInfoByQueries: async (...args) => {
          calls.push(args);
          return { pages: [] };
        }
      },
      [capability.OVERSEAS_SEARCH]: { fetchConfiguredSearchInfo: async () => ({ pages: [] }) }
    },
    modules: [createResearchModule()]
  });

  await catalog.executeContract({
    kind: "query", name: "research.search.cn", version: 1,
    message: {
      subject: "基流科技",
      queries: [{ query: "基流科技 IPO" }],
      context: { queryLimit: 1 },
      mode: "company"
    }
  });

  assert.deepEqual(calls, [[
    "基流科技",
    [{ query: "基流科技 IPO" }],
    { queryLimit: 1 }
  ]]);
});

test("research module rejects one shared provider for both regional policies", async () => {
  const shared = { fetchConfiguredSearchInfo: async () => ({ pages: [] }) };
  const capability = RESEARCH_MODULE_CAPABILITIES;
  await assert.rejects(composeApplicationModules({
    capabilities: {
      [capability.CN_SEARCH]: shared,
      [capability.OVERSEAS_SEARCH]: shared
    },
    modules: [createResearchModule()]
  }), /must remain independent/);
});

test("research module exposes page fetch and document extraction without mixing regional search", async () => {
  const calls = [];
  const capability = RESEARCH_MODULE_CAPABILITIES;
  const catalog = await composeApplicationModules({
    capabilities: {
      [capability.CN_SEARCH]: { fetchConfiguredSearchInfo: async () => ({ pages: [] }) },
      [capability.OVERSEAS_SEARCH]: { fetchConfiguredSearchInfo: async () => ({ pages: [] }) },
      [capability.PAGE_FETCHER]: {
        fetchPublicPage: async (...args) => { calls.push(["page", ...args]); return { ok: true }; }
      },
      [capability.DOCUMENT_EXTRACTOR]: {
        extractFile: async (input) => { calls.push(["document", input]); return { ok: true }; }
      }
    },
    modules: [createResearchModule()]
  });
  const signal = new AbortController().signal;
  const onProgress = () => {};

  await catalog.executeContract({
    kind: "query", name: "research.page.fetch", version: 1,
    message: { url: "https://example.com", options: { timeoutMs: 1000 } }
  });
  await catalog.executeContract({
    kind: "command", name: "research.document.extract", version: 1,
    message: { input: { path: "/tmp/example.pdf" } }, context: { signal, onProgress }
  });

  assert.deepEqual(calls[0], ["page", "https://example.com", { timeoutMs: 1000 }]);
  assert.equal(calls[1][0], "document");
  assert.equal(calls[1][1].path, "/tmp/example.pdf");
  assert.equal(calls[1][1].signal, signal);
  assert.equal(calls[1][1].onProgress, onProgress);
});

test("research acquisition contracts fail closed when optional ports are absent", async () => {
  const capability = RESEARCH_MODULE_CAPABILITIES;
  const catalog = await composeApplicationModules({
    capabilities: {
      [capability.CN_SEARCH]: { fetchConfiguredSearchInfo: async () => ({ pages: [] }) },
      [capability.OVERSEAS_SEARCH]: { fetchConfiguredSearchInfo: async () => ({ pages: [] }) }
    },
    modules: [createResearchModule()]
  });
  const page = await catalog.executeContract({
    kind: "query", name: "research.page.fetch", version: 1, message: { url: "https://example.com" }
  });
  const document = await catalog.executeContract({
    kind: "command", name: "research.document.extract", version: 1, message: { input: {} }
  });

  assert.equal(page.unavailable, true);
  assert.equal(document.unavailable, true);
});
