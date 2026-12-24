/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
"use strict";

const assert = require("node:assert/strict");

const test = require("node:test");

const { createRelationProjectionService } = require("../content-relation/relation-projection-service.js");

const { projectCompanyIndustryRelations } = require("../content-relation/projectors/company-industry-relation-projector.js");

const { projectCompanyPersonRelations } = require("../content-relation/projectors/company-person-relation-projector.js");

const { projectPersonCompanyRelations } = require("../content-relation/projectors/person-company-relation-projector.js");

const { projectPaperReportRelations } = require("../content-relation/projectors/paper-report-relation-projector.js");

const {
  projectProspectusReportCompanyRelations
} = require("../content-relation/projectors/prospectus-report-company-relation-projector.js");

const {
  projectReportIndustryRelations
} = require("../content-relation/projectors/report-industry-relation-projector.js");

const {
  projectWeeklyFinancingRelations
} = require("../content-relation/projectors/weekly-financing-relation-projector.js");

test("person company projector only uses relations resolved to company entry ids", () => {
  const projection = projectPersonCompanyRelations({
    id: "person_1",
    type: "人物",
    title: "张三",
    personProfile: {
      companyRelations: [
        { companyEntryId: "company_1", companyName: "测试公司", role: "创始人兼 CEO", relationType: "current_role" },
        { companyName: "未解析公司", role: "顾问", relationType: "current_role" }
      ]
    }
  }, new Map([["company_1", { id: "company_1", title: "测试公司", type: "公司" }]]), { sourceRevision: "rev_1" });

  assert.equal(projection.assertions.length, 2);
  assert.deepEqual(projection.assertions.map((item) => item.predicate), [
    "person_founded_company",
    "person_current_role_at_company"
  ]);
  assert.equal(projection.assertions[0].data.role, "创始人兼 CEO");
});

test("company industry projector uses structured categories only", () => {
  const projection = projectCompanyIndustryRelations({
    id: "company_1",
    type: "公司",
    title: "测试公司",
    directoryCategoryClassification: {
      categories: [{ level1: "AI 与智能化", level2: "具身智能" }]
    },
    sections: { 投资领域: "正文里还提到机器人，不应由确定性 projector 抽取" }
  }, { sourceRevision: "rev_1" });

  assert.equal(projection.assertions.length, 1);
  assert.equal(projection.assertions[0].predicate, "company_classified_as_industry");
  assert.equal(projection.nodes.find((node) => node.displayType === "industry").label, "具身智能");
});

test("report industry projector only uses structured taxonomy categories", () => {
  const projection = projectReportIndustryRelations({
    id: "entry_report_1",
    type: "行业",
    title: "具身智能行业研究",
    renderMode: "markdown",
    researchTemplate: "research_report",
    researchPlan: {
      industryCategories: [{
        taxonomyId: "industry_embodied_ai",
        level1: "AI 与智能化",
        level2: "具身智能"
      }]
    },
    companyIntro: "正文还提到芯片，但不能从正文生成确定性行业关系。"
  }, { sourceRevision: "rev_1" });

  assert.equal(projection.assertions.length, 1);
  assert.equal(projection.assertions[0].predicate, "report_covers_industry");
  assert.equal(projection.assertions[0].scopeKey, "industry_embodied_ai");
  assert.equal(projection.evidence[0].data.path, "researchPlan.industryCategories");

  assert.equal(projectReportIndustryRelations({
    id: "entry_report_2",
    type: "行业",
    renderMode: "markdown",
    researchTemplate: "research_report",
    industryCategories: [{
      level1: "AI 与智能化",
      level2: "具身智能"
    }]
  }).assertions.length, 0);
});

test("weekly financing projector links persisted company and canonical funding event refs", () => {
  const projection = projectWeeklyFinancingRelations({
    id: "entry_weekly_1",
    type: "速递",
    title: "本周融资速递",
    researchTemplate: "weekly_financing",
    weeklyFinancing: {
      digestId: "digest_1",
      events: [{
        eventId: "event_source_1",
        companyName: "Acme AI",
        companyRefType: "us_company",
        companyRefId: "us_company_1",
        fundingEventRefType: "us_funding_event",
        fundingEventRefId: "funding_event_1",
        fundingRound: "Series A",
        industryCategories: [{
          taxonomyId: "industry_enterprise_ai",
          level1: "AI 与智能化",
          level2: "企业 AI"
        }],
        sourceUrls: ["https://example.com/funding"]
      }]
    }
  }, { sourceRevision: "rev_1" });

  assert.deepEqual(projection.assertions.map((item) => item.predicate), [
    "brief_covers_company",
    "brief_summarizes_funding_event",
    "brief_covers_industry"
  ]);
  assert.equal(projection.evidence.length, 3);
  assert.equal(projection.evidence[0].url, "https://example.com/funding");

  const invalidFundingRef = projectWeeklyFinancingRelations({
    id: "entry_weekly_2",
    type: "速递",
    researchTemplate: "weekly_financing",
    weeklyFinancing: {
      events: [{
        eventId: "event_source_2",
        fundingEventRefType: "radar_candidate",
        fundingEventRefId: "candidate_1"
      }]
    }
  });
  assert.equal(invalidFundingRef.assertions.length, 0);
});

test("projection service reads the dedicated relation input with directory categories", async () => {
  const writes = [];
  let projectionReads = 0;
  const service = createRelationProjectionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryRelationProjectionInput: async () => {
        projectionReads += 1;
        return {
          id: "company_1",
          type: "公司",
          title: "测试公司",
          directoryCategoryClassification: {
            categories: [{ level1: "AI 与智能化", level2: "具身智能" }]
          }
        };
      },
      readEntryById: async () => assert.fail("generic entry reader should not provide projection input")
    },
    repository: {
      replaceProjection: async (projection) => {
        writes.push(projection);
        return {
          nodes: projection.nodes.length,
          assertions: projection.assertions.length,
          evidence: projection.evidence.length
        };
      }
    }
  });

  const result = await service.projectEntry("company_1");
  const industry = writes.find((item) => item.projectorKey === "company_industry_v1");

  assert.equal(result.ok, true);
  assert.equal(projectionReads, 1);
  assert.equal(industry.assertions.length, 1);
  assert.equal(industry.assertions[0].predicate, "company_classified_as_industry");
});

test("projection service previews relation counts without writing", async () => {
  const service = createRelationProjectionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryRelationProjectionInput: async () => ({
        id: "company_1",
        type: "公司",
        title: "测试公司",
        directoryCategoryClassification: {
          categories: [{ level1: "AI 与智能化", level2: "具身智能" }]
        }
      })
    },
    repository: {
      replaceProjection: async () => assert.fail("preview must not write projections")
    }
  });

  const result = await service.previewEntry("company_1");
  const industry = result.projectors.find((item) => item.projectorKey === "company_industry_v1");

  assert.equal(result.ok, true);
  assert.equal(industry.assertions, 1);
  assert.equal(industry.evidence, 1);
});

test("projection service reads a canonical paper record for paper analysis entries", async () => {
  let paperReads = 0;
  const writes = [];
  const service = createRelationProjectionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryById: async () => ({
        id: "entry_paper_1",
        type: "行业",
        title: "论文解读",
        researchTemplate: "paper_analysis",
        researchPlan: { paperId: "paper_1" },
        sourceIds: []
      }),
      readPaperById: async () => {
        paperReads += 1;
        return { id: "paper_1", title: "World Models" };
      }
    },
    repository: {
      replaceProjection: async (projection) => {
        writes.push(projection);
        return {
          nodes: projection.nodes.length,
          assertions: projection.assertions.length,
          evidence: projection.evidence.length
        };
      }
    }
  });

  const result = await service.projectEntry("entry_paper_1");

  assert.equal(result.ok, true);
  assert.equal(paperReads, 1);
  assert.equal(writes.find((item) => item.projectorKey === "paper_report_v1").assertions.length, 1);
});

test("projection service reads the prospectus company before replacing report relation", async () => {
  const writes = [];
  const entry = {
    id: "entry_prospectus_1",
    type: "行业",
    title: "测试公司招股书解读",
    renderMode: "markdown",
    researchTemplate: "prospectus_analysis",
    researchPlan: { companyEntryId: "company_1" }
  };
  const service = createRelationProjectionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryById: async (id) => {
        if (id === entry.id) return entry;
        if (id === "company_1") return { id, type: "公司", title: "测试公司" };
        return null;
      }
    },
    repository: {
      replaceProjection: async (projection) => {
        writes.push(projection);
        return {
          nodes: projection.nodes.length,
          assertions: projection.assertions.length,
          evidence: projection.evidence.length
        };
      }
    }
  });

  const result = await service.projectEntry(entry.id);
  const projection = writes.find((item) => item.projectorKey === "prospectus_report_company_v1");

  assert.equal(result.ok, true);
  assert.equal(projection.assertions.length, 1);
  assert.equal(projection.assertions[0].predicate, "report_profiles_company");
});
