"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createContentRecommendationCanaryService,
  normalizeCanarySubjects,
  validateCanarySubject
} = require("../recommendation/content-recommendation-canary-service.js");
const {
  parseArgs,
  parseSubject,
  runCanary
} = require("../scripts/run-content-recommendation-canary.js");

test("content recommendation canary parses explicit subjects and defaults to dry run", () => {
  assert.deepEqual(parseSubject("company_similarity:wiki_entry:entry_1"), {
    recommendationType: "company_similarity",
    subjectRefType: "wiki_entry",
    subjectRefId: "entry_1"
  });
  assert.deepEqual(parseArgs([
    "--subject", "company_similarity:wiki_entry:entry_1",
    "--expected-commit", "a".repeat(40)
  ]), {
    execute: false,
    expectedCommit: "a".repeat(40),
    subjects: [{
      recommendationType: "company_similarity",
      subjectRefType: "wiki_entry",
      subjectRefId: "entry_1"
    }]
  });
});

test("content recommendation canary rejects invalid subject type mappings", () => {
  const result = normalizeCanarySubjects([{
    recommendationType: "company_similarity",
    subjectRefType: "us_company",
    subjectRefId: "company_1"
  }]);

  assert.equal(result.ok, false);
  assert.match(result.error, /requires subject ref type wiki_entry/);
});

test("content recommendation canary validates published domain identity", () => {
  const valid = validateCanarySubject({
    recommendationType: "report_further_reading",
    subjectRefType: "wiki_entry",
    subjectRefId: "report_1"
  }, {
    id: "report_1",
    title: "AI 行业报告",
    type: "行业",
    status: "已发布",
    contentHash: "hash_1"
  });
  const invalid = validateCanarySubject({
    recommendationType: "report_further_reading",
    subjectRefType: "wiki_entry",
    subjectRefId: "company_1"
  }, {
    id: "company_1",
    title: "公司",
    type: "公司",
    status: "已发布"
  });

  assert.equal(valid.ok, true);
  assert.equal(valid.subject.title, "AI 行业报告");
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /requires a published 行业 entry/);
});

test("content recommendation canary dry run performs no writes", async () => {
  let queued = 0;
  const service = createContentRecommendationCanaryService({
    readSubject: async () => ({
      id: "report_1",
      title: "报告",
      type: "行业",
      status: "已发布"
    }),
    recommendationService: {
      enqueue: async () => {
        queued += 1;
        return { ok: true };
      }
    }
  });

  const result = await runCanary({
    service,
    options: {
      execute: false,
      subjects: [{
        recommendationType: "report_further_reading",
        subjectRefType: "wiki_entry",
        subjectRefId: "report_1"
      }]
    },
    output: () => {}
  });

  assert.equal(result.ok, true);
  assert.equal(result.dryRun, true);
  assert.equal(queued, 0);
});

test("content recommendation canary queues only the explicit deduplicated subjects", async () => {
  const queued = [];
  const subject = {
    recommendationType: "company_related_research",
    subjectRefType: "wiki_entry",
    subjectRefId: "company_1"
  };
  const service = createContentRecommendationCanaryService({
    readSubject: async () => ({
      id: "company_1",
      title: "公司",
      type: "公司",
      status: "已发布"
    }),
    recommendationService: {
      enqueue: async (value) => {
        queued.push(value);
        return { ok: true };
      }
    }
  });

  const result = await service.run({
    execute: true,
    subjects: [subject, subject]
  });

  assert.equal(result.ok, true);
  assert.equal(result.subjectCount, 1);
  assert.equal(result.queued, 1);
  assert.equal(queued[0].reason, "production_canary");
});
