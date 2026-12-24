const assert = require("node:assert/strict");
const test = require("node:test");

const {
  canonicalizeSearchResultUrl,
  decodeBingRedirectUrl,
  isUsefulPublicUrl,
  unwrapSearchUrl
} = require("../shared/search-result-url.js");

test("shared search result URL service unwraps engine redirects", () => {
  const target = "https://example.com/report";
  const encoded = `a1${Buffer.from(target).toString("base64")}`;
  assert.equal(decodeBingRedirectUrl(encoded), target);
  assert.equal(unwrapSearchUrl(`https://www.bing.com/ck/a?u=${encodeURIComponent(encoded)}`), target);
  assert.equal(unwrapSearchUrl(`https://duckduckgo.com/l/?uddg=${encodeURIComponent(target)}`), target);
});

test("shared search result URL service rejects search-owned and invalid pages", () => {
  assert.equal(isUsefulPublicUrl("https://example.com/report"), true);
  assert.equal(isUsefulPublicUrl("https://www.bing.com/search?q=x"), false);
  assert.equal(isUsefulPublicUrl("https://www.startpage.com/privacy"), false);
  assert.equal(isUsefulPublicUrl("javascript:alert(1)"), false);
  assert.equal(unwrapSearchUrl("not-a-url"), "");
});

test("shared search result URL service canonicalizes common tracking parameters", () => {
  assert.equal(
    canonicalizeSearchResultUrl("https://example.com/report?utm_source=x&fbclid=y&keep=1#top"),
    "https://example.com/report?keep=1"
  );
  assert.equal(
    canonicalizeSearchResultUrl("https://EXAMPLE.com/report/?z=2&utm_medium=x&a=1#top"),
    "https://example.com/report?a=1&z=2"
  );
  assert.equal(canonicalizeSearchResultUrl("mailto:test@example.com"), "");
});
