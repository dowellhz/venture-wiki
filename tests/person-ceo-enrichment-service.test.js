const { assertTextFragment } = require("./helpers/text-assertions.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPersonCeoEnrichmentService,
  buildPersonCompanyQueries,
  buildPersonQueryPlan,
  buildRelaxedPersonCompanyQueries,
  pageMatchesPersonCompany,
  filterPersonCompanyPages
} = require("../person/ceo/person-ceo-enrichment-service.js");
const { sourceTypeFromPage } = require("../person/ceo/person-ceo-public-pages.js");
const publicPages = require("../person/ceo/person-ceo-public-pages.js");

test("person CEO enrichment service re-exports public page helpers unchanged", () => {
  const input = {
    personName: "张立华",
    companyName: "飞捷科思",
    companyAliases: ["飞捷科思智能科技"],
    role: "CEO"
  };

  assert.deepEqual(buildPersonQueryPlan(input), publicPages.buildPersonQueryPlan(input));
  assert.deepEqual(buildRelaxedPersonCompanyQueries(input), publicPages.buildRelaxedPersonCompanyQueries(input));
  assert.deepEqual(buildPersonCompanyQueries(input), publicPages.buildPersonCompanyQueries(input));
  assert.equal(pageMatchesPersonCompany({
    title: "张立华个人主页",
    rawText: "张立华，清华大学硕士，曾任百度工程师。"
  }, {
    personName: "张立华",
    companyAliases: ["飞捷科思"],
    minParsedTextLength: 10
  }), publicPages.pageMatchesPersonCompany({
    title: "张立华个人主页",
    rawText: "张立华，清华大学硕士，曾任百度工程师。"
  }, {
    personName: "张立华",
    companyAliases: ["飞捷科思"],
    minParsedTextLength: 10
  }));
});

test("person CEO public pages classify career and academic sources", () => {
  assert.equal(sourceTypeFromPage({ url: "https://www.linkedin.com/in/example" }), "career_profile");
  assert.equal(sourceTypeFromPage({ url: "https://cs.example.edu/people/example" }), "career_profile");
  assert.equal(sourceTypeFromPage({ url: "https://orcid.org/0000-0001" }), "academic");
});

test("person CEO enrichment queries always include company context", () => {
  const queries = buildPersonCompanyQueries({
    personName: "张立华",
    companyName: "飞捷科思",
    companyAliases: ["飞捷科思智能科技"],
    role: "CEO"
  });

  assert.ok(queries.length > 0);
  assert.ok(queries.some((query) => query === "\"张立华\" 履历" || query === "\"张立华\" 简介"));
  assert.ok(queries.some((query) => query.includes("\"张立华\"") && query.includes("\"飞捷科思\"")));
  assert.ok(queries.some((query) => query.includes("张立华 飞捷科思")));
  assert.equal(queries.some((query) => query.includes("张立华") && !/飞捷科思/.test(query)), true);
});

test("person CEO query plan marks person-only and company-context intents", () => {
  const plan = buildPersonQueryPlan({
    personName: "张立华",
    companyName: "飞捷科思",
    role: "CEO"
  });

  assert.equal(plan[0].intent, "person_profile");
  assert.ok(plan.some((item) => item.intent === "person_academic" && item.query.includes("教育经历")));
  assert.ok(plan.some((item) => item.intent === "company_context" && item.query.includes("飞捷科思")));
});

test("person CEO page filter keeps person-independent pages before company context", () => {
  const pages = filterPersonCompanyPages([
    {
      title: "飞捷科思团队",
      url: "https://example.com/company",
      queryIntent: "company_context",
      rawText: "张立华现任飞捷科思 CEO。"
    },
    {
      title: "张立华个人主页",
      url: "https://example.com/profile",
      queryIntent: "person_profile",
      rawText: "张立华，清华大学硕士，曾任百度工程师。"
    }
  ], {
    personName: "张立华",
    companyAliases: ["飞捷科思"],
    minParsedTextLength: 10
  });

  assert.equal(pages[0].url, "https://example.com/profile");
});

test("person CEO enrichment accepts person-only pages as weak context", () => {
  assert.equal(pageMatchesPersonCompany({
    title: "张立华 个人主页",
    rawText: "张立华，清华大学硕士，曾任百度工程师。"
  }, {
    personName: "张立华",
    companyAliases: ["飞捷科思"],
    minParsedTextLength: 10
  }), true);

  assert.equal(pageMatchesPersonCompany({
    title: "飞捷科思管理团队",
    rawText: "张立华现任飞捷科思 CEO。"
  }, {
    personName: "张立华",
    companyAliases: ["飞捷科思"],
    minParsedTextLength: 10
  }), true);

  assert.equal(pageMatchesPersonCompany({
    title: "Tianxiang Sun - Profile",
    rawText: "Tianxiang Sun is Founder & CEO at Analemma AI."
  }, {
    personName: "孙天祥",
    personNames: ["孙天祥", "Tianxiang Sun"],
    companyAliases: ["Analemma", "Analemma AI"],
    minParsedTextLength: 10
  }), true);
});

test("person CEO enrichment writes strong and person-only matched evidence", async () => {
  let state = {
    entries: [
      {
        id: "person_1",
        type: "人物",
        title: "张立华",
        status: "已发布",
        personProfile: {
          currentTitle: "CEO",
          currentCompanies: ["飞捷科思"],
          companyRelations: [{ companyEntryId: "company_1", companyId: "company_1", companyName: "飞捷科思", role: "CEO" }]
        },
        personFacts: [{
          id: "old_news_role",
          personId: "person_xu",
          factType: "current_role",
          status: "accepted",
          confidence: 0.62,
          normalizedValue: { organization: "星辰天合", role: "联合创始人兼 CEO", sourceName: "新闻" },
          value: { organization: "星辰天合", role: "联合创始人兼 CEO", sourceName: "新闻" }
        }],
        evidence: [],
        sections: {}
      },
      {
        id: "company_1",
        type: "公司",
        title: "飞捷科思",
        status: "已发布",
        companyAliases: ["飞捷科思智能科技"]
      }
    ]
  };
  const searched = [];
  const service = createPersonCeoEnrichmentService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    crawlerService: {
      fetchCompanyInfoByQueries: async (subject, queries) => {
        searched.push({ subject, queries });
        return {
          pages: [
            { title: "张立华个人主页", url: "https://example.com/a", rawText: "张立华，清华大学硕士，曾任百度工程师。" },
            { title: "飞捷科思团队", url: "https://example.com/b", rawText: "张立华现任飞捷科思 CEO，并表示物理AI需要仿真数据。" }
          ]
        };
      }
    },
    personFactCleaner: {
      cleanFacts: async ({ facts }) => {
        const evidenceIds = (facts || []).flatMap((fact) => fact.evidenceIds || []).slice(0, 1);
        return [
          ...facts,
          {
          id: "fact_ai_opinion",
          personId: "person_1",
          factType: "opinion",
          status: "accepted",
          confidence: 0.8,
          value: { summary: "张立华认为物理 AI 需要仿真数据。", url: "https://example.com/b", sourceName: "飞捷科思团队" },
          normalizedValue: { summary: "张立华认为物理 AI 需要仿真数据。", url: "https://example.com/b", sourceName: "飞捷科思团队" },
          evidenceIds
          }
        ];
      }
    },
    appendAuditEvent: async () => {},
    recordEntryVersionFromState: async () => null,
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`,
    minParsedTextLength: 10
  });

  const result = await service.enrichPersonFromJob({
    jobId: "job_person_enrich_person_1_company_1",
    personId: "person_1",
    personName: "张立华",
    companyId: "company_1",
    companyName: "飞捷科思",
    companyAliases: ["飞捷科思智能科技"],
    role: "CEO"
  });

  const person = state.entries.find((entry) => entry.id === "person_1");
  assert.equal(result.ok, true);
  assert.equal(result.usablePages, 2);
  assert.ok(searched[0].queries.some((query) => query.includes("\"张立华\"") && query.includes("\"飞捷科思")));
  assert.ok(searched[0].queries.some((query) => query.includes("张立华 飞捷科思")));
  assert.equal(person.evidence.length, 2);
  assert.equal(person.evidence.some((item) => item.meta?.matchedBy === "person_only"), true);
  assert.equal(person.personFacts.some((fact) => fact.factType === "opinion" && fact.status === "accepted"), true);
  assert.equal(person.personFacts.some((fact) => fact.factType === "education" && fact.status === "accepted"), false);
  assert.equal(person.personFacts.some((fact) => fact.factType === "current_role" && fact.normalizedValue?.organization === "其他公司"), false);
  assert.equal(person.sections.发表观点, undefined);
  assert.match(person.sections.观点与成果, /物理 AI 需要仿真数据/);
  assertTextFragment(person.sections.公开链接, "https://example.com/b");
  assert.equal(person.personFacts.some((fact) => fact.status === "pending"), false);
  assert.equal(person.personProfile.dataStatus, "enriched");
  assert.equal(person.personEnrichmentJobs[0].status, "published");
});

test("person CEO enrichment can use injected state adapter without direct full-state access", async () => {
  let state = {
    entries: [
      {
        id: "person_adapter",
        type: "人物",
        title: "周七",
        status: "已发布",
        personProfile: {
          currentTitle: "CEO",
          currentCompanies: ["衡远智能"],
          companyRelations: [{ companyEntryId: "company_adapter", companyId: "company_adapter", companyName: "衡远智能", role: "CEO" }]
        },
        personFacts: [],
        evidence: [],
        sections: {}
      },
      {
        id: "company_adapter",
        type: "公司",
        title: "衡远智能",
        status: "已发布"
      }
    ]
  };
  const writes = [];
  const service = createPersonCeoEnrichmentService({
    readState: async () => { throw new Error("readState should not be called"); },
    writeState: async () => { throw new Error("writeState should not be called"); },
    personCeoEnrichmentStateAdapter: {
      readStateForStart: async () => JSON.parse(JSON.stringify(state)),
      writeStartedState: async (next) => {
        writes.push("started");
        state = JSON.parse(JSON.stringify(next));
      },
      readLatestState: async () => JSON.parse(JSON.stringify(state)),
      writeCompletedState: async (next) => {
        writes.push("completed");
        state = JSON.parse(JSON.stringify(next));
      }
    },
    crawlerService: {
      fetchCompanyInfoByQueries: async () => ({ pages: [] })
    },
    appendAuditEvent: async () => {},
    recordEntryVersionFromState: async () => null,
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`,
    minParsedTextLength: 10
  });

  const result = await service.enrichPersonFromJob({
    jobId: "job_person_enrich_person_adapter_company_adapter",
    personId: "person_adapter",
    personName: "周七",
    companyId: "company_adapter",
    companyName: "衡远智能",
    role: "CEO"
  });

  assert.equal(result.ok, true);
  assert.deepEqual(writes, ["started", "completed"]);
  assert.equal(state.entries.find((entry) => entry.id === "person_adapter").personEnrichmentJobs[0].status, "low_coverage");
});
