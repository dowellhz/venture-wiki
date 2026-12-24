const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiLintService, computeLintFindings } = require("../quality/wiki-lint-service.js");
const { createCitationEvidenceService } = require("../quality/citation-evidence-service.js");
const { syncCompanyIntroSection } = require("../shared/analysis-postprocessor.js");
const { buildCanonicalCompanyIntro } = require("../company/public.js");
const { LintRule } = require("../quality/lint-rules/lint-rule.js");
const {
  cleanPublicPageText,
  createWikiLintNormalizer
} = require("./helpers/wiki-lint-normalizer-fixtures.js");

test("computeLintFindings reports dirty source text and thin company intro", () => {
  const findings = computeLintFindings({
    entries: [{
      id: "entry1",
      title: "测试公司",
      type: "公司",
      status: "已发布",
      companyIntro: "测试公司做软件。",
      sections: { CEO: "王某，CEO。" },
      sourceIds: ["src1"]
    }],
    sources: [{
      id: "src1",
      title: "测试公司网页",
      parsedText: "首页 新闻 体育 财经 新浪首页 %E6%B5%8B%E8%AF%95%E5%85%AC%E5%8F%B8 测试公司正文。"
    }]
  }, {
    cleanPublicPageText: (text) => String(text || ""),
    id: (prefix) => `${prefix}_1`,
    now: () => "2026-01-01T00:00:00.000Z",
    minParsedTextLength: 20
  });

  assert.ok(findings.some((finding) => finding.category === "dirty_source_text"));
  assert.ok(findings.some((finding) => finding.category === "thin_company_intro"));
});

test("computeLintFindings reports orphan section commas without requiring sources", () => {
  const findings = computeLintFindings({
    entries: [{
      id: "entry1",
      title: "测试公司",
      type: "公司",
      sections: { 近期动态: "，测试公司完成新一轮融资。" },
      sourceIds: []
    }],
    sources: []
  }, {
    id: (prefix) => `${prefix}_punctuation`,
    now: () => "2026-01-01T00:00:00.000Z",
    minParsedTextLength: 20
  });

  const finding = findings.find((item) => item.category === "company_section_orphan_leading_comma");
  assert.ok(finding);
  assert.deepEqual(finding.detail.sectionNames, ["近期动态"]);
  assert.equal(finding.candidates[0].kind, "normalize_section_punctuation");
  assert.equal(finding.candidates[0].autoApply, true);
});

test("computeLintFindings can scan entries and sources in batches", async () => {
  let counter = 0;
  let state = {
    lintConfig: { mode: "review-first" },
    entries: [
      { id: "entry1", title: "测试公司 A", type: "公司", companyIntro: "测试公司 A 做软件。", sections: {}, sourceIds: ["src1"] },
      { id: "entry2", title: "测试公司 B", type: "公司", companyIntro: "测试公司 B 做硬件。", sections: {}, sourceIds: ["src2"] }
    ],
    sources: [
      { id: "src1", title: "网页 A", parsedText: "首页 新闻 产品 %E6%B5%8B%E8%AF%95 A 正文内容。" },
      { id: "src2", title: "网页 B", parsedText: "首页 新闻 产品 %E6%B5%8B%E8%AF%95 B 正文内容。" }
    ],
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  };
  const options = {
    cleanPublicPageText: (text) => String(text || ""),
    id: (prefix) => `${prefix}_${++counter}`,
    now: () => "2026-01-01T00:00:00.000Z",
    minParsedTextLength: 5
  };
  const unbatched = computeLintFindings(state, options).map((finding) => finding.category).sort();
  counter = 0;
  const batched = computeLintFindings(state, { ...options, scanBatchSize: 1 }).map((finding) => finding.category).sort();
  assert.deepEqual(batched, unbatched);

  const service = createWikiLintService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    cleanPublicPageText: (text) => String(text || ""),
    id: (prefix) => `${prefix}_${++counter}`,
    now: () => "2026-01-01T00:00:00.000Z",
    minParsedTextLength: 5
  });
  const result = await service.runLint({ scanBatchSize: 1 });
  assert.equal(result.run.summary.scan.batchSize, 1);
  assert.equal(result.run.summary.scan.entryBatches, 2);
  assert.equal(result.run.summary.scan.sourceBatches, 2);
});

test("computeLintFindings can filter pluggable rules by rule id and category", () => {
  const state = {
    entries: [{ id: "entry1", title: "无来源公司", type: "公司", companyIntro: "很短", sections: {}, sourceIds: [] }],
    sources: []
  };
  const options = {
    id: (prefix) => `${prefix}_filter`,
    now: () => "2026-01-01T00:00:00.000Z",
    minParsedTextLength: 20
  };

  assert.deepEqual(
    computeLintFindings(state, { ...options, ruleIds: ["thin-company-intro"] }).map((finding) => finding.category),
    []
  );
  assert.deepEqual(
    computeLintFindings(state, { ...options, categories: ["evidence"] }).map((finding) => finding.category),
    ["missing_source"]
  );
});

test("LintRule defines the required rule interface", () => {
  const rule = new LintRule();
  assert.throws(() => rule.id, /not implemented/);
  assert.throws(() => rule.name, /not implemented/);
  assert.equal(rule.category, "general");
  assert.throws(() => rule.check(), /not implemented/);
});

test("lint run can persist lint-only state without full state write", async () => {
  let lintOnlyState = null;
  const state = {
    lintConfig: { mode: "review-first" },
    entries: [{
      id: "entry1",
      title: "测试公司",
      type: "公司",
      status: "已发布",
      summary: "测试公司成立于2020年。",
      companyIntro: "测试公司成立于2020年。",
      sections: {},
      sourceIds: ["src1"]
    }],
    sources: [{
      id: "src1",
      title: "测试资料",
      parsedText: "测试公司成立于2020年。"
    }],
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  };
  const service = createWikiLintService({
    readState: async () => state,
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    writeLintState: async (nextLintState) => {
      lintOnlyState = nextLintState;
      Object.assign(state, nextLintState);
    },
    appendAuditEvent: async () => {},
    id: (prefix) => `${prefix}_1`,
    now: () => "2026-01-01T00:00:00.000Z",
    minParsedTextLength: 5
  });

  const result = await service.runLint();

  assert.equal(result.ok, true);
  assert.ok(lintOnlyState);
  assert.ok(Array.isArray(lintOnlyState.lintFindings));
  assert.ok(Array.isArray(lintOnlyState.lintRuns));
  assert.equal(Object.prototype.hasOwnProperty.call(lintOnlyState, "entries"), false);
});

test("lint run summary reports partial postgres scan pages", async () => {
  const state = {
    lintConfig: { mode: "review-first" },
    entries: [{
      id: "entry1",
      title: "测试公司",
      type: "公司",
      status: "已发布",
      summary: "测试公司成立于2020年。",
      companyIntro: "测试公司成立于2020年。",
      sections: {},
      sourceIds: ["src1"]
    }],
    sources: [{
      id: "src1",
      title: "测试来源",
      parsedText: "测试公司成立于2020年，提供企业软件服务。",
      usedBy: ["entry1"]
    }],
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {},
    lintScanPage: {
      entries: { returned: 1, total: 20, limit: 1, offset: 2, hasMore: true },
      sources: { returned: 1, total: 40, limit: 1, offset: 3, hasMore: true }
    }
  };
  const service = createWikiLintService({
    readLintScanState: async () => state,
    writeLintState: async () => ({ ok: true }),
    appendAuditEvent: async () => {},
    id: (prefix) => `${prefix}_partial`,
    now: () => "2026-01-01T00:00:00.000Z",
    minParsedTextLength: 5
  });

  const result = await service.runLint({ force: true, scanBatchSize: 1 });

  assert.equal(result.run.summary.scan.entries, 20);
  assert.equal(result.run.summary.scan.sources, 40);
  assert.equal(result.run.summary.scan.returnedEntries, 1);
  assert.equal(result.run.summary.scan.returnedSources, 1);
  assert.equal(result.run.summary.scan.entryOffset, 2);
  assert.equal(result.run.summary.scan.sourceOffset, 3);
  assert.equal(result.run.summary.scan.partial, true);
});

test("lint run can read targeted scan state without full state read", async () => {
  let targetedReadCalled = false;
  let lintOnlyState = null;
  const state = {
    lintConfig: { mode: "review-first" },
    entries: [{
      id: "entry1",
      title: "局部扫描公司",
      type: "公司",
      status: "已发布",
      summary: "局部扫描公司成立于2024年。",
      companyIntro: "局部扫描公司成立于2024年。",
      sections: {},
      sourceIds: ["src1"]
    }],
    sources: [{
      id: "src1",
      title: "局部扫描资料",
      parsedText: "局部扫描公司成立于2024年。"
    }],
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  };
  const service = createWikiLintService({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    readLintScanState: async () => {
      targetedReadCalled = true;
      return state;
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    writeLintState: async (nextLintState) => {
      lintOnlyState = nextLintState;
      Object.assign(state, nextLintState);
    },
    appendAuditEvent: async () => {},
    id: (prefix) => `${prefix}_targeted`,
    now: () => "2026-01-01T00:00:00.000Z",
    minParsedTextLength: 5
  });

  const result = await service.runLint();

  assert.equal(result.ok, true);
  assert.equal(targetedReadCalled, true);
  assert.ok(lintOnlyState);
});

test("lint run can use injected state adapter without direct full-state access", async () => {
  let persistedLintState = null;
  const state = {
    lintConfig: { mode: "review-first" },
    entries: [{
      id: "entry1",
      title: "适配器扫描公司",
      type: "公司",
      status: "已发布",
      summary: "适配器扫描公司成立于2024年。",
      companyIntro: "适配器扫描公司成立于2024年。",
      sections: {},
      sourceIds: ["src1"]
    }],
    sources: [{
      id: "src1",
      title: "适配器扫描资料",
      parsedText: "适配器扫描公司成立于2024年。"
    }],
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  };
  const service = createWikiLintService({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    wikiLintStateAdapter: {
      readScanState: async () => state,
      persistLintRunState: async (nextLintState) => {
        persistedLintState = {
          lintFindings: nextLintState.lintFindings,
          lintRuns: nextLintState.lintRuns,
          lintHealth: nextLintState.lintHealth
        };
        Object.assign(state, persistedLintState);
      }
    },
    appendAuditEvent: async () => {},
    id: (prefix) => `${prefix}_adapter`,
    now: () => "2026-01-01T00:00:00.000Z",
    minParsedTextLength: 5
  });

  const result = await service.runLint();

  assert.equal(result.ok, true);
  assert.ok(persistedLintState);
  assert.equal(Array.isArray(persistedLintState.lintRuns), true);
});

test("lint rebuilds published company intro that contains source dump text", async () => {
  const normalizer = createWikiLintNormalizer();
  let state = {
    entries: [{
      id: "entry1",
      title: "驭驯网络",
      type: "公司",
      status: "已发布",
      summary: "驭驯网络聚焦智算集群网络基础设施。",
      companyIntro: "[S1] 智谱入股驭驯网络科技公司 ](javascript:; ) 来源：人民财讯 url=https%3A%2F%2Fwww.guandian.cn [S3] 新浪首页 新闻 体育 财经。",
      sections: { 公司简介: "脏简介", CEO: "熊典，CEO。" },
      sourceIds: ["src1"]
    }],
    drafts: [],
    sources: [{
      id: "src1",
      title: "驭驯网络资料",
      summary: "驭驯网络聚焦大规模智算集群网络基础设施。",
      parsedText: "驭驯网络是一家聚焦大规模智算集群网络基础设施的科技公司，提供智算组网、智算调优和智算运维方案。公司核心产品包括ZCube、YCOS和YOPS。2026年3月，智谱AI旗下北京智谱未来科技有限公司入股上海驭驯网络科技有限公司。",
      publicPages: []
    }],
    lintFindings: [],
    lintExecutions: []
  };
  const service = createWikiLintService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    cleanPublicPageText,
    normalizer,
    buildCanonicalCompanyIntro,
    syncCompanyIntroSection: (type, sections, companyIntro) => syncCompanyIntroSection(type, sections, companyIntro, normalizer),
    citationEvidenceService: createCitationEvidenceService(),
    id: (prefix) => `${prefix}_${state.lintExecutions.length + state.lintFindings.length + 1}`,
    now: () => "2026-01-01T00:00:00.000Z",
    minParsedTextLength: 5
  });

  await service.runLint();
  const finding = state.lintFindings.find((item) => item.category === "company_intro_source_dump");
  assert.ok(finding);
  const result = await service.applyFinding({ findingId: finding.id });

  assert.equal(result.ok, true);
  assert.doesNotMatch(state.entries[0].companyIntro, /javascript:|url=https|新浪首页/);
  assert.match(state.entries[0].companyIntro, /智算集群网络基础设施/);
  assert.match(state.entries[0].sections.公司简介, /智算集群网络基础设施/);
});
