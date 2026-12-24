"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  SOURCE_URL_QUERY_POLICY,
  areSourceUrlsEquivalent,
  canonicalizeSourceUrl,
  normalizeSourceUrlForDisplay,
  sourceUrlComparisonKey
} = require("../shared/source-url-identity.js");

test("source URL identity preserves semantic query parameters and path case", () => {
  assert.equal(
    canonicalizeSourceUrl(" HTTPS://Example.COM:443/Reports/Series-A/?utm_source=x&id=2&a=1#team "),
    "https://example.com/Reports/Series-A?a=1&id=2"
  );
  assert.notEqual(
    sourceUrlComparisonKey("https://example.com/report?id=1"),
    sourceUrlComparisonKey("https://example.com/report?id=2")
  );
  assert.notEqual(
    sourceUrlComparisonKey("https://example.com/Report"),
    sourceUrlComparisonKey("https://example.com/report")
  );
});

test("source URL identity supports an explicit query-discard comparison policy", () => {
  const options = { queryPolicy: SOURCE_URL_QUERY_POLICY.DISCARD };
  assert.equal(
    sourceUrlComparisonKey("https://example.com/report?id=1#top", options),
    "https://example.com/report"
  );
  assert.equal(
    areSourceUrlsEquivalent("https://example.com/report?id=1", "https://EXAMPLE.com/report?id=2", options),
    true
  );
});

test("source URL identity rejects non-public protocols and uses canonical display URLs", () => {
  assert.equal(canonicalizeSourceUrl("mailto:test@example.com"), "");
  assert.equal(canonicalizeSourceUrl("not a url"), "");
  assert.equal(
    normalizeSourceUrlForDisplay("https://example.com/report/?fbclid=x"),
    "https://example.com/report"
  );
});
