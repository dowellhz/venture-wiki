const { canonicalizeSearchResultUrl } = require("../shared/search-result-url.js");
const { normalizeExternalSearchQueries } = require("./external-search-contract.js");

function readPositiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function buildCompanySearchQueries(companyName, companySearchIntents = []) {
  const variants = buildCompanyNameVariants(companyName);
  const queries = [];
  for (const variant of variants) {
    for (const item of companySearchIntents) {
      queries.push({
        key: item.key,
        companyVariant: variant,
        query: item.query.replace("{company}", variant)
      });
    }
  }
  return queries.slice(0, 18);
}

function buildCompanyNameVariants(companyName) {
  const compact = String(companyName || "").replace(/\s+/g, "").trim();
  const variants = [companyName, compact];
  const suffixes = ["机器人", "智能", "科技", "公司", "有限责任公司", "有限公司"];
  for (const suffix of suffixes) {
    if (compact.endsWith(suffix) && compact.length > suffix.length + 1) variants.push(compact.slice(0, -suffix.length));
  }
  const pinyinHint = buildPinyinDomainHint(compact);
  if (pinyinHint) variants.push(pinyinHint);
  return Array.from(new Set(variants.map((item) => String(item || "").trim()).filter(Boolean))).slice(0, 3);
}

function buildPinyinDomainHint(companyName) {
  const hints = {
    自变量机器人: "zibianliang robot",
    自变量: "zibianliang"
  };
  return hints[companyName] || "";
}

function normalizeQueryItems(queryItems, fallbackKey, limitMax, fallbackLimit, options = {}) {
  const requestedQueryLimit = Math.max(fallbackLimit, Math.min(limitMax, (queryItems || []).length || fallbackLimit));
  return normalizeExternalSearchQueries(queryItems, {
    fallbackKey,
    limit: requestedQueryLimit,
    preferSectionKey: options.preferSectionKey === true
  });
}

function selectUniqueIntentQueries(queries, queryLimit) {
  const seenIntents = new Set();
  return (queries || []).filter((item) => {
    if (seenIntents.has(item.key)) return false;
    seenIntents.add(item.key);
    return true;
  }).slice(0, Math.max(1, Math.min(queryLimit, queries.length || queryLimit)));
}

function buildRawCompanyFallbackQueries(companyName, selectedQueries = []) {
  const selected = new Set((selectedQueries || []).map((item) => String(item.query || "").replace(/\s+/g, "").toLowerCase()));
  const intendedFields = uniqueStrings(
    selectedQueries.flatMap((item) => item?.intendedFields || item?.fields || item?.field || [])
  );
  const fallbackForQueryIds = uniqueStrings(
    selectedQueries.map((item) => item?.queryId || item?.id || "")
  );
  const researchGroups = uniqueStrings(
    selectedQueries.map((item) => item?.researchGroup || item?.group || item?.section || item?.key || "")
  );
  return buildCompanyNameVariants(companyName).filter((variant) => {
    const key = String(variant || "").replace(/\s+/g, "").toLowerCase();
    return key && !selected.has(key);
  }).slice(0, 3).map((variant, index) => ({
    key: index === 0 ? "公司名原词" : `公司名别名${index + 1}`,
    queryId: `company-name-fallback:${index + 1}`,
    query: variant,
    researchGroup: researchGroups.join(" / ") || "公司名兜底",
    intendedFields,
    fallbackForQueryIds,
    mode: "evidence_gap",
    priority: 10 - index,
    queryTerms: [{
      value: variant,
      status: "company",
      kind: "company_name_fallback",
      sourceUrl: "",
      evidenceQuote: ""
    }]
  }));
}

function focusCompanySearchQueries(companyName, queries = []) {
  const subject = String(companyName || "").replace(/["“”]/g, "").trim();
  if (!subject) return queries;
  const quoted = `"${subject}"`;
  const compactSubject = subject.replace(/\s+/g, "");
  return (queries || []).map((item) => {
    const query = String(item?.query || "").trim();
    if (!query || query.includes(quoted)) return item;
    if (query.includes(subject)) return { ...item, query: query.replace(subject, quoted) };
    if (compactSubject && query.includes(compactSubject)) {
      return { ...item, query: query.replace(compactSubject, quoted) };
    }
    return { ...item, query: `${quoted} ${query}` };
  });
}

function dedupeCandidateUrls(candidates) {
  const seen = new Set();
  return (candidates || []).filter((candidate) => {
    const key = normalizeUrlDedupKey(candidate?.url || "");
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function dedupePages(pages) {
  const positions = new Map();
  const unique = [];
  for (const page of pages || []) {
    const key = normalizeUrlDedupKey(page?.url || "")
      || `${page?.title || ""}:${String(page?.rawText || page?.searchSummary || "").slice(0, 80)}`;
    if (!key) continue;
    if (!positions.has(key)) {
      positions.set(key, unique.length);
      unique.push(page);
      continue;
    }
    const index = positions.get(key);
    unique[index] = mergeDuplicateSearchPages(unique[index], page);
  }
  return unique;
}

function mergeDuplicateSearchPages(existing = {}, incoming = {}) {
  const existingTextLength = String(existing.rawText || "").trim().length;
  const incomingTextLength = String(incoming.rawText || "").trim().length;
  const preferred = incomingTextLength > existingTextLength ? incoming : existing;
  const secondary = preferred === existing ? incoming : existing;
  const queryIds = uniqueStrings([
    ...(Array.isArray(existing.queryIds) ? existing.queryIds : []),
    existing.queryId,
    ...(Array.isArray(incoming.queryIds) ? incoming.queryIds : []),
    incoming.queryId
  ]);
  const queryKeys = uniqueStrings([
    ...(Array.isArray(existing.queryKeys) ? existing.queryKeys : []),
    existing.queryKey,
    ...(Array.isArray(incoming.queryKeys) ? incoming.queryKeys : []),
    incoming.queryKey
  ]);
  return {
    ...secondary,
    ...preferred,
    queryId: preferred.queryId || secondary.queryId || queryIds[0] || "",
    queryIds,
    queryKey: preferred.queryKey || secondary.queryKey || queryKeys[0] || "",
    queryKeys,
    intendedFields: uniqueStrings([
      ...(Array.isArray(existing.intendedFields) ? existing.intendedFields : []),
      ...(Array.isArray(incoming.intendedFields) ? incoming.intendedFields : [])
    ])
  };
}

function dedupePagesByUrl(pages) {
  const seen = new Set();
  const withoutUrl = [];
  const unique = [];
  for (const page of dedupePages(pages)) {
    const key = normalizeUrlDedupKey(page?.url || "");
    if (!key) {
      withoutUrl.push(page);
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(page);
  }
  return [...unique, ...withoutUrl];
}

function normalizeUrlDedupKey(value) {
  return canonicalizeSearchResultUrl(value);
}

function filterExcludedSearchPages(pages = [], excludedUrls = []) {
  const excluded = new Set(
    (excludedUrls || []).map(normalizeUrlDedupKey).filter(Boolean)
  );
  if (!excluded.size) return { pages, excludedCount: 0 };
  const kept = [];
  let excludedCount = 0;
  for (const page of pages || []) {
    const key = normalizeUrlDedupKey(page?.canonicalUrl || page?.url || "");
    if (key && excluded.has(key)) {
      excludedCount += 1;
      continue;
    }
    kept.push(page);
  }
  return { pages: kept, excludedCount };
}

function diversifyPagesByQuery(pages, {
  rankByQueryRelevance = false,
  scoreOf = null
} = {}) {
  const buckets = new Map();
  const order = [];
  for (const [index, page] of (pages || []).entries()) {
    const key = String(page.query || page.intent || page.section || "default");
    if (!buckets.has(key)) {
      buckets.set(key, []);
      order.push(key);
    }
    buckets.get(key).push({
      page,
      index,
      relevance: typeof scoreOf === "function"
        ? finiteScore(scoreOf(page))
        : searchPageQueryRelevance(page)
    });
  }
  if (rankByQueryRelevance || typeof scoreOf === "function") {
    for (const bucket of buckets.values()) {
      bucket.sort((left, right) => (
        right.relevance - left.relevance
        || left.index - right.index
      ));
    }
  }
  const result = [];
  let added = true;
  while (added) {
    added = false;
    for (const key of order) {
      const bucket = buckets.get(key);
      if (!bucket?.length) continue;
      result.push(bucket.shift().page);
      added = true;
    }
  }
  return result;
}

function finiteScore(value) {
  const score = Number(value);
  return Number.isFinite(score) ? score : 0;
}

function searchPageQueryRelevance(page = {}) {
  const query = normalizeSearchText(page.query);
  if (!query) return 0;
  const title = normalizeSearchText(page.title);
  const url = normalizeSearchText(page.url);
  const summary = normalizeSearchText(
    page.searchSummary
    || page.searchSnippet
    || page.rawText
    || page.rawMarkdown
  ).slice(0, 2000);
  const phrases = extractQuotedSearchPhrases(query);
  const tokens = extractSearchTokens(query);
  let score = 0;
  for (const phrase of phrases) {
    score += textMatchScore(phrase, title, url, summary, 12, 8, 4);
  }
  for (const token of tokens) {
    if (phrases.some((phrase) => phrase.includes(token))) continue;
    score += textMatchScore(token, title, url, summary, 6, 4, 2);
  }
  return score;
}

function extractQuotedSearchPhrases(query = "") {
  return [...String(query).matchAll(/["“”]([^"“”]+)["“”]/g)]
    .map((match) => normalizeSearchText(match[1]))
    .filter((value) => value.length >= 2);
}

function extractSearchTokens(query = "") {
  const withoutQuoted = String(query).replace(/["“”][^"“”]+["“”]/g, " ");
  return [...new Set(
    withoutQuoted.match(/[\p{Script=Han}]{2,}|[a-z0-9][a-z0-9._-]{1,}/giu) || []
  )].map(normalizeSearchText).filter((value) => value.length >= 2);
}

function textMatchScore(value, title, url, summary, titleWeight, urlWeight, summaryWeight) {
  if (!value) return 0;
  return (title.includes(value) ? titleWeight : 0)
    + (url.includes(value) ? urlWeight : 0)
    + (summary.includes(value) ? summaryWeight : 0);
}

function normalizeSearchText(value = "") {
  return String(value || "").normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
}

function uniqueStrings(values = []) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [values])
      .map((value) => String(value || "").trim())
      .filter(Boolean)
  ));
}

function throwIfSettledHasAbort(settled, context = {}, isAbortError = () => false) {
  if (context.signal?.aborted && (settled || []).some((item) => item.status === "rejected" && isAbortError(item.reason))) {
    throw new DOMException("任务已终止", "AbortError");
  }
}

function collectSettledFailures(settled) {
  return (settled || [])
    .filter((item) => item.status === "rejected")
    .map((item) => item.reason?.message || String(item.reason || ""));
}

function getSettledPages(settled) {
  return (settled || [])
    .filter((item) => item.status === "fulfilled")
    .flatMap((item) => item.value.pages || []);
}

module.exports = {
  buildCompanyNameVariants,
  buildCompanySearchQueries,
  buildRawCompanyFallbackQueries,
  collectSettledFailures,
  dedupeCandidateUrls,
  dedupePages,
  dedupePagesByUrl,
  diversifyPagesByQuery,
  focusCompanySearchQueries,
  filterExcludedSearchPages,
  getSettledPages,
  normalizeUrlDedupKey,
  normalizeQueryItems,
  readPositiveInt,
  searchPageQueryRelevance,
  selectUniqueIntentQueries,
  throwIfSettledHasAbort
};
