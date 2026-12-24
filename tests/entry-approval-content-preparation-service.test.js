"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createEntryApprovalContentPreparationService
} = require("../entry/entry-approval-content-preparation-service.js");
const {
  prepareProspectusApprovalContent
} = require("../industry-prospectus/public.js");

function createContentPreparationService(overrides = {}) {
  return createEntryApprovalContentPreparationService({
    draftNormalizer: { normalizeDraft: (value) => value },
    entryContentNormalizer: {
      normalizeCompanyDraftContent: (value) => ({
        summary: value.summary,
        companyIntro: value.companyIntro,
        companyIntroData: value.companyIntroData,
        sections: value.sections
      })
    },
    normalizeSections: (_type, sections) => sections,
    normalizeCompanyIntroText: (value) => value,
    normalizeWikiText: (value) => value,
    sanitizePublishedCompanySummary: ({ summary }) => summary,
    looksLikeCompanyIntroTemplateDump: () => false,
    firstUsefulSentence: (value) => value,
    appendAuditEvent: async () => {},
    prepareProspectusApprovalContent,
    ...overrides
  });
}

test("financing prepublication review receives the existing model budget and abort signal", async () => {
  const budget = { reserve: async () => ({ ok: false, error: "exhausted" }) };
  const signal = new AbortController().signal;
  let called = false;
  const service = createContentPreparationService({ reviewCompanyFunding: async (_entry, _events, _pages, context) => {
    called = true;
    assert.equal(context.modelCallBudget, budget);
    assert.equal(context.signal, signal);
    assert.equal(context.modelCallOutputTokenLimit, 100);
    assert.equal(context.actor, "自动审批");
    return { ok: false, error: "exhausted" };
  } });
  await service.prepareApprovalContent({
    draft: { id: "d", type: "公司", title: "测试公司", summary: "企业软件公司", companyIntro: "企业软件公司",
      companyIntroData: { financing: { rounds: [{ date: "2026年7月", round: "A轮", amount: "1亿元", investors: "甲资本" }] } },
      sections: {}, sourceIds: ["s"] },
    repo: { findSourcesByIds: () => [{ id: "s", parsedText: "测试公司完成A轮融资1亿元，甲资本投资。" }] },
    payload: { qualityProfile: "financing_radar" }, reviewer: "自动审批",
    options: { executionContext: { modelCallBudget: budget, signal, modelCallOutputTokenLimit: 100 } }
  });
  assert.equal(called, true);
});

test("prospectus approval removes an incomplete optional AI hypothesis appendix before quality evaluation", async () => {
  const audits = [];
  const draft = {
    id: "draft_prospectus",
    title: "硅基流动港股 IPO 招股书解读",
    type: "行业",
    renderMode: "markdown",
    researchTemplate: "prospectus_analysis",
    summary: "招股书解读",
    companyIntro: "# 30秒结论\n正文\n\n# AI 推演与待验证假设\n\n# 参考来源\n- https://example.com/prospectus.pdf",
    sections: {},
    sourceIds: []
  };
  const service = createContentPreparationService({
    appendAuditEvent: async (type, payload) => audits.push({ type, payload })
  });

  const result = await service.prepareApprovalContent({
    draft,
    repo: { findSourcesByIds: () => [] },
    reviewer: "自动发布"
  });

  assert.doesNotMatch(result.companyIntro, /AI 推演与待验证假设/u);
  assert.match(result.companyIntro, /# 参考来源/u);
  assert.equal(audits.some((item) => item.type === "prospectus.ai_hypothesis.cleaned"), true);
});

test("prospectus approval normalizes legacy stance and valuation contracts before quality evaluation", async () => {
  const audits = [];
  const draft = {
    id: "draft_legacy_prospectus",
    title: "星辰天合港股 IPO 招股书解读",
    type: "行业",
    renderMode: "markdown",
    researchTemplate: "prospectus_analysis",
    summary: "招股书解读",
    companyIntro: [
      "# 30秒结论",
      "**基本面判断**：星辰天合评级为“谨慎观察”。",
      "# 估值与上市定价",
      "2025年收入149.5百万元，2026年预计收入同比增长40%-60%。",
      "## Bear/Base/Bull 估值情景",
      "| 情景 | 收入基数 | 收入/增长假设 | P/S倍数 | 隐含价值 | 计算公式 |",
      "| :--- | :--- | :--- | :--- | :--- | :--- |",
      "| Bear | 149.5百万元 | 2026E收入同比增长30%-40% | P/S 2x-3x | 待定 | 待定 |",
      "| Base | 149.5百万元 | 2026E收入同比增长40%-60% | P/S 4x-5x | 待定 | 待定 |",
      "| Bull | 149.5百万元 | 2026E收入同比增长60%-80% | P/S 6x-8x | 待定 | 待定 |"
    ].join("\n"),
    sections: {},
    sourceIds: []
  };
  const service = createContentPreparationService({
    appendAuditEvent: async (type, payload) => audits.push({ type, payload })
  });

  const result = await service.prepareApprovalContent({
    draft,
    repo: { findSourcesByIds: () => [] },
    reviewer: "自动发布"
  });

  assert.match(result.companyIntro, /\*\*基本面判断\*\*：谨慎。/u);
  assert.match(result.companyIntro, /\| Bear \| 149\.5百万元 \| 2026E收入同比增长30%-40% \| P\/S 2x-3x \| \d/u);
  assert.equal(audits.some((item) => item.type === "prospectus.publication_contract.normalized"), true);
});

test("company approval cleans regeneration dumps and projects the canonical profile", async () => {
  const audits = [];
  const draft = {
    id: "draft_company_regeneration",
    title: "测试公司",
    type: "公司",
    summary: "测试公司宣布完成新一轮融资。",
    companyIntro: "1. 一句话简介 2. 公司基本信息 5. 产品与服务",
    companyIntroData: {},
    sections: {
      公司简介: "测试公司是一家企业知识库软件服务商。",
      投资领域: "企业服务",
      CEO: "当前来源未找到相关可确认信息，需补充材料或人工核验。",
      融资历史: "暂无资料。"
    },
    sourceIds: ["source_company"],
    tags: ["公司", "重新生成"],
    updatedAt: "2026-07-26T10:00:00.000Z"
  };
  const service = createContentPreparationService({
    sanitizePublishedCompanySummary: () => "测试公司是一家企业知识库软件服务商。",
    looksLikeCompanyIntroTemplateDump: () => true,
    firstUsefulSentence: (value) => String(value || "").split("。")[0],
    appendAuditEvent: async (type, payload) => audits.push({ type, payload }),
    companyProfileV2Options: { mode: "write" }
  });

  const result = await service.prepareApprovalContent({
    draft,
    payload: { qualityProfile: "standard" },
    repo: {
      findSourcesByIds: (sourceIds) => sourceIds.map((sourceId) => ({
        id: sourceId,
        title: "测试公司官网"
      }))
    },
    reviewer: "自动发布"
  });

  assert.equal(result.summary, "测试公司是一家企业知识库软件服务商。");
  assert.match(result.companyIntro, /企业知识库软件服务商/u);
  assert.equal(result.sections.CEO, "");
  assert.equal(result.sections.融资历史, "");
  assert.equal(result.draftSources[0].id, "source_company");
  assert.ok(result.companyProfile);
  assert.ok(result.companyProfileQuality);
  assert.equal(audits.some((item) => item.type === "company.canonicalize"), true);
});

test("non-company approval honors payload overrides and audit-disabled cleanup", async () => {
  const audits = [];
  const draft = {
    id: "draft_industry_override",
    title: "旧标题",
    type: "行业",
    summary: "旧摘要",
    companyIntro: "旧正文",
    companyIntroData: { legacy: true },
    sections: { 旧栏目: "旧内容" },
    researchPlan: { template: "prospectus_analysis" },
    companyProfile: { schemaVersion: "company-profile-v2" },
    companyProfileQuality: { blocking: false },
    sourceIds: []
  };
  const service = createContentPreparationService({
    draftNormalizer: {
      normalizeDraft: (value) => ({
        ...value,
        researchPlan: draft.researchPlan,
        companyProfile: draft.companyProfile,
        companyProfileQuality: draft.companyProfileQuality
      })
    },
    appendAuditEvent: async (type, payload) => audits.push({ type, payload })
  });
  const payload = {
    title: "新标题",
    type: "行业",
    summary: "新摘要",
    companyIntro: "# 30秒结论\n有效正文\n\n# AI 推演与待验证假设\n",
    companyIntroData: { current: true },
    sections: { 新栏目: "新内容" }
  };

  const result = await service.prepareApprovalContent({
    draft,
    payload,
    repo: { findSourcesByIds: () => [] },
    reviewer: "自动发布",
    options: { audit: false }
  });

  assert.equal(result.title, "新标题");
  assert.equal(result.summary, "新摘要");
  assert.deepEqual(result.companyIntroData, { current: true });
  assert.deepEqual(result.sections, { 新栏目: "新内容" });
  assert.equal(result.companyProfile, draft.companyProfile);
  assert.equal(result.companyProfileQuality, draft.companyProfileQuality);
  assert.doesNotMatch(result.companyIntro, /AI 推演与待验证假设/u);
  assert.deepEqual(audits, []);
});

test("markdown approval falls back to normalized text and empty structures", async () => {
  const service = createContentPreparationService({
    draftNormalizer: {
      normalizeDraft: (value) => ({
        ...value,
        renderMode: "markdown",
        companyIntro: "归一化后的 Markdown 正文",
        formattedSections: null,
        sourceIds: null
      })
    },
    entryContentNormalizer: {
      normalizeCompanyDraftContent: () => {
        throw new Error("markdown approval should not use structured normalizer");
      }
    },
  });

  const result = await service.prepareApprovalContent({
    draft: {
      id: "draft_markdown_fallback",
      title: "空结构行业条目",
      type: "行业",
      summary: "",
      companyIntro: "",
      companyIntroData: null,
      sections: null
    },
    repo: {
      findSourcesByIds: (sourceIds) => {
        assert.deepEqual(sourceIds, []);
        return [];
      }
    },
    reviewer: "自动发布"
  });

  assert.equal(result.renderMode, "markdown");
  assert.equal(result.researchTemplate, "");
  assert.equal(result.companyIntro, "归一化后的 Markdown 正文");
  assert.deepEqual(result.companyIntroData, {});
  assert.deepEqual(result.sections, {});
  assert.deepEqual(result.effectiveFormattedSections, {});
  assert.equal(result.companyProfile, null);
  assert.equal(result.companyProfileQuality, null);
});

test("company regeneration can fall back to intro text with canonical audit disabled", async () => {
  const audits = [];
  const summary = "回退测试公司是一家数据治理软件服务商。";
  const service = createContentPreparationService({
    draftNormalizer: {
      normalizeDraft: (value) => ({ ...value, tags: [] })
    },
    sanitizePublishedCompanySummary: () => summary,
    looksLikeCompanyIntroTemplateDump: () => true,
    firstUsefulSentence: (value) => value === "模板正文" ? summary : "",
    appendAuditEvent: async (type, payload) => audits.push({ type, payload }),
    companyProfileV2Options: { mode: "write" }
  });

  const result = await service.prepareApprovalContent({
    draft: {
      id: "draft_company_intro_fallback",
      title: "回退测试公司",
      type: "公司",
      summary,
      companyIntro: "模板正文",
      companyIntroData: { oneLine: { content: summary } },
      sections: {
        公司简介: "",
        CEO: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
      },
      tags: ["重新生成"],
      createdAt: "2026-07-25T10:00:00.000Z"
    },
    repo: { findSourcesByIds: () => [] },
    reviewer: "自动发布",
    options: { audit: false }
  });

  assert.match(result.companyIntro, /数据治理软件服务商/u);
  assert.equal(result.sections.公司简介, summary);
  assert.equal(result.sections.CEO, "");
  assert.equal(result.companyProfile.generatedAt, "2026-07-25T10:00:00.000Z");
  assert.equal(audits.some((item) => item.type === "company.canonicalize"), false);
});

test("company approval rebuilds structured financing history and invalidates stale formatting", async () => {
  const audits = [];
  const summary = "融资测试公司是一家企业软件服务商。";
  const service = createContentPreparationService({
    sanitizePublishedCompanySummary: () => summary,
    appendAuditEvent: async (type, payload) => audits.push({ type, payload }),
    companyProfileV2Options: { mode: "write" }
  });
  const financingHistory = [
    "| 时间 | 轮次 | 金额 | 投资方 |",
    "| --- | --- | --- | --- |",
    "| 2024年 | A轮 | 1亿元 | 甲资本 |"
  ].join("\n");

  const result = await service.prepareApprovalContent({
    draft: {
      id: "draft_company_financing_backfill",
      title: "融资测试公司",
      type: "公司",
      summary,
      companyIntro: summary,
      companyIntroData: {
        oneLine: { content: summary },
        financing: {
          rounds: [
            { date: "2024年", round: "A轮", amount: "1亿元", investors: "甲资本" },
            { date: "2025年", round: "B轮", amount: "2亿元", investors: "乙资本" }
          ]
        }
      },
      sections: { 公司简介: summary, 融资历史: financingHistory },
      formattedSections: { 融资历史: "过期格式", 产品与服务: "保留格式" },
      sourceIds: ["source_financing"]
    },
    payload: { qualityProfile: "standard" },
    repo: {
      findSourcesByIds: () => [{
        id: "source_financing",
        parsedText: "融资测试公司在2025年完成B轮融资，金额为2亿元。"
      }]
    },
    reviewer: "自动发布"
  });

  assert.match(result.sections.融资历史, /2025年/u);
  assert.equal(result.effectiveFormattedSections.融资历史, undefined);
  assert.equal(result.effectiveFormattedSections.产品与服务, "保留格式");
  assert.equal(audits.some((item) => item.type === "company.canonicalize"), true);
});

test("company approval removes an invented financing date from text and formatted data while retaining the round", async () => {
  const summary = "源品生物是一家细胞治疗企业。";
  const formatted = {
    kind: "financingData",
    section: "本轮融资",
    rounds: [{
      date: "2026年7月26日",
      round: "A+轮",
      investors: "海南加倍投资有限公司、臻泰"
    }]
  };
  const service = createContentPreparationService({
    sanitizePublishedCompanySummary: () => summary,
    companyProfileV2Options: { mode: "write" }
  });

  const result = await service.prepareApprovalContent({
    draft: {
      id: "draft_source_date_guard",
      title: "源品生物",
      type: "公司",
      summary,
      companyIntro: summary,
      companyIntroData: {
        oneLine: { content: summary },
        financing: { rounds: formatted.rounds }
      },
      sections: {
        公司简介: summary,
        本轮融资: "| 时间 | 轮次 | 金额 | 投资方 | 估值 | 资金用途 |\n| --- | --- | --- | --- | --- | --- |\n| 2026年7月26日 | A+轮 | - | 海南加倍投资有限公司、臻泰 | - | - |"
      },
      formattedSections: { 本轮融资: formatted },
      sourceIds: ["source_radar"]
    },
    payload: { qualityProfile: "financing_radar" },
    repo: {
      findSourcesByIds: () => [{
        id: "source_radar",
        title: "源品生物融资材料",
        parsedText: "融资日期：\n融资轮次：A+轮\n投资方：海南加倍投资有限公司、臻泰\n近日，源品生物获得A+轮融资。"
      }]
    },
    reviewer: "自动发布"
  });

  assert.match(result.sections.本轮融资, /\| - \| A\+轮 \|/);
  assert.equal(result.companyIntroData.financing.rounds[0].date || "", "");
  assert.equal(result.effectiveFormattedSections.本轮融资.rounds[0].date || "", "");
  assert.equal(result.companyProfile.funding.canonicalEvents.some((event) => event.date), false);
});

test("markdown approval reaches summary and empty-text fallbacks deterministically", async () => {
  const service = createContentPreparationService({
    draftNormalizer: {
      normalizeDraft: (value) => {
        const normalized = { ...value };
        delete normalized.companyIntro;
        return normalized;
      }
    },
  });
  const prepare = (summary) => service.prepareApprovalContent({
    draft: {
      id: `draft_markdown_${summary ? "summary" : "empty"}`,
      title: "Markdown 回退",
      type: "行业",
      renderMode: "markdown",
      summary,
      companyIntro: ""
    },
    repo: { findSourcesByIds: () => [] },
    reviewer: "自动发布"
  });

  const summaryFallback = await prepare("摘要回退正文");
  const emptyFallback = await prepare("");

  assert.equal(summaryFallback.companyIntro, "摘要回退正文");
  assert.equal(emptyFallback.companyIntro, "");
  assert.deepEqual(emptyFallback.sections, {});
});
