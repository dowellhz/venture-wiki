const { testEnv } = require("./helpers/env.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { STARTUP_SITE_SEARCHES, getEnabledStartupSites } = require("../crawler/startup-sites.js");
const { extractSearchResultUrls } = require("../crawler/url-utils.js");
const { getCrawlerConfig } = require("../shared/runtime-config.js");

test("startup site config includes InnoHere company search source", () => {
  const site = STARTUP_SITE_SEARCHES.find((item) => item.id === "innohere");
  assert.ok(site);
  assert.equal(site.name, "InnoHere英诺嘿呀");
  assert.equal(site.buildUrl("茵诺医药"), "https://www.innohere.com/search.html?q=%E8%8C%B5%E8%AF%BA%E5%8C%BB%E8%8D%AF");
  assert.equal(site.resultPathPatterns.some((pattern) => pattern.test("/ir/132773/dynamics.html")), true);
  assert.equal(site.resultPathPatterns.some((pattern) => pattern.test("/ir/132773/general.html")), true);
  assert.equal(site.resultPathPatterns.some((pattern) => pattern.test("/search.html")), false);
});

test("startup site toggles can disable InnoHere", () => {
  const enabled = getEnabledStartupSites({ startupSiteToggles: { innohere: "0" } });
  assert.equal(enabled.some((site) => site.id === "innohere"), false);
});

test("InnoHere search page links resolve to company profile urls", () => {
  const site = STARTUP_SITE_SEARCHES.find((item) => item.id === "innohere");
  const urls = extractSearchResultUrls(`
    <a target="_blank" href="https://www.innohere.com/ir/132773/dynamics.html">
      <div class="title">茵诺医药</div>
    </a>
    <a href="/search.html?q=%E8%8C%B5%E8%AF%BA">搜索页</a>
  `, site.buildUrl("茵诺"));
  const resultUrls = urls.filter((url) => {
    const parsed = new URL(url);
    return site.resultPathPatterns.some((pattern) => pattern.test(parsed.pathname));
  });
  assert.deepEqual(resultUrls, ["https://www.innohere.com/ir/132773/dynamics.html"]);
});

test("runtime crawler config exposes InnoHere toggle", () => {
  const previous = testEnv.STARTUP_SITE_INNOHERE_ENABLED;
  testEnv.STARTUP_SITE_INNOHERE_ENABLED = "0";
  try {
    const config = getCrawlerConfig();
    const site = config.startupSites.find((item) => item.id === "innohere");
    assert.deepEqual(site, { id: "innohere", name: "InnoHere英诺嘿呀", enabled: "0" });
    assert.equal(config.startupSiteToggles.innohere, "0");
  } finally {
    if (previous === undefined) delete testEnv.STARTUP_SITE_INNOHERE_ENABLED;
    else testEnv.STARTUP_SITE_INNOHERE_ENABLED = previous;
  }
});
