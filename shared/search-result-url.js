"use strict";

const {
  canonicalizeSourceUrl,
  isTrackingParameter
} = require("./source-url-identity.js");

function unwrapSearchUrl(value, baseUrl = "") {
  try {
    const url = value.startsWith("/") && baseUrl ? new URL(value, baseUrl) : new URL(value);
    if ((url.hostname === "bing.com" || url.hostname.endsWith(".bing.com")) && url.searchParams.get("u")) {
      return decodeBingRedirectUrl(url.searchParams.get("u"));
    }
    if ((url.hostname === "duckduckgo.com" || url.hostname.endsWith(".duckduckgo.com")) && url.searchParams.get("uddg")) {
      return decodeURIComponent(url.searchParams.get("uddg"));
    }
    return url.toString();
  } catch {
    return "";
  }
}

function decodeBingRedirectUrl(value) {
  const raw = decodeURIComponent(String(value || ""));
  if (/^https?:\/\//i.test(raw)) return raw;
  const encoded = raw.startsWith("a1") ? raw.slice(2) : raw;
  try {
    const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = Buffer.from(normalized, "base64").toString("utf8");
    return /^https?:\/\//i.test(decoded) ? decoded : raw;
  } catch {
    return raw;
  }
}

function isUsefulPublicUrl(value) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) return false;
    const blockedHosts = ["bing.com", "duckduckgo.com", "microsoft.com", "search.brave.com", "startpage.com"];
    return !blockedHosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}

function canonicalizeSearchResultUrl(value) {
  return canonicalizeSourceUrl(value);
}

module.exports = { canonicalizeSearchResultUrl, decodeBingRedirectUrl, isTrackingParameter, isUsefulPublicUrl, unwrapSearchUrl };
