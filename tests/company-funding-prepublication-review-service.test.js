"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const {
  collectFundingEvidencePages,
  compactFundingEvidenceText,
  reviewCompanyFundingBeforePublication
} = require("../company/company-funding-prepublication-review-service.js");

test("prepublication AI review rejects an unsupported investor row and rebuilds financing tables", async () => {
  const entry = financingRadarEntry();
  const result = await reviewCompanyFundingBeforePublication({
    entry,
    sources: evidenceSources(),
    qualityProfile: "financing_radar",
    now: () => "2026-08-10T09:00:00.000Z",
    reviewCompanyFunding: async (_company, events, pages) => {
      assert.equal(events.length, 2);
      assert.equal(pages.length, 1);
      return Result.ok({
        reviews: events.map((event) => event.equityInvestors?.some((item) => item.name === "负三角球形托卡马克")
          ? { eventId: event.id, decision: "reject", event: null, reason: "原文是技术路线，不是投资方" }
          : {
              eventId: event.id,
              decision: "accept",
              event: {
                ...event,
                equityInvestors: [{
                  name: "中科创星",
                  financingRole: "equity_investor",
                  sourceRefs: [{
                    url: "https://example.com/xinghuan",
                    quote: "本轮融资由中科创星领投",
                    sourceTrust: "reviewed_source"
                  }]
                }],
                investors: "中科创星",
                reviewStatus: "reviewed",
                participantReviewStatus: "reviewed"
              }
            })
      });
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "reviewed");
  assert.equal(result.entry.fundingParticipantReview.rejectedEvents, 1);
  assert.equal(result.entry.companyIntroData.financing.rounds.length, 1);
  assert.equal(result.entry.companyIntroData.financing.rounds[0].investors, "中科创星");
  assert.doesNotMatch(result.entry.sections.融资历史, /负三角球形托卡马克/);
});

test("prepublication AI review retains draft content as unresolved when evidence review fails", async () => {
  const entry = financingRadarEntry();
  const result = await reviewCompanyFundingBeforePublication({
    entry,
    sources: evidenceSources(),
    qualityProfile: "financing_radar",
    reviewCompanyFunding: async () => Result.fail("model timeout")
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "unresolved");
  assert.equal(result.entry.fundingParticipantReview.status, "unresolved");
  assert.equal(result.entry.sections.融资历史, entry.sections.融资历史);
});

test("funding evidence page collection prefers event-linked source pages", () => {
  const pages = collectFundingEvidencePages([
    { url: "https://example.com/other", parsedText: "另一条足够长的公司来源正文材料。" },
    { publicPages: [{ url: "https://example.com/xinghuan", rawText: "本轮融资由中科创星领投，负三角球形托卡马克是其技术路线。" }] }
  ], [{ sourceUrl: "https://example.com/xinghuan" }]);

  assert.equal(pages[0].url, "https://example.com/xinghuan");
});

test("funding evidence compaction keeps financing context within a bounded model input", () => {
  const text = `${"无关背景".repeat(3000)}本轮融资由中科创星领投，负三角球形托卡马克是其技术路线。${"其它背景".repeat(3000)}`;

  const compact = compactFundingEvidenceText(text);

  assert(compact.length <= 6000);
  assert.match(compact, /本轮融资由中科创星领投/);
  assert.match(compact, /负三角球形托卡马克是其技术路线/);
});

function financingRadarEntry() {
  return {
    id: "entry_xinghuan",
    title: "星环聚能",
    type: "公司",
    sections: {
      本轮融资: "| 时间 | 轮次 | 金额 | 股权投资方 | 估值 |\n| --- | --- | --- | --- | --- |\n| - | A+轮 | - | 负三角球形托卡马克 | - |",
      融资历史: [
        "| 时间 | 轮次 | 金额 | 股权投资方 | 估值 |",
        "| --- | --- | --- | --- | --- |",
        "| 2024年3月 | Pre-A轮 | 数亿元 | 中科创星 | - |",
        "| - | A+轮 | - | 负三角球形托卡马克 | - |"
      ].join("\n")
    },
    companyIntroData: {
      financing: {
        rounds: [
          { date: "2024年3月", round: "Pre-A轮", amount: "数亿元", investors: "中科创星" },
          { date: "", round: "A+轮", amount: "", investors: "负三角球形托卡马克" }
        ]
      }
    }
  };
}

function evidenceSources() {
  return [{
    url: "https://example.com/xinghuan",
    parsedText: "星环聚能是一家聚变能源企业。本轮融资由中科创星领投，负三角球形托卡马克是其技术路线。"
  }];
}
