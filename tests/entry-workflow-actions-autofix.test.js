const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryWorkflowService } = require("../entry/entry-workflow-service.js");
const { createWikiTextNormalizer } = require("../text/wiki-text-normalizer.js");
const { templates, INTAKE_RULES } = require("../shared/shared-config.js");
const { cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../text/text-cleaning.js");
const { syncCompanyIntroSection } = require("../shared/analysis-postprocessor.js");
const { createEntryAutoFixDraftService } = require("../entry/entry-auto-fix-draft-service.js");

function createNormalizer() {
  return createWikiTextNormalizer({
    templates,
    intakeRules: INTAKE_RULES,
    companySummarySectionMaxLength: 300,
    cleanPublicPageText,
    isWebsiteBoilerplateLine,
    stripExternalCitationNumbers
  });
}

test("autoFixDraft can update repository draft without full state read", async () => {
  const draft = {
    id: "draft1",
    title: " 测试公司 ",
    type: "公司",
    summary: " 测试公司提供企业软件服务。 ",
    companyIntro: "测试公司提供企业软件服务。",
    sections: {},
    sourceIds: ["src1"]
  };
  const source = {
    id: "src1",
    title: "资料",
    parsedText: "测试公司提供企业软件服务，并拥有多个企业客户。",
    usedBy: []
  };
  const writes = [];
  const service = createEntryWorkflowService({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    appendAuditEvent: async () => {},
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-06-14T00:00:00.000Z",
    cleanText: (text) => String(text || ""),
    isUsableSourcePage: () => true,
    normalizeWikiText: (text) => String(text || "").trim(),
    normalizeCompanyIntroText: (text) => String(text || "").trim(),
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: (text) => text,
    selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (_type, sections) => sections,
    normalizeSections: (_type, sections) => sections,
    wikiRepositoryV2: {
      drafts: {
        getById: async (draftId) => draftId === draft.id ? draft : null,
        upsert: async (nextDraft) => {
          writes.push(["draft", nextDraft.id, nextDraft.title]);
          return { ok: true };
        }
      },
      sources: {
        getByIds: async () => [source],
        upsert: async (nextSource) => {
          writes.push(["source", nextSource.id]);
          return { ok: true };
        }
      }
    }
  });

  const result = await service.autoFixDraft({ draftId: "draft1", responseMode: "compact" });

  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(result.state, undefined);
  assert.equal(result.statePatch.upsert.drafts[0].id, "draft1");
  assert.equal(draft.title, "测试公司");
  assert.equal(writes.some((item) => item[0] === "draft"), true);
});

test("autoFixDraft restores structured company intro and cleans linked sources", async () => {
  const normalizer = createNormalizer();
  let state = {
    entries: [],
    sources: [{
      id: "src1",
      title: "星辰天合公开资料",
      summary: "腾讯新闻·电脑版",
      parsedText: "星辰天合是企业级 AI 存储公司。评论 0文明上网理性发言，请遵守 《新闻评论服务协议》 腾讯新闻·电脑版 Thumbplayer Poster Plugin Image",
      publicPages: [],
      usedBy: []
    }],
    drafts: [{
      id: "draft1",
      title: "星辰天合",
      type: "公司",
      summary: "星辰天合是企业级 AI 存储公司。",
      companyIntro: "1. 一句话简介 星辰天合是企业级 AI 存储公司。[S1] 2. 公司基本信息 公司名称：北京星辰天合科技股份有限公司；成立时间：2015年5月。[S1] 3. 创始团队 创始人兼CEO胥昕，曾任新浪网技术经理。[S1]",
      sections: {
        公司简介: "1. 一句话简介 星辰天合是企业级 AI 存储公司。",
        CEO: "胥昕。",
        创始团队: "创始人兼CEO胥昕，曾任新浪网技术经理。[S1]"
      },
      sourceIds: ["src1"],
      tags: ["公司"],
      confidence: "置信度 0.7",
      createdAt: "2026-06-16"
    }],
    pipeline: []
  };
  const service = createEntryWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-06-16T00:00:00.000Z",
    cleanText: normalizer.cleanText,
    cleanPublicPageText,
    isUsableSourcePage: () => true,
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: normalizer.ensureDetailedCompanyIntro,
    selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (type, sections, companyIntro) => syncCompanyIntroSection(type, sections, companyIntro, normalizer),
    normalizeSections: normalizer.normalizeSections
  });

  const result = await service.autoFixDraft({ draftId: "draft1" });

  assert.equal(result.ok, true);
  assert.match(state.drafts[0].companyIntro, /^1\. 一句话简介\n星辰天合是企业级 AI 存储公司/);
  assert.match(state.drafts[0].companyIntro, /\n\n2\. 公司基本信息\n公司名称：北京星辰天合科技股份有限公司/);
  assert.doesNotMatch(state.drafts[0].companyIntro, /^1\. 一句话简介 星辰天合/);
  assert.doesNotMatch(state.sources[0].parsedText, /腾讯新闻|Thumbplayer|新闻评论服务协议/);
  assert.equal(Boolean(state.drafts[0].quality), true);
  assert.match(state.drafts[0].sections.CEO, /胥昕/);
});

test("autoFixDraft repairs radar header summary while surfacing missing field evidence", async () => {
  const normalizer = createNormalizer();
  let state = {
    entries: [],
    sources: [{
      id: "src1",
      title: "赛那德 融资雷达 2026-06-25",
      channel: "融资雷达 + 互联网自动补全",
      sourceType: "互联网检索资料",
      parsedText: "公司名称：赛那德\n融资轮次：C轮\n融资金额：3亿人民币\n来源新闻正文：赛那德是全球具身智能装卸机器人领域的技术研发商，核心产品包括具身智能机器人iLoabot系列和视觉产品。",
      publicPages: [],
      usedBy: []
    }],
    drafts: [{
      id: "draft1",
      title: "赛那德",
      type: "公司",
      summary: "公司名称：赛那德 融资日期： 融资轮次：C轮 融资金额：3亿人民币 投资方：满帮集团、海通开元、元禾璞华持续大份...",
      companyIntro: [
        "1. 一句话简介",
        "公司名称：赛那德 融资日期： 融资轮次：C轮 融资金额：3亿人民币 投资方：满帮集团、海通开元、元禾璞华持续大份...",
        "",
        "4. 公司定位",
        "赛那德是全球具身智能装卸机器人领域的技术研发商，率先突破工业场景中感知、决策、执行闭环系统产业化难题。",
        "",
        "5. 产品与服务",
        "核心产品包括具身智能机器人iLoabot系列和视觉产品，面向物流分拣、智能制造装配等场景提供自动装卸和智能分拣解决方案。"
      ].join("\n"),
      sections: {
        公司定位: "赛那德是全球具身智能装卸机器人领域的技术研发商，率先突破工业场景中感知、决策、执行闭环系统产业化难题。",
        产品与服务: "核心产品包括具身智能机器人iLoabot系列和视觉产品，面向物流分拣、智能制造装配等场景提供自动装卸和智能分拣解决方案。"
      },
      sourceIds: ["src1"],
      quality: { score: 40, status: "review", findings: [] },
      tags: ["公司", "融资雷达"],
      createdAt: "2026-06-25"
    }],
    pipeline: []
  };
  const service = createEntryWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-06-25T00:00:00.000Z",
    cleanText: normalizer.cleanText,
    cleanPublicPageText,
    isUsableSourcePage: () => true,
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: normalizer.ensureDetailedCompanyIntro,
    selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (type, sections, companyIntro) => syncCompanyIntroSection(type, sections, companyIntro, normalizer),
    normalizeSections: normalizer.normalizeSections
  });

  const result = await service.autoFixDraft({ draftId: "draft1" });

  assert.equal(result.ok, true);
  assert.equal(state.drafts[0].qualityProfile, "financing_radar");
  assert.equal(state.drafts[0].quality.status, "blocked");
  assert(state.drafts[0].quality.findings.some((finding) => finding.category === "company_field_evidence_missing"));
  assert.match(state.drafts[0].summary, /^赛那德是全球具身智能装卸机器人领域的技术研发商/);
  assert.doesNotMatch(state.drafts[0].summary, /融资日期|融资轮次|投资方|持续大份\.\.\./);
});

test("autoFixDraft rebuilds source-dump company intro from structured sections", async () => {
  const normalizer = createNormalizer();
  let state = {
    entries: [],
    sources: [{ id: "src1", title: "基流科技公开资料", parsedText: "基流科技是一家独立AI算力集群提供商。", publicPages: [], usedBy: [] }],
    drafts: [{
      id: "draft1",
      title: "基流科技",
      type: "公司",
      summary: "基流科技是一家独立AI算力集群提供商。",
      companyIntro: "基流科技 空白入库 基流科技递表港交所，独立AI算力小巨人的明暗之间 21世纪经济报道 记者 孙燕 大段新闻正文。",
      sections: {
        公司简介: "基流科技是一家独立AI算力集群提供商，专注AI基础设施。",
        创始团队: "创始人兼CEO胡效赫，清华大学博士、博士后。",
        核心业务: "核心产品包括AI算力网络系统Mercury和AI算力操作系统Venus。",
        财务与经营数据: "2023年至2025年收入分别为0.318亿元、3.247亿元、5.203亿元。",
        近期动态: "2026年4月29日，基流科技向港交所递交上市申请。"
      },
      sourceIds: ["src1"],
      tags: ["公司"],
      confidence: "置信度 0.7",
      createdAt: "2026-06-16"
    }],
    pipeline: []
  };
  const service = createEntryWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-06-16T00:00:00.000Z",
    cleanText: normalizer.cleanText,
    cleanPublicPageText,
    isUsableSourcePage: () => true,
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: normalizer.ensureDetailedCompanyIntro,
    selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (type, sections, companyIntro) => syncCompanyIntroSection(type, sections, companyIntro, normalizer),
    normalizeSections: normalizer.normalizeSections
  });

  const result = await service.autoFixDraft({ draftId: "draft1" });

  assert.equal(result.ok, true);
  assert.match(state.drafts[0].companyIntro, /^1\. 一句话简介\n基流科技是一家独立AI算力集群提供商/);
  assert.match(state.drafts[0].companyIntro, /\n\n3\. 创始团队\n创始人兼CEO胡效赫/);
  assert.match(state.drafts[0].companyIntro, /\n\n5\. 产品与服务\n核心产品包括AI算力网络系统Mercury/);
  assert.doesNotMatch(state.drafts[0].companyIntro, /21世纪经济报道|记者/);
});

function createDirectAutoFixService(overrides = {}) {
  const audits = [];
  const service = createEntryAutoFixDraftService({
    cleanDraftSources: () => ({ changed: false }),
    cleanPublicPageText: (text) => text,
    minParsedTextLength: 20,
    cleanText: (text) => String(text || ""),
    isUsableSourcePage: () => true,
    normalizeWikiText: (text) => String(text || "").replace(/\s+/g, " ").trim(),
    normalizeType: (type) => String(type || "").trim(),
    normalizeCompanyIntroText: (text) => String(text || "").trim(),
    ensureDetailedCompanyIntro: (text) => text,
    normalizeSections: (_type, sections) => sections,
    syncCompanyIntroSection: (_type, sections) => sections,
    draftNormalizer: { normalizeDraft: (draft) => draft },
    now: () => "2026-07-14T00:00:00.000Z",
    appendAuditEvent: async (...args) => audits.push(args),
    isStructuredCompanyIntro: () => true,
    buildCompanyIntroFromDraftSections: () => "",
    readWorkflowResponseState: async (state) => state,
    ...overrides
  });
  return { service, audits };
}

test("autoFixDraft reports unavailable and missing repository records", async () => {
  let fixture = createDirectAutoFixService();
  const unavailable = await fixture.service.autoFixDraft({ draftId: "missing" });
  assert.equal(unavailable.ok, false);
  assert.match(unavailable.error, /repository unavailable/);

  fixture = createDirectAutoFixService({
    canUseAutoFixDraftRepository: () => true,
    workflowRepository: { drafts: { getById: async () => null }, sources: {} }
  });
  const missing = await fixture.service.autoFixDraftWithRepository({ draftId: "missing" });
  assert.equal(missing.ok, false);
  assert.match(missing.error, /Draft not found/);
});

test("autoFixDraft delegates legacy state and audits only changed results", async () => {
  let fixture = createDirectAutoFixService({ legacyStateAdapter: { autoFixDraft: async () => ({ ok: false, error: "legacy failed" }) } });
  assert.equal((await fixture.service.autoFixDraft({ draftId: "d1" })).error, "legacy failed");
  assert.equal(fixture.audits.length, 0);

  fixture = createDirectAutoFixService({ legacyStateAdapter: { autoFixDraft: async (_payload, { applyAutoFixDraftRecords }) => {
    const draft = { id: "d1", title: " Note ", type: "人物", summary: " summary ", companyIntro: " body   text ", sections: {} };
    const result = applyAutoFixDraftRecords(draft, [], {});
    return { ok: true, ...result, draft };
  } } });
  const changed = await fixture.service.autoFixDraft({ draftId: "d1", actor: "tester" });
  assert.equal(changed.ok, true);
  assert.equal(changed.changed, true);
  assert.equal(changed.draft.companyIntro, "body text");
  assert.equal(fixture.audits[0][0], "draft.auto_fix");
});

test("autoFixDraft repository path avoids writes when normalized records are unchanged", async () => {
  const writes = [];
  const draft = {
    id: "d1",
    title: "Acme",
    type: "人物",
    summary: "A sufficiently complete profile summary",
    companyIntro: "Already normalized",
    sections: {},
    sourceIds: [],
    quality: { score: 100, status: "pass" },
    updatedAt: "2026-07-14T00:00:00.000Z"
  };
  const fixture = createDirectAutoFixService({
    canUseAutoFixDraftRepository: () => true,
    workflowRepository: {
      drafts: { getById: async () => draft, upsert: async () => writes.push("draft") },
      sources: { getByIds: async () => [], upsert: async () => writes.push("source") }
    }
  });
  let normalizationResult;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    normalizationResult = fixture.service.applyAutoFixDraftRecords(draft, [], {});
    if (!normalizationResult.changed) break;
  }
  assert.equal(normalizationResult.changed, false);
  const result = await fixture.service.autoFixDraftWithRepository({ draftId: "d1" });
  assert.equal(result.ok, true);
  assert.equal(result.draftId, "d1");
  assert.deepEqual(writes, []);
  assert.equal(fixture.audits.length, 0);
});

test("autoFixDraft restores radar records when repair introduces a new quality error", () => {
  const fixture = createDirectAutoFixService({
    cleanDraftSources: (sources) => { sources[0].parsedText = ""; return { changed: true }; },
    normalizeCompanyIntroText: () => "replacement",
    ensureDetailedCompanyIntro: () => "replacement"
  });
  const draft = {
    id: "d1",
    title: "Acme",
    type: "公司",
    summary: "Acme是一家提供企业软件解决方案的公司。",
    companyIntro: "original",
    sections: {},
    qualityProfile: "us_company_radar",
    quality: { score: 100, status: "pass" }
  };
  const sources = [{
    id: "s1",
    title: "US radar source",
    parsedText: "Acme是一家提供企业软件解决方案的公司，面向企业客户提供自动化工作流产品。"
  }];
  const result = fixture.service.applyAutoFixDraftRecords(draft, sources, {});
  assert.deepEqual(result, { changed: false, fixed: [], skippedReason: "quality-score-regression" });
  assert.equal(draft.companyIntro, "original");
  assert.match(sources[0].parsedText, /Acme是一家/);
});

test("autoFixDraft infers financing radar profile and deduplicates repair labels", () => {
  const fixture = createDirectAutoFixService({
    cleanDraftSources: () => ({ changed: true }),
    isStructuredCompanyIntro: () => false,
    buildCompanyIntroFromDraftSections: () => "Acme是一家专注于机器人技术研发的公司。",
    ensureDetailedCompanyIntro: () => "",
    normalizeCompanyIntroText: (text) => String(text || "").trim(),
    normalizeSections: (_type, sections) => ({ ...sections, 公司定位: "Acme是一家专注于机器人技术研发的公司。" })
  });
  const draft = { id: "d1", title: " Acme ", type: " 公司 ", summary: "融资日期：2026 公司名称：Acme 融资金额：1亿 投资方：Fund", companyIntro: "", sections: {}, quality: { score: 0, status: "blocked" } };
  const sources = [{ id: "job_financing_radar_1", parsedText: "Acme是一家专注于机器人技术研发的公司。" }];
  const result = fixture.service.applyAutoFixDraftRecords(draft, sources, {});
  assert.equal(result.changed, true);
  assert.equal(draft.qualityProfile, "financing_radar");
  assert.equal(new Set(result.fixed).size, result.fixed.length);
  assert.match(draft.summary, /Acme/);
});
