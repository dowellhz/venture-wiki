"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildSearchLimits,
  createCnFinancingRadarSearchPort,
  createCnFinancingRadarSearchPortFromRuntime
} = require("../crawler/cn-financing-radar-search-port.js");

test("CN financing radar search port stays lazy and exposes a narrow regional interface", async () => {
  let creations = 0;
  const calls = [];
  const port = createCnFinancingRadarSearchPort({
    providerFactory: () => {
      creations += 1;
      return {
        fetchConfiguredSearchInfo: async (...args) => {
          calls.push(["search", ...args]);
          return { pages: [{ url: "https://cn.example/discovery" }] };
        },
        fetchCompanyInfoByQueries: async (...args) => {
          calls.push(["company", ...args]);
          return { pages: [{ url: "https://cn.example/company" }] };
        }
      };
    }
  });

  assert.equal(creations, 0);
  assert.deepEqual({ region: port.region, provider: port.provider }, { region: "cn", provider: "chromium" });
  await port.search("融资发现", [{ key: "一", query: "融资" }]);
  await port.searchCompany("测试公司", [{ key: "主体", query: "测试公司 融资" }]);

  assert.equal(creations, 1);
  assert.deepEqual(calls.map(([method]) => method), ["search", "company"]);
});

test("CN financing radar search limits use radar-specific values without changing overseas search", () => {
  const values = {
    FINANCING_RADAR_MAX_SEARCH_QUERIES: "7",
    FINANCING_RADAR_CHROMIUM_SEARCH_MAX_RESULTS: "11"
  };
  const limits = buildSearchLimits((key) => values[key] || "", {
    maxCandidatePages: 9,
    maxHydratedPages: 4
  });

  assert.equal(limits.maxSearchQueries, 7);
  assert.equal(limits.maxCandidatePages, 9);
  assert.equal(limits.maxHydratedPages, 4);
  assert.equal(limits.searchResultLimit, 11);
});

test("worker search port resolves the current CN runtime for evidence hydration and identity search", async () => {
  let revision = 1;
  let loads = 0;
  const calls = [];
  const port = createCnFinancingRadarSearchPortFromRuntime({ getCrawlerRuntime: async () => {
    loads += 1;
    const current = revision;
    return { crawlerService: {
      fetchCompanyInfoByQueries: async (...args) => { calls.push([current, ...args]); return { pages: [current] }; },
      fetchConfiguredSearchInfo: async (...args) => { calls.push([current, ...args]); return { pages: [current] }; }
    } };
  } });
  assert.equal(loads, 0);
  const context = { queryLimit: 2, signal: new AbortController().signal };
  assert.deepEqual(await port.searchCompany("公司", ["补证"], context), { pages: [1] });
  revision = 2;
  assert.deepEqual(await port.search("融资", ["发现"], context), { pages: [2] });
  assert.equal(loads, 2);
  assert.deepEqual(calls, [[1, "公司", ["补证"], context], [2, "融资", ["发现"], context]]);
  assert.throws(() => createCnFinancingRadarSearchPortFromRuntime(), /runtime is required/);
});
