"use strict";

function directBingHeaders() {
  return {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
    "Accept-Language": "en-US,en;q=0.9"
  };
}

function buildDirectBingSearchUrl(query, baseUrl = "", options = {}) {
  const url = new URL("/search", normalizeDirectBingBaseUrl(baseUrl));
  url.searchParams.set("q", query);
  url.searchParams.set("FORM", "BESBTB");
  url.searchParams.set("ensearch", "1");
  url.searchParams.set("cc", "US");
  url.searchParams.set("setlang", "en-US");
  url.searchParams.set("mkt", "en-US");
  const pageNo = readPositiveInt(options.pageNo, 1);
  const limit = readPositiveInt(options.limit, 10);
  url.searchParams.set("count", String(limit));
  url.searchParams.set("first", String(((pageNo - 1) * limit) + 1));
  return url.toString();
}

function buildDirectBingNewsSearchUrl(query, baseUrl = "") {
  const url = new URL("/news/search", normalizeDirectBingBaseUrl(baseUrl));
  url.searchParams.set("q", query);
  url.searchParams.set("ensearch", "1");
  url.searchParams.set("cc", "US");
  url.searchParams.set("setlang", "en-US");
  url.searchParams.set("mkt", "en-US");
  return url.toString();
}

function buildDirectBingRssSearchUrl(query, baseUrl = "", options = {}) {
  const url = new URL(buildDirectBingSearchUrl(query, baseUrl, options));
  url.searchParams.set("format", "rss");
  return url.toString();
}

function directBingBaseUrls(config = {}) {
  const values = [
    ...normalizeBaseUrlList(config.directBingBaseUrls),
    config.directBingBaseUrl
  ];
  const normalized = [];
  const seen = new Set();
  for (const value of values.length ? values : [""]) {
    const url = normalizeDirectBingBaseUrl(value);
    const key = url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(url);
  }
  return normalized.length ? normalized : [normalizeDirectBingBaseUrl("")];
}

function normalizeBaseUrlList(value) {
  if (Array.isArray(value)) return value;
  return String(value || "").split(/[\s,]+/).map((item) => item.trim()).filter(Boolean);
}

function originLabel(baseUrl = "") {
  try {
    return new URL(normalizeDirectBingBaseUrl(baseUrl)).origin;
  } catch {
    return String(baseUrl || "bing");
  }
}

function normalizeDirectBingBaseUrl(value = "") {
  const raw = String(value || "").trim() || "https://cn.bing.com";
  try {
    const url = new URL(raw);
    url.pathname = "";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return "https://cn.bing.com";
  }
}

function readPositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

module.exports = {
  buildDirectBingNewsSearchUrl,
  buildDirectBingRssSearchUrl,
  buildDirectBingSearchUrl,
  directBingBaseUrls,
  directBingHeaders,
  normalizeDirectBingBaseUrl,
  originLabel,
  readPositiveInt
};
