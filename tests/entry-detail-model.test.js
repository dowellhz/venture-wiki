const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

function loadModel() {
  const modulePath = path.join(__dirname, "../entry/entry-detail-model.js");
  const previousWindow = global.window;
  global.window = {};
  delete require.cache[require.resolve(modulePath)];
  require(modulePath);
  const model = global.window.WikiEntryDetailModel;
  global.window = previousWindow;
  return model;
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test("company detail keeps covered section visible when companyIntro lacks that module", () => {
  const model = loadModel();
  const entry = {
    type: "公司",
    companyIntro: "1. 一句话简介\n测试公司提供企业服务。\n\n5. 产品与服务\n提供知识库产品。",
    sections: {
      创始团队: "创始人张三，曾任研发负责人。",
      核心业务: "企业知识库产品。",
      产品与服务: "提供知识库产品。",
      经营进展: "完成种子轮融资。"
    }
  };

  assert.deepEqual(plain(model.getVisibleEntrySections(entry)), [
    ["创始团队", "创始人张三，曾任研发负责人。"],
    ["核心业务", "企业知识库产品。"],
    ["经营进展", "完成种子轮融资。"]
  ]);
});

test("company detail hides covered section only when companyIntro contains matching module", () => {
  const model = loadModel();
  const entry = {
    type: "公司",
    companyIntro: "1. 一句话简介\n测试公司提供企业服务。\n\n3. 创始团队\n创始人张三，曾任研发负责人。",
    sections: {
      创始团队: "创始人张三，曾任研发负责人。",
      经营进展: "完成种子轮融资。"
    }
  };

  assert.deepEqual(plain(model.getVisibleEntrySections(entry)), [
    ["经营进展", "完成种子轮融资。"]
  ]);
});

test("company detail hides positioning and progress duplicated by matching intro modules", () => {
  const model = loadModel();
  const entry = {
    type: "公司",
    companyIntro: [
      "1. 一句话简介",
      "测试公司提供企业服务。",
      "4. 公司定位",
      "面向医院提供脑健康评估。",
      "10. 经营进展",
      "2026年完成首批医院试用。"
    ].join("\n"),
    sections: {
      公司定位: "面向医院提供脑健康评估。",
      核心业务: "提供脑电采集、分析和康复能力。",
      经营进展: "2026年完成首批医院试用。"
    }
  };

  assert.deepEqual(plain(model.getVisibleEntrySections(entry)), [
    ["核心业务", "提供脑电采集、分析和康复能力。"]
  ]);
});

test("company detail treats one-line intro as covering company summary section", () => {
  const model = loadModel();
  const entry = {
    type: "公司",
    companyIntro: "1. 一句话简介\n地瓜机器人是机器人软硬件通用底座提供商。\n\n2. 公司基本信息\n公司名称：地瓜机器人",
    sections: {
      公司简介: "地瓜机器人是机器人软硬件通用底座提供商。",
      投资领域: "具身智能 / 机器人"
    }
  };

  assert.deepEqual(plain(model.getVisibleEntrySections(entry)), [
    ["投资领域", "具身智能 / 机器人"]
  ]);
});

test("company detail hides placeholder sections and keeps useful supplemental sections", () => {
  const model = loadModel();
  const entry = {
    type: "公司",
    sections: {
      产品与服务: "提供具身智能产品。",
      商业模式: "当前来源未找到相关可确认信息，需补充材料或人工核验。",
      行业地位: "具备一定技术优势。",
      竞争对手: "主要竞争对手包括同类机器人公司。",
      近期动态: "近期完成融资。",
      经营进展: "完成天使轮融资。"
    }
  };

  assert.deepEqual(plain(model.getVisibleEntrySections(entry)), [
    ["产品与服务", "提供具身智能产品。"],
    ["经营进展", "完成天使轮融资。"],
    ["行业地位", "具备一定技术优势。"],
    ["竞争对手", "主要竞争对手包括同类机器人公司。"],
    ["近期动态", "近期完成融资。"]
  ]);
});

test("company detail folds repeated supplemental sections for Chinese and US entries", () => {
  const model = loadModel();
  const repeatedProgress = "2026年7月完成A轮融资，并启动首批医院客户试点。";
  const entry = {
    type: "公司",
    sections: {
      经营进展: repeatedProgress,
      近期动态: repeatedProgress,
      观点: "医院试点有助于验证商业化交付能力。"
    }
  };
  const expected = [
    ["经营进展", repeatedProgress],
    ["观点", "医院试点有助于验证商业化交付能力。"]
  ];

  assert.deepEqual(plain(model.getVisibleEntrySections(entry)), expected);
  assert.deepEqual(plain(model.getVisibleEntrySections({ ...entry, usCompanyNative: true })), expected);
});

test("company detail hides empty optional sections before formatting fallback", () => {
  const model = loadModel();
  const entry = {
    type: "公司",
    sections: {
      产品与服务: "提供工业动能设备。",
      观点: "",
      竞争对手: "",
      风险与问题: "   "
    }
  };

  assert.deepEqual(plain(model.getVisibleEntrySections(entry)), [
    ["产品与服务", "提供工业动能设备。"]
  ]);
});

test("US company detail follows Chinese company visibility and intro deduplication rules", () => {
  const model = loadModel();
  const entry = {
    type: "公司",
    usCompanyNative: true,
    companyIntro: "1. 一句话简介\nAcme 提供企业服务。",
    sections: {
      公司简介: "Acme 提供企业服务。",
      观点: "Acme 的渠道合作具有战略价值。",
      竞争对手: "竞争对手包括 Example。"
    }
  };

  const sections = plain(model.getVisibleEntrySections(entry));
  assert.deepEqual(sections, [
    ["观点", "Acme 的渠道合作具有战略价值。"],
    ["竞争对手", "竞争对手包括 Example。"]
  ]);
  assert.deepEqual(sections, plain(model.getVisibleEntrySections({ ...entry, usCompanyNative: false })));
  assert.equal(model.getCompanyDetailCoreSections().length, 16);
  assert.equal(model.getCompanyDetailCoreSections(entry).length, 16);
});

test("Chinese and US company details preserve the relative order of the existing 14 fields", () => {
  const model = loadModel();
  const entry = {
    type: "公司",
    usCompanyNative: true,
    sections: {
      观点: "渠道合作具有战略价值。",
      竞争对手: "竞争对手包括 Example。",
      产品与服务: "提供企业工作流产品。",
      本轮融资: "",
      CEO: "Alice Example",
      公司定位: "企业工作流平台。"
    },
    formattedSections: {
      本轮融资: {
        kind: "financingData",
        section: "本轮融资",
        rounds: [{ date: "2026年7月", round: "A轮", amount: "1亿美元" }]
      }
    }
  };

  const expected = [
    ["公司定位", "企业工作流平台。"],
    ["CEO", "Alice Example"],
    ["产品与服务", "提供企业工作流产品。"],
    ["本轮融资", ""],
    ["观点", "渠道合作具有战略价值。"],
    ["竞争对手", "竞争对手包括 Example。"]
  ];

  assert.deepEqual(plain(model.getVisibleEntrySections(entry)), expected);
  assert.deepEqual(plain(model.getVisibleEntrySections({ ...entry, usCompanyNative: false })), expected);
});

test("domestic company detail prefers the richer competition section over its legacy duplicate", () => {
  const model = loadModel();
  const entry = {
    type: "公司",
    sections: {
      竞争对手: "旧版材料点名 Example 为直接竞品。",
      竞争格局与差异化: "旧版材料点名 Example 为直接竞品。"
    }
  };

  assert.deepEqual(plain(model.getVisibleEntrySections(entry)), [
    ["竞争格局与差异化", "旧版材料点名 Example 为直接竞品。"]
  ]);
});

test("company detail shows structured financing sections when raw section text is empty", () => {
  const model = loadModel();
  const entry = {
    type: "公司",
    sections: {
      本轮融资: "本轮融资正文",
      融资历史: ""
    },
    formattedSections: {
      融资历史: {
        kind: "financingData",
        section: "融资历史",
        rounds: [{ date: "2025年6月", round: "A轮", amount: "1.4亿美元" }]
      }
    }
  };

  assert.deepEqual(plain(model.getVisibleEntrySections(entry)), [
    ["本轮融资", "本轮融资正文"],
    ["融资历史", ""]
  ]);
  assert.equal(model.isRenderableFormattedSection(entry, "融资历史", entry.formattedSections.融资历史), true);
  assert.equal(model.isRenderableFormattedSection(entry, "融资历史", { kind: "financingData", rounds: [] }), false);
});

test("company detail keeps useful sections that merely contain placeholder words", () => {
  const model = loadModel();
  const entry = {
    type: "公司",
    sections: {
      本轮融资: "| 时间 | 轮次 | 金额 | 投资方 | 估值 |\n| --- | --- | --- | --- | --- |\n| 2026年7月 | 天使轮 | 数千万元 | 零以资本 | 暂无 |",
      观点: "<div>暂无可确认内容</div>"
    }
  };

  assert.deepEqual(plain(model.getVisibleEntrySections(entry)), [
    ["本轮融资", "| 时间 | 轮次 | 金额 | 投资方 | 估值 |\n| --- | --- | --- | --- | --- |\n| 2026年7月 | 天使轮 | 数千万元 | 零以资本 | 暂无 |"]
  ]);
});

test("entry detail section visibility and TOC cover markdown, person and company modes", () => {
  const model = loadModel();
  assert.deepEqual(plain(model.getVisibleEntrySections({ renderMode: "markdown", sections: { A: "B" } })), []);
  assert.equal(model.isVisibleEntrySection({ type: "公司" }, "未知栏目", "内容"), false);
  assert.equal(model.isVisibleEntrySection({ type: "人物" }, "经历", "内容"), true);
  assert.equal(model.isPlaceholderOnlySection("<p>&nbsp; 暂无可确认内容。</p>"), true);
  assert.equal(model.isPlaceholderOnlySection("暂无，但已完成融资"), false);
  assert.equal(model.hasCompanyIntroModule("3、 创始团队：张三", "创始团队"), true);
  assert.equal(model.hasCompanyIntroModule("", ""), false);
  assert.deepEqual(plain(model.buildEntryToc({ renderMode: "markdown", type: "行业", summary: "s" }, [])), []);
  assert.deepEqual(plain(model.buildEntryToc({ renderMode: "markdown", type: "报告", summary: "s", companyIntro: "body" }, [])), [
    { label: "摘要", id: "entry-summary" }, { label: "研究报告", id: "entry-company-intro" }
  ]);
  assert.deepEqual(plain(model.buildEntryToc({ type: "人物", summary: "s", personProfile: { profileText: "人物正文" } }, [["经历", "x"]])), [
    { label: "摘要", id: "entry-summary" }, { label: "人物档案", id: "entry-person-intro" }, { label: "经历", id: "entry-section-1" }
  ]);
  assert.deepEqual(plain(model.buildEntryToc({ type: "公司", companyIntro: "intro" }, [["CEO", "Alice"]])), [
    { label: "公司介绍", id: "entry-company-intro" }, { label: "CEO", id: "entry-section-1" }, { label: "时间线", id: "entry-timeline" }
  ]);
  assert.deepEqual(plain(model.buildEntryToc({ type: "公司" }, [
    ["风险与问题", "风险"],
    ["竞争格局与差异化", "竞争"],
    ["技术与产品壁垒", "壁垒"]
  ])), [
    { label: "风险与问题", id: "entry-section-1" },
    { label: "投资分析", id: "entry-section-group-investment-analysis" },
    { label: "竞争格局与差异化", id: "entry-section-2" },
    { label: "技术与产品壁垒", id: "entry-section-3" },
    { label: "时间线", id: "entry-timeline" }
  ]);
});

test("entry detail source references dedupe URLs, filter noise and retain uploads", () => {
  const model = loadModel();
  const deps = {
    isHttpUrl: (value) => /^https?:/.test(value),
    sourceArchiveUrl: (id, name) => `/archive/${id}/${name}`,
    browserFileDownloadUrl: () => "/browser-file",
    referenceText: "Acme于2026年完成A轮融资1亿元，由Alice领投，产品服务企业客户。",
    entryTitle: "Acme"
  };
  const source = {
    id: "s1", type: "员工上传资料+互联网", title: "memo", path: "pasted:1", summary: "summary",
    publicPages: [
      { url: "https://example.com/a?utm_source=x", title: "Acme融资", rawText: "Acme于2026年完成A轮融资1亿元，由Alice领投，产品服务企业客户。".repeat(3) },
      { url: "https://example.com/a", title: "duplicate", rawText: "same" },
      { url: "https://example.com/search", title: "搜索结果", rawText: "Acme A轮融资" },
      { url: "https://example.com/empty", title: "empty" },
      { url: "bad", title: "bad", rawText: "text" }
    ]
  };
  const refs = plain(model.citationRefsForSource(source, deps));
  assert.deepEqual(refs.map(({ kind }) => kind), ["file", "url"]);
  assert.equal(refs[0].href, "/archive/s1/uploaded.txt");
  assert.equal(model.buildEntrySourceRows([source], deps).length, 2);
  assert.deepEqual(plain(model.citationRefsForSource(null, deps)), []);
  assert.equal(model.citationRefsForSource({ type: "互联网检索", path: "https://fallback.test", title: "fallback" }, {
    ...deps, referenceText: ""
  })[0].href, "https://fallback.test");
});

test("entry detail suppresses current snapshots and leaked company templates in person entries", () => {
  const model = loadModel();
  const deps = { isHttpUrl: () => false, sourceArchiveUrl: () => "/archive", browserFileDownloadUrl: () => "/file" };
  assert.deepEqual(plain(model.citationRefsForSource({ type: "当前正文", title: "正文快照", path: "pasted:1" }, deps)), []);
  assert.deepEqual(plain(model.citationRefsForSource({ type: "员工上传", title: "空白入库", path: "pasted:1" }, deps)), []);
  assert.deepEqual(plain(model.buildEntryToc({
    type: "人物", personProfile: { profileText: "1. 公司基本信息\n公司名称：错误模板" }
  }, [])), []);
});

test("entry detail covers empty visibility, intro modules and defensive TOC defaults", () => {
  const model = loadModel();
  assert.deepEqual(plain(model.getVisibleEntrySections()), []);
  assert.equal(model.isVisibleEntrySection({}, "", "body"), false);
  assert.equal(model.isVisibleEntrySection({}, "title", ""), false);
  assert.equal(model.isPlaceholderOnlySection(" | -- ; &nbsp; "), true);
  assert.equal(model.isPlaceholderOnlySection("需补充材料或人工核验和待核验"), true);
  assert.equal(model.hasCompanyIntroModule("10. CEO\nAlice", "CEO"), true);
  assert.equal(model.hasCompanyIntroModule("intro", "CEO"), false);
  assert.equal(model.isCompanyIntroSectionCovered("1. 公司简介\nAcme", "公司简介"), true);
  assert.equal(model.isCompanyIntroSectionCovered("1. 一句话简介\nAcme", "公司简介"), true);
  assert.equal(model.isCompanyIntroSectionCovered("3. CEO\nAlice", "CEO"), true);
  assert.deepEqual(plain(model.buildEntryToc({ type: "人物", sections: { 人物简介: "profile" } })), [
    { label: "人物档案", id: "entry-person-intro" }
  ]);
  assert.deepEqual(plain(model.buildEntryToc({ type: "行业", companyIntro: "body" }, null)), [
    { label: "正文", id: "entry-company-intro" }
  ]);
  assert.deepEqual(plain(model.buildEntryToc({ type: "公司" }, null)), [{ label: "时间线", id: "entry-timeline" }]);
});

test("entry detail source references cover uploaded files and archive fallbacks", () => {
  const model = loadModel();
  const deps = {
    isHttpUrl: (value) => /^https?:/.test(String(value || "")),
    sourceArchiveUrl: (id, name, options) => `/archive/${id}/${name}?download=${options.download}`,
    browserFileDownloadUrl: (source) => `/browser/${source.id}`,
    referenceText: "",
    entryTitle: ""
  };
  let refs = model.citationRefsForSource({
    id: "s1", title: "Uploaded", type: "文件上传资料", uploadedFile: { text: "inline" }, path: "browser-local:file"
  }, deps);
  assert.equal(refs[0].href, "/browser/s1");
  assert.equal(refs[0].typeLabel, "文件上传资料");

  refs = model.citationRefsForSource({ id: "s2", type: "员工资料+网页", archivePath: "/archive/path" }, deps);
  assert.equal(refs[0].href, "/archive/s2/uploaded.txt?download=true");
  assert.equal(refs[0].typeLabel, "员工上传资料");

  assert.deepEqual(plain(model.citationRefsForSource({ type: "互联网检索", channel: "融资雷达", path: "pasted:x" }, deps)), []);
  assert.deepEqual(plain(model.citationRefsForSource({ type: "员工上传", path: "company-only://acme" }, deps)), []);
  assert.equal(model.citationRefsForSource({ type: "普通资料", path: "pasted:x", publicPages: [{ url: "https://a.test", rawText: "body" }] }, deps)[0].kind, "url");
});

test("entry detail source references accept evidence variants and reject mismatches", () => {
  const model = loadModel();
  const deps = {
    isHttpUrl: (value) => /^https?:/.test(String(value || "")),
    sourceArchiveUrl: () => "/archive",
    browserFileDownloadUrl: () => "/file",
    referenceText: "Acme 2026年完成B轮融资2亿元，由Alpha Capital领投，CEO张三推动机器人产品收入增长。",
    entryTitle: "Acme"
  };
  const pages = [
    { url: "https://a.test/1", title: "Acme B轮融资", rawMarkdown: "Acme 2026年完成B轮融资2亿元，由Alpha Capital领投。".repeat(4) },
    { url: "https://a.test/2", title: "Acme", text: "Acme B轮 2亿元 CEO 张三" },
    { url: "https://a.test/3", title: "Acme", markdown: "unrelated long body ".repeat(20) },
    { url: "https://a.test/4", title: "Site Search", searchSummary: "search results for Acme" },
    { url: "https://a.test/5", title: "Acme", searchSnippet: "Acme B轮 2亿元 Alpha Capital领投" }
  ];
  const refs = model.citationRefsForSource({ type: "互联网检索", publicPages: pages, path: "https://fallback.test" }, deps);
  assert.equal(refs.some(({ href }) => href === "https://a.test/1"), true);
  assert.equal(refs.some(({ href }) => href === "https://a.test/2"), true);
  assert.equal(refs.some(({ href }) => href === "https://a.test/3"), false);
  assert.equal(refs.some(({ href }) => href === "https://a.test/4"), false);
  assert.equal(refs.some(({ href }) => href === "https://fallback.test"), false);

  const fallback = model.citationRefsForSource({ type: "互联网检索", path: "https://fallback.test", summary: "fallback summary" }, deps);
  assert.equal(fallback[0].summary, "fallback summary");
  assert.equal(model.buildEntrySourceRows(null, deps).length, 0);
});
