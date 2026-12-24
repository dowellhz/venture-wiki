"use strict";

const {
  fetchPersonPublicInfo,
  filterPersonCompanyPages,
  inferQueryIntent
} = require("../ceo/person-ceo-public-pages.js");

const INITIAL_INTENTS = new Set(["company_context", "person_profile"]);
const GROUP_INTENTS = Object.freeze({
  identity: ["company_context", "person_profile"],
  profile: ["person_profile", "company_context"],
  work_experience: ["person_profile", "company_context"],
  education: ["person_academic"],
  news: ["person_media", "company_context"],
  opinion: ["person_media"]
});

function createPersonPublicEnrichmentService({
  crawlerService = null,
  minParsedTextLength = 20,
  clock = () => Date.now()
} = {}) {
  async function collect({
    subject = "",
    queryPlan = [],
    researchPlan = null,
    personName = "",
    personNames = [],
    companyAliases = [],
    context = {}
  } = {}) {
    const startedAtMs = clock();
    const normalizedPlan = normalizeQueryPlan(queryPlan);
    const initialPlan = selectInitialQueries(normalizedPlan);
    const initial = await fetchRound(initialPlan, {
      subject,
      personName,
      personNames,
      companyAliases,
      context
    });
    const coverage = evaluatePageCoverage(researchPlan, initial.usablePages);
    const supplementalPlan = selectSupplementalQueries(normalizedPlan, initialPlan, coverage);
    const supplemental = supplementalPlan.length
      ? await fetchRound(supplementalPlan, {
          subject,
          personName,
          personNames,
          companyAliases,
          context
        })
      : emptyRound();
    const pages = dedupePages([...initial.pages, ...supplemental.pages]);
    const usablePages = dedupePages([...initial.usablePages, ...supplemental.usablePages]);
    const stopReason = resolveStopReason({ supplementalPlan, coverage, usablePages });
    return {
      pages,
      usablePages,
      coverage: evaluatePageCoverage(researchPlan, usablePages),
      rounds: [
        summarizeRound("initial", initialPlan, initial),
        ...(supplementalPlan.length ? [summarizeRound("gap_search", supplementalPlan, supplemental)] : [])
      ],
      durationMs: Math.max(0, clock() - startedAtMs),
      stopReason
    };
  }

  async function fetchRound(plan, options) {
    const startedAtMs = clock();
    const queries = plan.map((item) => item.query);
    const queryIntents = new Map(plan.map((item) => [item.query, item.intent]));
    const result = await fetchPersonPublicInfo({
      crawlerService,
      subject: options.subject,
      queries,
      queryIntents,
      context: options.context
    });
    const pages = Array.isArray(result.pages) ? result.pages : [];
    return {
      pages,
      durationMs: Math.max(0, clock() - startedAtMs),
      usablePages: filterPersonCompanyPages(pages, {
        personName: options.personName,
        personNames: options.personNames,
        companyAliases: options.companyAliases,
        minParsedTextLength
      })
    };
  }

  return { collect };
}

function selectInitialQueries(queryPlan = []) {
  const companyContextItems = queryPlan.filter((item) => item.intent === "company_context");
  const quotedCompanyContext = companyContextItems.filter((item) => quotedContextScore(item.query));
  const relaxedCompanyContext = companyContextItems.filter((item) => !quotedContextScore(item.query));
  const companyContext = uniqueQueryItems([
    ...quotedCompanyContext.slice(0, 2),
    ...relaxedCompanyContext.slice(0, 2),
    ...quotedCompanyContext.slice(2),
    ...relaxedCompanyContext.slice(2)
  ]);
  const profiles = queryPlan.filter((item) => item.intent === "person_profile");
  const preferred = uniqueQueryItems([
    ...companyContext.slice(0, 4),
    ...profiles.slice(0, 4),
    ...companyContext.slice(4),
    ...profiles.slice(4)
  ]).slice(0, 8);
  if (preferred.length) return preferred;
  return queryPlan.filter((item) => !INITIAL_INTENTS.has(item.intent)).slice(0, 8);
}

function quotedContextScore(query = "") {
  return /"[^"]+"\s+"[^"]+"/.test(String(query || "")) ? 1 : 0;
}

function selectSupplementalQueries(queryPlan = [], initialPlan = [], coverage = {}) {
  const used = new Set(initialPlan.map((item) => queryKey(item.query)));
  const neededIntents = new Set(
    Object.entries(coverage)
      .filter(([, status]) => status !== "sufficient")
      .flatMap(([group]) => GROUP_INTENTS[group] || [])
  );
  return queryPlan
    .filter((item) => !used.has(queryKey(item.query)))
    .filter((item) => !neededIntents.size || neededIntents.has(item.intent))
    .slice(0, 10);
}

function evaluatePageCoverage(researchPlan = null, pages = []) {
  const intents = new Set((pages || []).map((page) => page.queryIntent || inferQueryIntent(page.query)));
  const coverage = {};
  for (const group of researchPlan?.groups || []) {
    if (group.status === "sufficient") {
      coverage[group.key] = "sufficient";
      continue;
    }
    const expected = GROUP_INTENTS[group.key] || [];
    coverage[group.key] = expected.some((intent) => intents.has(intent)) ? "weak" : "missing";
  }
  return coverage;
}

function normalizeQueryPlan(queryPlan = []) {
  return uniqueQueryItems((queryPlan || []).map((item) => ({
    query: String(item?.query || item || "").trim(),
    intent: item?.intent || inferQueryIntent(item?.query || item)
  })));
}

function uniqueQueryItems(items = []) {
  const seen = new Set();
  return (items || []).filter((item) => {
    const key = queryKey(item.query);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function queryKey(query = "") {
  return String(query || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function dedupePages(pages = []) {
  const seen = new Set();
  return (pages || []).filter((page) => {
    const key = String(page?.url || page?.title || "").trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function summarizeRound(stage, plan, result) {
  return {
    stage,
    queries: plan.map((item) => item.query),
    queryCount: plan.length,
    pageCount: result.pages.length,
    usablePageCount: result.usablePages.length,
    durationMs: Number(result.durationMs || 0)
  };
}

function emptyRound() {
  return { pages: [], usablePages: [], durationMs: 0 };
}

function resolveStopReason({ supplementalPlan = [], coverage = {}, usablePages = [] } = {}) {
  if (!supplementalPlan.length && Object.values(coverage).every((value) => value === "sufficient")) {
    return "coverage_sufficient_after_initial";
  }
  if (!supplementalPlan.length) return "no_gap_queries_available";
  if (!usablePages.length) return "no_usable_pages";
  return "gap_search_completed";
}

module.exports = {
  createPersonPublicEnrichmentService,
  evaluatePageCoverage,
  resolveStopReason,
  selectInitialQueries,
  selectSupplementalQueries
};
