"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createUsCompanySourceSupplementService
} = require("../us-company/source-supplement-service.js");

test("US source supplement reports each missing injected dependency", async () => {
  const complete = createDependencies();
  const cases = [
    [{ ...complete, store: {} }, /source store required/],
    [{ ...complete, store: { readUsCompanyById: async () => ({}) } }, /source store required/],
    [{ ...complete, store: {
      readUsCompanyById: async () => ({}), readUsCompanySources: async () => []
    } }, /source store required/],
    [{ ...complete, crawlerService: null }, /网页抓取服务未配置/],
    [{ ...complete, aiNormalizer: null }, /相关性模型未配置/],
    [{ ...complete, profileService: null }, /档案重建服务未配置/],
    [{ ...complete, candidatePatchService: null }, /字段证据仲裁服务未配置/]
  ];
  for (const [deps, expected] of cases) {
    const result = await createUsCompanySourceSupplementService(deps).supplement({
      companyId: "us_1", url: "https://acme.test/about"
    });
    assert.equal(result.ok, false);
    assert.match(result.error, expected);
  }
});

test("US source supplement validates identity URLs and a missing company before external work", async () => {
  const service = createUsCompanySourceSupplementService(createDependencies({
    store: {
      readUsCompanyById: async () => null,
      readUsCompanySources: async () => [],
      commitUsCompanySourceSupplement: async () => ({ ok: true })
    }
  }));
  assert.match((await service.supplement({ url: "https://acme.test" })).error, /company id required/);
  assert.match((await service.supplement({ companyId: "us_1", url: "file:\/\/unsafe" })).error, /http\/https/);
  assert.match((await service.supplement({ entryId: "us_1", urls: ["https://acme.test"] })).error, /not found/);
});

test("US source supplement retries a short response and accepts raw markdown fallbacks", async () => {
  let fetches = 0;
  const writes = [];
  const service = createUsCompanySourceSupplementService(createDependencies({
    fetchRetryOptions: { sleep: async () => {} },
    crawlerService: {
      fetchPublicPage: async () => {
        fetches += 1;
        return fetches === 1
          ? { text: "short" }
          : { rawMarkdown: `Acme AI profile ${"evidence ".repeat(20)}` };
      }
    },
    store: {
      readUsCompanyById: async () => ({ id: "us_1", companyName: "Acme AI" }),
      readUsCompanySources: async () => [],
      commitUsCompanySourceSupplement: async (payload) => { writes.push(payload); return { ok: true }; }
    }
  }));
  const result = await service.supplement({ entryId: "us_1", url: "https://acme.test/about" });
  assert.equal(result.ok, true);
  assert.equal(fetches, 2);
  assert.equal(writes.length, 1);
  assert.equal(result.attempts[0].attemptNo, 2);
});

function createDependencies(overrides = {}) {
  return {
    checkpointStore: require("./helpers/durable-pipeline-store.js").createDurablePipelineStore(),
    store: {
      readUsCompanyById: async () => ({ id: "us_1", title: "Acme AI" }),
      readUsCompanySources: async () => [],
      commitUsCompanySourceSupplement: async () => ({ ok: true })
    },
    crawlerService: { fetchPublicPage: async () => ({ text: `Acme AI ${"evidence ".repeat(20)}` }) },
    aiNormalizer: async () => ({ relevantSourceUrls: ["https://acme.test/about"] }),
    profileService: { enhanceCandidateProfile: async (company) => company },
    candidatePatchService: { applyAiCandidatePatch: (company) => company },
    now: () => "2026-08-18T00:00:00.000Z",
    ...overrides
  };
}
