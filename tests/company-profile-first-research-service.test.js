"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createCompanyProfileFirstResearchService,
  isDiscoverySeedMaterial,
  selectProfileQueries
} = require("../company/research/company-profile-first-research-service.js");
const { normalizeIncomingMaterial } = require("../ingest-pipeline/prepare-materials.js");

test("profile-first research runs every core research group for a radar discovery seed", async () => {
  const calls = [];
  const audits = [];
  const queries = buildQueries();
  const service = createCompanyProfileFirstResearchService({
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    minReadableBodyLength: 20
  });

  const result = await service.researchDiscoverySeed({
    material: { sourceRole: "discovery-seed" },
    companyName: "Noiz AI",
    researchPlan: { queries },
    crawlerService: {
      async fetchCompanyInfoByQueries(companyName, received, context) {
        calls.push({ companyName, received, context });
        return {
          pages: received.map((query, index) => ({
            url: `https://example.com/${index}`,
            title: query.section,
            rawText: `Noiz AI ${query.section} 的可核验公开资料正文。`.repeat(4)
          }))
        };
      }
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.attempted, true);
  assert.equal(result.evidenceReady, true);
  assert.equal(result.usablePageCount, 8);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].companyName, "Noiz AI");
  assert.equal(calls[0].received.length, 8);
  assert.equal(calls[0].context.queryLimit, 8);
  assert.equal(audits.some((item) => item.type === "research.profile_first.completed"), true);
});

test("profile-first research leaves ordinary company materials on the normal search path", async () => {
  const service = createCompanyProfileFirstResearchService();
  const result = await service.researchDiscoverySeed({
    material: { sourceRole: "uploaded-evidence" },
    companyName: "普通公司",
    researchPlan: { queries: buildQueries() },
    crawlerService: {
      fetchCompanyInfoByQueries: async () => assert.fail("ordinary material must not run profile-first search")
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.attempted, false);
  assert.equal(isDiscoverySeedMaterial({ sourceRole: "discovery-seed" }), true);
});

test("profile-first research returns a retry-observable Result when search fails", async () => {
  const service = createCompanyProfileFirstResearchService();
  const result = await service.researchDiscoverySeed({
    material: { sourceRole: "discovery-seed" },
    companyName: "失败公司",
    researchPlan: { queries: buildQueries() },
    crawlerService: {
      fetchCompanyInfoByQueries: async () => { throw new Error("search unavailable"); }
    }
  });

  assert.equal(result.ok, false);
  assert.equal(result.attempted, true);
  assert.match(result.error, /search unavailable/);
  assert.equal(result.queries.length, 8);
});

test("profile-first query selection deduplicates research groups", () => {
  assert.deepEqual(selectProfileQueries([
    { group: "profile", query: "A 官网" },
    { group: "profile", query: "A 公司介绍" },
    { group: "business", query: "A 产品" }
  ]).map((item) => item.query), ["A 官网", "A 产品"]);
});

test("ingest material normalization preserves the discovery source role", () => {
  const material = normalizeIncomingMaterial({
    title: "Noiz AI 融资雷达",
    companyName: "Noiz AI",
    sourceRole: "discovery-seed"
  }, "Noiz AI", () => "2026-08-10T00:00:00.000Z");

  assert.equal(material.sourceRole, "discovery-seed");
});

function buildQueries() {
  return [
    ["profile", "概览与定位"],
    ["business", "产品与业务"],
    ["moat_competition", "壁垒与竞争"],
    ["leadership", "团队"],
    ["current_financing", "本轮融资"],
    ["financing_history", "融资历史"],
    ["financials", "财务与经营"],
    ["risk_opinion", "风险与观点"]
  ].map(([group, section]) => ({
    group,
    section,
    intendedFields: [section],
    query: `Noiz AI ${section}`
  }));
}
