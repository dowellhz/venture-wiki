/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const test = require("node:test");

const assert = require("node:assert/strict");

const { classifySearchPages, createUsCompanyEnrichmentService } = require("../us-company/enrichment-service.js");

const { isSourceCorrectionOutdated } = require("../us-company/source-correction-evidence-revision.js");

test("US enrichment rejects Chinese repost pages for US radar sources", async () => {
  const pages = [
    {
      url: "https://www.chinatimes.com/opinion/20260624002878-262110",
      title: "AI前沿解密：Claude背後看見AI兄妹的堅持",
      rawText: "AI 前沿中文評論文章，提到 Anthropic、Claude、創始人和 CEO，但不是英文可核驗來源。"
    }
  ];
  const classified = classifySearchPages(pages, "2026-07-04T00:00:00.000Z");
  assert.equal(classified[0].sourceType, "search_noise");
  assert.equal(classified[0].blocked, true);
});

test("US enrichment sends only allowed pages to AI normalization", async () => {
  const allowedUrl = "https://www.reuters.com/technology/example-ai-funding";
  const blockedUrl = "https://www.36kr.com/p/3648953230930696";
  let aiPageUrls = [];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({
        pages: [
          {
            url: allowedUrl,
            title: "Example AI raises Series B",
            rawText: "Example AI is a San Francisco startup building robotics software and raised Series B funding."
          },
          {
            url: blockedUrl,
            title: "中文转载 Example AI",
            rawText: "中文转载页面，不应进入 US AI 归一化输入。"
          }
        ],
        providers: ["mock"]
      })
    },
    aiNormalizer: async (_candidate, pages) => {
      aiPageUrls = pages.map((page) => page.url);
      return {
        nameEn: "Example AI",
        isUsCompany: true,
        oneLinerEn: "Example AI builds robotics software.",
        oneLinerZh: "Example AI 开发机器人软件。",
        relevantSourceUrls: [allowedUrl],
        strongSourceUrls: [allowedUrl],
        confidence: 0.82
      };
    },
    now: () => "2026-07-04T00:00:00.000Z"
  });

  await service.enrichCandidate({
    id: "candidate_example_ai",
    nameEn: "Example AI",
    status: "discovered",
    confidence: 0.6
  });

  assert.deepEqual(aiPageUrls, [allowedUrl]);
});

test("US enrichment binds structured app positioning to the exact supporting source", async () => {
  const officialUrl = "https://whering.co.uk";
  const fundingUrl = "https://www.reuters.com/technology/whering-seed-funding";
  const pages = [
    {
      url: officialUrl,
      title: "Whering digital wardrobe",
      rawText: "Whering is a digital wardrobe app for styling and outfit creation."
    },
    {
      url: fundingUrl,
      title: "Whering raises $7 million seed round",
      rawText: "Whering is a fashion technology app that digitizes wardrobes. It raised $7 million from eBay Ventures and Google AI Futures Fund."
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
      nameEn: "Whering",
      oneLinerEn: "Fashion technology app that digitizes your wardrobe for styling and outfit creation.",
      oneLinerZh: "数字化衣柜的时尚科技应用，用于搭配和创建服装。",
      positioningAssessment: {
        kind: "business_definition",
        confidence: 0.92,
        evidenceUrls: [fundingUrl],
        reason: "来源明确说明应用形态与用途。"
      },
      fundingAmount: "$7M",
      fundingRound: "seed",
      investors: "eBay Ventures, Google AI Futures Fund",
      relevantSourceUrls: [officialUrl, fundingUrl],
      strongSourceUrls: [officialUrl, fundingUrl],
      confidence: 0.9
    }),
    now: () => "2026-07-13T07:00:00.000Z"
  });

  const candidate = await service.enrichCandidate({
    id: "candidate_whering",
    nameEn: "Whering",
    status: "discovered",
    confidence: 0.6
  });

  const positioningEvidence = candidate.sourceEvidence.filter((item) => item.field === "businessPositioning");
  assert.equal(positioningEvidence.length, 1);
  assert.equal(positioningEvidence[0].sourceUrl, fundingUrl);
  assert.ok(candidate.fieldConfidence.some((item) => item.field === "businessPositioning" && item.sourceUrl === fundingUrl));
  assert.equal(candidate.status, "auto_publish_ready");
  assert.equal(candidate.automationDecision.businessPositioning.legacy, false);
});

test("US enrichment source gate counts evidence sources instead of crawled noise pages", async () => {
  const pages = [
    {
      url: "https://thenextweb.com/news/odyssey-ai-310-million-amazon-amd-nvidia",
      title: "Odyssey lands $310M Series B",
      rawText: "Odyssey develops AI world models and raised a $310 million Series B round led by Natural Capital."
    },
    {
      url: "https://www.msn.com/en-us/autos/other/ai-world-model-startup-odyssey-lands-310m",
      title: "MSN",
      rawText: "Microsoft Start privacy and cookies. Manage preferences."
    },
    {
      url: "https://www.calendar-365.com/week-number.html",
      title: "Week number",
      rawText: "What's the current week number?"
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
    id: "candidate_odyssey",
    nameEn: "Odyssey",
    status: "discovered",
    confidence: 0.6
  });

  assert.equal(candidate.sourceCrawlSummary.total, 3);
  assert.equal(candidate.sourceCrawlSummary.blocked, 2);
  assert.equal(candidate.enrichmentSummary.sourceCount, 1);
  assert.equal(candidate.enrichmentSummary.strongSources, 1);
  assert.equal(candidate.status, "enriched");
  assert.ok(candidate.decisions[0].missing.includes("至少 2 个独立来源"));
});

test("US enrichment does not extract investors from ordinary official homepage copy", async () => {
  const pages = [{
    url: "https://www.appsflyer.com/",
    title: "AppsFlyer | Modern Marketing Cloud",
    rawText: "AppsFlyer helps marketers measure performance from any channel and optimize campaigns."
  }];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({ urls: pages.map((item) => item.url), providers: ["mock"], pages })
    },
    now: () => "2026-06-30T00:00:00.000Z"
  });
  const candidate = await service.enrichCandidate({
    id: "candidate_appsflyer",
    nameEn: "AppsFlyer",
    status: "discovered",
    confidence: 0.6
  });
  assert.equal(candidate.investors || "", "");
  assert.equal(candidate.sourceEvidence.some((item) => item.field === "investors"), false);
});

test("US enrichment does not convert investors into shareholders without ownership evidence", async () => {
  const pages = [{
    url: "https://techcrunch.com/patronus-ai-series-a",
    title: "Patronus AI raises Series A led by Example Ventures",
    rawText: "Patronus AI raised a Series A round led by Example Ventures with participation from Sample Capital."
  }];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({ urls: pages.map((item) => item.url), providers: ["mock"], pages })
    },
    aiNormalizer: async () => ({
      nameEn: "Patronus AI",
      fundingRound: "Series A",
      investors: "Example Ventures, Sample Capital",
      shareholders: ["Example Ventures", "Sample Capital"],
      relevantSourceUrls: [pages[0].url],
      strongSourceUrls: [pages[0].url],
      confidence: 0.82
    }),
    now: () => "2026-07-01T00:00:00.000Z"
  });

  const candidate = await service.enrichCandidate({
    id: "candidate_patronus",
    nameEn: "Patronus AI",
    status: "discovered",
    confidence: 0.6
  });

  assert.equal(candidate.investors, "Example Ventures, Sample Capital");
  assert.deepEqual(candidate.shareholders, []);
  assert.equal(candidate.sourceEvidence.some((item) => item.field === "shareholders"), false);
  assert.equal(candidate.fieldConfidence.some((item) => item.field === "shareholders"), false);
});

test("US enrichment removes contract amounts after a high-confidence wrong-event correction", async () => {
  const sourceUrl = "https://techcrunch.com/recursive-superintelligence-compute-deal";
  const pages = [{
    url: sourceUrl,
    title: "Recursive Superintelligence signs compute agreement",
    rawText: "Recursive Superintelligence signed a $650 million compute capacity agreement with AWS."
  }];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({ pages, providers: ["mock"] })
    },
    aiNormalizer: async () => ({
      nameEn: "Recursive Superintelligence",
      isTargetOperatingCompany: true,
      oneLinerEn: "Recursive Superintelligence develops self-improving AI systems.",
      oneLinerZh: "Recursive Superintelligence 开发自我改进的 AI 系统。",
      positioningAssessment: {
        kind: "business_definition",
        confidence: 0.95,
        evidenceUrls: [sourceUrl],
        reason: "来源描述了公司业务。"
      },
      fundingAmount: "$650 million",
      fundingEvents: [{ amount: "$650 million", sourceUrl }],
      relevantSourceUrls: [sourceUrl],
      strongSourceUrls: [sourceUrl],
      sourceIdentityAssessments: [{ url: sourceUrl, sameEntity: true, confidence: 0.98 }],
      confidence: 0.95
    }),
    sourceCorrectionPlanner: async () => ({
      diagnosis: "wrong_event",
      confidence: 0.9,
      terminalAction: "archive_invalid",
      reason: "The amount is a compute contract, not funding.",
      eventFingerprint: {},
      evidenceUrls: [sourceUrl],
      nextQueries: []
    }),
    now: () => "2026-08-02T00:00:00.000Z"
  });

  const candidate = await service.enrichCandidate({
    id: "candidate_recursive",
    nameEn: "Recursive Superintelligence",
    status: "evidence_pending",
    enrichmentAttempts: 2,
    fundingAmount: "$650 million",
    fundingEvents: [{ amount: "$650 million", sourceUrl }],
    confidence: 0.9
  });

  assert.equal(candidate.fundingAmount, "");
  assert.deepEqual(candidate.fundingEvents, []);
  assert.deepEqual(candidate.fundingClaims, []);
  assert.equal(candidate.sourceEvidence.some((item) => item.field === "fundingAmount"), false);
  assert.equal(candidate.automationDecision.passed, false);
  assert.ok(candidate.automationDecision.missing.some((item) => /融资字段/.test(item)));
});
