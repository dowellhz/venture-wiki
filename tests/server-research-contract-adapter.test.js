"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createResearchContractAdapter
} = require("../server/server-research-contract-adapter.js");

test("research adapter keeps document callbacks out of the versioned message", async () => {
  const calls = [];
  const adapter = createResearchContractAdapter({
    applicationModuleCatalog: {
      executeContract: async (request) => { calls.push(request); return { ok: true }; }
    }
  });
  const signal = new AbortController().signal;
  const onProgress = () => {};

  await adapter.fetchConfiguredSearchInfo("中文企业", [{ query: "融资" }], { queryLimit: 1 });
  await adapter.fetchCompanyInfoByQueries("中文企业", [{ query: "上市" }], { queryLimit: 2 });
  await adapter.fetchPublicPage("https://example.com", { timeoutMs: 1000 });
  await adapter.extractFile({ path: "/tmp/example.pdf", signal, onProgress });

  assert.deepEqual(calls[0], {
    kind: "query", name: "research.search.cn", version: 1,
    message: {
      subject: "中文企业", queries: [{ query: "融资" }], context: { queryLimit: 1 }
    }
  });
  assert.deepEqual(calls[1], {
    kind: "query", name: "research.search.cn", version: 1,
    message: {
      subject: "中文企业", queries: [{ query: "上市" }], context: { queryLimit: 2 }, mode: "company"
    }
  });
  assert.deepEqual(calls[2], {
    kind: "query", name: "research.page.fetch", version: 1,
    message: { url: "https://example.com", options: { timeoutMs: 1000 } }
  });
  assert.deepEqual(calls[3].message, { input: { path: "/tmp/example.pdf" } });
  assert.equal(calls[3].context.signal, signal);
  assert.equal(calls[3].context.onProgress, onProgress);
});

test("research adapter routes overseas searches to the independent contract", async () => {
  const calls = [];
  const adapter = createResearchContractAdapter({
    searchRegion: "overseas",
    applicationModuleCatalog: {
      executeContract: async (request) => { calls.push(request); return { pages: [] }; }
    }
  });

  await adapter.fetchConfiguredSearchInfo("Global Startup", [{ query: "funding" }], {});

  assert.equal(calls[0].name, "research.search.overseas");
});

test("research adapter requires an application module catalog", () => {
  assert.throws(() => createResearchContractAdapter(), /catalog is required/);
});

test("research adapter rejects an unknown search region", () => {
  assert.throws(() => createResearchContractAdapter({
    searchRegion: "shared",
    applicationModuleCatalog: { executeContract: async () => ({}) }
  }), /Unsupported research search region/);
});
