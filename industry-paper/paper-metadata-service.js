"use strict";

const { Result } = require("../shared/result.js");
const { isPaperTitleNoise } = require("./paper-title-quality.js");
const { doiMatchesArxivId, extractArxivId, extractDoi, normalizeArxivId, normalizeUrl, singleLine } = require("./paper-utils.js");

function createPaperMetadataService({
  fetcher = globalThis.fetch,
  timeoutMs = 15000
} = {}) {
  async function enrich(metadata = {}) {
    const base = normalizeMetadata(metadata);
    const queries = buildMetadataQueries(base);
    if (!queries.length) return Result.ok({ metadata: base, sources: [], citationStatus: "not_available" });
    const sources = [];
    let openAlex = null;
    let crossref = null;
    if (fetcher) {
      openAlex = await fetchFirstCompatible(fetchOpenAlex, queries, base, { fetcher, timeoutMs });
      if (openAlex?.ok && isCompatibleMetadata(base, openAlex.metadata)) sources.push({ provider: "OpenAlex", url: openAlex.sourceUrl || "", data: openAlex.raw || null });
      crossref = await fetchFirstCompatible(fetchCrossref, queries, base, { fetcher, timeoutMs });
      if (crossref?.ok && isCompatibleMetadata(base, crossref.metadata)) sources.push({ provider: "Crossref", url: crossref.sourceUrl || "", data: crossref.raw || null });
    }
    const merged = mergeMetadata(
      base,
      isCompatibleMetadata(base, openAlex?.metadata) ? openAlex.metadata : null,
      isCompatibleMetadata(base, crossref?.metadata) ? crossref.metadata : null
    );
    return Result.ok({
      metadata: merged,
      sources,
      citationStatus: merged.citationCount ? "available" : "not_available",
      errors: [openAlex, crossref].filter((item) => item && !item.ok).map((item) => item.error)
    });
  }

  return { enrich, normalizeMetadata };
}

async function fetchFirstCompatible(fetchOne, queries = [], base = {}, options = {}) {
  let last = null;
  for (const query of queries) {
    const result = await fetchOne(query, options).catch((error) => Result.fail(error));
    if (result?.ok && isCompatibleMetadata(base, result.metadata)) return result;
    last = result;
  }
  return last || Result.fail("未找到论文记录");
}

function normalizeMetadata(metadata = {}) {
  const arxivId = singleLine(metadata.arxivId || extractArxivId(JSON.stringify(metadata)));
  const rawDoi = singleLine(metadata.doi || extractDoi(JSON.stringify(metadata)));
  const doi = doiMatchesArxivId(rawDoi, arxivId) ? (rawDoi || arxivDoi(arxivId)) : "";
  return {
    title: singleLine(metadata.title),
    authors: Array.isArray(metadata.authors) ? metadata.authors.map(singleLine).filter(Boolean) : [],
    institutions: Array.isArray(metadata.institutions) ? metadata.institutions.map(singleLine).filter(Boolean) : [],
    publicationYear: singleLine(metadata.publicationYear),
    abstract: String(metadata.abstract || "").trim(),
    doi,
    arxivId,
    venue: singleLine(metadata.venue),
    citationCount: Number(metadata.citationCount || 0) || 0,
    citationSource: singleLine(metadata.citationSource),
    externalUrl: normalizeUrl(metadata.externalUrl),
    metadataSource: singleLine(metadata.metadataSource || metadata.titleSource)
  };
}

function buildMetadataQueries(metadata = {}) {
  const queries = [];
  if (metadata.doi) queries.push({ kind: "doi", value: metadata.doi });
  if (metadata.arxivId) {
    queries.push({ kind: "arxiv-location", value: normalizeArxivId(metadata.arxivId) });
    queries.push({ kind: "arxiv", value: metadata.arxivId });
  }
  if (metadata.title) queries.push({ kind: "title", value: metadata.title });
  const seen = new Set();
  return queries.filter((query) => {
    const key = `${query.kind}:${query.value}`;
    if (!query.value || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function arxivDoi(arxivId = "") {
  const normalized = normalizeArxivId(arxivId);
  return normalized ? `10.48550/arXiv.${normalized}` : "";
}

async function fetchOpenAlex(query, { fetcher, timeoutMs }) {
  const url = openAlexUrl(query);
  const json = await fetchJson(url, { fetcher, timeoutMs });
  const work = query.kind === "doi" ? selectOpenAlexWork(json) : (Array.isArray(json.results) ? json.results[0] : null);
  if (!work) return Result.fail("OpenAlex 未找到论文记录");
  const arxiv = extractOpenAlexArxiv(work);
  const metadata = {
    title: work.title || work.display_name || "",
    authors: (work.authorships || []).map((item) => item.author?.display_name).filter(Boolean),
    institutions: (work.authorships || []).flatMap((item) => (item.institutions || []).map((institution) => institution.display_name)).filter(Boolean),
    publicationYear: arxiv.publicationYear || (work.publication_year ? String(work.publication_year) : ""),
    doi: arxiv.doi || String(work.doi || "").replace(/^https?:\/\/doi\.org\//i, ""),
    arxivId: arxiv.arxivId,
    venue: work.primary_location?.source?.display_name || work.host_venue?.display_name || "",
    citationCount: Number(work.cited_by_count || 0) || 0,
    citationSource: "OpenAlex",
    externalUrl: work.id || work.primary_location?.landing_page_url || "",
    metadataSource: "OpenAlex"
  };
  return Result.ok({ metadata, raw: work, sourceUrl: url });
}

function openAlexUrl(query) {
  if (query.kind === "doi") return `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(query.value)}`;
  if (query.kind === "arxiv-location") return `https://api.openalex.org/works?filter=locations.landing_page_url:${encodeURIComponent(`http://arxiv.org/abs/${query.value}`)}&per-page=1`;
  const search = query.kind === "arxiv" ? `arxiv:${query.value}` : query.value;
  return `https://api.openalex.org/works?search=${encodeURIComponent(search)}&per-page=1`;
}

async function fetchCrossref(query, { fetcher, timeoutMs }) {
  const url = crossrefUrl(query);
  const json = await fetchJson(url, { fetcher, timeoutMs });
  const item = query.kind === "doi" ? json.message : json.message?.items?.[0];
  if (!item || !isCrossrefWork(item)) return Result.fail("Crossref 未找到论文记录");
  const metadata = {
    title: Array.isArray(item.title) ? item.title[0] : "",
    authors: (item.author || []).map((author) => [author.given, author.family].filter(Boolean).join(" ")).filter(Boolean),
    publicationYear: String(item.published?.["date-parts"]?.[0]?.[0] || item.issued?.["date-parts"]?.[0]?.[0] || ""),
    doi: item.DOI || "",
    venue: Array.isArray(item["container-title"]) ? item["container-title"][0] : "",
    citationCount: Number(item["is-referenced-by-count"] || 0) || 0,
    citationSource: "Crossref",
    externalUrl: item.URL || "",
    metadataSource: "Crossref"
  };
  return Result.ok({ metadata, raw: item, sourceUrl: url });
}

function selectOpenAlexWork(json = {}) {
  if (Array.isArray(json.results)) return json.results[0] || null;
  return json;
}

function extractOpenAlexArxiv(work = {}) {
  const locations = [
    work.primary_location,
    ...(Array.isArray(work.locations) ? work.locations : [])
  ].filter(Boolean);
  for (const location of locations) {
    const values = [
      location.id,
      location.landing_page_url,
      location.pdf_url
    ].filter(Boolean).join("\n");
    const arxivId = extractArxivId(values);
    if (!arxivId) continue;
    return {
      arxivId,
      doi: arxivDoi(arxivId),
      publicationYear: yearFromArxivId(arxivId)
    };
  }
  return { arxivId: "", doi: "", publicationYear: "" };
}

function yearFromArxivId(arxivId = "") {
  const match = String(arxivId || "").match(/^(\d{2})\d{2}\./);
  if (!match) return "";
  const year = Number(match[1]);
  return String(year >= 90 ? 1900 + year : 2000 + year);
}

function isCrossrefWork(item = {}) {
  return Boolean(item.DOI || item.URL || item.title || item["is-referenced-by-count"] || item["container-title"]);
}

function crossrefUrl(query) {
  if (query.kind === "doi") return `https://api.crossref.org/works/${encodeURIComponent(query.value)}`;
  return `https://api.crossref.org/works?query.title=${encodeURIComponent(query.value)}&rows=1`;
}

async function fetchJson(url, { fetcher, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(url, { signal: controller.signal, headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function mergeMetadata(...items) {
  const result = {};
  for (const item of items.filter(Boolean).map(normalizeMetadata)) {
    if (shouldReplaceTitle(result, item)) {
      result.title = item.title || result.title;
      result.metadataSource = item.metadataSource || result.metadataSource;
    }
    result.authors = result.authors?.length ? result.authors : item.authors;
    result.institutions = result.institutions?.length ? result.institutions : item.institutions;
    result.publicationYear = result.publicationYear || item.publicationYear;
    result.abstract = result.abstract || item.abstract;
    result.doi = result.doi || item.doi;
    result.arxivId = result.arxivId || item.arxivId;
    result.venue = result.venue || item.venue;
    if (!result.citationCount || item.citationCount > result.citationCount) {
      result.citationCount = item.citationCount;
      result.citationSource = item.citationSource;
    }
    result.externalUrl = result.externalUrl || item.externalUrl;
    result.metadataSource = result.metadataSource || item.metadataSource;
  }
  return normalizeMetadata(result);
}

function isCompatibleMetadata(base = {}, item = {}) {
  if (!item) return false;
  const baseArxiv = normalizeArxivId(base.arxivId);
  if (!baseArxiv) return true;
  const itemArxiv = normalizeArxivId(item.arxivId);
  if (itemArxiv && itemArxiv !== baseArxiv) return false;
  if (itemArxiv && itemArxiv === baseArxiv) return true;
  if (!doiMatchesArxivId(item.doi, baseArxiv)) return false;
  if (item.doi && /^10\.48550\/arxiv\./i.test(item.doi)) return true;
  if (base.title && item.title && !titlesCompatible(base.title, item.title)) return false;
  return true;
}

function shouldReplaceTitle(currentMetadata = {}, nextMetadata = {}) {
  const current = currentMetadata.title || "";
  const next = nextMetadata.title || "";
  const cleanNext = singleLine(next);
  if (!cleanNext) return false;
  if (!singleLine(current)) return true;
  if (isPaperTitleNoise(current) && !isPaperTitleNoise(cleanNext)) return true;
  if (!isExternalMetadata(nextMetadata)) return false;
  const arxivId = currentMetadata.arxivId || nextMetadata.arxivId;
  const nextDoi = nextMetadata.doi || "";
  return Boolean(normalizeArxivId(arxivId) && /^10\.48550\/arxiv\./i.test(singleLine(nextDoi)));
}

function titlesCompatible(left = "", right = "") {
  const leftTokens = titleTokens(left);
  const rightTokens = new Set(titleTokens(right));
  if (!leftTokens.length || !rightTokens.size) return true;
  const shared = leftTokens.filter((token) => rightTokens.has(token));
  return shared.length >= Math.min(2, leftTokens.length);
}

function titleTokens(value = "") {
  return singleLine(value)
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .filter((token) => token.length >= 4)
    .slice(0, 12);
}

function isExternalMetadata(metadata = {}) {
  return /^(openalex|crossref)$/i.test(singleLine(metadata.metadataSource));
}

module.exports = {
  createPaperMetadataService,
  normalizeMetadata,
  mergeMetadata,
  isCompatibleMetadata,
  titlesCompatible,
  arxivDoi
};
