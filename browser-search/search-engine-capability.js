"use strict";

const SEARCH_CATEGORIES = Object.freeze(["general", "news", "image", "paper", "file"]);
const SEARCH_TIME_RANGES = Object.freeze(["day", "week", "month", "year"]);

function createSearchEngineCapabilities(value = {}) {
  return Object.freeze({
    categories: normalizeList(value.categories, SEARCH_CATEGORIES, ["general"]),
    paging: Boolean(value.paging),
    maxPage: value.paging ? nonNegativeInt(value.maxPage, 0) : 1,
    locales: Boolean(value.locales),
    safeSearch: Boolean(value.safeSearch),
    timeRanges: normalizeList(value.timeRanges, SEARCH_TIME_RANGES, [])
  });
}

function supportsSearchRequest(engine, request = {}) {
  if (!engine?.capabilities && !Array.isArray(engine?.supportedCategories)) return true;
  const capabilities = engine?.capabilities || createSearchEngineCapabilities({ categories: engine?.supportedCategories });
  const category = String(request.category || "general").trim().toLowerCase();
  if (!capabilities.categories.includes(category)) return false;
  const pageNo = positiveInt(request.pageNo, 1);
  if (pageNo > 1 && !capabilities.paging) return false;
  if (capabilities.maxPage > 0 && pageNo > capabilities.maxPage) return false;
  const timeRange = String(request.timeRange || "").trim().toLowerCase();
  if (timeRange && !capabilities.timeRanges.includes(timeRange)) return false;
  if ([1, 2].includes(Number(request.safeSearch)) && !capabilities.safeSearch) return false;
  return true;
}

function normalizeList(value, allowedValues, fallback) {
  const allowed = new Set(allowedValues);
  const source = Array.isArray(value) ? value : String(value || "").split(",");
  const normalized = Array.from(new Set(source.map((item) => String(item || "").trim().toLowerCase()).filter((item) => allowed.has(item))));
  return normalized.length ? normalized : [...fallback];
}

function positiveInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function nonNegativeInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

module.exports = { SEARCH_CATEGORIES, SEARCH_TIME_RANGES, createSearchEngineCapabilities, supportsSearchRequest };
