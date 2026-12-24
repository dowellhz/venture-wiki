const assert = require("node:assert/strict");
const test = require("node:test");

const { createPersonQualityBackfillService } = require("../person/person-quality-backfill-service.js");

test("person quality backfill cleans links, marks low coverage and inherits company industry", () => {
  const service = createPersonQualityBackfillService({
    now: () => "2026-07-09T00:00:00.000Z",
    personFactModel: {
      buildSectionsFromFacts: (entry) => ({ ...(entry.sections || {}), 人物简介: "基于事实重建的人物简介" }),
      buildProfileSummary: () => "基于事实重建的摘要",
      updateProfileFromFacts: () => ({ currentIdentity: "CEO" })
    }
  });
  const state = {
    entries: [
      {
        id: "company_1",
        type: "公司",
        title: "示例科技",
        industryCategories: [{ level1: "AI", level2: "企业服务" }]
      },
      {
        id: "person_1",
        type: "人物",
        title: "张三",
        summary: "示例科技 CEO",
        personFacts: [{ type: "work", value: "CEO" }],
        sections: {
          工作经历: "示例科技 CEO",
          公开链接: "官网 · https://example.com/profile?utm=1\n重复 · https://example.com/profile?utm=2"
        },
        personProfile: {
          industryCategories: [{ level1: "一级类目", level2: "所属行业" }],
          companyRelations: [{ companyEntryId: "company_1" }]
        }
      }
    ]
  };

  const summary = service.backfillPeople(state, {
    lowCoverageByPersonId: new Map([["person_1", { facts: 2, jobId: "job_person_enrich_1" }]]),
    companyLookup: service.buildCompanyLookup(state.entries)
  });

  const person = state.entries[1];
  assert.equal(summary.changedPeople, 1);
  assert.equal(summary.cleanedPublicLinks, 1);
  assert.equal(summary.normalizedCurrentWork, 1);
  assert.equal(summary.inheritedIndustry, 1);
  assert.equal(person.summary, "基于事实重建的摘要");
  assert.equal(person.personProfile.coverageStatus, "low_coverage");
  assert.deepEqual(person.personProfile.industryCategories, [{ level1: "AI", level2: "企业服务" }]);
  assert.match(person.sections.公开链接, /example\.com\/profile\?utm=1/);
  assert.doesNotMatch(person.sections.公开链接, /utm=2/);
  assert.match(person.sections.工作经历, /当前任职/);
  assert.equal(person.companyIntro, "");
});

test("person quality backfill marks completed bulk enrichment jobs with low facts", () => {
  const service = createPersonQualityBackfillService({
    now: () => "2026-07-09T00:00:00.000Z",
    personFactModel: {
      buildSectionsFromFacts: () => ({}),
      buildProfileSummary: () => "",
      updateProfileFromFacts: () => ({})
    }
  });
  const result = service.backfillLowCoverageJobs([
    {
      id: "job_person_enrich_1",
      status: "completed",
      payload: { source: "bulk-ceo-enrichment", personId: "person_1" },
      result: { facts: 2 }
    },
    {
      id: "job_person_enrich_2",
      status: "completed",
      payload: { source: "bulk-ceo-enrichment", personId: "person_2" },
      result: { facts: 4 }
    }
  ]);

  assert.equal(result.changed, 1);
  assert.equal(result.jobs[0].result.lowCoverage, true);
  assert.equal(result.jobs[0].result.coverageStatus, "low_coverage");
  assert.equal(result.jobs[1].result.lowCoverage, undefined);
  assert.deepEqual([...service.buildLowCoverageByPersonId(result.jobs).keys()], ["person_1"]);
});
