"use strict";

const { canonicalizeSearchResultUrl, isUsefulPublicUrl } = require("../../shared/search-result-url.js");
const { normalizeSearchResult } = require("../search-result-contract.js");

function normalizeResultUrls(results = []) {
  return (Array.isArray(results) ? results : []).map((result) => normalizeSearchResult({
    ...result,
    url: canonicalizeSearchResultUrl(result?.url)
  })).filter((result) => result.url && isUsefulPublicUrl(result.url));
}

module.exports = { normalizeResultUrls };
