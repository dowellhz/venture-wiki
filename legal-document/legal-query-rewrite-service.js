"use strict";

function createLegalQueryRewriteService({
  legalQueryRewriter = null,
  legalModelAnswerer = null,
  now = () => new Date().toISOString()
} = {}) {
  async function rewrite({ question = "", files = [], history = [] } = {}) {
    const source = legalQueryRewriter || legalModelAnswerer;
    if (!source?.rewriteQuestion) {
      return buildRewriteResult({ question, status: "fallback", engine: "local", files, now });
    }
    try {
      const result = await source.rewriteQuestion({
        question,
        history,
        jurisdictions: summarizeJurisdictions(files)
      });
      const rewrittenQuestion = cleanText(result.rewrittenQuestion || result.query || result.question);
      if (!rewrittenQuestion) return buildRewriteResult({ question, status: "fallback", engine: "local", files, now });
      const jurisdictionCounts = summarizeJurisdictions(files);
      const queryPlan = normalizeQueryPlan(result.queryPlan);
      const queries = buildRetrievalQueries({ question, rewrittenQuestion, queryPlan });
      return {
        query: queries.join(" "),
        queries,
        queryPlan,
        status: "rewritten",
        engine: result.engine || "legal-model",
        checkedAt: now(),
        jurisdictionCounts,
        queryExpansionApplied: queries.length > 1
      };
    } catch (error) {
      return buildRewriteResult({
        question,
        status: "fallback",
        engine: "local",
        files,
        now,
        error: error.message || String(error)
      });
    }
  }

  return { rewrite };
}

function buildRewriteResult({ question = "", status = "fallback", engine = "local", files = [], now = () => new Date().toISOString(), error = "" } = {}) {
  const jurisdictionCounts = summarizeJurisdictions(files);
  const queryPlan = normalizeQueryPlan();
  const queries = buildRetrievalQueries({ question, rewrittenQuestion: question, queryPlan });
  return {
    query: queries.join(" "),
    queries,
    queryPlan,
    status,
    engine,
    checkedAt: now(),
    jurisdictionCounts,
    queryExpansionApplied: false,
    error
  };
}

function summarizeJurisdictions(files = []) {
  return files.reduce((counts, file) => {
    const key = file.jurisdiction === "us" ? "us" : "cn";
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, { cn: 0, us: 0 });
}

function cleanText(value = "") {
  return String(value || "").trim();
}

function buildRetrievalQueries({ question = "", rewrittenQuestion = "", queryPlan = {} } = {}) {
  const planQuery = [
    ...normalizeStringArray(queryPlan.entities),
    ...normalizeStringArray(queryPlan.relations),
    ...normalizeStringArray(queryPlan.jurisdictions),
    ...normalizeStringArray(queryPlan.legalIssues),
    ...normalizeStringArray(queryPlan.documentHints)
  ].join(" ");
  return Array.from(new Set([question, rewrittenQuestion, planQuery].map(cleanText).filter(Boolean))).slice(0, 5);
}

function normalizeQueryPlan(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  return {
    entities: normalizeStringArray(source.entities),
    relations: normalizeStringArray(source.relations),
    jurisdictions: normalizeStringArray(source.jurisdictions),
    legalIssues: normalizeStringArray(source.legalIssues),
    documentHints: normalizeStringArray(source.documentHints),
    ambiguities: normalizeStringArray(source.ambiguities)
  };
}

function normalizeStringArray(value) {
  return (Array.isArray(value) ? value : []).map(cleanText).filter(Boolean).slice(0, 12);
}

module.exports = {
  createLegalQueryRewriteService,
  summarizeJurisdictions,
  buildRetrievalQueries,
  normalizeQueryPlan
};
