/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const test = require("node:test");

const assert = require("node:assert/strict");

const { classifySearchPages, createUsCompanyEnrichmentService } = require("../us-company/enrichment-service.js");

const { isSourceCorrectionOutdated } = require("../us-company/source-correction-evidence-revision.js");

test("US enrichment does not reuse a source URL already excluded by entity correction", async () => {
  const rejectedUrl = "https://hadrian.com/";
  const trustedUrl = "https://www.hadrian.co/";
  let aiPageUrls = [];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({
        providers: ["mock"],
        pages: [
          { url: rejectedUrl, title: "The Hadrian Corporation", rawText: "The Hadrian Corporation is an unrelated industrial company." },
          { url: trustedUrl, title: "Hadrian", rawText: "Hadrian builds automated factories for aerospace manufacturing." }
        ]
      })
    },
    aiNormalizer: async (_candidate, pages) => {
      aiPageUrls = pages.map((page) => page.url);
      return {
        nameEn: "Hadrian",
        isTargetOperatingCompany: true,
        relevantSourceUrls: [trustedUrl],
        strongSourceUrls: [trustedUrl],
        confidence: 0.8
      };
    },
    now: () => "2026-08-07T00:00:00.000Z"
  });

  const candidate = await service.enrichCandidate({
    id: "hadrian-event",
    nameEn: "Hadrian",
    sourceCorrection: { excludedUrls: ["https://hadrian.com"] },
    sourceUrls: [rejectedUrl, trustedUrl]
  });

  assert.deepEqual(aiPageUrls, [trustedUrl]);
  assert.deepEqual(candidate.sourceUrls, [trustedUrl]);
  assert.equal(candidate.sourceMaterials.some((item) => item.url === rejectedUrl), false);
});

test("US enrichment classifies typed sources and excludes blocked pages from usable count", async () => {
  const pages = [
    { url: "https://acmeai.com/about", title: "About Acme", rawText: "Acme AI builds software." },
    { url: "https://acmeai.com/careers", title: "Careers", rawText: "Acme AI is hiring engineers." },
    { url: "https://news.crunchbase.com/venture/acme-ai-seed/", title: "Acme AI raises seed funding", rawText: "Acme AI raised $12 million in seed funding." },
    { url: "https://www.crunchbase.com/organization/acme-ai", title: "Crunchbase Acme", status: 403, searchSnippet: "Access denied" }
  ];
  const classified = classifySearchPages(pages, "2026-06-30T00:00:00.000Z");
  assert.equal(classified[0].sourceType, "official_site");
  assert.equal(classified[1].sourceType, "jobs_page");
  assert.equal(classified[2].sourceType, "funding_news");
  assert.equal(classified[2].blocked, false);
  assert.equal(classified[3].sourceType, "blocked");
  assert.equal(classified[3].blocked, true);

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
    confidence: 0.6
  });
  assert.equal(candidate.sourceCrawlSummary.total, 4);
  assert.equal(candidate.sourceCrawlSummary.usable, 3);
  assert.equal(candidate.sourceCrawlSummary.blocked, 1);
  assert.equal(candidate.enrichmentSummary.sourceCount, 2);
});

test("US enrichment drops AI profile fields sourced from blocked pages", async () => {
  const blockedUrl = "https://www.chinatimes.com/opinion/20260624002878-262110";
  let aiPageUrls = [];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({
        pages: [{
          url: blockedUrl,
          title: "AI前沿解密：Claude背後看見AI兄妹的堅持",
          rawText: "中文評論文章，提到 Anthropic、Dario Amodei 和 Daniela Amodei。"
        }],
        providers: ["mock"]
      })
    },
    aiNormalizer: async (_candidate, pages) => {
      aiPageUrls = pages.map((page) => page.url);
      return {
        nameEn: "Anthropic",
        isUsCompany: true,
        founders: ["Dario Amodei", "Daniela Amodei"],
        founderProfiles: [
          { name: "Dario Amodei", role: "CEO", backgroundZh: "来自 blocked source", sourceUrl: blockedUrl }
        ],
        positioningAssessment: {
          kind: "business_definition",
          confidence: 0.9,
          evidenceUrls: [blockedUrl],
          reason: "该来源描述公司业务。"
        },
        relevantSourceUrls: [blockedUrl],
        strongSourceUrls: [blockedUrl],
        verificationIssues: ["中文评论来源提到 Anthropic 创始团队，需核验。"],
        confidence: 0.8
      };
    },
    now: () => "2026-07-04T00:00:00.000Z"
  });

  const candidate = await service.enrichCandidate({
    id: "candidate_anthropic",
    nameEn: "Anthropic",
    status: "discovered",
    confidence: 0.6
  });

  assert.deepEqual(candidate.aiNormalization.founderProfiles, []);
  assert.deepEqual(candidate.aiNormalization.positioningAssessment.evidenceUrls, []);
  assert.deepEqual(candidate.aiNormalization.relevantSourceUrls, []);
  assert.deepEqual(aiPageUrls, []);
  assert.equal(candidate.sourceClassifications[0].blocked, true);
});

test("US enrichment keeps an identity-ambiguous candidate pending while final correction says retry", async () => {
  const pages = [
    {
      url: "https://example.com/acme-official",
      title: "Acme official",
      rawText: "Acme builds enterprise security software."
    },
    {
      url: "https://tech.example/acme-series-a",
      title: "Acme raises Series A",
      rawText: "Acme raised a $20 million Series A led by Example Ventures."
    }
  ];
  let searchCalls = 0;
  let plannerCalls = 0;
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => {
        searchCalls += 1;
        return { urls: pages.map((item) => item.url), providers: ["BingDirect"], pages };
      }
    },
    aiNormalizer: async () => ({
      nameEn: "Acme",
      oneLinerEn: "Acme builds enterprise security software.",
      oneLinerZh: "Acme 开发企业安全软件。",
      positioningAssessment: {
        kind: "business_definition",
        confidence: 0.95,
        evidenceUrls: [pages[0].url],
        reason: "官网明确说明业务。"
      },
      fundingAmount: "$20M",
      fundingRound: "Series A",
      investors: "Example Ventures",
      relevantSourceUrls: pages.map((item) => item.url),
      strongSourceUrls: pages.map((item) => item.url),
      confidence: 0.95
    }),
    sourceCorrectionPlanner: async () => {
      plannerCalls += 1;
      return {
        diagnosis: "ambiguous_identity",
        terminalAction: "retry",
        reason: "最终身份仍需补充核验。",
        nextQueries: plannerCalls === 1
          ? [{ query: "\"Acme\" \"Example Ventures\" Series A", purpose: "refute" }]
          : []
      };
    },
    now: () => "2026-07-31T00:00:00.000Z"
  });

  const candidate = await service.enrichCandidate({
    id: "candidate_acme",
    nameEn: "Acme",
    status: "evidence_pending",
    enrichmentAttempts: 2,
    confidence: 0.8
  });

  assert.equal(searchCalls, 2);
  assert.equal(plannerCalls, 2);
  assert.equal(candidate.automationDecision.passed, false);
  assert.ok(candidate.automationDecision.missing.includes("来源纠错仍存在实体身份或融资事件歧义"));
  assert.equal(candidate.sourceCorrection.terminalAction, "retry");
  assert.ok(candidate.sourceCorrection.evidenceRevision);
  assert.equal(isSourceCorrectionOutdated(candidate), false);
  assert.equal(candidate.status, "evidence_pending");
});

test("US enrichment removes verification issues that cite blocked sources", async () => {
  const allowedUrl = "https://finance.yahoo.com/news/skild-ai-series-c";
  const blockedUrl = "https://www.c114.net.cn/industry/56377.html";
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({
        urls: [allowedUrl, blockedUrl],
        providers: ["mock"],
        pages: [
          {
            url: allowedUrl,
            title: "Skild AI raises Series C",
            rawText: "Skild AI is a robotics AI company that raised Series C funding."
          },
          {
            url: blockedUrl,
            title: "C114 Skild AI 中文转载",
            rawText: "中文转载来源。"
          }
        ]
      })
    },
    aiNormalizer: async () => ({
      nameEn: "Skild AI",
      oneLinerEn: "Skild AI builds robotics AI models.",
      oneLinerZh: "Skild AI 开发机器人 AI 模型。",
      relevantSourceUrls: [allowedUrl],
      strongSourceUrls: [allowedUrl],
      confidence: 0.8
    }),
    now: () => "2026-07-04T00:00:00.000Z"
  });

  const candidate = await service.enrichCandidate({
    id: "candidate_skild",
    nameEn: "Skild AI",
    verificationIssues: ["融资轮次说法不一致：部分来源称为B轮，但C114称为C轮。"],
    confidence: 0.8
  });

  assert.deepEqual(candidate.verificationIssues, []);
});

test("US enrichment accepts shareholders only with explicit ownership evidence", async () => {
  const pages = [{
    url: "https://example.com/patronus-ownership",
    title: "Patronus AI ownership disclosure",
    rawText: "The filing names Example Ventures as a shareholder with an ownership stake in Patronus AI."
  }];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({ urls: pages.map((item) => item.url), providers: ["mock"], pages })
    },
    aiNormalizer: async () => ({
      nameEn: "Patronus AI",
      shareholders: ["Example Ventures"],
      relevantSourceUrls: [pages[0].url],
      strongSourceUrls: [pages[0].url],
      confidence: 0.78
    }),
    now: () => "2026-07-01T00:00:00.000Z"
  });

  const candidate = await service.enrichCandidate({
    id: "candidate_patronus",
    nameEn: "Patronus AI",
    status: "discovered",
    confidence: 0.6
  });

  assert.deepEqual(candidate.shareholders, ["Example Ventures"]);
  assert.ok(candidate.sourceEvidence.some((item) => item.field === "shareholders"));
  assert.ok(candidate.fieldConfidence.some((item) => item.field === "shareholders"));
});
