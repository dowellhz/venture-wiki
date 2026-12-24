const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createIngestFinancingSupplementService,
  chooseFinancingSupplementSearchName,
  scoreCompanySearchName
} = require("../ingest/ingest-financing-supplement-service.js");

function createAuditRecorder(records = []) {
  return {
    record: async (event, payload) => {
      records.push({ event, payload });
    }
  };
}

function createDraft(overrides = {}) {
  return {
    type: "公司",
    title: "明医",
    summary: "明医科技有限公司已完成C轮融资。",
    companyIntro: "明医科技有限公司是一家医疗科技公司。",
    companyIntroData: {
      basicInfo: {
        公司名称: "明医科技有限公司"
      }
    },
    sections: {
      本轮融资: "公司完成C轮融资，由产业基金领投。",
      融资历史: ""
    },
    ...overrides
  };
}

test("financing supplement chooses a structured company name over a short title", () => {
  const selected = chooseFinancingSupplementSearchName({
    draft: createDraft(),
    title: "明医",
    material: { companyName: "明医" }
  });

  assert.equal(selected, "明医科技有限公司");
  assert.ok(scoreCompanySearchName("明医科技有限公司") > scoreCompanySearchName("明医"));
});

test("financing supplement merges successful search results into material", async () => {
  const audits = [];
  const progress = [];
  const crawlerCalls = [];
  const material = {
    title: "明医科技融资新闻",
    companyName: "明医",
    text: "原始资料：明医科技有限公司近期宣布完成C轮融资。",
    path: "https://example.test/original",
    publicPages: [{ url: "https://example.test/original", rawText: "原始网页文本" }],
    researchPlan: { queries: [{ section: "融资历史", key: "已有", query: "明医科技 已有查询" }] }
  };
  const service = createIngestFinancingSupplementService({
    crawlerService: {
      fetchCompanyInfoByQueries: async (companyName, queries, context) => {
        crawlerCalls.push({ companyName, queries, context });
        return {
          text: "早期融资资料：明医科技有限公司A轮融资获得启明创投投资，B轮融资由产业资本跟投。",
          pages: [{
            url: "https://example.test/financing-history",
            title: "明医科技有限公司融资历史",
            rawText: "明医科技有限公司A轮融资获得启明创投投资，B轮融资由产业资本跟投。".repeat(4)
          }]
        };
      }
    },
    audit: createAuditRecorder(audits),
    isMissingInfo: (value) => !String(value || "").trim()
  });

  const result = await service.maybeSupplementNewCompanyFinancing({
    material,
    draft: createDraft(),
    title: "明医",
    context: {
      requestId: "ctx_1",
      reportProgress: (item) => progress.push(item)
    }
  });

  assert.equal(result.changed, true);
  assert.match(result.supplementText, /只用于补齐融资历史/);
  assert.equal(crawlerCalls.length, 1);
  assert.equal(crawlerCalls[0].companyName, "明医科技有限公司");
  assert.ok(crawlerCalls[0].queries.some((item) => item.query.includes("A轮")));
  assert.deepEqual(crawlerCalls[0].context.currentRunUrls, ["https://example.test/original"]);
  assert.match(material.text, /自动补搜的早期融资资料/);
  assert.match(material.text, /早期融资资料/);
  assert.equal(material.publicPages.length, 2);
  assert.equal(material.publicPages[1].url, "https://example.test/financing-history");
  assert.equal(typeof material.publicPages[1].accuracyScore, "number");
  assert.match(material.path, /https:\/\/example\.test\/financing-history/);
  assert.ok(material.researchPlan.queries.some((item) => item.query.includes("A轮")));
  assert.equal(material.sourcePriority, "public-supplement");
  assert.deepEqual(audits.map((item) => item.event), [
    "ingest.financing_round_supplement.plan",
    "ingest.financing_round_supplement.success"
  ]);
  assert.equal(progress.at(-1).status, "success");
});

test("financing supplement records no_result without mutating material", async () => {
  const audits = [];
  const progress = [];
  const material = {
    title: "明医科技融资新闻",
    companyName: "明医科技有限公司",
    text: "原始资料：明医科技有限公司完成C轮融资。",
    path: "https://example.test/original",
    publicPages: []
  };
  const before = structuredClone(material);
  const service = createIngestFinancingSupplementService({
    crawlerService: {
      fetchCompanyInfoByQueries: async () => ({ text: "", pages: [{ url: "https://example.test/empty" }] })
    },
    audit: createAuditRecorder(audits),
    isMissingInfo: (value) => !String(value || "").trim()
  });

  const result = await service.maybeSupplementNewCompanyFinancing({
    material,
    draft: createDraft({ sections: { 本轮融资: "C轮融资", 融资历史: "" } }),
    title: "明医科技有限公司",
    context: {
      reportProgress: (item) => progress.push(item)
    }
  });

  assert.deepEqual(result, { changed: false });
  assert.deepEqual(material, before);
  assert.deepEqual(audits.map((item) => item.event), [
    "ingest.financing_round_supplement.plan",
    "ingest.financing_round_supplement.no_result"
  ]);
  assert.equal(progress.at(-1).status, "warn");
});

test("financing supplement skips duplicate round searches after hydrated deep research", async () => {
  const audits = [];
  let crawlerCalls = 0;
  const material = {
    companyName: "明医科技有限公司",
    text: "已有完整融资资料",
    researchPlan: {
      engine: "company_deep_research",
      queries: [{
        query: "明医科技有限公司 融资历史",
        intendedFields: ["本轮融资", "融资历史"]
      }]
    },
    publicPages: [{
      url: "https://example.test/financing",
      intendedFields: ["融资历史"],
      rawText: "明医科技有限公司完成A轮、B轮和C轮融资，投资方及融资用途均有公开披露。".repeat(5)
    }]
  };
  const service = createIngestFinancingSupplementService({
    crawlerService: {
      fetchCompanyInfoByQueries: async () => {
        crawlerCalls += 1;
        return { text: "", pages: [] };
      }
    },
    audit: createAuditRecorder(audits),
    isMissingInfo: (value) => !String(value || "").trim()
  });

  const result = await service.maybeSupplementNewCompanyFinancing({
    material,
    draft: createDraft({
      sections: {
        本轮融资: "公司完成C轮融资，由产业基金领投。",
        融资历史: "公司此前完成A轮和B轮融资。"
      }
    }),
    title: "明医科技有限公司"
  });

  assert.deepEqual(result, {
    changed: false,
    reason: "financing_research_already_completed"
  });
  assert.equal(crawlerCalls, 0);
  assert.deepEqual(audits.map((item) => item.event), [
    "ingest.financing_round_supplement.skipped_research_covered"
  ]);
});

test("financing supplement skips when deep research marks both financing fields sufficient", async () => {
  const audits = [];
  let crawlerCalls = 0;
  const material = {
    companyName: "明医科技有限公司",
    text: "已有完整融资资料",
    researchPlan: {
      engine: "company_deep_research",
      coverage: [
        { field: "本轮融资", status: "sufficient" },
        { field: "融资历史", status: "sufficient" }
      ],
      queries: []
    },
    publicPages: []
  };
  const service = createIngestFinancingSupplementService({
    crawlerService: {
      fetchCompanyInfoByQueries: async () => {
        crawlerCalls += 1;
        return { text: "", pages: [] };
      }
    },
    audit: createAuditRecorder(audits),
    isMissingInfo: (value) => !String(value || "").trim()
  });

  const result = await service.maybeSupplementNewCompanyFinancing({
    material,
    draft: createDraft({
      sections: {
        本轮融资: "公司完成C轮融资，由产业基金领投。",
        融资历史: "公司此前完成A轮和B轮融资。"
      }
    }),
    title: "明医科技有限公司"
  });

  assert.equal(result.reason, "financing_research_already_completed");
  assert.equal(crawlerCalls, 0);
  assert.equal(audits[0].event, "ingest.financing_round_supplement.skipped_research_covered");
});

test("financing supplement still searches when a financing section is missing", async () => {
  let crawlerCalls = 0;
  const material = {
    companyName: "明医科技有限公司",
    text: "已有部分融资资料",
    researchPlan: {
      engine: "company_deep_research",
      queries: [{ query: "明医科技有限公司 融资", intendedFields: ["融资历史"] }]
    },
    publicPages: [{
      url: "https://example.test/financing",
      intendedFields: ["融资历史"],
      rawText: "明医科技有限公司完成C轮融资。".repeat(20)
    }]
  };
  const service = createIngestFinancingSupplementService({
    crawlerService: {
      fetchCompanyInfoByQueries: async () => {
        crawlerCalls += 1;
        return { text: "", pages: [] };
      }
    },
    audit: createAuditRecorder([]),
    isMissingInfo: (value) => !String(value || "").trim()
  });

  await service.maybeSupplementNewCompanyFinancing({
    material,
    draft: createDraft({ sections: { 本轮融资: "C轮融资", 融资历史: "" } }),
    title: "明医科技有限公司"
  });

  assert.equal(crawlerCalls, 1);
});

test("financing supplement resolves an English crawler from the structured company name", async () => {
  let resolved = null;
  let englishCrawlerCalls = 0;
  const englishCrawler = {
    fetchCompanyInfoByQueries: async () => {
      englishCrawlerCalls += 1;
      return { text: "", pages: [] };
    }
  };
  const service = createIngestFinancingSupplementService({
    crawlerService: { fetchCompanyInfoByQueries: async () => ({ text: "", pages: [] }) },
    resolveCrawlerServiceForMaterial: (material, context) => {
      resolved = { material, context };
      return englishCrawler;
    },
    audit: createAuditRecorder([]),
    isMissingInfo: (value) => !String(value || "").trim()
  });

  await service.maybeSupplementNewCompanyFinancing({
    material: { companyName: "AI" },
    draft: createDraft({
      title: "Adaptive AI",
      companyIntroData: { basicInfo: { companyName: "Adaptive AI, Inc." } },
      sections: { 本轮融资: "Series B", 融资历史: "" }
    }),
    title: "Adaptive AI"
  });

  assert.equal(resolved.material.companyName, "Adaptive AI, Inc.");
  assert.equal(resolved.material.type, "公司");
  assert.equal(resolved.context.entryType, "公司");
  assert.equal(englishCrawlerCalls, 1);
});
