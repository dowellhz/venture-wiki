const test = require("node:test");
const assert = require("node:assert/strict");
const { createCompanyMatcher } = require("../crawler/company-match.js");
const {
  diversifyPagesByQuery,
  normalizeQueryItems
} = require("../crawler/crawler-utils.js");

const matcher = createCompanyMatcher({
  minParsedTextLength: 20,
  buildCompanyNameVariants: (name) => name === "自变量机器人" ? ["自变量", "X Square Robot"] : []
});

test("company matcher rejects domain parking pages", () => {
  const page = { title: "Buy this domain", rawText: "HugeDomains captcha" };
  assert.equal(matcher.isRejectedPublicPage(page), true);
  assert.equal(matcher.pageMatchesCompany(page, "自变量机器人"), false);
});

test("company matcher accepts direct company page with business context", () => {
  const page = { title: "自变量机器人完成融资", text: "自变量机器人是一家机器人公司，产品面向具身智能。" };
  assert.equal(matcher.pageMatchesCompany(page, "自变量机器人"), true);
});

test("company matcher uses search hint variants with company context", () => {
  const page = { title: "X Square Robot 官网", searchSummary: "机器人公司产品介绍", url: "https://example.com" };
  assert.equal(matcher.searchHintMatchesCompany(page, "自变量机器人"), true);
});

test("generic search keeps the relevant Scholar result ahead of an unrelated engine result", () => {
  const query = "Siheng Chen Google Scholar";
  const pages = diversifyPagesByQuery([{
    query,
    url: "https://sgd.currencyrate.today/php",
    title: "Live Singapore Dollar to Philippine Pesos Exchange Rate",
    searchSummary: "Convert SGD to PHP."
  }, {
    query,
    url: "https://scholar.google.com/citations?user=W_Q33RMAAAAJ&hl=en",
    title: "Siheng Chen",
    searchSummary: "Shanghai Jiao Tong University - Google Scholar"
  }], { rankByQueryRelevance: true });

  assert.equal(pages[0].url, "https://scholar.google.com/citations?user=W_Q33RMAAAAJ&hl=en");
});

test("query normalization preserves person search metadata", () => {
  const queries = normalizeQueryItems([{
    key: "scholar",
    section: "leadership:陈思衡",
    query: "Siheng Chen Google Scholar",
    personName: "陈思衡",
    searchSubject: "Siheng Chen",
    intent: "scholar_identifier"
  }], "search", 10, 1);

  assert.equal(queries[0].personName, "陈思衡");
  assert.equal(queries[0].searchSubject, "Siheng Chen");
  assert.equal(queries[0].intent, "scholar_identifier");
});
