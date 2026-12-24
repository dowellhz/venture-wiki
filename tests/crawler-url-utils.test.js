const test = require("node:test");
const assert = require("node:assert/strict");
const {
  extractBingResultItems,
  extractSearchResultUrls,
  extractBingResultUrls,
  buildCompanyCandidateUrls,
  unwrapSearchUrl,
  isUsefulPublicUrl,
  extractTitle,
  htmlToText
} = require("../crawler/url-utils.js");

test("unwrapSearchUrl resolves search engine redirect urls", () => {
  assert.equal(
    unwrapSearchUrl("https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%3Fx%3D1"),
    "https://example.com/a?x=1"
  );
  assert.equal(
    unwrapSearchUrl("https://www.bing.com/ck/a?u=a1aHR0cHM6Ly90ZWNoY3J1bmNoLmNvbS9vbWVuLWFp"),
    "https://techcrunch.com/omen-ai"
  );
  assert.equal(unwrapSearchUrl("/relative/path"), "");
});

test("extractSearchResultUrls returns useful absolute result links", () => {
  const urls = extractSearchResultUrls(`
    <a href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fcompany">result</a>
    <a href="/local">local</a>
  `);
  assert.deepEqual(urls, ["https://example.com/company"]);
});

test("extractSearchResultUrls resolves relative links with a search page base url", () => {
  const urls = extractSearchResultUrls('<a href="/p/123">article</a>', "https://www.36kr.com/search/articles/test");
  assert.deepEqual(urls, ["https://www.36kr.com/p/123"]);
});

test("extractBingResultUrls keeps only organic result links", () => {
  const urls = extractBingResultUrls(`
    <a href="https://www.calendar-365.com/week-number.html">navigation noise</a>
    <ol>
      <li class="b_algo"><h2><a href="https://techcrunch.com/2026/06/29/omen-ai">Omen AI</a></h2></li>
      <li class="b_algo"><h2><a href="https://www.bing.com/ck/a?u=a1aHR0cHM6Ly9uZXdzLmNydW5jaGJhc2UuY29tL3ZlbnR1cmUveGN1cmVz">XCures</a></h2></li>
    </ol>
  `, "https://cn.bing.com/search?q=startup");
  assert.deepEqual(urls, [
    "https://techcrunch.com/2026/06/29/omen-ai",
    "https://news.crunchbase.com/venture/xcures"
  ]);
});

test("extractBingResultItems preserves organic titles, snippets and ranks", () => {
  const items = extractBingResultItems(`
    <ol>
      <li class="b_algo">
        <h2><a href="https://www.magicschool.ai/about">About MagicSchool AI</a></h2>
        <div class="b_caption"><p>MagicSchool helps educators use AI across school districts.</p></div>
      </li>
    </ol>
  `, "https://www.bing.com/search?q=magicschool");
  assert.deepEqual(items, [{
    url: "https://www.magicschool.ai/about",
    title: "About MagicSchool AI",
    searchSnippet: "MagicSchool helps educators use AI across school districts.",
    resultRank: 1
  }]);
});

test("html utilities extract title and readable text", () => {
  const html = "<html><head><title> 测试 公司 </title><style>.x{}</style></head><body><script>x()</script><h1>标题</h1><p>A&amp;B&nbsp;正文</p></body></html>";
  assert.equal(extractTitle(html), "测试 公司");
  assert.equal(htmlToText(html), "标题 A&B 正文");
});

test("public url helpers filter search engines and build candidates", () => {
  assert.equal(isUsefulPublicUrl("https://example.com/a"), true);
  assert.equal(isUsefulPublicUrl("https://www.bing.com/search?q=x"), false);
  assert.ok(buildCompanyCandidateUrls("腾讯").some(value => value === "https://www.tencent.com"));
});

test("only search provider domains and their subdomains unwrap redirect parameters", () => {
  for (const host of ["otherbing.com", "bing.com.example.test", "duckduckgo.com.example.test"]) {
    const url = new URL("https://" + host + "/");
    url.searchParams.set("u", "https://example.test/article");
    url.searchParams.set("uddg", "https://example.test/article");
    assert.equal(unwrapSearchUrl(url.href), url.href);
  }
});
