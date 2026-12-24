"use strict";

const { createExternalSearchBudget } = require("./external-search-budget.js");
const { canonicalizeSearchResultUrl } = require("../shared/search-result-url.js");

function createExternalSearchObservationService({
  audit,
  createBudget = createExternalSearchBudget,
  limits = {},
  limitsByScope = {},
  now = () => Date.now()
} = {}) {
  async function run({ scope, subject, queries = [], context = {} } = {}, task) {
    const inheritedBudget = context.externalSearchBudget;
    const budget = inheritedBudget || createBudget({
      limits: resolveScopeLimits(limits, limitsByScope, scope),
      mode: "observe"
    });
    const observedContext = {
      ...context,
      externalSearchBudget: budget,
      externalSearchScope: String(scope || "external_search")
    };
    const startedAt = now();
    let result;
    let error;
    try {
      result = await task(observedContext);
      return result;
    } catch (caught) {
      error = caught;
      throw caught;
    } finally {
      if (!inheritedBudget) {
        const baseline = buildBaseline({
          scope,
          subject,
          queries,
          result,
          error,
          elapsedMs: Math.max(0, now() - startedAt),
          budget
        });
        try {
          await audit?.record?.("crawler.external_search.baseline", baseline);
        } catch (recordError) {
          context.reportProgress?.({
            stage: "external-search-observability",
            message: "外部搜索已完成，但基线审计写入失败",
            detail: String(recordError?.message || recordError).slice(0, 500)
          });
        }
      }
    }
  }

  return { run };
}

function buildBaseline({
  scope,
  subject,
  queries,
  result,
  error,
  elapsedMs,
  budget
}) {
  const pages = Array.isArray(result?.pages) ? result.pages : [];
  const hydratedPages = pages.filter((page) => String(page?.rawText || "").trim());
  const canonicalUrls = new Set(
    pages.map((page) => (
      page?.canonicalUrl || canonicalizeSearchResultUrl(page?.url)
    )).filter(Boolean)
  );
  const intendedFields = uniqueStrings(
    queries.flatMap((item) => item?.intendedFields || item?.fields || item?.field || [])
  );
  const hydratedIntendedFields = uniqueStrings(
    hydratedPages.flatMap((page) => page?.intendedFields || page?.fields || page?.field || [])
  ).filter((field) => intendedFields.includes(field));
  const uncoveredIntendedFields = intendedFields.filter(
    (field) => !hydratedIntendedFields.includes(field)
  );
  const budgetSnapshot = budget.snapshot();
  return {
    actor: "外部搜索基线",
    scope: String(scope || "external_search"),
    subject: String(subject || "").slice(0, 200),
    queryCount: budgetSnapshot.usage.queries || uniqueQueries(queries).length,
    queryGroups: Array.from(new Set(queries.map((item) => (
      item?.researchGroup || item?.group || item?.section || item?.key
    )).filter(Boolean))),
    intendedFields,
    hydratedIntendedFields,
    uncoveredIntendedFields,
    intendedFieldCoverageRate: intendedFields.length
      ? Number((hydratedIntendedFields.length / intendedFields.length).toFixed(4))
      : null,
    resultPages: pages.length,
    uniqueResultUrls: canonicalUrls.size,
    hydratedResultPages: hydratedPages.length,
    resultTextBytes: hydratedPages.reduce((sum, page) => (
      sum + Buffer.byteLength(String(page.rawText || ""), "utf8")
    ), 0),
    providers: Array.from(new Set([
      ...(Array.isArray(result?.providers) ? result.providers : []),
      ...pages.map((page) => page?.provider)
    ].filter(Boolean))),
    elapsedMs,
    status: error ? "error" : "ok",
    error: error ? String(error.message || error).slice(0, 500) : "",
    budget: budgetSnapshot
  };
}

function resolveScopeLimits(limits = {}, limitsByScope = {}, scope = "") {
  const scopeLimits = limitsByScope?.[String(scope || "").trim()] || {};
  return { ...limits, ...scopeLimits };
}

function uniqueQueries(queries = []) {
  return Array.from(new Set(
    (queries || []).map((item) => String(item?.query || item || "").trim()).filter(Boolean)
  ));
}

function uniqueStrings(values = []) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [values])
      .map((value) => String(value || "").trim())
      .filter(Boolean)
  ));
}

module.exports = {
  buildBaseline,
  createExternalSearchObservationService,
  resolveScopeLimits
};
