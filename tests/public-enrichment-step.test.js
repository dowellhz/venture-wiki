const assert = require("node:assert/strict");
const test = require("node:test");
const { createPublicEnrichmentStep } = require("../ingest-pipeline/public-enrichment-step.js");

test("public enrichment clears source verification when supplemental search finds usable pages", async () => {
  const noPublicEvidenceText = "公司名称：阶跃星辰 系统已找到候选 URL，但未获得可直接引用的网页正文。请只生成待补充的条目框架。";
  const step = createPublicEnrichmentStep({
    crawlerService: {
      async fetchCompanyPublicInfo() {
        return { urls: [], pages: [], text: "" };
      },
      buildSearchSummaryMaterialText() {
        return noPublicEvidenceText;
      },
      async fetchCompanyInfoByQueries() {
        return { urls: [], pages: [], text: "" };
      }
    },
    researchAgentService: {
      async enrichCompanyMaterial() {
        return {
          urls: ["https://example.com/news"],
          text: "阶跃星辰完成B轮融资，总融资金额达数亿美元。",
          pages: [{
            url: "https://example.com/news",
            title: "阶跃星辰完成B轮融资",
            rawText: "阶跃星辰完成B轮融资，总融资金额达数亿美元，投资方包括上海国投、腾讯投资、五源资本、启明创投等。"
          }],
          plan: { gaps: [], queries: [] }
        };
      }
    },
    intakeRules: { noPublicEvidenceText },
    minParsedTextLength: 20,
    throwIfAborted() {},
    normalizeWikiText(text) {
      return String(text || "");
    }
  });

  const material = await step.enrichMaterialWithPublicInfo({
    title: "阶跃星辰 空白入库",
    companyName: "阶跃星辰",
    text: "",
    path: "company-only://阶跃星辰"
  }, "阶跃星辰", {});

  assert.equal(material.requireSourceVerification, false);
  assert.equal(material.text.includes("未获得可直接引用的网页正文"), false);
  assert.equal(material.publicPages.length, 1);
  assert.equal(material.evidenceBundle.schemaVersion, 1);
  assert.equal(material.evidenceBundle.provenance.strategy, "cn-chromium-search");
  assert.equal(material.evidenceArtifactRef.kind, "research-evidence-bundle");
});

test("public enrichment preserves radar seed pages without treating their text as an upload", async () => {
  const step = createPublicEnrichmentStep({
    crawlerService: {
      async fetchCompanyPublicInfo() {
        return {
          urls: ["https://news.example/wuhan"],
          pages: [{
            url: "https://news.example/wuhan",
            title: "武汉超导智能报道",
            rawText: "武汉超导智能装备科技有限公司研发超导磁体装备。"
          }],
          text: "武汉超导智能装备科技有限公司研发超导磁体装备。"
        };
      },
      buildSearchSummaryMaterialText() {
        return "";
      },
      async fetchCompanyInfoByQueries() {
        return { urls: [], pages: [], text: "" };
      }
    },
    researchAgentService: {
      async enrichCompanyMaterial() {
        return { urls: [], pages: [], text: "", plan: { gaps: [], queries: [] } };
      }
    },
    intakeRules: { noPublicEvidenceText: "无公开证据" },
    minParsedTextLength: 20,
    throwIfAborted() {},
    normalizeWikiText(text) {
      return String(text || "");
    }
  });

  const material = await step.enrichMaterialWithPublicInfo({
    title: "超导智能 融资雷达",
    companyName: "超导智能",
    text: "公司名称：超导智能\n融资轮次：天使轮",
    sourceType: "互联网检索资料",
    path: "https://www.itjuzi.com/investevent/14701439",
    publicPages: [{
      url: "https://www.itjuzi.com/investevent/14701439",
      title: "超导智能完成天使轮融资",
      rawText: "超导智能完成天使轮融资，融资主体位于武汉。"
    }]
  }, "超导智能", {});

  assert.equal(material.uploadedText, "");
  assert.equal(material.identityContextText, "公司名称：超导智能\n融资轮次：天使轮");
  assert.deepEqual(material.publicPages.map((page) => page.url), [
    "https://www.itjuzi.com/investevent/14701439",
    "https://news.example/wuhan"
  ]);
  assert.equal(material.sourcePriority, "public-only");
});

test("public enrichment searches a complete company profile before analyzing a radar discovery seed", async () => {
  const calls = [];
  let researchMaterial = null;
  const planQueries = [
    "概览与定位",
    "产品与业务",
    "团队",
    "本轮融资",
    "融资历史",
    "财务与经营",
    "风险与观点"
  ].map((section, index) => ({
    group: `group_${index}`,
    section,
    intendedFields: [section],
    query: `Noiz AI ${section}`
  }));
  const step = createPublicEnrichmentStep({
    crawlerService: {
      async fetchCompanyPublicInfo() {
        assert.fail("profile-first evidence should replace the narrower generic first search");
      },
      buildSearchSummaryMaterialText() {
        return "";
      },
      async fetchCompanyInfoByQueries(_companyName, queries) {
        calls.push(queries);
        if (calls.length > 1) return { urls: [], pages: [], text: "" };
        return {
          urls: ["https://example.com/noiz-profile"],
          pages: [{
            url: "https://example.com/noiz-profile",
            title: "Noiz AI 公司资料",
            rawText: "Noiz AI 提供人工智能产品与服务，公开资料包含团队、业务和融资信息。".repeat(4)
          }],
          text: "Noiz AI 提供人工智能产品与服务，公开资料包含团队、业务和融资信息。"
        };
      }
    },
    researchAgentService: {
      async enrichCompanyMaterial(material) {
        researchMaterial = material;
        return { urls: [], pages: [], text: "", plan: { gaps: [], queries: [] } };
      }
    },
    companyResearchPlanService: {
      buildResearchPlan() {
        return { coverage: [], gaps: [], queries: planQueries };
      },
      mergeResearchPlans(base) {
        return base;
      }
    },
    intakeRules: { noPublicEvidenceText: "无公开证据" },
    minParsedTextLength: 20,
    throwIfAborted() {},
    normalizeWikiText(text) {
      return String(text || "");
    }
  });

  const material = await step.enrichMaterialWithPublicInfo({
    title: "Noiz AI 融资雷达",
    companyName: "Noiz AI",
    sourceRole: "discovery-seed",
    text: "公司名称：Noiz AI\n融资轮次：种子轮",
    sourceType: "互联网检索资料",
    path: "https://www.itjuzi.com/investevent/14702347"
  }, "Noiz AI", {});

  assert.equal(calls[0].length, 7);
  assert.match(researchMaterial.text, /团队、业务和融资信息/);
  assert.equal(material.profileFirstResearch.attempted, true);
  assert.equal(material.profileFirstResearch.evidenceReady, true);
  assert.equal(material.publicPages.some((page) => page.url === "https://example.com/noiz-profile"), true);
});

test("public enrichment resolves the crawler with the requested company name", async () => {
  let resolvedMaterial = null;
  const englishCrawler = {
    async fetchCompanyPublicInfo() {
      return { urls: [], pages: [], text: "" };
    },
    buildSearchSummaryMaterialText() {
      return "";
    },
    async fetchCompanyInfoByQueries() {
      return { urls: [], pages: [], text: "" };
    }
  };
  const step = createPublicEnrichmentStep({
    crawlerService: englishCrawler,
    resolveCrawlerServiceForMaterial(material) {
      resolvedMaterial = material;
      return englishCrawler;
    },
    researchAgentService: {
      async enrichCompanyMaterial() {
        return { urls: [], pages: [], text: "", plan: { gaps: [], queries: [] } };
      }
    },
    intakeRules: { noPublicEvidenceText: "无公开证据" },
    minParsedTextLength: 20,
    throwIfAborted() {},
    normalizeWikiText(text) {
      return String(text || "");
    }
  });

  await step.enrichMaterialWithPublicInfo({ title: "Adaptive AI 入库", text: "" }, "Adaptive AI");

  assert.equal(resolvedMaterial.companyName, "Adaptive AI");
  assert.equal(resolvedMaterial.type, "公司");
});

test("public enrichment resumes completed external stages from a durable checkpoint", async () => {
  const calls = { profile: 0, public: 0, research: 0, financing: 0 };
  const context = {
    publicEnrichmentTaskId: "material_resume",
    checkpointData: {},
    async checkpoint(patch) {
      this.checkpointData = { ...this.checkpointData, ...patch };
    }
  };
  const step = createPublicEnrichmentStep({
    crawlerService: {
      async fetchCompanyPublicInfo() {
        calls.public += 1;
        return { urls: [], pages: [], text: "" };
      },
      buildSearchSummaryMaterialText() { return ""; },
      async fetchCompanyInfoByQueries() {
        calls.financing += 1;
        return { urls: [], pages: [], text: "" };
      }
    },
    companyProfileFirstResearchService: {
      async researchDiscoverySeed() {
        calls.profile += 1;
        return { attempted: true, evidenceReady: false, queries: [], pages: [], urls: [], text: "" };
      }
    },
    researchAgentService: {
      async enrichCompanyMaterial() {
        calls.research += 1;
        return { urls: [], pages: [], text: "", plan: { gaps: [], queries: [] } };
      }
    },
    intakeRules: { noPublicEvidenceText: "无公开证据" },
    minParsedTextLength: 20,
    throwIfAborted() {},
    normalizeWikiText(text) { return String(text || ""); }
  });
  const input = { title: "可恢复公司", text: "", companyName: "可恢复公司" };

  await step.enrichMaterialWithPublicInfo(input, input.companyName, context);
  await step.enrichMaterialWithPublicInfo(input, input.companyName, context);

  assert.deepEqual(calls, { profile: 1, public: 1, research: 1, financing: 0 });
  assert.deepEqual(context.checkpointData.publicEnrichment.completedStages, [
    "profile-first",
    "fallback-public-info",
    "identity-review",
    "ai-research",
    "financing-supplement",
    "evidence-normalized"
  ]);
});
