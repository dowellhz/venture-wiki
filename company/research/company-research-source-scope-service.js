"use strict";

const {
  canonicalizeSearchResultUrl
} = require("../../shared/search-result-url.js");

const URL_KEYS = new Set([
  "canonicalUrl",
  "href",
  "originalPath",
  "originalUrl",
  "sourcePath",
  "sourceUrl",
  "url"
]);

function createCompanyResearchSourceScopeService({
  canonicalizeUrl = canonicalizeSearchResultUrl,
  maxUrls = 500
} = {}) {
  function collectExcludedUrls(material = {}, context = {}) {
    const urls = [];
    const seen = new Set();
    const visited = new WeakSet();

    addValues(context.excludedUrls);
    visit(material);
    return urls;

    function visit(value) {
      if (!value || urls.length >= maxUrls) return;
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
        return;
      }
      if (typeof value !== "object" || visited.has(value)) return;
      visited.add(value);
      for (const [key, child] of Object.entries(value)) {
        if (URL_KEYS.has(key)) addValues(child);
        if (child && typeof child === "object") visit(child);
      }
    }

    function addValues(values) {
      for (const value of Array.isArray(values) ? values : [values]) {
        const canonical = canonicalizeUrl(String(value || ""));
        if (!canonical || seen.has(canonical) || urls.length >= maxUrls) continue;
        seen.add(canonical);
        urls.push(canonical);
      }
    }
  }

  function buildSearchContext(material = {}, context = {}) {
    return {
      ...context,
      excludedUrls: collectExcludedUrls(material, context)
    };
  }

  return { buildSearchContext, collectExcludedUrls };
}

module.exports = { createCompanyResearchSourceScopeService };
