const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPersonCeoEnrichmentService,

} = require("../person/ceo/person-ceo-enrichment-service.js");
test("person CEO enrichment prefers generic configured search before company-strict search", async () => {
  let state = {
    entries: [
      {
        id: "person_1",
        type: "人物",
        title: "孙天祥",
        status: "已发布",
        personProfile: {
          currentTitle: "创始人兼 CEO",
          currentCompanies: ["Analemma"],
          companyRelations: [{ companyEntryId: "company_1", companyId: "company_1", companyName: "Analemma", role: "创始人兼 CEO" }]
        },
        personFacts: [],
        evidence: [],
        sections: {}
      },
      {
        id: "company_1",
        type: "公司",
        title: "Analemma",
        status: "已发布"
      }
    ]
  };
  let strictCalled = false;
  const configuredCalls = [];
  const service = createPersonCeoEnrichmentService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    crawlerService: {
      fetchConfiguredSearchInfo: async (subject, queries, context) => {
        configuredCalls.push({ subject, queries, context });
        return {
          pages: [
            {
              title: "Tianxiang Sun (孙天祥)",
              url: "https://txsun1997.github.io/",
              query: "\"孙天祥\" 个人主页",
              searchSummary: "孙天祥，Analemma 创始人兼 CEO。",
              rawText: "孙天祥，Analemma 创始人兼 CEO。"
            }
          ]
        };
      },
      fetchCompanyInfoByQueries: async () => {
        strictCalled = true;
        return { pages: [] };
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
    personName: "孙天祥",
    companyId: "company_1",
    companyName: "Analemma",
    role: "创始人兼 CEO"
  });

  assert.equal(result.ok, true);
  assert.equal(strictCalled, false);
  assert.equal(configuredCalls.length, 2);
  assert.equal(configuredCalls[0].context.queryLimit, 8);
  assert.equal(configuredCalls[1].context.queryLimit, 10);
  assert.equal(typeof configuredCalls[0].context.searchCheckpoint.run, "function");
  assert.equal(configuredCalls[0].context.searchCheckpoint.run, configuredCalls[1].context.searchCheckpoint.run);
  assert.ok(configuredCalls[0].queries.some((query) => query.includes("\"孙天祥\"") && !query.includes("Analemma")));
  assert.ok(configuredCalls[0].queries.some((query) => query.includes("孙天祥 Analemma")));
  const person = state.entries.find((entry) => entry.id === "person_1");
  assert.equal(person.evidence.length, 1);
  assert.equal(person.evidence[0].meta.queryIntent, "person_profile");
});

test("person CEO enrichment preserves verified person data status", async () => {
  let state = {
    entries: [
      {
        id: "person_1",
        type: "人物",
        title: "胥昕",
        status: "已发布",
        personProfile: {
          dataStatus: "verified",
          currentTitle: "联合创始人兼 CEO",
          currentCompanies: ["星辰天合"],
          companyRelations: [{ companyEntryId: "company_1", companyId: "company_1", companyName: "星辰天合", role: "联合创始人兼 CEO" }]
        },
        personFacts: [],
        evidence: [],
        sections: {}
      },
      {
        id: "company_1",
        type: "公司",
        title: "星辰天合",
        status: "已发布",
        companyAliases: ["XSKY"]
      }
    ]
  };
  const service = createPersonCeoEnrichmentService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    crawlerService: {
      fetchCompanyInfoByQueries: async () => ({ pages: [] })
    },
    appendAuditEvent: async () => {},
    recordEntryVersionFromState: async () => null,
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`,
    minParsedTextLength: 10
  });

  await service.enrichPersonFromJob({
    jobId: "job_person_enrich_person_1_company_1",
    personId: "person_1",
    personName: "胥昕",
    companyId: "company_1",
    companyName: "星辰天合",
    role: "联合创始人兼 CEO"
  });

  assert.equal(state.entries.find((entry) => entry.id === "person_1").personProfile.dataStatus, "verified");
});
