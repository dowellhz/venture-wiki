"use strict";

function createLegalQaEvaluationService({ askLegalQuestion = null } = {}) {
  async function run(cases = []) {
    const results = [];
    for (const qaCase of cases) {
      const actual = askLegalQuestion
        ? await askLegalQuestion(qaCase)
        : (qaCase.actual || qaCase.result || {});
      results.push(evaluateLegalQaCase(qaCase, actual));
    }
    return summarizeLegalQaEvaluation(results);
  }

  return { run };
}

function evaluateLegalQaCase(qaCase = {}, actual = {}) {
  const normalized = normalizeActual(actual);
  const expected = qaCase.expected || {};
  const failures = [];

  requireTerms(failures, "answer_term", normalized.answer, expected.requiredAnswerTerms || []);
  requireAnswerSections(failures, normalized.answer, expected.requiredAnswerSections || []);
  forbidPatterns(failures, normalized.answer, expected.forbiddenAnswerPatterns || []);
  requireMinimum(failures, "citation_count", normalized.citations.length, expected.minCitations);
  requireMinimum(failures, "trace_hit_count", Number(normalized.retrievalTrace.hitCount || normalized.retrievalTrace.originalHitCount || 0), expected.minHitCount);
  requireMinimum(failures, "trace_candidate_count", Number(normalized.retrievalTrace.candidateChunkCount || 0), expected.minCandidateChunkCount);
  requireArrayMinimum(failures, "selected_file_count", normalized.retrievalTrace.selectedFileNames, expected.minSelectedFileCount);
  requireArrayMinimum(failures, "selected_hit_summary_count", normalized.retrievalTrace.selectedHitSummaries, expected.minSelectedHitSummaries);
  requireArrayMinimum(failures, "candidate_summary_count", normalized.retrievalTrace.candidateSummaries, expected.minCandidateSummaries);
  requireAny(failures, "trace_status", normalized.retrievalTrace.status || "", expected.allowedTraceStatuses || expected.requiredTraceStatuses || []);
  requireTraceFields(failures, normalized.retrievalTrace, expected.requiredTraceFields || []);
  requireSelectedFiles(failures, normalized.retrievalTrace, expected.requiredSelectedFileNames || []);
  requireCitationSources(failures, normalized.citations, expected.requiredCitationSources || []);

  return {
    caseId: qaCase.id || qaCase.caseId || normalized.question || "legal-qa-case",
    question: qaCase.question || normalized.question || "",
    passed: failures.length === 0,
    failures,
    metrics: {
      answerLength: normalized.answer.length,
      citationCount: normalized.citations.length,
      traceStatus: normalized.retrievalTrace.status || "",
      hitCount: Number(normalized.retrievalTrace.hitCount || normalized.retrievalTrace.originalHitCount || 0),
      candidateChunkCount: Number(normalized.retrievalTrace.candidateChunkCount || 0),
      selectedFileNames: normalized.retrievalTrace.selectedFileNames || [],
      selectedHitSummaryCount: Array.isArray(normalized.retrievalTrace.selectedHitSummaries) ? normalized.retrievalTrace.selectedHitSummaries.length : 0,
      candidateSummaryCount: Array.isArray(normalized.retrievalTrace.candidateSummaries) ? normalized.retrievalTrace.candidateSummaries.length : 0
    }
  };
}

function summarizeLegalQaEvaluation(results = []) {
  const failedCaseIds = results.filter((result) => !result.passed).map((result) => result.caseId);
  const statusCounts = {};
  for (const result of results) {
    const status = result.metrics.traceStatus || "unknown";
    statusCounts[status] = (statusCounts[status] || 0) + 1;
  }
  return {
    ok: results.every((result) => result.passed),
    passedCount: results.filter((result) => result.passed).length,
    failedCount: results.filter((result) => !result.passed).length,
    totalCount: results.length,
    failedCaseIds,
    statusCounts,
    averages: {
      citationCount: averageMetric(results, "citationCount"),
      hitCount: averageMetric(results, "hitCount"),
      candidateChunkCount: averageMetric(results, "candidateChunkCount"),
      selectedHitSummaryCount: averageMetric(results, "selectedHitSummaryCount"),
      candidateSummaryCount: averageMetric(results, "candidateSummaryCount")
    },
    results
  };
}

function averageMetric(results = [], metricName = "") {
  if (!results.length) return 0;
  const total = results.reduce((sum, result) => sum + Number(result.metrics?.[metricName] || 0), 0);
  return Number((total / results.length).toFixed(2));
}

function normalizeActual(actual = {}) {
  const payload = actual.payload || actual.data || actual;
  const message = payload.message || payload.assistantMessage || {};
  return {
    question: payload.question?.content || payload.question || "",
    answer: String(payload.answer || message.answer || message.content || ""),
    citations: Array.isArray(payload.citations) ? payload.citations : (Array.isArray(message.citations) ? message.citations : []),
    retrievalTrace: payload.retrievalTrace || message.retrievalTrace || {}
  };
}

function requireTerms(failures, prefix, text = "", terms = []) {
  const haystack = String(text || "").toLowerCase();
  terms.forEach((term) => {
    if (!haystack.includes(String(term || "").toLowerCase())) {
      failures.push({ id: `${prefix}:${term}`, reason: `回答缺少必要术语：${term}` });
    }
  });
}

function requireAnswerSections(failures, text = "", sections = []) {
  const normalized = String(text || "").replace(/\s+/g, " ").trim();
  sections.forEach((section) => {
    const label = String(section || "").trim();
    if (!label) return;
    const pattern = new RegExp(`(?:^|[#\\s：:])${escapeRegExp(label)}(?:\\s|：|:|$)`, "i");
    if (!pattern.test(normalized)) {
      failures.push({ id: `answer_section:${label}`, reason: `回答缺少必要段落：${label}` });
    }
  });
}

function forbidPatterns(failures, text = "", patterns = []) {
  patterns.forEach((pattern) => {
    const regex = new RegExp(pattern, "i");
    if (regex.test(text)) failures.push({ id: `forbidden:${pattern}`, reason: `回答包含禁止文本：${pattern}` });
  });
}

function requireMinimum(failures, id, actual, expected) {
  if (!Number.isFinite(Number(expected))) return;
  if (Number(actual) < Number(expected)) {
    failures.push({ id, reason: `${id} ${actual} 小于要求 ${expected}` });
  }
}

function requireArrayMinimum(failures, id, actual, expected) {
  if (!Number.isFinite(Number(expected))) return;
  const count = Array.isArray(actual) ? actual.length : 0;
  if (count < Number(expected)) {
    failures.push({ id, reason: `${id} ${count} 小于要求 ${expected}` });
  }
}

function requireAny(failures, id, actual, expectedValues = []) {
  if (!expectedValues.length) return;
  if (!expectedValues.includes(actual)) {
    failures.push({ id, reason: `${id} ${actual || "empty"} 不在允许范围：${expectedValues.join(", ")}` });
  }
}

function requireTraceFields(failures, trace = {}, fields = []) {
  fields.forEach((field) => {
    if (trace[field] === undefined || trace[field] === null) {
      failures.push({ id: `trace_field:${field}`, reason: `retrievalTrace 缺少字段：${field}` });
    }
  });
}

function requireSelectedFiles(failures, trace = {}, names = []) {
  if (!names.length) return;
  const selectedNames = (trace.selectedFileNames || []).map((name) => String(name || "").toLowerCase());
  names.forEach((name) => {
    if (!selectedNames.some((selected) => selected.includes(String(name || "").toLowerCase()))) {
      failures.push({ id: `selected_file:${name}`, reason: `检索命中文件缺少：${name}` });
    }
  });
}

function requireCitationSources(failures, citations = [], sources = []) {
  if (!sources.length) return;
  const text = citations.map((citation) => [
    citation.fileName,
    citation.filename,
    citation.title,
    citation.url,
    citation.fileId
  ].filter(Boolean).join(" ")).join(" ").toLowerCase();
  sources.forEach((source) => {
    if (!text.includes(String(source || "").toLowerCase())) {
      failures.push({ id: `citation_source:${source}`, reason: `引用来源缺少：${source}` });
    }
  });
}

function escapeRegExp(value = "") {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  createLegalQaEvaluationService,
  evaluateLegalQaCase,
  summarizeLegalQaEvaluation
};
