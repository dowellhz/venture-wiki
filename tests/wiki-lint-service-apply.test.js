const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiLintService } = require("../quality/wiki-lint-service.js");
const { buildCanonicalCompanyIntro } = require("../company/public.js");


test("lint apply preview can read targeted lint state without full state read", async () => {
  let targetedReadCalled = false;
  const service = createWikiLintService({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    readLintApplyState: async () => {
      targetedReadCalled = true;
      return {
        lintFindings: [{
          id: "lint-preview",
          category: "dirty_source_text",
          targetType: "source",
          targetId: "src1",
          status: "open",
          candidates: [{
            id: "candidate-clean",
            kind: "clean_source_text",
            label: "清理来源正文",
            recommended: true
          }]
        }]
      };
    },
    appendAuditEvent: async () => {}
  });

  const result = await service.applyFinding({ findingId: "lint-preview", previewOnly: true });

  assert.equal(result.ok, true);
  assert.equal(targetedReadCalled, true);
  assert.equal(result.preview.candidateId, "candidate-clean");
  assert.equal(result.preview.effects[0].targetId, "src1");
});

test("lint source apply can update targeted source without full state read", async () => {
  let source = {
    id: "src1",
    title: "来源",
    summary: "新浪首页 新闻 体育 财经 娱乐 科技 博客 图片 专栏 更多 汽车 教育 时尚 女性 星座 健康 房产 历史 视频 收藏 育儿 读书 佛学 游戏 旅游 邮箱 导航",
    parsedText: "正文事实。source=pc_sina",
    publicPages: []
  };
  let lintState = {
    lintFindings: [{
      id: "lint-source",
      category: "dirty_source_text",
      targetType: "source",
      targetId: "src1",
      status: "open",
      candidates: [{
        id: "candidate-clean",
        kind: "clean_source_text",
        label: "清理来源正文",
        recommended: true
      }]
    }],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  };
  let targetWritten = false;
  let lintWritten = false;
  const service = createWikiLintService({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    readLintApplyState: async () => lintState,
    readLintApplyTarget: async ({ finding }) => {
      assert.equal(finding.targetId, "src1");
      return { entries: [], sources: [source] };
    },
    writeLintApplyTarget: async ({ state }) => {
      targetWritten = true;
      source = state.sources[0];
      return { ok: true };
    },
    writeLintState: async (nextLintState) => {
      lintWritten = true;
      lintState = { ...lintState, ...nextLintState };
    },
    cleanPublicPageText: (text) => String(text || "").replace(/新浪首页|source=pc_sina|新闻|体育|财经|娱乐|科技|博客|图片|专栏|更多|汽车|教育|时尚|女性|星座|健康|房产|历史|视频|收藏|育儿|读书|佛学|游戏|旅游|邮箱|导航/g, "").trim(),
    appendAuditEvent: async () => {},
    id: (prefix) => `${prefix}_targeted`,
    now: () => "2026-01-01T00:00:00.000Z",
    minParsedTextLength: 5
  });

  const result = await service.applyFinding({ findingId: "lint-source" });

  assert.equal(result.ok, true);
  assert.equal(targetWritten, true);
  assert.equal(lintWritten, true);
  assert.equal(source.verified, "已自动清洗，待更新确认");
  assert.equal(lintState.lintFindings[0].status, "resolved");
  assert.equal(lintState.lintExecutions[0].targetId, "src1");
});

test("lint entry citation apply can update targeted entry without full state read", async () => {
  let entry = {
    id: "entry1",
    title: "引用公司",
    type: "公司",
    status: "已发布",
    summary: "引用公司成立于2024年。",
    sections: {},
    sourceIds: ["src1"],
    citations: {}
  };
  const source = {
    id: "src1",
    title: "引用资料",
    parsedText: "引用公司成立于2024年。"
  };
  let lintState = {
    lintFindings: [{
      id: "lint-citation",
      category: "citation_missing",
      targetType: "entry",
      targetId: "entry1",
      status: "open",
      candidates: [{
        id: "candidate-citation",
        kind: "rebuild_citations",
        label: "重建引用",
        recommended: true
      }]
    }],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  };
  let entryWritten = false;
  const service = createWikiLintService({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    readLintApplyState: async () => lintState,
    readLintApplyTarget: async ({ finding }) => {
      assert.equal(finding.targetId, "entry1");
      return { entries: [entry], sources: [source] };
    },
    writeLintApplyTarget: async ({ state }) => {
      entryWritten = true;
      entry = state.entries[0];
      return { ok: true };
    },
    writeLintState: async (nextLintState) => {
      lintState = { ...lintState, ...nextLintState };
    },
    citationEvidenceService: {
      buildEntryCitations: (targetEntry, sources) => ({
        summary: [{
          sourceId: sources[0]?.id || "",
          quote: `${targetEntry.title}成立于2024年`
        }]
      }),
      verifyEntryCitations: () => [{ id: "summary", ok: true }]
    },
    appendAuditEvent: async () => {},
    id: (prefix) => `${prefix}_entry_targeted`,
    now: () => "2026-01-01T00:00:00.000Z",
    minParsedTextLength: 5
  });

  const result = await service.applyFinding({ findingId: "lint-citation" });

  assert.equal(result.ok, true);
  assert.equal(entryWritten, true);
  assert.equal(entry.citations.summary[0].sourceId, "src1");
  assert.equal(lintState.lintFindings[0].status, "resolved");
  assert.equal(lintState.lintExecutions[0].targetId, "entry1");
});

test("lint company intro apply can update targeted entry without full state read", async () => {
  let entry = {
    id: "entry1",
    title: "介绍公司",
    type: "公司",
    status: "已发布",
    summary: "介绍公司是一家数据基础设施企业。",
    companyIntro: "介绍公司。",
    sections: {},
    sourceIds: ["src1"],
    citations: {}
  };
  const source = {
    id: "src1",
    title: "介绍资料",
    parsedText: "介绍公司专注于数据基础设施平台，服务金融和制造客户，提供数据治理、数据分析和安全管理能力。"
  };
  let lintState = {
    lintFindings: [{
      id: "lint-intro",
      category: "thin_company_intro",
      targetType: "entry",
      targetId: "entry1",
      status: "open",
      candidates: [{
        id: "candidate-intro",
        kind: "rebuild_company_intro",
        label: "重建公司介绍",
        recommended: true
      }]
    }],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  };
  let entryWritten = false;
  const service = createWikiLintService({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    readLintApplyState: async () => lintState,
    readLintApplyTarget: async ({ finding }) => {
      assert.equal(finding.targetId, "entry1");
      return { entries: [entry], sources: [source] };
    },
    writeLintApplyTarget: async ({ state }) => {
      entryWritten = true;
      entry = state.entries[0];
      return { ok: true };
    },
    writeLintState: async (nextLintState) => {
      lintState = { ...lintState, ...nextLintState };
    },
    normalizer: {
      ensureDetailedCompanyIntro: () => "介绍公司专注于数据基础设施平台，服务金融和制造客户，提供数据治理、数据分析和安全管理能力。",
      normalizeSections: (_type, sections) => sections,
      normalizeCompanyIntroText: (text) => String(text || ""),
      normalizeWikiText: (text) => String(text || "")
    },
    buildCanonicalCompanyIntro,
    syncCompanyIntroSection: (_type, sections, intro) => ({ ...(sections || {}), 公司介绍: intro }),
    citationEvidenceService: {
      buildEntryCitations: () => ({ companyIntro: [{ sourceId: "src1", quote: "数据基础设施平台" }] })
    },
    appendAuditEvent: async () => {},
    id: (prefix) => `${prefix}_intro_targeted`,
    now: () => "2026-01-01T00:00:00.000Z",
    minParsedTextLength: 5
  });

  const result = await service.applyFinding({ findingId: "lint-intro" });

  assert.equal(result.ok, true);
  assert.equal(entryWritten, true);
  assert.match(entry.companyIntro, /数据基础设施平台/);
  assert.equal(entry.sections.公司介绍, entry.companyIntro);
  assert.equal(lintState.lintFindings[0].status, "resolved");
  assert.equal(lintState.lintExecutions[0].targetId, "entry1");
});

test("target save conflict or missing acknowledgment cannot resolve findings or rewrite lint metadata", async () => {
  for (const acknowledgment of [undefined, { ok: false, code: "LINT_SOURCE_INPUT_CONFLICT", error: "source changed" }]) {
    const source = { id: "s", parsedText: "有效证据。".repeat(30) + "noise", summary: "noise" };
    const finding = { id: "f", targetType: "source", targetId: "s", category: "dirty_source_text", status: "open",
      candidates: [{ id: "c", kind: "clean_source_text", recommended: true }] };
    let attempted = 0;
    const service = createWikiLintService({ readState: async () => assert.fail("no whole state"),
      readLintApplyState: async () => ({ lintFindings: [finding] }),
      readLintApplyTarget: async () => ({ sources: [source] }),
      writeLintApplyTarget: async () => { attempted++; return acknowledgment; },
      writeLintState: async () => assert.fail("uncertain target save must not overwrite current findings"),
      cleanPublicPageText: text => String(text || "").replaceAll("noise", "") });
    const result = await service.applyFinding({ findingId: "f" });
    assert.equal(attempted, 1);
    assert.equal(result.ok, false);
    assert.equal(result.code, acknowledgment?.code || "LINT_TARGET_WRITE_UNCERTAIN");
    assert.equal(result.execution.status, "failed");
    assert.equal(finding.status, "open");
    assert.equal(finding.resolvedAt, undefined);
    assert.ok(source.parsedText.endsWith("noise"));
    assert.equal(result.state.lintExecutions.length, 1);
  }
});
