const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildDirectBingRssSearchUrl,
  buildDirectBingSearchUrl,
  createUsCompanySearchService,
  directBingBaseUrls,
  isFundingSearchItem,
  normalizeDirectBingBaseUrl,
  isUsCompanyRadarSearchNoise
} = require("../crawler/us-search-service.js");

test("US search service builds English Bing search URLs", () => {
  const url = new URL(buildDirectBingSearchUrl("Omen AI Series A"));
  assert.equal(url.hostname, "cn.bing.com");
  assert.equal(url.searchParams.get("q"), "Omen AI Series A");
  assert.equal(url.searchParams.get("ensearch"), "1");
  assert.equal(url.searchParams.get("cc"), "US");
  assert.equal(url.searchParams.get("setlang"), "en-US");
  assert.equal(url.searchParams.get("mkt"), "en-US");
  assert.equal(url.searchParams.get("first"), "1");
  assert.equal(url.searchParams.get("count"), "10");

  const secondPage = new URL(buildDirectBingSearchUrl("Omen AI Series A", "", { pageNo: 2, limit: 4 }));
  assert.equal(secondPage.searchParams.get("first"), "5");
  assert.equal(secondPage.searchParams.get("count"), "4");
});

test("US search service supports configurable Bing base URL", () => {
  const url = new URL(buildDirectBingSearchUrl("Omen AI Series A", "https://www.bing.com/"));
  assert.equal(url.origin, "https://www.bing.com");
  assert.equal(url.pathname, "/search");
  assert.equal(url.searchParams.get("q"), "Omen AI Series A");
  assert.equal(normalizeDirectBingBaseUrl("not a url"), "https://cn.bing.com");

  const rssUrl = new URL(buildDirectBingRssSearchUrl("Omen AI Series A", "https://www.bing.com/"));
  assert.equal(rssUrl.searchParams.get("format"), "rss");
  assert.equal(rssUrl.searchParams.get("ensearch"), "1");
  assert.equal(rssUrl.searchParams.get("setlang"), "en-US");
});

test("US search service falls back to Bing RSS when HTML search is challenged", async () => {
  const calls = [];
  const service = createUsCompanySearchService({
    configuredScopes: ["company_ingest_english"],
    fetchImpl: async (url) => {
      const value = String(url);
      calls.push(value);
      if (!value.includes("format=rss")) {
        return { ok: true, text: async () => "<html><body>Verify you are human</body></html>" };
      }
      return {
        ok: true,
        text: async () => [
          '<?xml version="1.0"?><rss><channel>',
          '<item><title>Adaptive AI</title><link>https://adaptive.ai/</link></item>',
          '<item><title>Adaptive AI profile</title><link>https://example.com/adaptive-ai?x=1&amp;y=2</link></item>',
          "</channel></rss>"
        ].join("")
      };
    }
  });

  const pages = await service.fetchDirectBingSearchPages("Adaptive AI", [
    { key: "overview", query: "Adaptive AI company official website" }
  ], {}, {
    scope: "company_ingest_english",
    directBingBaseUrl: "https://www.bing.com"
  });

  assert.deepEqual(pages.map((page) => page.url), [
    "https://adaptive.ai/",
    "https://example.com/adaptive-ai?x=1&y=2"
  ]);
  assert.equal(pages.every((page) => page.intent === "BingRssFallback/overview"), true);
  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[1]).searchParams.get("format"), "rss");
});

test("US search service supports ordered Bing base URL fallback", async () => {
  const calls = [];
  const service = createUsCompanySearchService({
    fetchImpl: async (url) => {
      const value = String(url);
      calls.push(value);
      if (value.startsWith("https://www.bing.com/search")) {
        return { ok: true, text: async () => "<html><body></body></html>" };
      }
      return {
        ok: true,
        text: async () => '<html><body><ol><li class="b_algo"><h2><a href="https://example.com/fallback">Fallback result</a></h2></li></ol></body></html>'
      };
    }
  });

  const pages = await service.fetchDirectBingSearchPages("Fallback AI", [
    { key: "company_name", section: "company_profile", query: "Fallback AI" }
  ], {}, {
    scope: "us_company_radar",
    directBingBaseUrls: ["https://www.bing.com", "https://cn.bing.com"]
  });

  assert.deepEqual(pages.map((page) => page.url), ["https://example.com/fallback"]);
  assert.ok(calls[0].startsWith("https://www.bing.com/search"));
  assert.equal(new URL(calls[1]).searchParams.get("format"), "rss");
  assert.ok(calls[2].startsWith("https://cn.bing.com/search"));
  assert.deepEqual(directBingBaseUrls({ directBingBaseUrls: "https://www.bing.com,https://cn.bing.com" }).map((url) => new URL(url).origin), [
    "https://www.bing.com",
    "https://cn.bing.com"
  ]);
});

test("US search service detects US radar noisy Chinese result pages", () => {
  assert.equal(isUsCompanyRadarSearchNoise({
    scope: "us_company_radar",
    url: "https://zhidao.baidu.com/question/1",
    title: "百度知道"
  }), true);
  assert.equal(isUsCompanyRadarSearchNoise({
    scope: "us_company_radar",
    url: "https://example.cn/company",
    title: "中文公司资料"
  }), true);
  assert.equal(isUsCompanyRadarSearchNoise({
    scope: "us_company_radar",
    url: "https://www.bilibili.com/",
    title: "哔哩哔哩"
  }), true);
  assert.equal(isUsCompanyRadarSearchNoise({
    scope: "us_company_radar",
    url: "https://ts1.tc.mm.bing.net/th?id=OHR.DungeonPark_ZH-CN9544093701_1920x1080.webp",
    title: "Bing image"
  }), true);
  assert.equal(isUsCompanyRadarSearchNoise({
    scope: "us_company_radar",
    url: "https://www.msn.com/en-us/autos/other/ai-world-model-startup-odyssey-lands-310m",
    title: "Microsoft Start privacy page"
  }), true);
  assert.equal(isUsCompanyRadarSearchNoise({
    scope: "us_company_radar",
    url: "https://www.calendar-365.com/week-number.html",
    title: "Week number"
  }), true);
  assert.equal(isUsCompanyRadarSearchNoise({
    scope: "us_company_radar",
    url: "https://www.powerthesaurus.org/seltz",
    title: "Seltz synonyms"
  }), true);
  assert.equal(isUsCompanyRadarSearchNoise({
    scope: "us_company_radar",
    url: "https://www.chinatimes.com/opinion/20260624002878-262110",
    title: "AI前沿解密：Claude背後看見AI兄妹的堅持"
  }), true);
  assert.equal(isUsCompanyRadarSearchNoise({
    scope: "us_company_radar",
    url: "https://c.clarity.ms/collect",
    title: "analytics"
  }), true);
  assert.equal(isUsCompanyRadarSearchNoise({
    scope: "us_company_radar",
    url: "https://techcrunch.com/2026/06/omen-ai",
    title: "Omen AI raises Series A"
  }), false);
  assert.equal(isUsCompanyRadarSearchNoise({
    scope: "company",
    url: "https://zhidao.baidu.com/question/1",
    title: "百度知道"
  }), false);
});

test("US search service identifies funding search items", () => {
  assert.equal(isFundingSearchItem({ section: "funding_event" }), true);
  assert.equal(isFundingSearchItem({ section: "funding_news" }), true);
  assert.equal(isFundingSearchItem({ key: "press_release" }), true);
  assert.equal(isFundingSearchItem({ section: "融资" }), true);
  assert.equal(isFundingSearchItem({ section: "company_profile" }), false);
});

test("US search service fetches direct Bing pages independently from Chromium Search", async () => {
  const calls = [];
  const audits = [];
  const service = createUsCompanySearchService({
    appendAuditEvent: async (event, payload) => audits.push({ event, payload }),
    fetchImpl: async (url) => {
      calls.push(String(url));
      return {
        ok: true,
        text: async () => '<html><body><ol><li class="b_algo"><h2><a href="https://example.com/omen-ai">Omen AI</a></h2><div class="b_caption"><p>Omen AI raised a Series A.</p></div></li></ol></body></html>'
      };
    }
  });

  const pages = await service.fetchDirectBingSearchPages("Omen AI", [
    { key: "company_name", section: "company_profile", query: "Omen AI" }
  ], {}, { scope: "us_company_radar", directBingBaseUrl: "https://www.bing.com" });

  assert.deepEqual(pages.map((page) => page.url), ["https://example.com/omen-ai"]);
  assert.equal(pages[0].title, "Omen AI");
  assert.equal(pages[0].searchSnippet, "Omen AI raised a Series A.");
  assert.equal(pages[0].section, "company_profile");
  assert.ok(calls[0].startsWith("https://www.bing.com/search"));
  assert.equal(new URL(calls[0]).searchParams.get("ensearch"), "1");
  assert.equal(audits[0].event, "crawler.configured_search.bing_fallback");
  assert.equal(audits[0].payload.urls, 1);
});

test("US search service tries the backup Bing origin when the first origin only returns unrelated results", async () => {
  const calls = [];
  const service = createUsCompanySearchService({
    fetchImpl: async (url) => {
      const requestUrl = new URL(String(url));
      calls.push(`${requestUrl.hostname}:${requestUrl.searchParams.get("format") || "html"}`);
      if (requestUrl.hostname === "www.bing.com") {
        const body = requestUrl.searchParams.get("format") === "rss"
          ? "<rss><channel><item><title>India itinerary</title><link>https://travel.example/india</link></item></channel></rss>"
          : '<ol><li class="b_algo"><h2><a href="https://travel.example/india">India itinerary planner</a></h2></li></ol>';
        return { ok: true, text: async () => body };
      }
      return {
        ok: true,
        text: async () => '<ol><li class="b_algo"><h2><a href="https://www.magicschool.ai/about">About MagicSchool AI</a></h2><p>MagicSchool serves educators and school districts.</p></li></ol>'
      };
    }
  });

  const pages = await service.fetchDirectBingSearchPages("MagicSchool AI", [
    { key: "company_profile", section: "company_profile", query: '"MagicSchool AI" about company' }
  ], { maxSearchPages: 1 }, {
    scope: "us_company_radar",
    directBingBaseUrls: ["https://www.bing.com", "https://cn.bing.com"]
  });

  assert.deepEqual(pages.map((page) => page.url), ["https://www.magicschool.ai/about"]);
  assert.deepEqual(calls, ["www.bing.com:html", "www.bing.com:rss", "cn.bing.com:html"]);
});

test("US search service completes every planned research group when query coverage is required", async () => {
  const queriesSeen = [];
  const service = createUsCompanySearchService({
    resultLimit: 1,
    maxCandidatePages: 1,
    fetchImpl: async (url) => {
      const query = new URL(String(url)).searchParams.get("q");
      queriesSeen.push(query);
      return {
        ok: true,
        text: async () => `<ol><li class="b_algo"><h2><a href="https://acme.example/${queriesSeen.length}">Acme ${query}</a></h2></li></ol>`
      };
    }
  });

  await service.fetchDirectBingSearchPages("Acme", [
    { key: "profile", section: "company_profile", query: '"Acme" company' },
    { key: "products", section: "product_services", query: '"Acme" products' },
    { key: "risks", section: "risks", query: '"Acme" risks' }
  ], { requireQueryCoverage: true, queryLimit: 3, maxSearchPages: 1 }, {
    scope: "us_company_radar",
    directBingBaseUrl: "https://www.bing.com"
  });

  assert.deepEqual(queriesSeen, ['"Acme" company', '"Acme" products', '"Acme" risks']);
});

test("US search service returns unverified domain hypotheses when every Bing origin misses the subject", async () => {
  const service = createUsCompanySearchService({
    fetchImpl: async (url) => ({
      ok: true,
      text: async () => String(url).includes("format=rss")
        ? "<rss><channel></channel></rss>"
        : "<html><body>No results</body></html>"
    })
  });

  const pages = await service.fetchDirectBingSearchPages("MagicSchool AI", [
    { key: "company_profile", section: "company_profile", query: '"MagicSchool AI" official website' }
  ], { maxSearchPages: 1 }, {
    scope: "us_company_radar",
    directBingBaseUrls: ["https://www.bing.com", "https://cn.bing.com"]
  });

  assert.deepEqual(pages.map((page) => page.url), [
    "https://magicschool.ai/",
    "https://magicschool.com/"
  ]);
  assert.equal(pages.every((page) => page.sourceAcquisitionStatus === "unverified_domain_hypothesis"), true);
});

test("US search service can force official-domain hypotheses when funding results already match", async () => {
  const service = createUsCompanySearchService({
    maxCandidatePages: 4,
    fetchImpl: async () => ({
      ok: true,
      text: async () => '<ol><li class="b_algo"><h2><a href="https://news.example/othello">Othello raises a round</a></h2></li></ol>'
    })
  });

  const pages = await service.fetchDirectBingSearchPages("Othello", [
    { key: "funding", section: "funding_event", query: '"Othello" funding' }
  ], { maxSearchPages: 1, includeDomainHypotheses: "always" }, {
    scope: "us_company_radar",
    directBingBaseUrl: "https://www.bing.com"
  });

  assert.equal(pages.some((page) => page.url === "https://othello.ai/"), true);
  assert.equal(pages.some((page) => page.url === "https://news.example/othello"), true);
});

test("US search service fetches Bing page two only when page one is insufficient", async () => {
  const calls = [];
  const service = createUsCompanySearchService({
    resultLimit: 2,
    maxCandidatePages: 2,
    fetchImpl: async (url) => {
      const requestUrl = new URL(String(url));
      calls.push(requestUrl.searchParams.get("first"));
      const secondPage = requestUrl.searchParams.get("first") === "3";
      return {
        ok: true,
        text: async () => secondPage
          ? [
              '<ol>',
              '<li class="b_algo"><h2><a href="https://example.com/first">Adaptive AI duplicate</a></h2></li>',
              '<li class="b_algo"><h2><a href="https://example.com/second">Adaptive AI second</a></h2></li>',
              '</ol>'
            ].join("")
          : '<ol><li class="b_algo"><h2><a href="https://example.com/first">Adaptive AI first</a></h2></li></ol>'
      };
    }
  });

  const pages = await service.fetchDirectBingSearchPages("Adaptive AI", [
    { key: "company_name", section: "company_profile", query: "Adaptive AI" }
  ], {}, { scope: "us_company_radar" });

  assert.deepEqual(calls, ["1", "3"]);
  assert.deepEqual(pages.map((page) => page.url), [
    "https://example.com/first",
    "https://example.com/second"
  ]);
});

test("US search service stops after a full Bing first page", async () => {
  const calls = [];
  const service = createUsCompanySearchService({
    resultLimit: 2,
    maxCandidatePages: 2,
    fetchImpl: async (url) => {
      calls.push(new URL(String(url)).searchParams.get("first"));
      return {
        ok: true,
        text: async () => [
          '<ol>',
          '<li class="b_algo"><h2><a href="https://example.com/one">Adaptive AI one</a></h2></li>',
          '<li class="b_algo"><h2><a href="https://example.com/two">Adaptive AI two</a></h2></li>',
          '</ol>'
        ].join("")
      };
    }
  });

  await service.fetchDirectBingSearchPages("Adaptive AI", [
    { key: "company_name", section: "company_profile", query: "Adaptive AI" }
  ], {}, { scope: "us_company_radar" });

  assert.deepEqual(calls, ["1"]);
});

test("US search service keeps funding news before noisy web results", async () => {
  const service = createUsCompanySearchService({
    resultLimit: 3,
    maxCandidatePages: 3,
    fetchImpl: async (url) => {
      const value = String(url);
      if (value.startsWith("https://cn.bing.com/news/search")) {
        return {
          ok: true,
          text: async () => [
            '<a href="https://techcrunch.com/2026/06/omen-ai">Omen AI funding</a>',
            '<a href="https://siliconangle.com/2026/06/omen-ai">Omen AI raises Series A</a>'
          ].join("")
        };
      }
      return {
        ok: true,
        text: async () => [
          '<ol>',
          '<li class="b_algo"><h2><a href="https://www.omen.com/us.html">HP Omen</a></h2></li>',
          '<li class="b_algo"><h2><a href="https://www.hp.com/us-en/gaming-pc.html">HP Gaming</a></h2></li>',
          '<li class="b_algo"><h2><a href="https://www.merriam-webster.com/dictionary/omen">Dictionary</a></h2></li>',
          '</ol>'
        ].join("")
      };
    }
  });

  const pages = await service.fetchDirectBingSearchPages("Omen AI", [
    { key: "exact_funding", section: "funding_event", query: "Omen AI Series A data centers" }
  ], {}, { scope: "us_company_radar" });

  assert.deepEqual(pages.map((page) => page.url), [
    "https://techcrunch.com/2026/06/omen-ai",
    "https://siliconangle.com/2026/06/omen-ai",
    "https://www.omen.com/us.html"
  ]);
  assert.deepEqual(pages.map((page) => page.queryKey), [
    "exact_funding",
    "exact_funding",
    "exact_funding"
  ]);
});

test("US search service filters noisy Bing web results before applying per-query limit", async () => {
  const service = createUsCompanySearchService({
    resultLimit: 2,
    maxCandidatePages: 2,
    fetchImpl: async () => ({
      ok: true,
      text: async () => [
        '<ol>',
        '<li class="b_algo"><h2><a href="https://www.bilibili.com/">Bilibili</a></h2></li>',
        '<li class="b_algo"><h2><a href="https://ts1.tc.mm.bing.net/th?id=OHR.DungeonPark_ZH-CN9544093701_1920x1080.webp">Bing image</a></h2></li>',
        '<li class="b_algo"><h2><a href="https://www.orderful.com/">Orderful official site</a></h2></li>',
        '</ol>'
      ].join("")
    })
  });

  const pages = await service.fetchDirectBingSearchPages("Orderful", [
    { key: "company_name", section: "company_profile", query: "Orderful" }
  ], {}, { scope: "us_company_radar" });

  assert.deepEqual(pages.map((page) => page.url), ["https://www.orderful.com/"]);
});

test("US search service preserves external news when official pages dominate", async () => {
  const service = createUsCompanySearchService({
    resultLimit: 8,
    maxCandidatePages: 4,
    fetchImpl: async () => ({
      ok: true,
      text: async () => [
        '<ol>',
        '<li class="b_algo"><h2><a href="https://www.anthropic.com/">Anthropic official</a></h2></li>',
        '<li class="b_algo"><h2><a href="https://www.anthropic.com/news/series-h">Anthropic Series H</a></h2></li>',
        '<li class="b_algo"><h2><a href="https://www.anthropic.com/news/claude">Anthropic Claude</a></h2></li>',
        '<li class="b_algo"><h2><a href="https://techcrunch.com/2026/05/anthropic-series-h">TechCrunch Anthropic funding</a></h2></li>',
        '<li class="b_algo"><h2><a href="https://venturebeat.com/ai/anthropic-series-h">VentureBeat Anthropic funding</a></h2></li>',
        '</ol>'
      ].join("")
    })
  });

  const pages = await service.fetchDirectBingSearchPages("Anthropic", [
    { key: "company_name", section: "company_profile", query: "Anthropic funding" }
  ], {}, { scope: "us_company_radar" });
  const hosts = pages.map((page) => new URL(page.url).hostname.replace(/^www\./, ""));

  assert.equal(pages.length, 4);
  assert.equal(hosts.filter((host) => host === "anthropic.com").length, 2);
  assert.ok(hosts.some(value => value === "techcrunch.com"));
  assert.ok(hosts.some(value => value === "venturebeat.com"));
});
