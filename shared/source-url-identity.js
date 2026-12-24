"use strict";

const SOURCE_URL_QUERY_POLICY = Object.freeze({
  DISCARD: "discard",
  PRESERVE: "preserve"
});

function canonicalizeSourceUrl(value, options = {}) {
  const queryPolicy = normalizeQueryPolicy(options.queryPolicy);
  try {
    const url = new URL(String(value || "").trim());
    if (!isHttpProtocol(url.protocol)) return "";
    url.hash = "";
    if (queryPolicy === SOURCE_URL_QUERY_POLICY.DISCARD) {
      url.search = "";
    } else {
      removeTrackingParameters(url.searchParams);
      url.searchParams.sort();
    }
    if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    return url.toString();
  } catch {
    return "";
  }
}

function sourceUrlComparisonKey(value, options = {}) {
  return canonicalizeSourceUrl(value, options);
}

function normalizeSourceUrlForDisplay(value) {
  return canonicalizeSourceUrl(value);
}

function areSourceUrlsEquivalent(left, right, options = {}) {
  const leftKey = sourceUrlComparisonKey(left, options);
  return Boolean(leftKey && leftKey === sourceUrlComparisonKey(right, options));
}

function isTrackingParameter(value) {
  return /^(utm_|fbclid$|gclid$|dclid$|msclkid$|msockid$|yclid$|mc_[ce]id$|ref_src$|ref_url$|spm$)/i.test(String(value || ""));
}

function removeTrackingParameters(searchParams) {
  for (const key of [...searchParams.keys()]) {
    if (isTrackingParameter(key)) searchParams.delete(key);
  }
}

function normalizeQueryPolicy(value) {
  return value === SOURCE_URL_QUERY_POLICY.DISCARD
    ? SOURCE_URL_QUERY_POLICY.DISCARD
    : SOURCE_URL_QUERY_POLICY.PRESERVE;
}

function isHttpProtocol(value) {
  return value === "http:" || value === "https:";
}

module.exports = {
  SOURCE_URL_QUERY_POLICY,
  areSourceUrlsEquivalent,
  canonicalizeSourceUrl,
  isTrackingParameter,
  normalizeSourceUrlForDisplay,
  sourceUrlComparisonKey
};
