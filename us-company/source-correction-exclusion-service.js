"use strict";

const { sourceUrlComparisonKey } = require("../shared/source-url-identity.js");

function applySourceCorrectionExclusions(company = {}, sources = []) {
  const excludedUrls = collectSourceCorrectionExcludedUrls(company);
  if (!excludedUrls.size) return { company, sources, removedUrls: new Set() };
  const removedUrls = new Set();
  const keepItem = (item = {}) => {
    const url = item.url || item.sourceUrl || item.path || "";
    if (!isExcludedSourceUrl(url, excludedUrls)) return true;
    removedUrls.add(normalizeSourceUrl(url));
    return false;
  };
  const sourceUrl = keepItem({ url: company.sourceUrl }) ? company.sourceUrl : "";
  return {
    company: {
      ...company,
      sourceUrl,
      sourceUrls: filterUrls(company.sourceUrls, excludedUrls, removedUrls),
      sourceMaterials: filterItems(company.sourceMaterials, keepItem),
      sourceExcerpts: filterItems(company.sourceExcerpts, keepItem),
      sourceEvidence: filterItems(company.sourceEvidence, keepItem)
    },
    sources: filterItems(sources, keepItem),
    removedUrls
  };
}

function filterSourceCorrectionExcludedPages(pages = [], sourceCorrection = null) {
  const excludedUrls = collectSourceCorrectionExcludedUrls({ sourceCorrection });
  if (!excludedUrls.size) return Array.isArray(pages) ? pages : [];
  return (Array.isArray(pages) ? pages : []).filter((page) => !isExcludedSourceUrl(page?.url || page?.sourceUrl, excludedUrls));
}

function collectSourceCorrectionExcludedUrls(company = {}) {
  const corrections = [
    company.sourceCorrection,
    ...(Array.isArray(company.sourceCorrectionHistory) ? company.sourceCorrectionHistory : [])
  ];
  return new Set(corrections
    .flatMap((correction) => Array.isArray(correction?.excludedUrls) ? correction.excludedUrls : [])
    .map(normalizeSourceUrl)
    .filter(Boolean));
}

function isExcludedSourceUrl(value = "", excludedUrls = new Set()) {
  const normalized = normalizeSourceUrl(value);
  return Boolean(normalized && excludedUrls.has(normalized));
}

function filterItems(items, keepItem) {
  return (Array.isArray(items) ? items : []).filter(keepItem);
}

function filterUrls(values, excludedUrls, removedUrls) {
  return (Array.isArray(values) ? values : []).filter((value) => {
    if (!isExcludedSourceUrl(value, excludedUrls)) return true;
    removedUrls.add(normalizeSourceUrl(value));
    return false;
  });
}

function normalizeSourceUrl(value = "") {
  return sourceUrlComparisonKey(value);
}

module.exports = {
  applySourceCorrectionExclusions,
  collectSourceCorrectionExcludedUrls,
  filterSourceCorrectionExcludedPages,
  isExcludedSourceUrl,
  normalizeSourceUrl
};
