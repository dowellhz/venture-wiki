"use strict";

const { Result } = require("../shared/result.js");

const SEARCH_LIMIT_MAX = 20;
const SOURCE_LIMIT_MAX = 20;
const SOURCE_TEXT_LIMIT = 6000;
const ENTRY_TYPES = {
  companies: new Set(["公司", "US公司"]),
  industries: new Set(["行业"]),
  persons: new Set(["人物"])
};

function createMcpWikiToolService({
  searchWikiEntries,
  readEntryDetail,
  readUsCompanyById = null,
  readUsCompanySources = null
} = {}) {
  if (typeof searchWikiEntries !== "function") throw new Error("searchWikiEntries required");
  if (typeof readEntryDetail !== "function") throw new Error("readEntryDetail required");

  async function searchWiki(payload = {}) {
    return runSearch(payload);
  }

  async function searchCompanies(payload = {}) {
    return runSearch(payload, ENTRY_TYPES.companies);
  }

  async function searchIndustries(payload = {}) {
    return runSearch(payload, ENTRY_TYPES.industries);
  }

  async function searchPersons(payload = {}) {
    return runSearch(payload, ENTRY_TYPES.persons);
  }

  async function runSearch(payload = {}, allowedTypes = null) {
    const query = String(payload.query || "").trim();
    const limit = normalizeLimit(payload.limit, 8, SEARCH_LIMIT_MAX);
    if (query.length < 2) return Result.fail("query must contain at least 2 characters");
    const result = await searchWikiEntries({
      query,
      limit: allowedTypes ? SEARCH_LIMIT_MAX : limit
    });
    if (!result?.ok) return Result.fail(result?.error || "Wiki search unavailable");
    const results = (Array.isArray(result.results) ? result.results : [])
      .filter((item) => !allowedTypes || allowedTypes.has(String(item?.type || "")))
      .slice(0, limit)
      .map(toSearchResult);
    return Result.ok({
      query,
      mode: String(result.mode || ""),
      count: results.length,
      results
    });
  }

  async function getEntry(payload = {}) {
    const resource = await readResource(payload.entryId);
    if (!resource.ok) return resource;
    return Result.ok({
      resourceType: resource.resourceType,
      entry: toEntryRecord(resource.entry),
      sourceCount: resource.sources.length
    });
  }

  async function getEntrySources(payload = {}) {
    const resource = await readResource(payload.entryId);
    if (!resource.ok) return resource;
    const limit = normalizeLimit(payload.limit, SOURCE_LIMIT_MAX, SOURCE_LIMIT_MAX);
    const sources = resource.sources.slice(0, limit).map(toSourceEvidence);
    return Result.ok({
      resourceType: resource.resourceType,
      entryId: String(resource.entry?.id || payload.entryId || ""),
      title: String(resource.entry?.title || ""),
      count: sources.length,
      sources
    });
  }

  async function readResource(entryId) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId required");
    const detail = await readEntryDetail(id);
    if (detail?.ok && detail.entry) {
      return Result.ok({
        resourceType: "entry",
        entry: detail.entry,
        sources: Array.isArray(detail.sources) ? detail.sources : []
      });
    }
    if (typeof readUsCompanyById === "function") {
      const company = await readUsCompanyById(id);
      if (company) {
        const sources = typeof readUsCompanySources === "function"
          ? await readUsCompanySources(id)
          : [];
        return Result.ok({
          resourceType: "us-company",
          entry: company,
          sources: Array.isArray(sources) ? sources : []
        });
      }
    }
    return Result.fail(detail?.error || "Entry not found");
  }

  return {
    searchCompanies,
    searchIndustries,
    searchPersons,
    searchWiki,
    getEntry,
    getEntrySources
  };
}

function toSearchResult(item = {}) {
  const id = String(item.entryId || item.usCompanyId || item.id || "");
  return {
    id,
    resourceType: item.usCompanyId ? "us-company" : "entry",
    title: String(item.title || ""),
    type: String(item.type || ""),
    summary: String(item.summary || ""),
    snippet: String(item.snippet || ""),
    sourceTitle: String(item.sourceTitle || ""),
    score: Number(item.score || 0),
    method: String(item.method || "")
  };
}

function toEntryRecord(entry = {}) {
  const allowed = [
    "id", "title", "type", "status", "summary", "aliases", "tags", "website",
    "companyIntro", "companyIntroData", "sections", "personProfile", "fieldEvidence",
    "claims", "claimSummary", "renderMode", "createdAt", "updatedAt"
  ];
  return projectFields(entry, allowed);
}

function toSourceEvidence(source = {}) {
  const pages = (Array.isArray(source.publicPages) ? source.publicPages : [])
    .slice(0, 10)
    .map((page) => compactObject({
      url: safePublicUrl(page.url),
      title: page.title,
      summary: page.summary || page.searchSummary,
      rawText: clipText(page.rawText || page.rawMarkdown || page.markdown),
      status: page.status,
      fetchedAt: page.fetchedAt || page.extractedAt
    }));
  return compactObject({
    id: source.id,
    companyId: source.companyId,
    title: source.title,
    sourceType: source.sourceType || source.type,
    channel: source.channel,
    url: safePublicUrl(source.url || source.sourceUrl),
    summary: source.summary,
    rawText: clipText(source.rawText || source.markdown || source.text),
    createdAt: source.createdAt,
    publicPages: pages
  });
}

function projectFields(value = {}, keys = []) {
  const projected = {};
  for (const key of keys) {
    if (value[key] !== undefined) projected[key] = value[key];
  }
  return projected;
}

function compactObject(value = {}) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => {
    if (item === undefined || item === null || item === "") return false;
    return !Array.isArray(item) || item.length > 0;
  }));
}

function safePublicUrl(value) {
  const url = String(value || "").trim();
  return /^https?:\/\//i.test(url) ? url : "";
}

function clipText(value, limit = SOURCE_TEXT_LIMIT) {
  return String(value || "").trim().slice(0, limit);
}

function normalizeLimit(value, fallback, maximum) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(maximum, Math.max(1, Math.floor(parsed)));
}

module.exports = {
  createMcpWikiToolService,
  _test: {
    clipText,
    safePublicUrl,
    toEntryRecord,
    toSearchResult,
    toSourceEvidence
  }
};
