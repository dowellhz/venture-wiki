const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyEnrichmentService } = require("../us-company/enrichment-service.js");


test("US enrichment keeps discovery source when later search duplicate is blocked", async () => {
  const sourceUrl = "https://news.crunchbase.com/venture/marketing-digital-ad-tracker-appsflyer-lands-1b/";
  const pages = [
    {
      url: sourceUrl,
      title: "Access denied",
      status: 403,
      rawText: "Access denied captcha blocked"
    },
    {
      url: "https://www.appsflyer.com/",
      title: "AppsFlyer | Modern Marketing Cloud",
      rawText: "AppsFlyer helps marketers measure and optimize marketing."
    }
  ];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({ urls: pages.map((item) => item.url), providers: ["mock"], pages })
    },
    now: () => "2026-06-30T00:00:00.000Z"
  });
  const candidate = await service.enrichCandidate({
    id: "candidate_appsflyer",
    nameEn: "AppsFlyer",
    sourceUrl,
    sourceTitle: "AppsFlyer Reportedly Lands $1B At $2.7B Valuation To Help Companies Track Digital Ads",
    sourceExcerpt: "Data analytics company AppsFlyer reportedly secured more than $1 billion in a Series E funding round.",
    fundingAmount: "$1B",
    fundingRound: "Series E",
    status: "discovered",
    confidence: 0.6
  });
  assert.equal(candidate.enrichmentSummary.sourceCount, 2);
  assert.equal(candidate.sourceCrawlSummary.byType.funding_news, 1);
  assert.ok(candidate.sourceMaterials.some((item) => item.sourceUrl === sourceUrl));
});

test("US enrichment drops stale excerpts outside the current relevant source set", async () => {
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({
        urls: ["https://siliconangle.com/orderful"],
        providers: ["mock"],
        pages: [{
          url: "https://siliconangle.com/orderful",
          title: "Orderful raises Series C",
          rawText: "Orderful raised a $35M Series C round led by Koch Disruptive Technologies."
        }]
      })
    },
    aiNormalizer: async () => ({
      nameEn: "Orderful",
      relevantSourceUrls: ["https://siliconangle.com/orderful"],
      strongSourceUrls: ["https://siliconangle.com/orderful"],
      fundingAmount: "$35M",
      fundingRound: "Series C",
      investors: "Koch Disruptive Technologies",
      confidence: 0.9
    }),
    now: () => "2026-07-04T00:00:00.000Z"
  });

  const candidate = await service.enrichCandidate({
    id: "candidate_orderful",
    nameEn: "Orderful",
    status: "enriched",
    confidence: 0.8,
    sourceExcerpts: [
      { sourceUrl: "https://www.office.com/", sourceTitle: "Microsoft 365", sourceType: "official_site", excerpt: "Microsoft 365 home page." }
    ],
    sourceMaterials: [
      { sourceUrl: "https://www.office.com/", sourceTitle: "Microsoft 365", sourceType: "official_site", text: "Microsoft 365 home page." }
    ]
  });

  assert.deepEqual(candidate.sourceExcerpts.map((item) => item.sourceUrl), ["https://siliconangle.com/orderful"]);
  assert.deepEqual(candidate.sourceMaterials.map((item) => item.sourceUrl), ["https://siliconangle.com/orderful"]);
});

test("US enrichment uses AI normalization to reject unrelated search pages", async () => {
  const pages = [
    {
      url: "https://cn.technode.com/post/sea-now",
      title: "越南拟设立1亿美元国家创投基金",
      rawText: "越南和新加坡创投新闻，没有相关美国公司资料。"
    },
    {
      url: "https://www.yicai.com/video/1169450.html",
      title: "创新工场创始人 李开复",
      rawText: "在OpenAI、谷歌等AI龙头的厮杀中，一批AI独角兽在幕后活跃。"
    },
    {
      url: "https://www.sohu.com/a/860806461_121798711",
      title: "404,您访问的页面已经不存在!",
      rawText: "404,您访问的页面已经不存在!"
    }
  ];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({
        urls: pages.map((item) => item.url),
        providers: ["mock"],
        pages
      })
    },
    aiNormalizer: async () => ({
      nameEn: "Nebulock",
      relevantSourceUrls: [
        "https://siliconangle.com/2026/06/25/nebulock-raises-25m-expand-hunt-first-security-platform/",
        "https://www.yicai.com/video/1169450.html"
      ],
      strongSourceUrls: ["https://siliconangle.com/2026/06/25/nebulock-raises-25m-expand-hunt-first-security-platform/"],
      fundingAmount: "$25M",
      oneLinerEn: "Nebulock offers autonomous threat hunting software.",
      verificationIssues: ["官网缺失"],
      confidence: 0.78
    }),
    now: () => "2026-06-30T00:00:00.000Z"
  });
  const candidate = await service.enrichCandidate({
    id: "candidate_nebulock",
    nameEn: "Nebulock Inc. revealed today that it has",
    sourceUrl: "https://siliconangle.com/2026/06/25/nebulock-raises-25m-expand-hunt-first-security-platform/",
    sourceTitle: "Nebulock raises $25M to expand hunt-first security platform",
    sourceExcerpt: "Threat hunting startup Nebulock Inc. revealed today that it has raised $25 million in new funding.",
    status: "discovered",
    confidence: 0.62
  });

  assert.equal(candidate.nameEn, "Nebulock");
  assert.equal(candidate.sourceCrawlSummary.total, 4);
  assert.equal(candidate.sourceCrawlSummary.relevant, 1);
  assert.equal(candidate.sourceCrawlSummary.irrelevant, 3);
  assert.equal(candidate.enrichmentSummary.sourceCount, 1);
  assert.equal(candidate.enrichmentSummary.strongSources, 1);
  assert.deepEqual(candidate.sourceUrls, ["https://siliconangle.com/2026/06/25/nebulock-raises-25m-expand-hunt-first-security-platform/"]);
  assert.equal(candidate.oneLinerEn, "Nebulock offers autonomous threat hunting software.");
  assert.deepEqual(candidate.verificationIssues, ["官网缺失"]);
  assert.doesNotMatch(JSON.stringify(candidate.sourceEvidence), /创新工场|页面已经不存在/);
});

test("US enrichment does not match sources by funding terms without company identity", async () => {
  const pages = [
    {
      url: "https://example.com/other-ai-seed",
      title: "Other AI raises $12M seed round",
      rawText: "Other AI raises $12M seed round led by Example Ventures."
    },
    {
      url: "https://acmeai.com/about",
      title: "Acme AI",
      rawText: "Acme AI builds enterprise workflow software."
    }
  ];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({
        urls: pages.map((item) => item.url),
        providers: ["mock"],
        pages
      })
    },
    now: () => "2026-06-30T00:00:00.000Z"
  });
  const candidate = await service.enrichCandidate({
    id: "candidate_1",
    nameEn: "Acme AI",
    status: "discovered",
    fundingAmount: "$12M",
    fundingRound: "seed",
    confidence: 0.6
  });
  assert.equal(candidate.sourceCrawlSummary.relevant, 1);
  assert.equal(candidate.enrichmentSummary.sourceCount, 1);
  assert.doesNotMatch(JSON.stringify(candidate.sourceEvidence), /Other AI/);
  assert.equal(candidate.sourceGateRetryCount, 1);
});

test("US enrichment drops stale source urls and clears old mismatch errors on successful rerun", async () => {
  const pages = [
    {
      url: "https://www.smart.co/who-we-are/our-leadership-team",
      title: "Smart leadership team",
      rawText: "Smart has an unrelated leadership team."
    },
    {
      url: "https://www.evenrealities.com/company",
      title: "Even Realities",
      rawText: "Even Realities designs smart glasses and wearable AI products."
    }
  ];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({
        urls: pages.map((item) => item.url),
        providers: ["mock"],
        pages
      })
    },
    aiNormalizer: async () => ({
      nameEn: "Even Realities",
      website: "https://www.evenrealities.com",
      oneLinerEn: "Even Realities designs smart glasses.",
      fundingAmount: "$150M",
      investors: "Meituan, Tencent",
      relevantSourceUrls: [
        "https://techcrunch.com/even-realities",
        "https://www.evenrealities.com/company"
      ],
      confidence: 0.9
    }),
    now: () => "2026-07-07T00:00:00.000Z"
  });
  const candidate = await service.enrichCandidate({
    id: "candidate_even",
    nameEn: "Even Realities",
    companyName: "Even Realities",
    sourceUrl: "https://techcrunch.com/even-realities",
    sourceTitle: "Smart glasses maker Even Realities hits $1B valuation with $150M funding",
    sourceExcerpt: "Even Realities raised $150M from Meituan and Tencent.",
    sourceUrls: [
      "https://techcrunch.com/even-realities",
      "https://www.smart.co/who-we-are/our-leadership-team"
    ],
    enrichmentError: "AI 整理判断为非目标公司或实体不匹配",
    failureCategory: "not_target_company",
    status: "enriched",
    confidence: 0.7
  }, { config: { minSources: "1", minStrongSources: "1", autoPublishMinConfidence: "0.6" } });

  assert.equal(candidate.enrichmentError, "");
  assert.equal(candidate.failureCategory, "");
  assert.deepEqual(candidate.sourceUrls, [
    "https://techcrunch.com/even-realities",
    "https://www.evenrealities.com/company"
  ]);
  assert.equal(candidate.sourceUrls.some((url) => url.includes("smart.co")), false);
});

test("US enrichment keeps locally matched official site when AI relevant list is incomplete", async () => {
  const pages = [
    {
      url: "https://news.crunchbase.com/venture/marketing-digital-ad-tracker-appsflyer-lands-1b/",
      title: "AppsFlyer lands $1B",
      rawText: "AppsFlyer reportedly lands $1B at a $2.7B valuation."
    },
    {
      url: "https://www.appsflyer.com/",
      title: "AppsFlyer | Modern Marketing Cloud",
      rawText: "AppsFlyer helps companies measure marketing performance."
    }
  ];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({
        urls: pages.map((item) => item.url),
        providers: ["BingDirect"],
        pages
      })
    },
    aiNormalizer: async () => ({
      relevantSourceUrls: [pages[0].url],
      strongSourceUrls: [pages[0].url]
    }),
    now: () => "2026-06-30T00:00:00.000Z"
  });
  const candidate = await service.enrichCandidate({
    id: "candidate_appsflyer",
    nameEn: "AppsFlyer",
    sourceUrl: pages[0].url,
    sourceTitle: pages[0].title,
    status: "discovered",
    confidence: 0.84
  });
  assert.equal(candidate.sourceCrawlSummary.relevant, 2);
  assert.equal(candidate.enrichmentSummary.sourceCount, 2);
  assert.equal(candidate.website, "https://appsflyer.com");
});

test("US enrichment rejects known brand collisions for ambiguous company names", async () => {
  const pages = [
    {
      url: "https://www.hp.com/us-en/gaming-pc/omen-ai.html",
      title: "OMEN AI gaming PC from HP",
      rawText: "HP OMEN gaming laptops and desktop PCs."
    },
    {
      url: "https://www.omen.ai/",
      title: "Omen AI",
      rawText: "Omen AI builds data center monitoring software and raised a $31 million Series A."
    }
  ];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({
        urls: pages.map((item) => item.url),
        providers: ["BingDirect"],
        pages
      })
    },
    aiNormalizer: async () => ({
      nameEn: "Omen",
      relevantSourceUrls: pages.map((item) => item.url),
      strongSourceUrls: pages.map((item) => item.url)
    })
  });

  const candidate = await service.enrichCandidate({
    nameEn: "Omen AI",
    sourceUrl: "https://techcrunch.com/omen-ai",
    sourceTitle: "Omen AI raises $31 million Series A",
    sourceExcerpt: "Omen AI raised a $31 million Series A.",
    fundingAmount: "$31 million",
    fundingRound: "Series A",
    status: "discovered",
    confidence: 0.84
  }, { config: { minSources: "1", minStrongSources: "1", autoPublishMinConfidence: "0.6" } });

  assert.equal(candidate.sourceClassifications.find((item) => new URL(item.url).hostname === "www.hp.com")?.relevant, false);
  assert.equal(candidate.nameEn, "Omen AI");
  assert.equal(candidate.sourceUrls.some((url) => new URL(url).hostname === "www.hp.com"), false);
  assert.ok(candidate.sourceUrls.some(value => value === "https://www.omen.ai/"));
});
