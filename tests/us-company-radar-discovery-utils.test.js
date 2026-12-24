const test = require("node:test");
const assert = require("node:assert/strict");
const { buildDiscoverySearchQueries, parseRssItems, parseWordpressJsonItems } = require("../us-company/discovery-service.js");
const { DEFAULT_US_COMPANY_DISCOVERY_SOURCES } = require("../us-company/discovery-sources.js");
const { isExcludedFundingNews } = require("../us-company/candidate-utils.js");
const { buildUsCompanyEnrichmentQueries, resolveSearchCompanyName } = require("../us-company/search-query-builder.js");


test("parseRssItems extracts funding RSS fields", () => {
  const items = parseRssItems(`
    <rss><channel><item>
      <title><![CDATA[Acme AI raises $12M seed round led by Example Ventures]]></title>
      <link>https://example.com/acme-ai-seed</link>
      <pubDate>Mon, 29 Jun 2026 10:00:00 GMT</pubDate>
      <description><![CDATA[Acme AI is building agent software.]]></description>
    </item></channel></rss>
  `);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Acme AI raises $12M seed round led by Example Ventures");
  assert.equal(items[0].link, "https://example.com/acme-ai-seed");
  assert.equal(items[0].publishedAt, "2026-06-29T10:00:00.000Z");
});

test("parseWordpressJsonItems extracts rendered fields", () => {
  const items = parseWordpressJsonItems(JSON.stringify([
    {
      title: { rendered: "Beta Bio raised $25 million Series A" },
      excerpt: { rendered: "<p>Funding news</p>" },
      link: "https://example.com/beta",
      date_gmt: "2026-06-28T12:00:00"
    }
  ]));
  assert.equal(items[0].title, "Beta Bio raised $25 million Series A");
  assert.equal(items[0].summary, "Funding news");
});

test("US radar default discovery sources keep only financing-focused feeds", () => {
  const ids = DEFAULT_US_COMPANY_DISCOVERY_SOURCES.map((source) => source.id);
  assert.deepEqual(ids, [
    "techcrunch-startups-rss",
    "techcrunch-venture-rss",
    "crunchbase-news-venture-rss",
    "crunchbase-news-startups-rss",
    "prnewswire-venture-capital-rss",
    "finsmes-rss",
    "venturebeat-ai-rss",
    "siliconangle-ai-rss"
  ]);
  assert.ok(DEFAULT_US_COMPANY_DISCOVERY_SOURCES.every((source) => ["rss", "search-only"].includes(source.type) && /^https:\/\//.test(source.url)));
  assert.equal(DEFAULT_US_COMPANY_DISCOVERY_SOURCES.find((source) => source.id === "finsmes-rss").type, "search-only");
  assert.equal(DEFAULT_US_COMPANY_DISCOVERY_SOURCES.find((source) => source.id === "prnewswire-venture-capital-rss").type, "search-only");
  assert.equal(DEFAULT_US_COMPANY_DISCOVERY_SOURCES.find((source) => source.id === "venturebeat-ai-rss").type, "search-only");
  assert.equal(DEFAULT_US_COMPANY_DISCOVERY_SOURCES.find((source) => source.id === "prnewswire-venture-capital-rss").sourceTier, "tier2");
  assert.ok(DEFAULT_US_COMPANY_DISCOVERY_SOURCES.every((source) => source.sourceTier === "tier1" || source.sourceTier === "tier2"));
});

test("US radar discovery excludes industry snapshots and fund manager fundraising", () => {
  assert.equal(isExcludedFundingNews("Sector Snapshot: Robotics Startups On Fire As Venture Funding Surges To Record Numbers In 2026"), true);
  assert.equal(isExcludedFundingNews("Valor Equity Partners looks to raise a $2.5B Fund VII, per Bloomberg"), true);
  assert.equal(isExcludedFundingNews("Venture firm Menlo Ventures has raised $3 billion across two new funds"), true);
  assert.equal(isExcludedFundingNews("After betting the firm on Anthropic, Menlo Ventures raises victorious $3B fund"), true);
  assert.equal(isExcludedFundingNews("Qualcomm shares jump 14% on Modular acquisition, guidance upgrade"), true);
  assert.equal(isExcludedFundingNews("Momentic raises the bar for software testing with agentic quality platform"), true);
  assert.equal(isExcludedFundingNews("Salesforce to acquire customer service automation startup Fin for $3.6B"), true);
  assert.equal(isExcludedFundingNews("Acme AI raises $12M seed round led by Example Ventures"), false);
});

test("US radar search queries use canonical company names and targeted news sites", () => {
  const aseonCandidate = {
    nameEn: "Robotaxis",
    sourceTitle: "Robotaxis drive miles just to get cleaned and charged; this new startup wants to fix that",
    sourceExcerpt: "Aseon Labs, which came out of Y Combinator's 2026 spring cohort, has raised $10 million from Crane Venture Partners and others.",
    fundingAmount: "$10 million",
    fundingRound: "",
    sourceUrl: "https://techcrunch.com/2026/06/26/this-silicon-valley-startup-has-raised-10m-to-build-pitstops-to-clean-and-charge-robotaxis/"
  };
  assert.equal(resolveSearchCompanyName(aseonCandidate), "Aseon Labs");
  const aseonQueryItems = buildUsCompanyEnrichmentQueries(aseonCandidate);
  assert.deepEqual(aseonQueryItems.slice(0, 5).map((item) => item.key), ["company_name", "company_profile", "products_business", "operating_progress", "leadership"]);
  assert.ok(aseonQueryItems[0].query.includes("\"Aseon Labs\" startup company official website"));
  assert.equal(aseonQueryItems.find((item) => item.key === "company_funding_basic").query, "\"Aseon Labs\" $10 million");
  const aseonQueries = aseonQueryItems.map((item) => item.query).join("\n");
  assert.match(aseonQueryItems.find((item) => item.key === "official_funding_release").query, /"press release" investors/);
  assert.match(aseonQueries, /"Aseon Labs"/);
  assert.doesNotMatch(aseonQueries, /"Robotaxis"/);
  assert.match(aseonQueries, /site:techcrunch\.com/);
  assert.match(aseonQueries, /site:news\.crunchbase\.com/);
  assert.match(aseonQueries, /products platform services business model pricing/);
  assert.match(aseonQueries, /customers adoption revenue growth milestones/);
  assert.match(aseonQueries, /competition challenges risks lawsuit regulation/);
  assert.match(aseonQueries, /-site:techcrunch\.com/);
  assert.ok(aseonQueryItems.every((item) => item.query.length < 240));
  assert.doesNotMatch(aseonQueries, /豆瓣|百度百科|影评/);

  const historyHeavyQueries = buildUsCompanyEnrichmentQueries({
    nameEn: "Anthropic",
    fundingAmount: "$65B",
    fundingRound: "Series H",
    fundingEvents: [{ round: "Series H", amount: "$65B" }]
  });
  assert.ok(historyHeavyQueries.some((item) => item.key === "independent_news"));
  assert.ok(historyHeavyQueries.some((item) => item.key === "leadership"));
  assert.ok(historyHeavyQueries.some((item) => item.key === "founder_profiles_general"));
  assert.ok(historyHeavyQueries.some((item) => item.key === "funding_history_overview"));
  assert.ok(historyHeavyQueries.findIndex((item) => String(item.key).startsWith("round_supplement_")) < historyHeavyQueries.findIndex((item) => item.key === "funding_history_overview"));
  assert.ok(historyHeavyQueries.some((item) => item.key === "round_supplement_H轮补搜"));
  assert.ok(historyHeavyQueries.some((item) => item.key === "round_supplement_G轮补搜"));
  assert.ok(historyHeavyQueries.findIndex((item) => item.key === "round_supplement_G轮补搜") < historyHeavyQueries.findIndex((item) => item.key === "independent_news"));
  assert.ok(historyHeavyQueries.some((item) => item.key === "risk_competition"));

  const founderAwareQueries = buildUsCompanyEnrichmentQueries({
    nameEn: "Anthropic",
    founders: ["Dario Amodei", "Daniela Amodei", "Chris Olah"]
  });
  assert.equal(founderAwareQueries.find((item) => item.key === "founder_profiles_named").section, "leadership");
  assert.match(founderAwareQueries.find((item) => item.key === "founder_profiles_named").query, /"Dario Amodei"/);

  const manyFounderQueries = buildUsCompanyEnrichmentQueries({
    nameEn: "Anthropic",
    fundingAmount: "$65B",
    fundingRound: "Series H",
    founders: ["Dario Amodei", "Daniela Amodei", "Chris Olah", "Jack Clark", "Jared Kaplan", "Sam McCandlish", "Tom Brown"],
    fundingEvents: [{ round: "Series H", amount: "$65B" }]
  });
  assert.ok(manyFounderQueries.some((item) => item.key === "founder_profiles_named" && item.query.includes("\"Daniela Amodei\"") && item.query.includes("\"Tom Brown\"")));
  assert.ok(manyFounderQueries.some((item) => item.key === "round_supplement_G轮补搜"));

  const generalCandidate = {
    nameEn: "General",
    sourceTitle: "General Intuition's $2.3B bet that video games can train AI agents for the real world",
    fundingAmount: "$2.3B"
  };
  assert.equal(resolveSearchCompanyName(generalCandidate), "General Intuition");
  assert.ok(buildUsCompanyEnrichmentQueries(generalCandidate)[0].query.includes("\"General Intuition\" startup company official website"));

  const omenQueries = buildUsCompanyEnrichmentQueries({
    nameEn: "Omen AI",
    fundingAmount: "$31 million",
    fundingRound: "Series A"
  });
  assert.ok(omenQueries[0].query.includes("\"Omen AI\" startup company official website"));
  assert.match(omenQueries.map((item) => item.query).join("\n"), /-site:omen\.com/);

  const sectorCandidate = {
    nameEn: "Sector",
    sourceTitle: "Sector Snapshot: Robotics Startups On Fire As Venture Funding Surges To Record Numbers In 2026"
  };
  assert.equal(resolveSearchCompanyName(sectorCandidate), "");
  assert.deepEqual(buildUsCompanyEnrichmentQueries(sectorCandidate), []);
});

test("US radar profile queries use known domains, structured founder hints and independent source separation", () => {
  const officialQueries = buildUsCompanyEnrichmentQueries({
    nameEn: "MagicSchool AI",
    website: "magicschool.ai",
    sourceUrl: "https://magicschool.ai/news/update",
    aiNormalization: {
      founders: ["Adeel Khan"],
      founderProfiles: [{ name: "Jane Doe" }]
    },
    founderProfiles: [{ name: "John Doe" }]
  });
  assert.match(officialQueries.find((item) => item.key === "company_profile").query, /site:magicschool\.ai/);
  assert.match(officialQueries.find((item) => item.key === "products_business").query, /site:magicschool\.ai/);
  assert.match(officialQueries.find((item) => item.key === "official_funding_release").query, /site:magicschool\.ai/);
  assert.doesNotMatch(officialQueries.find((item) => item.key === "independent_news").query, /-site:magicschool\.ai/);
  const founderQuery = officialQueries.find((item) => item.key === "founder_profiles_named").query;
  assert.match(founderQuery, /"Adeel Khan"/);
  assert.match(founderQuery, /"Jane Doe"/);
  assert.match(founderQuery, /"John Doe"/);

  const independentQueries = buildUsCompanyEnrichmentQueries({
    nameEn: "Acme AI",
    website: "https://acme.ai/about",
    sourceUrl: "https://news.crunchbase.com/venture/acme-ai"
  });
  assert.match(independentQueries.find((item) => item.key === "independent_news").query, /-site:news\.crunchbase\.com/);
  assert.equal(resolveSearchCompanyName({
    companyName: "Acme announced",
    sourceTitle: "Acme Robotics raises a seed round"
  }), "Acme Robotics");
  assert.equal(resolveSearchCompanyName({
    sourceExcerpt: "Acme Systems raised $5 million in seed funding."
  }), "Acme Systems");
});

test("US radar discovery search queries include broader source and sector coverage", () => {
  const queries = buildDiscoverySearchQueries({ lookbackDays: 7 });
  const keys = queries.map((item) => item.key);
  const firstTwentyKeys = keys.slice(0, 20);
  assert.ok(keys.includes("startup_raises_site_businesswire"));
  assert.ok(keys.includes("startup_raises_site_venturebeat"));
  assert.ok(keys.includes("startup_raises_site_globenewswire"));
  assert.ok(keys.includes("startup_raises_site_techfundingnews"));
  assert.ok(keys.includes("startup_stealth_funding_recent"));
  assert.ok(keys.includes("pre_seed_funding"));
  assert.ok(keys.includes("fintech_startup_funding"));
  assert.ok(keys.includes("devtools_data_infra_funding"));
  assert.ok(firstTwentyKeys.includes("startup_raises_site_finsmes"));
  assert.ok(firstTwentyKeys.includes("ai_startup_funding"));
  assert.ok(firstTwentyKeys.includes("series_b_funding"));
  const generic = queries.find((item) => item.key === "startup_funding_recent").query;
  assert.match(generic, /"raised" OR "raises" OR "secured"/);
  assert.match(generic, /-Windows -boot -programs -apps -launcher/);
});
