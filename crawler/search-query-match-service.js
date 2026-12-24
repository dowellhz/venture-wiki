"use strict";

function attachSearchQueryMetadata(page = {}, queries = []) {
  const query = findMatchingSearchQuery(page, queries);
  return {
    ...page,
    queryId: page.queryId || query?.queryId || "",
    queryIds: uniqueStrings([
      ...(Array.isArray(page.queryIds) ? page.queryIds : []),
      page.queryId,
      query?.queryId
    ]),
    intendedFields: uniqueStrings([
      ...(Array.isArray(page.intendedFields) ? page.intendedFields : []),
      ...(Array.isArray(query?.intendedFields) ? query.intendedFields : [])
    ]),
    section: page.section || query?.section || query?.key || "",
    intent: page.intent || `Research/${query?.key || "补充检索"}`
  };
}

function findMatchingSearchQuery(page = {}, queries = []) {
  const pageQueryIds = new Set(uniqueStrings([
    ...(Array.isArray(page.queryIds) ? page.queryIds : []),
    page.queryId
  ]));
  const byId = queries.find((item) => (
    pageQueryIds.has(String(item?.queryId || item?.id || "").trim())
  ));
  if (byId) return byId;
  const pageQuery = normalizeSearchQueryForMatch(page.query);
  if (!pageQuery) return null;
  return queries.find((item) => normalizeSearchQueryForMatch(item?.query) === pageQuery) || null;
}

function normalizeSearchQueryForMatch(value = "") {
  return String(value || "")
    .normalize("NFKC")
    .replace(/["“”]/g, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}

function uniqueStrings(values = []) {
  return Array.from(new Set(
    values.map((value) => String(value || "").trim()).filter(Boolean)
  ));
}

module.exports = {
  attachSearchQueryMetadata,
  findMatchingSearchQuery,
  normalizeSearchQueryForMatch
};
