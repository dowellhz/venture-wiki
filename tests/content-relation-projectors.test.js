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

test("company person projector creates person to company relations for structured roles", () => {
  const projection = projectCompanyPersonRelations({
    id: "company_kling",
    type: "公司",
    title: "可灵AI"
  }, new Map([["person_gai", {
    id: "person_gai",
    type: "人物",
    title: "盖坤"
  }]]), {
    sourceRevision: "rev_1",
    relations: [{
      personEntryId: "person_gai",
      personName: "盖坤",
      role: "CEO",
      relationType: "current_role",
      sourcePath: "companyIntroData.basicInfo.CEO"
    }]
  });

  assert.equal(projection.assertions.length, 1);
  assert.equal(projection.assertions[0].predicate, "person_current_role_at_company");
  assert.equal(projection.assertions[0].data.role, "CEO");
  assert.equal(projection.evidence[0].data.path, "companyIntroData.basicInfo.CEO");
});

test("paper report projector links only canonical paper analysis records", () => {
  const projection = projectPaperReportRelations({
    id: "entry_paper_1",
    type: "行业",
    title: "论文解读",
    researchTemplate: "paper_analysis",
    researchPlan: { paperId: "paper_1" }
  }, {
    id: "paper_1",
    title: "World Models",
    doi: "10.1000/example"
  }, { sourceRevision: "rev_1" });

  assert.equal(projection.assertions[0].predicate, "report_analyzes_paper");
  assert.equal(projection.nodes.find((item) => item.displayType === "paper").canonicalRefId, "paper_1");
  assert.equal(projection.evidence[0].data.table, "wiki_industry_papers");
  assert.equal(projectPaperReportRelations({
    id: "entry_1",
    type: "行业",
    researchTemplate: "research_report"
  }, { id: "paper_1" }).assertions.length, 0);
});

test("prospectus report projector links a validated canonical company entry", () => {
  const projection = projectProspectusReportCompanyRelations({
    id: "entry_prospectus_1",
    type: "行业",
    title: "测试公司招股书解读",
    renderMode: "markdown",
    researchTemplate: "prospectus_analysis",
    researchPlan: {
      companyEntryId: "company_1",
      prospectusId: "prospectus_1"
    }
  }, {
    id: "company_1",
    type: "公司",
    title: "测试公司"
  }, { sourceRevision: "rev_1" });

  assert.equal(projection.assertions.length, 1);
  assert.equal(projection.assertions[0].predicate, "report_profiles_company");
  assert.equal(projection.assertions[0].data.prospectusId, "prospectus_1");
  assert.equal(projection.evidence[0].evidenceType, "domain_record");
  assert.equal(projectProspectusReportCompanyRelations({
    id: "entry_prospectus_1",
    type: "行业",
    renderMode: "markdown",
    researchTemplate: "prospectus_analysis",
    researchPlan: { companyEntryId: "missing_company" }
  }, null).assertions.length, 0);
});

test("projection service replaces each projector independently", async () => {
  const calls = [];
  const entries = new Map([
    ["person_1", {
      id: "person_1",
      type: "人物",
      title: "张三",
      sourceIds: ["source_1"],
      personProfile: {
        companyRelations: [{ companyEntryId: "company_1", companyName: "测试公司", role: "CEO", relationType: "current_role" }]
      }
    }],
    ["company_1", { id: "company_1", type: "公司", title: "测试公司" }]
  ]);
  const service = createRelationProjectionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryById: async (id) => entries.get(id) || null
    },
    repository: {
      replaceProjection: async (projection) => {
        calls.push(projection);
        return {
          nodes: projection.nodes.length,
          assertions: projection.assertions.length,
          evidence: projection.evidence.length
        };
      }
    },
    now: () => "2026-07-16T00:00:00.000Z"
  });

  const result = await service.projectEntry("person_1");

  assert.equal(result.ok, true);
  assert.deepEqual(calls.map((call) => call.projectorKey), [
    "person_company_v1",
    "company_person_v1",
    "company_industry_v1",
    "paper_report_v1",
    "prospectus_report_company_v1",
    "report_industry_v1",
    "weekly_financing_v1"
  ]);
  assert.equal(calls[0].assertions.length, 1);
  assert.equal(calls[1].assertions.length, 0);
  assert.equal(calls[2].assertions.length, 0);
  assert.equal(calls[3].assertions.length, 0);
  assert.equal(calls[4].assertions.length, 0);
  assert.equal(calls[5].assertions.length, 0);
  assert.equal(calls[6].assertions.length, 0);
});

test("projection service restores a uniquely matched legacy person company relation", async () => {
  const writes = [];
  const service = createRelationProjectionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryById: async () => ({
        id: "person_1",
        type: "人物",
        title: "陈东坡",
        sections: {
          关联公司: "川土微",
          当前任职: "川土微 · CEO、董事长 · 当前任职"
        }
      }),
      readEntriesByNames: async (names) => {
        assert.deepEqual(names, ["川土微"]);
        return [{ id: "company_1", type: "公司", title: "川土微" }];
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

  const result = await service.projectEntry("person_1");
  const personProjection = writes.find((item) => item.projectorKey === "person_company_v1");

  assert.equal(result.ok, true);
  assert.equal(personProjection.assertions[0].predicate, "person_current_role_at_company");
  assert.equal(personProjection.assertions[0].data.role, "CEO、董事长");
  assert.equal(personProjection.evidence[0].data.path, "sections.当前任职");
});

test("projection service resolves company CEO against an existing person entry", async () => {
  const writes = [];
  const company = {
    id: "company_kling",
    type: "公司",
    title: "可灵AI",
    companyIntroData: { basicInfo: { CEO: "盖坤" } }
  };
  const service = createRelationProjectionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readEntryById: async (id) => id === company.id ? company : null,
      readEntriesByNames: async (names) => {
        assert.deepEqual(names, ["盖坤"]);
        return [{ id: "person_gai", type: "人物", title: "盖坤" }];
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

  const result = await service.projectEntry(company.id);
  const projection = writes.find((item) => item.projectorKey === "company_person_v1");

  assert.equal(result.ok, true);
  assert.equal(projection.assertions.length, 1);
  assert.equal(projection.assertions[0].data.role, "CEO");
});

test("projection service reads canonical US funding bundle before replacing relations", async () => {
  let written = null;
  const service = createRelationProjectionService({
    postgresWikiStore: {
      isEnabled: () => true,
      readUsCompanyById: async () => ({ id: "us_company_1", title: "Acme AI" }),
      readUsCompanyFundingBundle: async () => ({
        canonicalEvents: [{
          id: "event_1",
          round: "Series A",
          fieldEvidence: {
            round: { projectionEligible: true, confidence: 0.9, sourceRefs: [] }
          }
        }],
        projection: { sourceRevision: "funding_revision_1" }
      })
    },
    repository: {
      replaceProjection: async (projection) => {
        written = projection;
        return {
          nodes: projection.nodes.length,
          assertions: projection.assertions.length,
          evidence: projection.evidence.length
        };
      }
    },
    now: () => "2026-07-16T00:00:00.000Z"
  });

  const result = await service.projectUsCompany("us_company_1");

  assert.equal(result.ok, true);
  assert.equal(result.sourceRevision, "funding_revision_1");
  assert.equal(written.ownerType, "us_company");
  assert.equal(written.projectorKey, "us_company_funding_v1");
  assert.equal(written.assertions[0].predicate, "company_raised_funding");
});
