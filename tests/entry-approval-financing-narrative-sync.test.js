"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createEntryApprovalContentPreparationService
} = require("../entry/entry-approval-content-preparation-service.js");

function createService(summary) {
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
    sanitizePublishedCompanySummary: () => summary,
    looksLikeCompanyIntroTemplateDump: () => false,
    firstUsefulSentence: (value) => value,
    appendAuditEvent: async () => {},
    reviewCompanyFunding: async (_entry, events) => ({
      ok: true,
      reviews: events.map((event) => ({ decision: "accept", event }))
    }),
    companyProfileV2Options: { mode: "write" }
  });
}

test("company approval rerenders financing narrative after canonical funding projection adds a round", async () => {
  const summary = "星络互联是一家高性能互连芯片企业。";
  const sourceRef = { sourceId: "source_star", quote: "连续完成天使轮及天使+轮融资" };
  const result = await createService(summary).prepareApprovalContent({
    draft: {
      id: "draft_company_financing_narrative_sync",
      title: "星络互联",
      type: "公司",
      summary,
      companyIntro: [
        "1. 一句话简介",
        summary,
        "",
        "11. 融资与股东",
        "公司披露或检索到 1 轮融资记录； 最近一轮为天使轮，融资金额亿元人民币。"
      ].join("\n"),
      companyIntroData: {
        oneLine: { content: summary },
        financing: { rounds: [{ round: "天使轮", amount: "亿元人民币" }] }
      },
      fundingEvents: [
        { round: "天使+轮", reviewStatus: "resolved", sourceRefs: [sourceRef] },
        { round: "天使轮", amount: "亿元人民币", investors: "天津市各级政府类引导基金",
          reviewStatus: "resolved", sourceRefs: [sourceRef] }
      ],
      sections: {
        公司简介: summary,
        融资历史: "| 时间 | 轮次 | 金额 | 投资方 |\n| --- | --- | --- | --- |\n| - | 天使+轮 | - | - |\n| - | 天使轮 | 亿元人民币 | 天津市各级政府类引导基金 |"
      },
      formattedSections: {
        融资历史: {
          kind: "financingData",
          section: "融资历史",
          rounds: [
            { round: "天使+轮", sourceRefs: [sourceRef] },
            { round: "天使轮", amount: "亿元人民币", investors: "天津市各级政府类引导基金",
              sourceRefs: [sourceRef] }
          ]
        }
      },
      fieldEvidence: [{
        fieldKey: "sections.融资历史",
        fieldLabel: "融资历史",
        status: "verified",
        sources: [{ sourceId: "source_star", sourceTitle: "融资报道", sourcePath: "https://example.com/star",
          quote: "星络互联连续完成天使轮及天使+轮融资，累计融资金额超亿元人民币。" }]
      }],
      sourceIds: ["source_star"]
    },
    payload: { qualityProfile: "financing_radar" },
    repo: { findSourcesByIds: () => [{ id: "source_star", parsedText: "星络互联连续完成天使轮及天使+轮融资，累计融资金额超亿元人民币。" }] },
    reviewer: "自动发布"
  });

  assert.equal(result.normalizedDraft.fundingEvents.length, 2);
  assert.deepEqual(result.companyIntroData.financing.rounds.map((round) => round.round), ["天使轮", "天使+轮"]);
  assert.match(result.companyIntro, /检索到 2 轮融资记录/u);
  assert.match(result.companyIntro, /最近一轮为天使\+轮/u);
  assert.doesNotMatch(result.companyIntro, /检索到 1 轮融资记录/u);
  assert.match(result.sections.本轮融资, /天使\+轮/u);
});
