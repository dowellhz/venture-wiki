const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyEnrichmentService } = require("../us-company/enrichment-service.js");
const { buildUsCompanyRecord } = require("../us-company/profile-builder.js");


test("enrichment service adds evidence and candidate fields", async () => {
  const searchPort = {
    search: async (_subject, _queries) => ({
      urls: ["https://acmeai.com", "https://techcrunch.com/acme-ai"],
      providers: ["mock"],
      pages: [
        {
          url: "https://acmeai.com",
          title: "Acme AI",
          rawText: "Acme AI is an AI software platform for enterprise operations. Acme AI is based in San Francisco, CA. Acme AI was founded by Jane Doe and John Smith."
        },
        {
          url: "https://techcrunch.com/acme-ai",
          title: "Acme AI raises $12M seed round led by Example Ventures",
          rawText: "Acme AI raises $12M seed round led by Example Ventures."
        }
      ]
    })
  };
  const service = createUsCompanyEnrichmentService({
    searchPort,
    aiNormalizer: async () => ({
      fundingAmount: "$12M",
      fundingRound: "seed",
      investors: "Example Ventures",
      oneLinerZh: "Acme AI 是一家为企业运营提供 AI 软件平台的美国创业公司。",
      descriptionZh: "Acme AI 为企业运营场景提供 AI 软件平台，本轮获得 1200 万美元种子轮融资。",
      relevantSourceUrls: ["https://techcrunch.com/acme-ai", "https://acmeai.com"],
      strongSourceUrls: ["https://techcrunch.com/acme-ai"],
      confidence: 0.8
    }),
    now: () => "2026-06-30T00:00:00.000Z"
  });
  const candidate = await service.enrichCandidate({
    id: "candidate_1",
    nameEn: "Acme AI",
    sourceUrl: "https://techcrunch.com/acme-ai",
    status: "discovered",
    confidence: 0.6
  });
  assert.equal(candidate.status, "auto_publish_ready");
  assert.equal(candidate.website, "https://acmeai.com");
  assert.equal(candidate.fundingAmount, "$12M");
  assert.equal(candidate.fundingRound, "seed");
  assert.equal(candidate.investors, "Example Ventures");
  assert.deepEqual(candidate.founders, ["Jane Doe", "John Smith"]);
  assert.equal(candidate.oneLinerZh, "Acme AI 是一家为企业运营提供 AI 软件平台的美国创业公司。");
  assert.equal(candidate.descriptionZh, "Acme AI 为企业运营场景提供 AI 软件平台，本轮获得 1200 万美元种子轮融资。");
  assert.match(candidate.fundingSummaryZh, /\$12M/);
  assert.equal(candidate.enrichmentSummary.sourceCount, 2);
  assert.ok(candidate.sourceEvidence.length >= 6);
  assert.equal(candidate.fundingEvents[0].amount, "$12M");
  assert.equal(candidate.fundingEvents[0].round, "seed");
  assert.ok(candidate.fundingClaims.some((claim) => claim.fieldKey === "investors" && claim.metadata.sourceOrigin === "structured_funding_event"));
  assert.match(candidate.sourceExcerpts[0].excerpt, /Acme AI/);
  assert.ok(candidate.fieldConfidence.some((item) => item.field === "website" && item.confidence));
  assert.equal(candidate.sourceCrawlSummary.usable, 2);
  assert.equal(candidate.sourceCrawlSummary.byType.official_site, 1);
  assert.equal(candidate.sourceCrawlSummary.byType.funding_news, 1);
  assert.equal(candidate.automationDecision.action, "auto_publish_ready");
});

test("US enrichment keeps historical funding events from AI normalization", async () => {
  const pages = [
    {
      url: "https://www.anthropic.com/news/series-h",
      title: "Anthropic raises Series H financing",
      rawText: "Anthropic announced its Series G financing in February 2026 from existing investors. Anthropic raised a Series H financing on May 28, 2026 at a valuation of $65 billion led by ICONIQ Capital."
    }
  ];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({ urls: pages.map((item) => item.url), providers: ["mock"], pages })
    },
    aiNormalizer: async () => ({
      nameEn: "Anthropic",
      relevantSourceUrls: [pages[0].url],
      strongSourceUrls: [pages[0].url],
      fundingAmount: "$65 billion",
      fundingRound: "Series H",
      investors: "ICONIQ Capital",
      fundingEvents: [
        { date: "February 2026", round: "Series G", sourceUrl: pages[0].url },
        { date: "May 28, 2026", round: "Series H", amount: "$65 billion", investors: "ICONIQ Capital", sourceUrl: pages[0].url }
      ],
      confidence: 0.82
    }),
    now: () => "2026-07-04T00:00:00.000Z"
  });
  const candidate = await service.enrichCandidate({
    id: "candidate_anthropic",
    nameEn: "Anthropic",
    status: "discovered",
    confidence: 0.6
  });

  const rounds = candidate.fundingEvents.map((event) => event.round);
  assert.ok(rounds.includes("Series G"));
  assert.ok(rounds.includes("Series H"));
  assert.ok(candidate.fundingEvents.some((event) => event.round === "Series G" && event.date === "2026-02"));
});

test("US enrichment retains an ISO funding date supported by an equivalent English source date", async () => {
  const page = {
    url: "https://finance.example/elevenlabs",
    title: "ElevenLabs raises $500M",
    publishedAt: "2026-02-04T15:33:00.000Z",
    rawText: "Ivan Mehta February 4, 2026. ElevenLabs said today it raised $500 million from Sequoia."
  };
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({ urls: [page.url], providers: ["mock"], pages: [page] })
    },
    aiNormalizer: async () => ({
      nameEn: "ElevenLabs",
      fundingAmount: "$500 million",
      fundingEvents: [{ date: "2026-02-04", amount: "$500 million", sourceUrl: page.url }],
      relevantSourceUrls: [page.url],
      strongSourceUrls: [page.url],
      confidence: 0.9
    }),
    now: () => "2026-08-10T00:00:00.000Z"
  });

  const candidate = await service.enrichCandidate({
    id: "candidate_elevenlabs",
    nameEn: "ElevenLabs",
    status: "discovered",
    confidence: 0.7
  });

  assert.equal(candidate.fundingEvents[0].date, "2026-02-04");
  assert.equal(candidate.sourceMaterials[0].publishedAt, "2026-02-04T15:33:00.000Z");
  assert.equal(candidate.sourceExcerpts[0].publishedAt, "2026-02-04T15:33:00.000Z");
});

test("US company profile backfills CEO and founders from AI normalization", () => {
  const record = buildUsCompanyRecord({
    id: "candidate_anthropic",
    nameEn: "Anthropic",
    website: "https://www.anthropic.com",
    companyIntroData: {
      foundingTeam: { content: "Dario Amodei、Daniela Amodei、Chris Olah" }
    },
    aiNormalization: {
      ceo: "Dario Amodei",
      founders: ["Dario Amodei", "Daniela Amodei", "Chris Olah"],
      founderProfiles: [
        { name: "Dario Amodei", role: "CEO、联合创始人", backgroundZh: "曾任 OpenAI 研究副总裁，长期从事 AI 安全与大模型研究。" },
        { name: "Daniela Amodei", role: "总裁、联合创始人", backgroundZh: "负责公司运营和组织建设，曾在 OpenAI 工作。" },
        { name: "Chris Olah", role: "联合创始人", backgroundZh: "研究方向包括神经网络可解释性和 AI 安全。" }
      ]
    }
  }, {
    companyId: "candidate_anthropic",
    now: "2026-07-04T00:00:00.000Z"
  });

  assert.equal(record.companyIntroData.basicInfo.CEO, "Dario Amodei");
  assert.match(record.companyIntroData.foundingTeam.content, /Dario Amodei：CEO、联合创始人；曾任 OpenAI 研究副总裁/);
  assert.match(record.companyIntroData.foundingTeam.content, /Daniela Amodei：总裁、联合创始人；负责公司运营和组织建设/);
  assert.match(record.companyIntroData.foundingTeam.content, /Chris Olah：联合创始人；研究方向包括神经网络可解释性/);
});

test("US company record persists the identity projection produced by Profile V2", () => {
  const record = buildUsCompanyRecord({
    id: "candidate_identity",
    nameEn: "Acme AI",
    website: "https://acme.ai"
  }, {
    companyId: "candidate_identity",
    now: "2026-07-26T00:00:00.000Z"
  });

  assert.match(record.canonicalIdentityKey, /^company-identity:1:/);
  assert.equal(record.companyIdentity.canonicalIdentityKey, record.canonicalIdentityKey);
  assert.equal(record.companyIdentity.domain, "acme.ai");
  assert.deepEqual(record.relatedCompanyIds, []);
});

test("US company profile keeps richer founder profiles when AI patch is weaker", () => {
  const record = buildUsCompanyRecord({
    id: "candidate_anthropic",
    nameEn: "Anthropic",
    founders: ["Dario Amodei", "Daniela Amodei", "Tom Brown"],
    founderProfiles: [
      {
        name: "Dario Amodei",
        role: "CEO、联合创始人",
        backgroundZh: "曾在 OpenAI 担任研究负责人，后共同创立 Anthropic 并负责模型安全方向。",
        sourceUrl: "https://www.cnbc.com/anthropic-profile"
      }
    ],
    aiNormalization: {
      founderProfiles: [
        { name: "Dario Amodei", role: "CEO", backgroundZh: "", sourceUrl: "https://example.com/weak" },
        { name: "Daniela Amodei", role: "联合创始人", backgroundZh: "曾参与 OpenAI 组织建设，后负责 Anthropic 运营。", sourceUrl: "https://example.com/daniela" }
      ]
    }
  }, {
    companyId: "candidate_anthropic",
    now: "2026-07-04T00:00:00.000Z"
  });

  const dario = record.founderProfiles.find((item) => item.name === "Dario Amodei");
  assert.match(dario.backgroundZh, /OpenAI 担任研究负责人/);
  assert.equal(dario.sourceUrl, "https://www.cnbc.com/anthropic-profile");
  assert.ok(record.founderProfiles.some((item) => item.name === "Daniela Amodei" && item.backgroundZh));
  assert.ok(record.founderProfiles.some((item) => item.name === "Tom Brown"));
});

test("US enrichment only accepts funding fields from AI normalization", async () => {
  const pages = [{
    url: "https://en.wikipedia.org/wiki/Anthropic",
    title: "Anthropic - Wikipedia",
    rawText: "Anthropic had an estimated valuation of $965 billion. Jack Clark is a co-founder and head of policy."
  }];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({ urls: pages.map((item) => item.url), providers: ["mock"], pages })
    },
    aiNormalizer: async () => ({
      nameEn: "Anthropic",
      relevantSourceUrls: ["https://en.wikipedia.org/wiki/Anthropic"],
      strongSourceUrls: [],
      fundingAmount: "",
      fundingRound: "",
      investors: "",
      confidence: 0.7
    }),
    now: () => "2026-06-30T00:00:00.000Z"
  });
  const candidate = await service.enrichCandidate({
    id: "candidate_anthropic",
    nameEn: "Anthropic",
    status: "discovered",
    confidence: 0.6
  });
  assert.equal(candidate.fundingAmount || "", "");
  assert.equal(candidate.investors || "", "");
  assert.equal(candidate.sourceEvidence.some((item) => item.field === "fundingAmount"), false);
  assert.equal(candidate.sourceEvidence.some((item) => item.field === "investors"), false);
});

test("US enrichment clears stale funding fields when AI cannot verify them", async () => {
  const pages = [{
    url: "https://en.wikipedia.org/wiki/Anthropic",
    title: "Anthropic - Wikipedia",
    rawText: "Anthropic had an estimated valuation of $965 billion. Jack Clark is a co-founder and head of policy."
  }];
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({ urls: pages.map((item) => item.url), providers: ["mock"], pages })
    },
    aiNormalizer: async () => ({
      nameEn: "Anthropic",
      relevantSourceUrls: ["https://en.wikipedia.org/wiki/Anthropic"],
      fundingAmount: "",
      fundingRound: "",
      investors: "",
      confidence: 0.7
    }),
    now: () => "2026-06-30T00:00:00.000Z"
  });
  const candidate = await service.enrichCandidate({
    id: "candidate_anthropic",
    nameEn: "Anthropic",
    status: "discovered",
    confidence: 0.9,
    fundingAmount: "$965 billion",
    investors: "Jack Clark",
    fundingEvents: [{ amount: "$965 billion", investors: "Jack Clark", sourceUrl: "https://en.wikipedia.org/wiki/Anthropic" }]
  });
  assert.equal(candidate.fundingAmount, "");
  assert.equal(candidate.investors, "");
  assert.deepEqual(candidate.fundingEvents, []);
});

test("US enrichment rejects AI funding fields without a supporting source page", async () => {
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async () => ({ urls: [], providers: ["mock"], pages: [] })
    },
    aiNormalizer: async () => ({
      nameEn: "Anthropic",
      relevantSourceUrls: [],
      strongSourceUrls: [],
      fundingAmount: "$965 billion",
      investors: "Jack Clark",
      confidence: 0.8
    }),
    now: () => "2026-06-30T00:00:00.000Z"
  });
  const candidate = await service.enrichCandidate({
    id: "candidate_anthropic",
    nameEn: "Anthropic",
    status: "discovered",
    confidence: 0.6
  });

  assert.equal(candidate.fundingAmount || "", "");
  assert.equal(candidate.investors || "", "");
  assert.deepEqual(candidate.fundingEvents, []);
  assert.equal(candidate.sourceEvidence.some((item) => item.field === "fundingAmount"), false);
});

test("US enrichment reruns search when AI normalization fixes a descriptive candidate name", async () => {
  const calls = [];
  const firstPages = [
    {
      url: "https://www.latimes.com/business/story/2026-07-06/video-search-startup-raises-100-million-from-amazon-vcs",
      title: "Video search startup raises $100 million from Amazon and VCs",
      searchSnippet: "San Francisco video search startup raises $100 million from Amazon and VCs.",
      rawText: "San Francisco video search startup raises $100 million from Amazon and VCs."
    },
    {
      url: "https://tech.eu/2025/09/24/oriane-locks-in-15m-to-build-an-ai-search-engine-for-the-video-first-internet/",
      title: "Oriane locks in $1.5M to build an AI search engine for the video-first internet",
      rawText: "Oriane locks in $1.5M to build an AI search engine for the video-first internet."
    },
    {
      url: "https://www.coinlive.com/news-flash/twelve-labs",
      title: "AI | Twelve Labs Raises $100 Million From Amazon, NEA and Naver Ventures",
      rawText: "AI | Twelve Labs Raises $100 Million From Amazon, NEA and Naver Ventures."
    }
  ];
  const secondPages = [
    {
      url: "https://www.twelvelabs.io/",
      title: "Twelve Labs",
      rawText: "Twelve Labs builds multimodal video understanding models and APIs for search, classification, and analysis."
    },
    {
      url: "https://www.twelvelabs.io/blog/series-c",
      title: "Twelve Labs raises $100M",
      rawText: "Twelve Labs raised $100 million from Amazon, NEA, and Naver Ventures to expand its video intelligence platform."
    }
  ];
  let aiCalls = 0;
  const service = createUsCompanyEnrichmentService({
    searchPort: {
      search: async (name, queries) => {
        calls.push({ name, queries });
        return name === "Twelve Labs"
          ? { urls: secondPages.map((item) => item.url), providers: ["mock-second"], pages: secondPages }
          : { urls: firstPages.map((item) => item.url), providers: ["mock-first"], pages: firstPages };
      }
    },
    aiNormalizer: async () => {
      aiCalls += 1;
      if (aiCalls === 1) {
        return {
          nameEn: "Twelve Labs",
          relevantSourceUrls: firstPages.map((item) => item.url),
          strongSourceUrls: [firstPages[2].url],
          fundingAmount: "$100 million",
          investors: "Amazon, NEA, Naver Ventures",
          confidence: 0.82
        };
      }
      return {
        nameEn: "Twelve Labs",
        website: "https://www.twelvelabs.io",
        oneLinerEn: "Twelve Labs builds multimodal video understanding APIs.",
        relevantSourceUrls: secondPages.map((item) => item.url),
        strongSourceUrls: [secondPages[1].url],
        fundingAmount: "$100 million",
        investors: "Amazon, NEA, Naver Ventures",
        confidence: 0.9
      };
    },
    now: () => "2026-07-07T00:00:00.000Z"
  });

  const candidate = await service.enrichCandidate({
    id: "candidate_twelve_labs",
    nameEn: "Video search startup",
    sourceUrl: firstPages[0].url,
    sourceTitle: firstPages[0].title,
    sourceExcerpt: firstPages[0].searchSnippet,
    fundingAmount: "$100 million",
    status: "discovered",
    confidence: 0.6
  }, { config: { minSources: "1", minStrongSources: "1", autoPublishMinConfidence: "0.6" } });

  assert.equal(aiCalls, 2);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].name, "Video search startup");
  assert.equal(calls[1].name, "Twelve Labs");
  assert.ok(calls[1].queries.some((item) => item.query.includes("\"Twelve Labs\"")));
  assert.equal(candidate.nameEn, "Twelve Labs");
  assert.equal(candidate.website, "https://www.twelvelabs.io");
  assert.equal(candidate.oneLinerEn, "Twelve Labs builds multimodal video understanding APIs.");
  assert.equal(candidate.sourceCrawlSummary.relevant, 3);
  assert.equal(candidate.sourceUrls.some((url) => url.includes("tech.eu")), false);
  assert.doesNotMatch(JSON.stringify(candidate.sourceMaterials), /Oriane/);
});
