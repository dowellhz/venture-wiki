"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  applyCompanyProfileProjection
} = require("../company/company-profile-adapter.js");
const {
  applyCompanyFundingFacts,
  collectCompanyFundingEvents,
  resetCompanyFundingProjectionState
} = require("../company/company-funding-adapter.js");
const {
  buildFundingEventKey
} = require("../shared-company/funding/funding-claim-model.js");

function financingEvidence() {
  return [{
    fieldKey: "sections.融资历史",
    fieldLabel: "融资历史",
    status: "verified",
    sources: [{
      sourceId: "source-1",
      sourceTitle: "融资公告",
      sourcePath: "https://example.com/funding",
      quote: "公司已完成最新一轮融资。"
    }]
  }];
}

function fundingSource(quote) {
  return [{
    sourceId: "source-1",
    sourceTitle: "融资公告",
    sourcePath: "https://example.com/funding",
    quote
  }];
}

test("Chinese company profile projects current and historical financing from one canonical bundle", () => {
  const result = applyCompanyProfileProjection({
    id: "company-1",
    title: "示例科技",
    type: "公司",
    fieldEvidence: financingEvidence(),
    sections: {
      公司简介: "示例科技提供企业软件。",
      财务与经营数据: "2025 年收入为 1 亿元。"
    },
    formattedSections: {
      融资历史: {
        kind: "financingData",
        section: "融资历史",
        rounds: [
          {
            date: "2024年5月",
            round: "种子轮",
            amount: "$3M",
            investors: "Seed Fund",
            sourceRefs: fundingSource("2024 年 5 月种子轮融资 $3M，Seed Fund 参与。")
          },
          {
            date: "2026-01-02",
            round: "A轮",
            amount: "$12M",
            investors: "Growth Fund",
            sourceRefs: fundingSource("2026 年 1 月 2 日 A 轮融资 $12M，Growth Fund 参与。")
          }
        ]
      }
    }
  });

  assert.equal(result.fundingFactsVersion, 1);
  assert.equal(result.canonicalFundingEvents.length, 2);
  assert.equal(result.formattedSections.本轮融资.rounds[0].round, "A轮");
  assert.deepEqual(result.formattedSections.融资历史.rounds.map((event) => event.round), ["种子轮", "A轮"]);
  assert.deepEqual(result.companyIntroData.financing.rounds.map((event) => event.round), ["种子轮", "A轮"]);
  assert.match(result.sections.本轮融资, /Growth Fund/);
  assert.match(result.sections.本轮融资, /^\| 时间 \| 轮次 \|/);
  assert.match(result.sections.融资历史, /^\| 时间 \| 轮次 \|/);
  assert.equal(result.sections.财务与经营数据, "2025 年收入为 1 亿元。");
  assert.equal(result.companyProfile.funding.projectionRevision, result.fundingProjection.sourceRevision);
  assert.equal(result.companyIntroData.financing.sourceRevision, result.fundingProjection.sourceRevision);
  assert.deepEqual(applyCompanyProfileProjection(result), result);
});

test("Chinese company profile preserves published financing when extracted facts lack evidence", () => {
  const result = applyCompanyProfileProjection({
    id: "company-1",
    title: "示例科技",
    type: "公司",
    sections: {
      本轮融资: "已发布的 A 轮融资内容",
      融资历史: "已发布的融资历史"
    },
    formattedSections: {
      融资历史: {
        kind: "financingData",
        section: "融资历史",
        rounds: [{ date: "2026年", round: "A轮", amount: "400M" }]
      }
    }
  });

  assert.ok(result.fundingClaims.every((claim) => claim.status === "pending"));
  assert.equal(result.sections.本轮融资, "已发布的 A 轮融资内容");
  assert.equal(result.sections.融资历史, "已发布的融资历史");
});

test("Chinese company profile keeps missing currency raw value as a non-blocking warning", () => {
  const result = applyCompanyProfileProjection({
    id: "company-meshy",
    title: "Meshy",
    type: "公司",
    fieldEvidence: financingEvidence(),
    formattedSections: {
      融资历史: {
        kind: "financingData",
        section: "融资历史",
        rounds: [{ date: "2026-07-01", round: "B轮", amount: "400M" }]
      }
    },
    sections: {}
  });
  const event = result.canonicalFundingEvents[0];

  assert.equal(event.amount, "400M");
  assert.equal(event.amountCurrency, "");
  assert.equal(event.amountCurrencyStatus, "missing");
  assert.equal(result.companyProfileQuality.blocking, false);
  assert.ok(result.companyProfile.qualityWarnings.some((warning) => warning.code === "funding_amount_currency_missing"));
  assert.ok(result.companyProfileQuality.remediationIntents.some((intent) => intent.code === "verify_funding_amount_currency"));
});

test("Chinese company profile does not duplicate an existing sparse funding round from its formatted projection", () => {
  const event = {
    round: "天使轮",
    reviewStatus: "unresolved"
  };
  const eventKey = buildFundingEventKey(event, 0, "legacy-company");
  const source = {
    id: "legacy-company",
    title: "Legacy",
    type: "公司",
    updatedAt: "2026-07-15T00:00:00.000Z",
    fundingFactsVersion: 1,
    fundingClaims: [{
      id: "claim-round",
      entityId: "legacy-company",
      entityType: "公司",
      claimType: "funding_event_field",
      fieldKey: "round",
      label: "round",
      value: "天使轮",
      status: "pending",
      confidence: 0.45,
      sourceRefs: [],
      metadata: {
        fundingEventKey: eventKey,
        sourceOrigin: "structured_funding_event",
        eventType: "financing_round",
        eventIndex: 0
      }
    }],
    fundingEvents: [event],
    fundingProjection: {
      sourceRevision: "funding:3:legacy"
    },
    formattedSections: {
      融资历史: {
        kind: "financingData",
        section: "融资历史",
        rounds: [{ round: "天使轮" }]
      }
    },
    companyIntroData: {
      financing: {
        rounds: [{ round: "天使轮" }],
        sourceRevision: "funding:3:legacy"
      }
    },
    sections: {
      公司简介: "Legacy 提供企业服务。"
    }
  };

  const first = applyCompanyProfileProjection(source);
  const second = applyCompanyProfileProjection(first);

  assert.equal(first.fundingEvents.length, 1);
  assert.deepEqual(second, first);
});

test("Chinese company funding projection keeps a newer current round missing from history", () => {
  const result = applyCompanyProfileProjection({
    id: "company-fullive",
    title: "Fullive.AI",
    type: "公司",
    fieldEvidence: financingEvidence(),
    formattedSections: {
      融资历史: {
        kind: "financingData",
        section: "融资历史",
        rounds: [{
          date: "2026-03",
          round: "种子轮",
          investors: "高瓴创投",
          sourceRefs: fundingSource("2026 年 3 月种子轮由高瓴创投参与。")
        }]
      },
      本轮融资: {
        kind: "financingData",
        section: "本轮融资",
        rounds: [{
          date: "2026-07",
          round: "种子++轮",
          investors: "招商局创投",
          sourceRefs: fundingSource("2026 年 7 月种子++轮由招商局创投参与。")
        }]
      }
    },
    sections: {}
  });

  assert.deepEqual(result.formattedSections.融资历史.rounds.map((event) => event.round), ["种子轮", "种子++轮"]);
  assert.equal(result.formattedSections.本轮融资.rounds[0].round, "种子++轮");
  assert.match(result.sections.本轮融资, /招商局创投/);
});

test("Chinese company funding reset lets regenerated facts replace an accepted stale projection", () => {
  const stale = {
    id: "company-fullive",
    title: "Fullive.AI",
    type: "公司",
    fundingEvents: [{ date: "2026-03", round: "种子轮", investors: "高瓴创投", reviewStatus: "resolved" }],
    fundingFactsVersion: 1,
    fundingClaims: [{ id: "old", fieldKey: "round", value: "种子轮", status: "accepted" }],
    canonicalFundingEvents: [{ id: "old", round: "种子轮" }],
    fundingProjection: { sourceRevision: "funding:old" },
    sections: {},
    formattedSections: {}
  };
  const reset = resetCompanyFundingProjectionState(stale);
  const result = applyCompanyProfileProjection({
    ...reset,
    fieldEvidence: financingEvidence(),
    formattedSections: {
      本轮融资: {
        kind: "financingData",
        section: "本轮融资",
        rounds: [{ date: "2026-07", round: "种子++轮", investors: "招商局创投" }]
      },
      融资历史: {
        kind: "financingData",
        section: "融资历史",
        rounds: [
          { date: "2026-03", round: "种子轮", investors: "高瓴创投" },
          { date: "2026-07", round: "种子++轮", investors: "招商局创投" }
        ]
      }
    }
  });

  assert.equal(result.formattedSections.本轮融资.rounds[0].round, "种子++轮");
  assert.equal(result.fundingClaims.some((claim) => claim.value === "种子++轮"), true);
});

test("authoritative company funding replacement never reimports legacy projected rounds", () => {
  const result = applyCompanyFundingFacts({
    id: "company-repair",
    title: "Repair",
    type: "公司",
    fundingFactsVersion: 1,
    fundingEvents: [
      {
        round: "pre-Series A",
        amount: "JPY 150 million",
        reviewStatus: "reviewed",
        sourceUrl: "https://example.com/history"
      },
      {
        round: "Series A",
        amount: "JPY 800 million",
        transactionQualifier: "first closing",
        reviewStatus: "reviewed",
        sourceUrl: "https://example.com/history"
      },
      {
        round: "Pre-Series B",
        amount: "JPY 1.58 billion",
        reviewStatus: "reviewed",
        sourceUrl: "https://example.com/history"
      }
    ],
    fundingClaims: [],
    sections: {
      融资历史: "| 时间 | 轮次 | 金额 | 投资方 |\n| - | - | - | - |\n| - | A轮 | 8亿 | 第一次关闭 |"
    },
    formattedSections: {
      融资历史: {
        kind: "financingData",
        section: "融资历史",
        rounds: [{ round: "A轮", amount: "8亿", investors: "第一次关闭" }]
      }
    },
    companyIntroData: {
      financing: {
        rounds: [{ round: "A轮", amount: "8亿", investors: "第一次关闭" }]
      }
    }
  }, { authoritativeEventsOnly: true });

  assert.equal(result.canonicalFundingEvents.length, 3);
  assert.deepEqual(
    result.formattedSections.融资历史.rounds.map((event) => event.round),
    ["Pre-A轮", "A轮", "Pre-B轮"]
  );
  assert.match(result.sections.融资历史, /\| - \| Pre-A轮 \| JPY 150 million \|/);
  assert.match(result.sections.融资历史, /\| - \| Pre-B轮 \| JPY 1\.58 billion \|/);
  assert.deepEqual(result.canonicalFundingEvents[1].equityInvestors || [], []);
  assert.doesNotMatch(result.sections.融资历史, /第一次关闭/);
});

test("Chinese company funding events never use current snapshots as independent evidence", () => {
  const events = collectCompanyFundingEvents({
    id: "company_snapshot",
    fundingEvents: [{
      round: "A+轮",
      investors: "Growth Fund",
      reviewStatus: "unresolved",
      sourceRefs: [{
        sourceId: "src_current_1",
        sourceTrust: "current_snapshot",
        quote: "A+轮融资"
      }]
    }],
    fieldEvidence: [{
      fieldLabel: "本轮融资",
      status: "single",
      sources: [{
        sourceId: "src_external_1",
        sourceTrust: "media_database",
        quote: "公司完成A+轮融资"
      }]
    }]
  });

  assert.equal(events[0].reviewStatus, "resolved");
  assert.deepEqual(events[0].sourceRefs.map((source) => source.sourceId), ["src_external_1"]);
});
