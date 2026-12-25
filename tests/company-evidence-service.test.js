const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createCompanyEvidenceService,
  collectCompanyFields,
  classifyCompanyEvidenceSource,
  hasOnlyCurrentSnapshotEvidence,
  isGarbledQuote
} = require("../company/evidence/company-evidence-service.js");
const multiPageFixture = require("./fixtures/company-evidence-multi-page.json");

test("company evidence service classifies verified, single, pending and weak fields", () => {
  const service = createCompanyEvidenceService();
  const entry = {
    id: "entry_1",
    title: "蓝海智能",
    type: "公司",
    summary: "蓝海智能是一家AI医疗公司。",
    companyIntroData: { basicInfo: { companyName: "蓝海智能", ceo: "张三" } },
    sections: {
      产品服务: "蓝海智能推出智能诊疗平台。",
      团队: "公司CEO为张三，负责公司整体战略。",
      融资历史: "融资金额待核验。",
      财务与经营数据: "暂无公开营收数据。"
    }
  };
  const sources = [
    {
      id: "src_1",
      title: "蓝海智能官网",
      parsedText: "蓝海智能是一家AI医疗公司。蓝海智能推出智能诊疗平台。公司CEO为张三，负责公司整体战略。"
    },
    {
      id: "src_2",
      title: "蓝海智能报道",
      parsedText: "报道显示，蓝海智能是一家AI医疗公司，并推出智能诊疗平台。"
    }
  ];

  const evidence = service.buildFieldEvidence(entry, sources);
  const byLabel = new Map(evidence.map((item) => [item.fieldLabel, item]));

  assert.equal(byLabel.get("摘要").status, "verified");
  assert.equal(byLabel.get("产品服务").status, "verified");
  assert.equal(byLabel.get("团队").status, "verified");
  assert.equal(byLabel.get("融资历史").status, "pending");
  assert.equal(byLabel.get("财务与经营数据").status, "pending");
  assert.equal(byLabel.get("摘要").sources.length, 2);
  assert.equal(byLabel.get("摘要").sources[0].sourceTrust, "official_page");
});

test("company evidence service treats current snapshot as weak evidence", () => {
  const service = createCompanyEvidenceService();
  const entry = {
    title: "星辰天合",
    type: "公司",
    sections: {
      融资历史: "星辰天合完成B轮融资，融资金额为2亿元。"
    }
  };
  const sources = [
    {
      id: "src_current_1",
      title: "星辰天合 当前正文快照",
      parsedText: "星辰天合完成B轮融资，融资金额为2亿元。"
    },
    {
      id: "src_current_2",
      title: "星辰天合 当前正文快照",
      parsedText: "星辰天合完成B轮融资，融资金额为2亿元。"
    }
  ];

  const evidence = service.buildFieldEvidence(entry, sources);
  const financing = evidence.find((item) => item.fieldLabel === "融资历史");

  assert.equal(financing.status, "weak");
  assert.equal(financing.sources.length, 1);
  assert.equal(financing.sources[0].sourceTrust, "current_snapshot");
  assert.equal(hasOnlyCurrentSnapshotEvidence(financing.sources), true);
  assert.deepEqual(financing.reasons, ["仅当前正文快照支撑"]);
});

test("company evidence service classifies primary and media source trust", () => {
  assert.equal(classifyCompanyEvidenceSource({
    id: "src_upload",
    title: "招股书.pdf",
    channel: "网页上传",
    archivePath: "/tmp/prospectus.pdf"
  }), "uploaded_primary");
  assert.equal(classifyCompanyEvidenceSource({
    title: "公司公告",
    url: "https://www.hkexnews.hk/listedco/listconews/sehk/2026/report.pdf"
  }), "official_page");
  assert.equal(classifyCompanyEvidenceSource({
    title: "36氪报道",
    url: "https://36kr.com/p/123"
  }), "media_database");
  assert.equal(classifyCompanyEvidenceSource({
    title: "企业详情",
    url: "https://unknown.example/company"
  }), "unknown");
});

test("company evidence service excludes rejected and unknown entity pages", () => {
  const service = createCompanyEvidenceService();
  const entry = {
    title: "超导智能",
    type: "公司",
    summary: "超导智能是一家超导装备企业。"
  };
  const sources = [{
    id: "src_1",
    title: "超导智能融资雷达",
    sourceIdentityDecisions: [{ decision: "accepted" }, { decision: "unknown" }],
    parsedText: "深圳市超导智能有限公司是一家小微企业。",
    publicPages: [{
      title: "武汉超导智能",
      url: "https://news.example/wuhan",
      rawText: "超导智能是一家超导装备企业。",
      entityRelevance: { decision: "accepted", confidence: 0.95 }
    }, {
      title: "深圳市超导智能有限公司",
      url: "https://registry.example/shenzhen",
      searchSummary: "深圳市超导智能有限公司是一家小微企业。",
      entityRelevance: { decision: "unknown", confidence: 0 }
    }]
  }];

  const summary = service.buildFieldEvidence(entry, sources).find((item) => item.fieldLabel === "摘要");
  assert.equal(summary.sources.length, 1);
  assert.equal(summary.sources[0].url, "https://news.example/wuhan");
  assert.doesNotMatch(JSON.stringify(summary), /深圳市超导智能有限公司/);
});

test("company evidence service keeps public page url for matched quote", () => {
  const service = createCompanyEvidenceService();
  const entry = {
    title: "巡航新材",
    type: "公司",
    sections: {
      融资历史: "巡航新材料完成数千万元Pre A轮融资。"
    }
  };
  const sources = [{
    id: "src_1",
    title: "巡航新材 融资雷达",
    publicPages: [
      {
        url: "https://www.innohere.com/ir/161974/dynamics.html",
        title: "巡航新材料 - 公司详情",
        rawText: "巡航新材料成立于2024年6月，总部位于苏州相城经开区。"
      },
      {
        url: "https://www.seccw.com/document/detail/id/36793.html",
        title: "巡航新材料获数千万元Pre A轮融资",
        rawText: "据沃衍资本消息，巡航新材料完成数千万元Pre A轮融资。"
      }
    ]
  }];

  const evidence = service.buildFieldEvidence(entry, sources);
  const financing = evidence.find((item) => item.fieldLabel === "融资历史");

  assert.equal(financing.sources[0].url, "https://www.seccw.com/document/detail/id/36793.html");
  assert.equal(financing.sources[0].sourceTitle, "巡航新材料获数千万元Pre A轮融资");
});

test("company evidence service preserves urls across multi-page source fixture", () => {
  const service = createCompanyEvidenceService();
  const evidence = service.buildFieldEvidence(multiPageFixture.entry, multiPageFixture.sources);
  const byLabel = new Map(evidence.map((item) => [item.fieldLabel, item]));

  assert.equal(byLabel.get("核心业务").sources[0].url, "https://example.com/business.html");
  assert.equal(byLabel.get("融资历史").sources[0].url, "https://example.com/financing.html");
  assert.equal(byLabel.get("观点").sources[0].url, "https://example.com/investor-view.html");
  assert.equal(new Set([
    byLabel.get("核心业务").sources[0].url,
    byLabel.get("融资历史").sources[0].url,
    byLabel.get("观点").sources[0].url
  ]).size, 3);
});

test("company evidence service counts one publisher once and drops snapshot self-evidence", () => {
  const service = createCompanyEvidenceService();
  const entry = {
    title: "菲欧科技",
    type: "公司",
    sections: {
      产品与服务: "产品量程覆盖0-100 bar，高精度±0.25%，并通过ISO/IEC 17025认证。"
    }
  };
  const sources = [
    {
      id: "src_innohere",
      title: "菲欧科技融资雷达",
      parsedText: "产品量程覆盖0-100 bar，高精度±0.25%，并通过ISO/IEC 17025认证。",
      publicPages: [{
        title: "菲欧科技产品介绍",
        url: "https://www.innohere.com/ir/132191/product.html",
        rawText: "产品量程覆盖0-100 bar，高精度±0.25%，并通过ISO/IEC 17025认证。"
      }, {
        title: "菲欧科技公司简介",
        url: "https://www.innohere.com/ir/132191/dynamics.html",
        rawText: "菲欧科技研发生产各类压力传感器。"
      }]
    },
    {
      id: "src_current_1",
      title: "菲欧科技 当前正文快照",
      parsedText: "产品量程覆盖0-100 bar，高精度±0.25%，并通过ISO/IEC 17025认证。"
    }
  ];

  const evidence = service.buildFieldEvidence(entry, sources);
  const products = evidence.find((item) => item.fieldLabel === "产品与服务");

  assert.equal(products.status, "single");
  assert.equal(products.sources.length, 1);
  assert.equal(products.sources[0].sourceTrust, "media_database");
  assert.equal(products.sources[0].url, "https://www.innohere.com/ir/132191/product.html");
});

test("company evidence service detects material conflicts across evidence sources", () => {
  const service = createCompanyEvidenceService();
  const entry = {
    title: "蓝海智能",
    type: "公司",
    sections: {
      融资历史: "蓝海智能完成B轮融资，融资金额为2亿元。"
    }
  };
  const sources = [
    { id: "src_1", title: "融资报道A", parsedText: "蓝海智能完成B轮融资，融资金额为2亿元。" },
    { id: "src_2", title: "融资报道B", parsedText: "蓝海智能完成C轮融资，融资金额为3亿元。" }
  ];

  const evidence = service.buildFieldEvidence(entry, sources);
  const financing = evidence.find((item) => item.fieldLabel === "融资历史");

  assert.equal(financing.status, "conflict");
  assert.ok(financing.conflicts.some((item) => item.kind === "round"));
  assert.ok(financing.conflicts.some((item) => item.kind === "number"));
});

test("company evidence service treats distinct documented financing rounds as separate events", () => {
  const service = createCompanyEvidenceService();
  const entry = {
    title: "蓝海智能",
    type: "公司",
    sections: {
      融资历史: "2024年完成A轮融资1亿元；2025年完成B轮融资2亿元。"
    }
  };
  const sources = [
    { id: "src_a", title: "A轮融资报道", parsedText: "蓝海智能2024年完成A轮融资1亿元。" },
    { id: "src_b", title: "B轮融资报道", parsedText: "蓝海智能2025年完成B轮融资2亿元。" }
  ];

  const financing = service.buildFieldEvidence(entry, sources)
    .find((item) => item.fieldLabel === "融资历史");

  assert.notEqual(financing.status, "conflict");
  assert.deepEqual(financing.conflicts, []);
});

test("company evidence service ignores historical rounds in a source that supports the current round", () => {
  const service = createCompanyEvidenceService();
  const entry = {
    title: "蓝海智能",
    type: "公司",
    sections: {
      本轮融资: "蓝海智能于2025年完成B轮融资2亿元。"
    }
  };
  const sources = [
    {
      id: "src_history",
      title: "融资历史数据库",
      parsedText: "蓝海智能于2025年完成B轮融资2亿元，此前于2024年完成A轮融资1亿元。"
    },
    { id: "src_news", title: "B轮融资报道", parsedText: "蓝海智能于2025年完成B轮融资2亿元。" }
  ];

  const financing = service.buildFieldEvidence(entry, sources)
    .find((item) => item.fieldLabel === "本轮融资");

  assert.notEqual(financing.status, "conflict");
  assert.deepEqual(financing.conflicts, []);
});

test("company evidence prioritizes trusted sources before applying the per-field cap", () => {
  const service = createCompanyEvidenceService({ maxSourcesPerField: 4 });
  const entry = {
    title: "蓝海智能",
    type: "公司",
    summary: "蓝海智能是一家AI医疗公司。"
  };
  const weakSources = Array.from({ length: 5 }, (_, index) => ({
    id: `src_weak_${index}`,
    title: `转载 ${index}`,
    url: `https://unknown-${index}.example/profile`,
    parsedText: "蓝海智能是一家AI医疗公司。"
  }));
  const official = {
    id: "src_official",
    title: "蓝海智能官网",
    url: "https://lanhai.example/about",
    parsedText: "蓝海智能是一家AI医疗公司。"
  };

  const summary = service.buildFieldEvidence(entry, [...weakSources, official])
    .find((item) => item.fieldLabel === "摘要");

  assert.equal(summary.status, "verified");
  assert.equal(summary.sources[0].sourceId, "src_official");
  assert.ok(summary.sources.some((item) => item.sourceId === "src_official"));
});

test("company evidence service does not treat current snapshot as conflict source", () => {
  const service = createCompanyEvidenceService();
  const entry = {
    title: "蓝海智能",
    type: "公司",
    sections: {
      融资历史: "蓝海智能完成B轮融资，融资金额为2亿元。"
    }
  };
  const sources = [
    { id: "src_current_1", title: "蓝海智能 当前正文快照", channel: "条目重新生成", parsedText: "蓝海智能完成C轮融资，融资金额为3亿元。" },
    { id: "src_1", title: "36氪融资报道", url: "https://36kr.com/p/123", parsedText: "蓝海智能完成B轮融资，融资金额为2亿元。" }
  ];

  const evidence = service.buildFieldEvidence(entry, sources);
  const financing = evidence.find((item) => item.fieldLabel === "融资历史");

  assert.notEqual(financing.status, "conflict");
  assert.deepEqual(financing.conflicts, []);
});

test("company evidence service skips garbled quote matches", () => {
  const service = createCompanyEvidenceService();
  const garbled = "ÀÁÂÃÄÅÆÇÈÉ";
  const entry = {
    title: "乱码公司",
    type: "公司",
    sections: { CEO: garbled }
  };
  const sources = [{ id: "src_1", title: "乱码来源", parsedText: garbled }];

  const evidence = service.buildFieldEvidence(entry, sources);
  const ceo = evidence.find((item) => item.fieldLabel === "CEO");

  assert.equal(isGarbledQuote(garbled), true);
  assert.equal(ceo.status, "weak");
  assert.deepEqual(ceo.sources, []);
});

test("company evidence service skips placeholder and markdown separator quote matches", () => {
  const service = createCompanyEvidenceService();
  const entry = {
    title: "阶跃星辰",
    type: "公司",
    sections: {
      商业模式: "当前来源未找到相关可确认信息，需补充材料或人工核验。",
      融资历史: "| 时间 | 轮次 | 金额 |\n| --- | --- | --- |\n| 2024年12月 | B轮 | 数亿美元 |"
    }
  };
  const sources = [{
    id: "src_1",
    title: "阶跃星辰报道",
    parsedText: [
      "当前来源未找到相关可确认信息，需补充材料或人工核验。",
      "| 时间 | 轮次 | 金额 |",
      "| --- | --- | --- |",
      "| 2024年12月 | B轮 | 数亿美元 |"
    ].join("\n")
  }];

  const evidence = service.buildFieldEvidence(entry, sources);
  const byLabel = new Map(evidence.map((item) => [item.fieldLabel, item]));

  assert.equal(byLabel.get("商业模式").status, "pending");
  assert.deepEqual(byLabel.get("商业模式").sources, []);
  assert.notEqual(byLabel.get("融资历史").sources[0]?.quote, "| --- | --- | --- |");
});

test("company evidence service collects company fields from intro data and sections", () => {
  const fields = collectCompanyFields({
    title: "蓝海智能",
    type: "公司",
    summary: "摘要",
    companyIntroData: { basicInfo: { ceo: "张三", headquarters: "上海" } },
    sections: { 产品服务: "平台" }
  });

  assert.deepEqual(fields.map((field) => field.label), [
    "摘要",
    "公司名称",
    "CEO",
    "总部地址",
    "产品服务"
  ]);
});

test("company evidence service verifies short company names with identity evidence", () => {
  const service = createCompanyEvidenceService();
  const entry = {
    title: "蓝海智能",
    type: "公司",
    companyIntroData: { basicInfo: { companyName: "蓝海智能" } }
  };
  const sources = [{
    id: "src_official",
    title: "蓝海智能官网",
    url: "https://example.com/about",
    parsedText: "蓝海智能是一家人工智能公司，提供企业级产品与服务。"
  }];

  const evidence = service.buildFieldEvidence(entry, sources);
  const companyName = evidence.find((item) => item.fieldLabel === "公司名称");

  assert.equal(companyName.status, "verified");
  assert.equal(companyName.sources.length, 1);
  assert.equal(companyName.sources[0].sourceId, "src_official");
  assert.match(companyName.sources[0].quote, /蓝海智能/);
});

test("company evidence service matches explicit aliases for company identity", () => {
  const service = createCompanyEvidenceService();
  const entry = {
    title: "北京蓝海智能科技有限公司",
    type: "公司",
    companyAliases: ["蓝海智能"],
    companyIntroData: { basicInfo: { "公司名称": "北京蓝海智能科技有限公司" } }
  };
  const sources = [{
    id: "src_media",
    title: "蓝海智能完成新一轮融资",
    url: "https://36kr.com/p/123",
    parsedText: "蓝海智能宣布完成新一轮融资，将继续投入产品研发。"
  }];

  const evidence = service.buildFieldEvidence(entry, sources);
  const companyName = evidence.find((item) => item.fieldLabel === "公司名称");

  assert.equal(companyName.status, "single");
  assert.equal(companyName.sources.length, 1);
  assert.equal(companyName.sources[0].sourceTrust, "media_database");
});

test("company name identity matching does not lower generic claim thresholds", () => {
  const service = createCompanyEvidenceService();
  const entry = {
    title: "OpenAI",
    type: "公司",
    sections: { 核心业务: "AI平台" }
  };
  const sources = [{
    id: "src_official",
    title: "OpenAI 官方网站",
    parsedText: "OpenAI builds artificial intelligence systems."
  }];

  const evidence = service.buildFieldEvidence(entry, sources);
  const byLabel = new Map(evidence.map((item) => [item.fieldLabel, item]));

  assert.equal(byLabel.get("公司名称").status, "verified");
  assert.equal(byLabel.get("核心业务").status, "weak");
  assert.deepEqual(byLabel.get("核心业务").sources, []);
});

test("company evidence service refreshes only legacy weak company name evidence", () => {
  const service = createCompanyEvidenceService();
  const entry = {
    title: "蓝海智能",
    type: "公司",
    sections: { 核心业务: "蓝海智能提供人工智能解决方案。" },
    companyIntroData: { basicInfo: { companyName: "北京蓝海智能科技有限公司" } },
    fieldEvidence: [
      { fieldLabel: "公司名称", status: "weak", sources: [], reasons: ["证据不足"] },
      { fieldLabel: "核心业务", status: "weak", sources: [], reasons: ["证据不足"] }
    ]
  };
  const sources = [{
    id: "src_official",
    title: "蓝海智能官网",
    parsedText: "蓝海智能是一家人工智能公司。"
  }];

  const refreshed = service.refreshCompanyNameFieldEvidence(entry, sources);

  assert.equal(refreshed[0].status, "verified");
  assert.equal(refreshed[0].sources.length, 1);
  const full = service.buildFieldEvidence(entry, sources);
  assert.deepEqual(refreshed[0], full.find((field) => field.fieldLabel === "公司名称"));
  assert.equal(refreshed[1], entry.fieldEvidence[1]);
  assert.equal(service.refreshCompanyNameFieldEvidence(entry, []), entry.fieldEvidence);
});
