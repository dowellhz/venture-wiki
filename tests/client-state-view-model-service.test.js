"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildClientStateViewModel,
  buildCoreClientStateViewModel
} = require("../entry/client-state-view-model-service.js");

test("client state view model strips server-only collections", () => {
  assert.deepEqual(buildClientStateViewModel(null), {});
  assert.deepEqual(buildClientStateViewModel("bad"), {});
  const value = buildClientStateViewModel({
    entries: [{ id: "e1" }],
    jobs: [{ id: "j1" }],
    authSessions: [{ token: "secret" }],
    users: [{ username: "admin" }],
    lintFindings: [1], lintExecutions: [2], lintRuns: [3],
    custom: true
  });
  assert.deepEqual(value, { entries: [{ id: "e1" }], custom: true });
});

test("core client state compacts company entries, counts and directory metadata", () => {
  const result = buildCoreClientStateViewModel({
    schemaVersion: "v3",
    entries: [null, {}, {
      id: "e1",
      title: "Acme",
      type: "公司",
      status: "已发布",
      summary: "Summary",
      companyAliases: "bad",
      watch: 1,
      sections: { 投资领域: "AI", 公司阶段: "A轮", 私有字段: "drop" },
      companyIntroData: { basicInfo: { country: "US" }, financing: { content: "funding" } },
      researchPlan: {
        engine: "deep",
        template: "company",
        templateLabel: "Company",
        renderMode: "markdown",
        sourceCount: 3,
        quality: { score: 90 },
        planningMode: "generated",
        planning: {
          version: 1,
          status: "generated",
          objective: "研究目标",
          questions: [{ id: "q1" }],
          sections: [{ id: "s1" }],
          queryGroups: [{ id: "search1" }]
        },
        queryCoverage: { planned: 2, completed: 1, observable: true, measurement: "research_tool_calls" },
        sectionCoverage: { total: 2, covered: 1, sections: [{ sectionId: "s1", title: "章节一", claimRisk: "high", covered: true }] },
        warnings: ["单一来源"],
        blockingReasons: []
      },
      claimSummary: { total: "3", accepted: 2, pending: 1, conflicted: null, rejected: 0, withSources: 2, withoutSources: 1, coverageRatio: "0.66", reviewRequired: 1 },
      directoryCategories: [{ level1: " AI ", level2: " SaaS " }, { level1: "", level2: "drop" }, null],
      directoryCategoryText: "AI / SaaS",
      directoryCategoryHash: "hash"
    }],
    drafts: [
      { id: "d1", title: "Draft", type: "公司", summary: "S", status: "pending" },
      { id: "d2", title: "Archived", type: "公司", lifecycleStatus: "已归档" },
      {
        id: "d3",
        title: "Expired radar draft",
        type: "公司",
        qualityProfile: "financing_radar",
        createdAt: "2020-01-01T00:00:00.000Z"
      },
      null
    ],
    sources: [{ id: "s1" }],
    pipeline: [{ id: "p1" }],
    companyTaxonomy: [{ level1: "AI" }],
    financingRadar: { enabled: true }
  });
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].watch, true);
  assert.deepEqual(result.entries[0].sections, { 投资领域: "AI", 公司阶段: "A轮" });
  assert.deepEqual(result.entries[0].companyAliases, []);
  assert.equal(result.entries[0].claimSummary.total, 3);
  assert.equal(result.entries[0].claimSummary.reviewRequired, true);
  assert.deepEqual(result.entries[0].directoryCategories, [{ level1: "AI", level2: "SaaS" }]);
  assert.equal(result.entries[0].researchPlan.planning.questionCount, 1);
  assert.deepEqual(result.entries[0].researchPlan.queryCoverage, { planned: 2, completed: 1, observable: true, measurement: "research_tool_calls" });
  assert.equal(result.entries[0].researchPlan.sectionCoverage.sections[0].title, "章节一");
  assert.deepEqual(result.entries[0].researchPlan.warnings, ["单一来源"]);
  assert.equal(result.drafts.length, 1);
  assert.equal(result.drafts[0].id, "d1");
  assert.deepEqual(result.sources, []);
  assert.deepEqual(result.pipeline, []);
  assert.deepEqual(result.counts, { entries: 3, drafts: 1, sources: 1, pipeline: 1, byType: { 公司: 1 } });
  assert.equal(result.__core, true);
});

test("core client state compacts person profiles and merges supplied counts", () => {
  const result = buildCoreClientStateViewModel({
    entries: [{
      id: "person-1",
      type: "人物",
      sections: { 行业分类: "AI", 关联公司: "Acme", 投资领域: "drop" },
      personProfile: {
        dataStatus: "complete",
        currentTitle: "CEO",
        currentCompanies: ["Acme"],
        industryCategories: "bad",
        companyRelations: [{ companyId: "c1", companyEntryId: "e1", companyName: "Acme", companyNames: "bad", role: "CEO", relationType: "founder" }]
      },
      researchPlan: null,
      claimSummary: null,
      directoryCategories: "bad"
    }, { id: "unknown", type: "" }],
    counts: { entries: 99, byType: { 旧类型: 5 } },
    companyTaxonomy: "bad",
    financingRadar: null
  });
  assert.deepEqual(result.entries[0].sections, { 行业分类: "AI", 关联公司: "Acme" });
  assert.deepEqual(result.entries[0].personProfile.industryCategories, []);
  assert.deepEqual(result.entries[0].personProfile.companyRelations[0].companyNames, []);
  assert.equal(result.entries[0].researchPlan, null);
  assert.equal(result.entries[0].claimSummary, null);
  assert.deepEqual(result.counts.byType, { 旧类型: 5, 人物: 1 });
  assert.deepEqual(result.companyTaxonomy, []);
  assert.deepEqual(result.financingRadar, {});
});

test("core client state handles malformed collections and profile fields", () => {
  const result = buildCoreClientStateViewModel({
    entries: "bad", drafts: null, sources: {}, pipeline: 1,
    counts: { byType: "bad" }
  });
  assert.deepEqual(result.entries, []);
  assert.deepEqual(result.drafts, []);
  assert.deepEqual(result.counts.byType, {});
});
