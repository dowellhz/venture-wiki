"use strict";

const SEARCH_RESULT_TYPES = Object.freeze(["web", "news", "image", "paper", "file"]);

function normalizeSearchResult(result = {}) {
  return {
    ...result,
    type: normalizeSearchResultType(result.type, result.category),
    thumbnail: normalizeOptionalUrl(result.thumbnail),
    doi: normalizeDoi(result.doi),
    metadata: normalizeMetadata(result.metadata)
  };
}

function normalizeSearchResultType(value, category = "") {
  const explicit = String(value || "").trim().toLowerCase();
  if (SEARCH_RESULT_TYPES.includes(explicit)) return explicit;
  return String(category || "").trim().toLowerCase() === "news" ? "news" : "web";
}

function normalizeOptionalUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return ["http:", "https:"].includes(url.protocol) ? url.toString() : "";
  } catch {
    return "";
  }
}

function normalizeDoi(value) {
  const doi = String(value || "").trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
  return /^10\.\d{4,9}\/\S+$/i.test(doi) ? doi : "";
}

function normalizeMetadata(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).slice(0, 20).filter(([, item]) => item === null || ["string", "number", "boolean"].includes(typeof item)));
}

module.exports = { SEARCH_RESULT_TYPES, normalizeDoi, normalizeMetadata, normalizeSearchResult, normalizeSearchResultType };
