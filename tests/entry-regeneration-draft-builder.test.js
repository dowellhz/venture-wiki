const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryCompanySummaryGuard } = require("../entry/entry-company-summary-guard.js");
const { createEntryRegenerationDraftBuilder } = require("../entry/entry-regeneration-draft-builder.js");

function normalizeWikiText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

test("regeneration draft builder canonicalizes leaked summaries and backfills CEO", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  const builder = createEntryRegenerationDraftBuilder({
    selectSectionsForAnalysis: () => ({
      公司简介: "有证据的栏目不得写无证据。 ### Wiki栏目预摘录/公司简介 【公司简介】可确认信息，需补充材料或人工核验。",
      公司定位: "面向企业和开发者的多模态大模型公司。",
      产品与服务: "阶跃星辰是一家面向企业和开发者提供多模态大模型服务的人工智能公司。",
      经营进展: "主营业务进展：已发布多款基础模型。",
      CEO: "阶跃星辰创始人兼 CEO 为姜大昕。姜大昕曾任微软全球副总裁。"
    }),
    buildSafeRegenerationSummary: guard.buildSafeRegenerationSummary,
    normalizeCompanyIntroText: normalizeWikiText,
    normalizeWikiText,
    ensureDetailedCompanyIntro: () => "",
    looksLikeCompanyIntroTemplateDump: guard.looksLikeCompanyIntroTemplateDump,
    buildSafeCompanySummarySection: guard.buildSafeCompanySummarySection,
    companyEvidenceService: {
      buildFieldEvidence: ({ companyIntroData, sections }) => ([{
        fieldLabel: "CEO",
        sources: [{ quote: `${companyIntroData.basicInfo.CEO} ${sections.CEO}` }]
      }])
    }
  });

  const result = builder.buildRegenerationDraftData({
    entry: {
      title: "阶跃星辰",
      summary: "阶跃星辰是一家面向企业和开发者提供多模态大模型服务的人工智能公司。"
    },
    type: "公司",
    analysis: {
      summary: "有证据的栏目不得写无证据。 ### Wiki栏目预摘录/公司简介 【公司简介】可确认信息，需补充材料或人工核验。",
      companyIntroData: {
        basicInfo: { 公司名称: "阶跃星辰" },
        positioning: { content: "面向企业和开发者的多模态大模型公司。" },
        products: { content: "阶跃星辰是一家面向企业和开发者提供多模态大模型服务的人工智能公司。" },
        progress: { mainBusiness: "已发布多款基础模型。" }
      },
      fieldEvidence: [{
        fieldLabel: "CEO",
        status: "verified",
        sources: [{ quote: "�".repeat(8) }]
      }]
    },
    materialText: "",
    sources: []
  });

  assert.equal(result.summary, "阶跃星辰是一家面向企业和开发者提供多模态大模型服务的人工智能公司。");
  assert.equal(result.selectedSections.公司简介, "阶跃星辰是一家面向企业和开发者提供多模态大模型服务的人工智能公司。");
  assert.equal(result.companyIntroData.basicInfo.CEO, "姜大昕");
  assert.equal(result.selectedSections.公司定位, "面向企业和开发者的多模态大模型公司。");
  assert.equal(result.selectedSections.产品与服务, "阶跃星辰是一家面向企业和开发者提供多模态大模型服务的人工智能公司。");
  assert.match(result.selectedSections.经营进展, /主营业务进展：已发布多款基础模型/);
  assert.equal(result.companyProfile.schemaVersion, 2);
  assert.equal(result.companyProfileQuality.blocking, false);
  assert.equal(Object.keys(result.selectedSections).length >= 14, true);
  assert.doesNotMatch(result.selectedSections.公司简介, /Wiki栏目预摘录|有证据的栏目不得写无证据|可确认信息/);
  assert.equal(result.fieldEvidence[0].sources.length, 0);
  assert.equal(result.fieldEvidence[0].status, "weak");
});

test("regeneration draft builder syncs table sections from formatted data", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  const builder = createEntryRegenerationDraftBuilder({
    selectSectionsForAnalysis: () => ({
      公司简介: "阶跃星辰是一家AI大模型公司。",
      财务与经营数据: "收入情况 | 指标 | 2025年 | 2026年 | | 收入（实际） | 近5亿元 | - | 经营指标 | 指标 | 截至2025年底 |"
    }),
    buildSafeRegenerationSummary: guard.buildSafeRegenerationSummary,
    normalizeCompanyIntroText: normalizeWikiText,
    normalizeWikiText,
    ensureDetailedCompanyIntro: () => "",
    looksLikeCompanyIntroTemplateDump: guard.looksLikeCompanyIntroTemplateDump,
    buildSafeCompanySummarySection: guard.buildSafeCompanySummarySection
  });

  const result = builder.buildRegenerationDraftData({
    entry: { title: "阶跃星辰", summary: "阶跃星辰是一家AI大模型公司。" },
    type: "公司",
    analysis: {
      summary: "阶跃星辰是一家AI大模型公司。",
      companyIntroData: {
        basicInfo: { 公司名称: "阶跃星辰" }
      },
      formattedSections: {
        财务与经营数据: {
          kind: "financialData",
          tables: [{
            title: "收入情况",
            tableType: "income_statement",
            headers: ["指标", "2025年", "2026年"],
            rows: [
              ["收入（实际）", "近5亿元", "-"],
              ["收入（目标/预测）", "-", "约12亿元"]
            ],
            notes: ["2025年收入为媒体报道，阶跃星辰未官方确认；2026年收入为目标/预测。单位：人民币。"]
          }, {
            title: "经营指标",
            tableType: "operating_metrics",
            headers: ["指标", "截至2025年底"],
            rows: [
              ["终端智能体API调用量季度增长", "近170%"],
              ["手机端模型装机量", "超过4200万台"]
            ]
          }]
        }
      }
    },
    materialText: "",
    sources: []
  });

  assert.match(result.selectedSections.财务与经营数据, /收入情况\n\| 指标 \| 2025年 \| 2026年 \|/);
  assert.match(result.selectedSections.财务与经营数据, /注：2025年收入为媒体报道/);
  assert.match(result.selectedSections.财务与经营数据, /\n\n经营指标\n\| 指标 \| 截至2025年底 \|/);
  assert.doesNotMatch(result.selectedSections.财务与经营数据, /单位：人民币。 经营指标 \| 指标/);
  assert.equal(result.formattedSections.财务与经营数据.tables.length, 2);
});

test("regeneration draft builder lets newly generated current financing replace a stale projection", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  const builder = createEntryRegenerationDraftBuilder({
    selectSectionsForAnalysis: () => ({
      公司简介: "Fullive.AI是一家空间Agentic AI公司。",
      本轮融资: "| 时间 | 轮次 | 投资方 |\n| --- | --- | --- |\n| 2026年7月 | 种子++轮 | 招商局创投 |",
      融资历史: "| 时间 | 轮次 | 投资方 |\n| --- | --- | --- |\n| 2026年3月 | 种子轮 | 高瓴创投 |\n| 2026年7月 | 种子++轮 | 招商局创投 |"
    }),
    buildSafeRegenerationSummary: guard.buildSafeRegenerationSummary,
    normalizeCompanyIntroText: normalizeWikiText,
    normalizeWikiText,
    ensureDetailedCompanyIntro: () => "",
    looksLikeCompanyIntroTemplateDump: guard.looksLikeCompanyIntroTemplateDump,
    buildSafeCompanySummarySection: guard.buildSafeCompanySummarySection
  });

  const result = builder.buildRegenerationDraftData({
    entry: {
      id: "company-fullive",
      title: "Fullive.AI",
      type: "公司",
      summary: "Fullive.AI是一家空间Agentic AI公司。",
      formattedSections: {
        本轮融资: {
          kind: "financingData",
          section: "本轮融资",
          rounds: [{ date: "2026年3月", round: "种子轮", investors: "高瓴创投" }]
        }
      },
      fundingEvents: [{ date: "2026年3月", round: "种子轮", investors: "高瓴创投", reviewStatus: "resolved" }],
      fundingFactsVersion: 1,
      fundingClaims: [{
        id: "old-round",
        fieldKey: "round",
        value: "种子轮",
        status: "accepted",
        metadata: { fundingEventKey: "old-event", sourceOrigin: "structured_funding_event" }
      }],
      canonicalFundingEvents: [{ id: "old-event", date: "2026-03", round: "种子轮" }],
      fundingProjection: { sourceRevision: "funding:old" }
    },
    type: "公司",
    analysis: {
      summary: "Fullive.AI是一家空间Agentic AI公司。",
      companyIntroData: { basicInfo: { 公司名称: "Fullive.AI" } }
    },
    materialText: "",
    sources: []
  });

  assert.equal(result.formattedSections.本轮融资.rounds[0].round, "种子++轮");
  assert.match(result.selectedSections.本轮融资, /种子\+\+轮/);
  assert.deepEqual(
    result.formattedSections.融资历史.rounds.map((round) => round.round),
    ["种子轮", "种子++轮"]
  );
});

test("regeneration draft builder handles non-company reports and preserves analysis evidence", () => {
  const builder = createEntryRegenerationDraftBuilder({
    selectSectionsForAnalysis: () => ({ 行业定义: "definition" }),
    buildSafeRegenerationSummary: ({ analysis }) => analysis.summary,
    normalizeCompanyIntroText: (value) => String(value || ""),
    normalizeWikiText: (value) => String(value || "").trim(),
    ensureDetailedCompanyIntro: () => "report body",
    looksLikeCompanyIntroTemplateDump: () => false,
    buildSafeCompanySummarySection: () => "unused",
    companyEvidenceService: { buildFieldEvidence: () => { throw new Error("non-company must not build company evidence"); } }
  });
  const evidence = [{ fieldLabel: "观点", sources: [{ quote: "source" }] }];
  const result = builder.buildRegenerationDraftData({
    entry: { title: "AI Industry" },
    type: "行业",
    analysis: { summary: "industry summary", companyIntro: "", fieldEvidence: evidence, formattedSections: {} },
    materialText: "body",
    sources: []
  });
  assert.equal(result.summary, "industry summary");
  assert.equal(result.companyIntro, "report body");
  assert.deepEqual(result.companyIntroData, {});
  assert.deepEqual(result.selectedSections, { 行业定义: "definition" });
  assert.equal(result.fieldEvidence, evidence);
});

test("regeneration draft builder returns no evidence when all providers are empty", () => {
  const builder = createEntryRegenerationDraftBuilder({
    selectSectionsForAnalysis: () => ({}),
    buildSafeRegenerationSummary: () => "summary",
    normalizeCompanyIntroText: (value) => String(value || ""),
    normalizeWikiText: (value) => String(value || "").trim(),
    ensureDetailedCompanyIntro: () => "body",
    looksLikeCompanyIntroTemplateDump: () => false,
    buildSafeCompanySummarySection: () => "unused"
  });
  const result = builder.buildRegenerationDraftData({
    entry: { title: "Report" },
    type: "行业",
    analysis: {},
    materialText: "body",
    sources: []
  });
  assert.deepEqual(result.fieldEvidence, []);
  assert.deepEqual(result.formattedSections, {});
});
