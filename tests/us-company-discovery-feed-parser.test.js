"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  inferPublishedAtFromSearchPage,
  isWithinLookback,
  isWithinSearchLookback,
  parseRssItems,
  parseWordpressJsonItems,
  searchPageToItem
} = require("../us-company/discovery-feed-parser.js");

test("discovery feed parser reads RSS and decodes content fallbacks", () => {
  const items = parseRssItems(`
    <rss><channel>
      <item><title><![CDATA[Acme &amp; Co raises &lt;$20M&gt;]]></title><link>https://example.test/acme?a=1&amp;b=2</link><description><![CDATA[<p>Seed &quot;round&quot;</p>]]></description><pubDate>Tue, 14 Jul 2026 00:00:00 GMT</pubDate></item>
      <item><title>Beta</title><link href="https://example.test/beta"/><summary><b>Summary</b> &#39;text&#39;</summary><published>2026-07-13</published></item>
      <item><link>https://example.test/content</link><content:encoded>Content only</content:encoded><updated>2026-07-12</updated></item>
      <item><description>ignored without identity</description></item>
    </channel></rss>
  `);

  assert.equal(items.length, 3);
  assert.equal(items[0].title, "Acme & Co raises <$20M>");
  assert.equal(items[0].link, "https://example.test/acme?a=1&b=2");
  assert.equal(items[0].summary, "Seed \"round\"");
  assert.equal(items[0].publishedAt, "2026-07-14T00:00:00.000Z");
  assert.equal(items[1].link, "https://example.test/beta");
  assert.equal(items[2].summary, "Content only");
});

test("discovery feed parser falls back to Atom entries", () => {
  const items = parseRssItems(`
    <feed>
      <entry><title>Atom company</title><link href='https://example.test/atom'/><summary>Atom summary</summary><updated>invalid</updated></entry>
      <entry><title></title><link></link></entry>
    </feed>
  `);
  assert.deepEqual(items, [{ title: "Atom company", link: "https://example.test/atom", summary: "Atom summary", publishedAt: "" }]);
  assert.deepEqual(parseRssItems(null), []);
});

test("discovery feed parser reads WordPress variants and rejects non-arrays", () => {
  const items = parseWordpressJsonItems(JSON.stringify([
    { title: { rendered: "<b>Acme</b> &amp; Labs" }, link: "https://example.test/a", excerpt: { rendered: "<p>Excerpt</p>" }, date_gmt: "2026-07-14" },
    { title: "Beta", content: { rendered: "<p>Content</p>" }, date: "2026-07-13" },
    { link: "https://example.test/c", modified_gmt: "bad" },
    { excerpt: { rendered: "no identity" } }
  ]));
  assert.equal(items.length, 3);
  assert.equal(items[0].title, "Acme & Labs");
  assert.equal(items[1].summary, "Content");
  assert.equal(items[2].publishedAt, "");
  assert.deepEqual(parseWordpressJsonItems("{}"), []);
});

test("search page normalization uses identity, summary and date fallbacks", () => {
  assert.deepEqual(searchPageToItem({
    name: "Acme",
    link: "https://example.test/acme",
    description: "Description",
    date: "2026-07-14"
  }), {
    title: "Acme",
    link: "https://example.test/acme",
    summary: "Description",
    publishedAt: "2026-07-14"
  });
  assert.equal(searchPageToItem({ title: "Round", url: "https://example.test/2026/7/3/round", rawText: "raw" }).publishedAt, "2026-07-03T00:00:00.000Z");
  assert.equal(searchPageToItem({ searchSummary: "July 4, 2026 Acme funding" }).publishedAt, new Date("July 4, 2026").toISOString());
  assert.equal(searchPageToItem({ snippet: "no date" }).publishedAt, "");
  assert.equal(searchPageToItem().summary, "");
});

test("discovery lookback handles missing, old, current and future dates", () => {
  const now = "2026-07-14T12:00:00.000Z";
  assert.equal(isWithinLookback("", 7, now), true);
  assert.equal(isWithinLookback("2026-07-10", 7, now), true);
  assert.equal(isWithinLookback("2026-06-01", 7, now), false);
  assert.equal(isWithinLookback("2026-07-16", 7, now), false);
  assert.equal(isWithinLookback(new Date().toISOString(), 7, "invalid"), true);
  assert.equal(isWithinSearchLookback({}, 7, now, { discoverySearchRequirePublishedAt: "1" }), false);
  assert.equal(isWithinSearchLookback({}, 7, now, { discoverySearchRequirePublishedAt: 0 }), true);
  assert.equal(isWithinSearchLookback({ publishedAt: "2026-06-01" }, 7, now), false);
});

test("search date inference supports numeric and named month formats", () => {
  assert.equal(inferPublishedAtFromSearchPage({ url: "https://example.test/2026-7-2/story" }), "2026-07-02T00:00:00.000Z");
  assert.equal(inferPublishedAtFromSearchPage({ title: "Acme — Sep 9 2026" }), new Date("Sep 9, 2026").toISOString());
  assert.equal(inferPublishedAtFromSearchPage({ title: "Acme — September 09, 2026" }), new Date("September 09, 2026").toISOString());
  assert.equal(inferPublishedAtFromSearchPage({}), "");
});
