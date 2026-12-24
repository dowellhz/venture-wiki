"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createRelationQualityService
} = require("../content-relation/relation-quality-service.js");

test("relation quality service summarizes coverage and actionable data gaps", async () => {
  const service = createRelationQualityService({
    repository: {
      readQualitySnapshot: async () => ({
        activeAssertions: 12,
        conflictedAssertions: 1,
        evidenceLessAssertions: 2,
        pendingCandidates: 3,
        companyPersonIds: ["company_linked"],
        personCompanyIds: ["person_linked"],
        companyIndustryIds: ["company_linked"]
      }),
      readProjectionTaskSnapshot: async () => ({
        pending: 2,
        running: 1,
        failed: 1,
        deadLetter: 3,
        byProjector: { industry_research_graph_v1: { deadLetter: 3 } }
      }),
      readProjectionRunSnapshot: async () => ({
        completed: 8,
        deferred: 2,
        failed: 0,
        byProjector: {
          content_connection_planner_v1: {
            deferred: 2,
            latestAt: "2026-07-31T01:00:00.000Z"
          }
        }
      })
    },
    postgresWikiStore: {
      readCompanySimilarityEntries: async () => [{
        id: "company_linked",
        title: "已关联公司",
        sections: { 核心业务: "视频生成模型", 商业模式: "企业订阅授权" },
        directoryCategories: [{ level1: "AI 与智能化", level2: "AIGC" }],
        companyIntroData: { basicInfo: { CEO: "张三" } }
      }, {
        id: "company_gap",
        title: "待补公司",
        sections: {
          CEO: "李四",
          核心业务: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
        },
        directoryCategories: []
      }],
      readEntriesByType: async () => [{
        id: "person_linked",
        title: "张三",
        personProfile: {
          currentTitle: "CEO",
          currentCompanies: ["已关联公司"],
          companyRelations: [{ companyName: "已关联公司" }]
        }
      }, {
        id: "person_gap",
        title: "李四"
      }]
    }
  });

  const result = await service.inspect();

  assert.equal(result.ok, true);
  assert.equal(result.metrics.activeAssertions, 12);
  assert.equal(result.metrics.companiesReadyForSimilarity, 1);
  assert.equal(result.metrics.companiesWithIndustryRelations, 1);
  assert.equal(result.metrics.pendingProjectionTasks, 2);
  assert.equal(result.metrics.deadLetterProjectionTasks, 3);
  assert.equal(result.metrics.completedProjectionRuns, 8);
  assert.equal(result.metrics.deferredProjectionRuns, 2);
  assert.deepEqual(result.issues.projectionTasks, {
    industry_research_graph_v1: { deadLetter: 3 }
  });
  assert.deepEqual(result.issues.projectionRuns, {
    content_connection_planner_v1: {
      deferred: 2,
      latestAt: "2026-07-31T01:00:00.000Z"
    }
  });
  assert.deepEqual(result.issues.companiesMissingCeoRelation, [{ id: "company_gap", title: "待补公司" }]);
  assert.deepEqual(result.issues.peopleMissingStructuredRole, [{ id: "person_gap", title: "李四" }]);
  assert.deepEqual(result.issues.companiesWithPlaceholders, [{ id: "company_gap", title: "待补公司" }]);
  assert.deepEqual(result.issues.companiesMissingIndustryRelation, [{ id: "company_gap", title: "待补公司" }]);
});
