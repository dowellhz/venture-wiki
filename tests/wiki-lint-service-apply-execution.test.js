const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiLintService, flushFindings } = require("../quality/wiki-lint-service.js");
const { createDefaultLintConfig } = require("../storage/state/state-store.js");
const { createCitationEvidenceService } = require("../quality/citation-evidence-service.js");
const {
  cleanNavigationText,
  createCompanyEntry,
  createLintFinding,
  createLintState,
  createSource,
  createStatefulWikiLintHarness
} = require("./helpers/wiki-lint.js");

test("applyFinding cleans source text and records execution", async () => {
  const harness = createStatefulWikiLintHarness(createLintState({
    sources: [createSource({
      id: "src1",
      title: "网页",
      summary: "首页 新闻 产品 正文摘要",
      parsedText: "首页 新闻 产品 %E6%B5%8B%E8%AF%95%E5%85%AC%E5%8F%B8 正文内容",
      publicPages: [{ rawText: "首页 新闻 产品 页面正文", rawMarkdown: "首页 新闻 产品 页面正文" }]
    })]
  }), { cleanPublicPageText: cleanNavigationText });

  await harness.service.runLint();
  const finding = harness.state.lintFindings.find((item) => item.category === "dirty_source_text");
  assert.ok(finding);

  const result = await harness.service.applyFinding({ findingId: finding.id });
  assert.equal(result.ok, true);
  assert.equal(harness.state.lintExecutions[0].status, "succeeded");
  assert.doesNotMatch(harness.state.sources[0].parsedText, /首页 新闻 产品/);
});

test("lint reports missing citations and applyFinding rebuilds verifiable citations", async () => {
  const citationEvidenceService = createCitationEvidenceService();
  const harness = createStatefulWikiLintHarness(createLintState({
    entries: [createCompanyEntry()],
    sources: [createSource()]
  }), {
    citationEvidenceService
  });

  await harness.service.runLint();
  const finding = harness.state.lintFindings.find((item) => item.category === "citation_missing");
  assert.ok(finding);

  const result = await harness.service.applyFinding({ findingId: finding.id });
  assert.equal(result.ok, true);
  assert.ok(Object.keys(harness.state.entries[0].citations).length >= 1);
  assert.equal(citationEvidenceService.verifyEntryCitations(harness.state.entries[0], harness.state.sources).every((item) => item.ok), true);
});

test("Trust AI mode auto-applies deterministic citation rebuilds and updates health", async () => {
  const harness = createStatefulWikiLintHarness(createLintState({
    lintConfig: { mode: "trust-ai", autoApplyKinds: ["rebuild_citations"] },
    entries: [createCompanyEntry()],
    sources: [createSource()]
  }), {
    citationEvidenceService: createCitationEvidenceService()
  });

  const result = await harness.service.runLint();

  assert.equal(result.autoApplied.length >= 1, true);
  assert.ok(Object.keys(harness.state.entries[0].citations).length >= 1);
  assert.equal(harness.state.lintFindings.some((finding) => finding.category === "citation_missing" && finding.status === "open"), false);
  assert.equal(typeof harness.state.lintHealth.score, "number");
});

test("flushFindings preserves findings resolved by an actual apply operation", () => {
  const state = {
    lintFindings: [createLintFinding({
      fingerprint: "fixed-fingerprint",
      status: "resolved",
      detail: { remediation: { stage: "applied", status: "succeeded" } },
      updatedAt: "2026-01-01T00:05:00.000Z",
      resolvedAt: "2026-01-01T00:05:00.000Z"
    })]
  };

  const summary = flushFindings(state, [], () => "2026-01-02T00:00:00.000Z");

  assert.equal(state.lintFindings[0].status, "resolved");
  assert.equal(state.lintFindings[0].resolvedAt, "2026-01-01T00:05:00.000Z");
  assert.equal(state.lintFindings[0].detail.notSeenInCurrentScan, undefined);
  assert.equal(summary.open, 0);
  assert.equal(summary.resolved, 1);
  assert.equal(summary.notSeen, 0);
});

test("default lint config is Trust AI and auto-applies deterministic fixes with execution metadata", async () => {
  assert.equal(createDefaultLintConfig().mode, "trust-ai");
  assert.deepEqual(createDefaultLintConfig().autoApplyKinds, [
    "clean_source_text",
    "rebuild_citations",
    "rebuild_company_intro",
    "expire_pending_source",
    "normalize_section_punctuation"
  ]);

  const harness = createStatefulWikiLintHarness(createLintState({
    lintConfig: undefined,
    sources: [createSource({
      id: "src1",
      title: "脏网页",
      summary: "首页 新闻 产品 正文摘要",
      parsedText: "首页 新闻 产品 %E6%B5%8B%E8%AF%95%E5%85%AC%E5%8F%B8 正文内容",
      publicPages: []
    })]
  }), { cleanPublicPageText: cleanNavigationText });

  const result = await harness.service.runLint();

  assert.equal(result.autoApplied.length >= 1, true);
  assert.equal(harness.state.lintExecutions[0].mode, "auto");
  assert.equal(harness.state.lintExecutions[0].candidateKind, "clean_source_text");
  assert.equal(harness.state.lintExecutions[0].category, "dirty_source_text");
  assert.equal(harness.state.lintExecutions[0].targetId, "src1");
  assert.doesNotMatch(harness.state.sources[0].parsedText, /首页 新闻 产品/);
});

test("Trust AI mode upgrades legacy defaults and repairs company section punctuation", async () => {
  const harness = createStatefulWikiLintHarness(createLintState({
    lintConfig: {
      mode: "trust-ai",
      autoApplyKinds: ["clean_source_text", "rebuild_citations", "rebuild_company_intro", "expire_pending_source"]
    },
    entries: [createCompanyEntry({
      sections: {
        近期动态: "，测试公司完成新一轮融资。 ，公司开始产品交付。",
        经营进展: "客户增长，公司继续扩大交付。"
      },
      sourceIds: []
    })]
  }));

  const result = await harness.service.runLint({ aiReview: false });

  assert.equal(result.autoApplied.some((item) => item.candidateKind === "normalize_section_punctuation" && item.status === "succeeded"), true);
  assert.equal(harness.state.entries[0].sections.近期动态, "测试公司完成新一轮融资。 公司开始产品交付。");
  assert.match(harness.state.entries[0].sections.经营进展, /增长，公司/);
});

test("classifies apply failures and stores error type", async () => {
  let state = {
    entries: [{ id: "entry1", title: "测试公司", type: "公司", sourceIds: ["missing_src"], summary: "测试公司成立于2020年。", companyIntro: "测试公司成立于2020年。", sections: {} }],
    drafts: [],
    sources: [],
    lintFindings: [{
      id: "lint1",
      fingerprint: "fp1",
      category: "citation_missing",
      severity: "warn",
      status: "open",
      targetType: "entry",
      targetId: "entry1",
      title: "测试公司",
      message: "缺引用",
      detail: {},
      candidates: [{ id: "rebuild_citations", kind: "rebuild_citations", label: "重建引用", recommended: true }],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z"
    }],
    lintExecutions: []
  };
  const service = createWikiLintService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    cleanPublicPageText: (value) => String(value || ""),
    citationEvidenceService: null,
    id: (prefix) => `${prefix}_1`,
    now: () => "2026-06-16T00:00:00.000Z",
    minParsedTextLength: 5
  });

  const result = await service.applyFinding({ findingId: "lint1", actor: "测试" });

  assert.equal(result.ok, false);
  assert.equal(state.lintExecutions[0].errorType, "citation-shape");
  assert.equal(state.lintFindings[0].detail.lastErrorType, "citation-shape");
});

test("targeted lint mode records dispatch candidates without full-state fallback", async () => {
  const state = {
    entries: [],
    sources: [],
    lintFindings: [{
      id: "lint-research",
      category: "company_field_gap",
      severity: "warn",
      status: "open",
      targetType: "entry",
      targetId: "entry1",
      title: "测试公司",
      message: "缺少资料",
      detail: {},
      candidates: [{ id: "research", kind: "web_research", label: "补充检索", recommended: true }]
    }],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  };
  let lintWrites = 0;
  const service = createWikiLintService({
    readState: async () => assert.fail("full-state read must not run"),
    writeState: async () => assert.fail("full-state write must not run"),
    readLintApplyState: async () => state,
    writeLintState: async (next) => {
      lintWrites += 1;
      assert.equal(next.lintExecutions[0].candidateKind, "web_research");
    },
    requireTargetedRunPersistence: true,
    appendAuditEvent: async () => {},
    id: (prefix) => `${prefix}_targeted`,
    now: () => "2026-09-30T12:00:00.000Z"
  });

  const result = await service.applyFinding({ findingId: "lint-research", actor: "测试" });

  assert.equal(result.ok, false);
  assert.equal(result.code, "LINT_CANDIDATE_HANDLER_REQUIRED");
  assert.equal(result.execution.errorType, "unsupported-candidate");
  assert.equal(state.lintFindings[0].status, "open");
  assert.equal(lintWrites, 1);
});
