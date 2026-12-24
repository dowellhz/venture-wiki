const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  createLegalQaEvaluationService,
  evaluateLegalQaCase
} = require("../legal-document/legal-qa-evaluation-service.js");

test("legal QA evaluation passes the default fixture cases", async () => {
  const cases = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "legal-qa-eval-cases.json"), "utf8"));
  const service = createLegalQaEvaluationService();
  const summary = await service.run(cases);
  assert.equal(summary.ok, true);
  assert.equal(summary.passedCount, cases.length);
  assert.deepEqual(summary.failedCaseIds, []);
  assert.ok(summary.statusCounts.grounded >= 1);
  assert.ok(summary.averages.citationCount >= 1);
  assert.ok(summary.averages.candidateSummaryCount >= 1);
});

test("legal QA evaluation rejects missing citations and retrieval observability", () => {
  const result = evaluateLegalQaCase({
    id: "bad-case",
    question: "美元基金哪些投资需要通知？",
    expected: {
      minCitations: 1,
      minHitCount: 1,
      minSelectedFileCount: 1,
      minSelectedHitSummaries: 1,
      minCandidateSummaries: 1,
      requiredTraceFields: ["selectedFileNames", "selectedHitSummaries", "candidateSummaries"],
      requiredAnswerTerms: ["notifiable transaction"],
      requiredAnswerSections: ["结论"],
      forbiddenAnswerPatterns: ["contexts"]
    }
  }, {
    answer: "没有找到依据，contexts 为空。",
    citations: [],
    retrievalTrace: { status: "unknown" }
  });

  assert.equal(result.passed, false);
  const failureIds = result.failures.map((failure) => failure.id);
  assert.ok(failureIds.includes("citation_count"));
  assert.ok(failureIds.includes("trace_hit_count"));
  assert.ok(failureIds.includes("selected_file_count"));
  assert.ok(failureIds.includes("selected_hit_summary_count"));
  assert.ok(failureIds.includes("candidate_summary_count"));
  assert.ok(failureIds.includes("trace_field:selectedFileNames"));
  assert.ok(failureIds.includes("trace_field:selectedHitSummaries"));
  assert.ok(failureIds.includes("trace_field:candidateSummaries"));
  assert.ok(failureIds.includes("answer_term:notifiable transaction"));
  assert.ok(failureIds.includes("answer_section:结论"));
  assert.ok(failureIds.includes("forbidden:contexts"));
});
