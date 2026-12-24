"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPersonPublicEnrichmentService,
  selectInitialQueries
} = require("../person/research/person-public-enrichment-service.js");

test("person public enrichment runs a second round for uncovered field groups", async () => {
  const calls = [];
  const service = createPersonPublicEnrichmentService({
    crawlerService: {
      fetchCompanyInfoByQueries: async (_subject, queries) => {
        calls.push(queries);
        if (calls.length === 1) {
          return {
            pages: [{
              url: "https://example.com/profile",
              title: "孙天祥 Analemma 简介",
              rawText: "孙天祥是 Analemma 创始人兼 CEO。",
              query: queries[0]
            }]
          };
        }
        return {
          pages: [{
            url: "https://university.example/education",
            title: "孙天祥教育经历",
            rawText: "孙天祥在复旦大学获得博士学位，后创办 Analemma。",
            query: queries[0]
          }]
        };
      }
    },
    minParsedTextLength: 10
  });
  const queryPlan = [
    { query: "\"孙天祥\" \"Analemma\" CEO", intent: "company_context" },
    { query: "\"孙天祥\" \"Analemma\" 简介", intent: "person_profile" },
    { query: "\"孙天祥\" \"Analemma\" 教育经历", intent: "person_academic" }
  ];
  const result = await service.collect({
    subject: "孙天祥 Analemma",
    queryPlan,
    researchPlan: {
      groups: [
        { key: "identity", status: "sufficient" },
        { key: "profile", status: "weak" },
        { key: "education", status: "missing" }
      ]
    },
    personName: "孙天祥",
    personNames: ["孙天祥"],
    companyAliases: ["Analemma"]
  });

  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], ["\"孙天祥\" \"Analemma\" 教育经历"]);
  assert.equal(result.rounds[0].stage, "initial");
  assert.equal(result.rounds[1].stage, "gap_search");
  assert.equal(result.usablePages.length, 2);
  assert.equal(result.coverage.education, "weak");
});

test("person public enrichment initial round prioritizes identity and profile queries", () => {
  const selected = selectInitialQueries([
    { query: "education", intent: "person_academic" },
    { query: "company", intent: "company_context" },
    { query: "profile", intent: "person_profile" }
  ]);

  assert.deepEqual(selected.map((item) => item.query), ["company", "profile"]);
});
