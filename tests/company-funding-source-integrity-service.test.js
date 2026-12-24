"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  hasFundingDateEvidence,
  sanitizeUnsupportedFundingDates
} = require("../company/quality/company-funding-source-integrity-service.js");
const {
  canonicalizeCompanyEntry
} = require("../company/quality/company-quality-audit-service.js");

test("unsupported generated financing date is removed without dropping the financing row", () => {
  const source = {
    id: "src_radar_1",
    title: "源品生物 融资雷达",
    channel: "融资雷达",
    parsedText: [
      "公司名称：源品生物",
      "融资日期：",
      "融资轮次：A+轮",
      "投资方：海南加倍投资有限公司、臻泰",
      "近日，源品生物获得A+轮融资。"
    ].join("\n")
  };
  const entry = companyEntry({
    companyIntro: [
      "2026年7月26日，公司发布了新的细胞储存产品。",
      "这是一段普通经营信息。".repeat(16),
      "融资与股东：最近一轮为2026年7月 A+轮，投资方包括海南加倍投资有限公司、臻泰。"
    ].join("\n"),
    companyIntroData: {
      financing: {
        rounds: [{
          date: "2026年7月26日",
          round: "A+轮",
          investors: "海南加倍投资有限公司、臻泰"
        }, {
          date: "2026年7月",
          round: "A+轮",
          investors: "海南加倍投资有限公司、臻泰"
        }]
      },
      progress: {
        marketCustomers: "融资进展：2026年7月完成A+轮融资，投资方为海南加倍投资有限公司、臻泰。"
      }
    },
    sections: {
      本轮融资: financingTable("2026年7月26日", true),
      融资历史: financingTable("2026年7月26日", false)
    },
    formattedSections: {
      本轮融资: financingData("本轮融资", "2026年7月26日"),
      融资历史: financingData("融资历史", "2026年7月26日")
    },
    fundingEvents: [{
      date: "2026年7月26日",
      round: "A+轮",
      investors: "海南加倍投资有限公司、臻泰"
    }],
    fundingClaims: [{
      id: "claim_date",
      fieldKey: "date",
      value: "2026-07-26",
      status: "pending",
      metadata: {}
    }]
  });

  const result = sanitizeUnsupportedFundingDates(entry, [source]);

  assert.equal(result.changed, true);
  assert.deepEqual(
    result.removedDates.sort(),
    ["2026-07-26", "2026年7月", "2026年7月26日"].sort()
  );
  assert.equal(result.entry.companyIntroData.financing.rounds[0].date, "");
  assert.equal(result.entry.companyIntroData.financing.rounds[1].date, "");
  assert.equal(result.entry.fundingEvents[0].date, "");
  assert.equal(result.entry.fundingClaims[0].status, "rejected");
  assert.match(result.entry.companyIntro, /^2026年7月26日，公司发布了新的细胞储存产品。/);
  assert.doesNotMatch(result.entry.companyIntro, /最近一轮为2026年7月/);
  assert.match(result.entry.companyIntro, /最近一轮为 A\+轮/);
  assert.doesNotMatch(result.entry.companyIntroData.progress.marketCustomers, /2026年7月/);
  assert.match(result.entry.sections.本轮融资, /\| - \| A\+轮 \|/);
  assert.match(result.entry.sections.本轮融资, /海南加倍投资有限公司、臻泰/);
  assert.match(result.entry.sections.融资历史, /\| - \| A\+轮 \|/);
});

test("independently sourced financing date is retained", () => {
  const entry = companyEntry({
    companyIntroData: {
      financing: {
        rounds: [{ date: "2024年9月2日", round: "A轮", investors: "广东君诚基金" }]
      }
    },
    sections: {
      融资历史: "| 时间 | 轮次 | 金额 | 投资方 | 估值 |\n| --- | --- | --- | --- | --- |\n| 2024年9月2日 | A轮 | - | 广东君诚基金 | - |"
    }
  });
  const source = {
    id: "src_news",
    title: "源品生物获得A轮融资",
    publicPages: [{
      url: "https://example.com/funding",
      rawText: "2024年9月2日，源品生物完成A轮融资，投资方为广东君诚基金。"
    }]
  };

  const result = sanitizeUnsupportedFundingDates(entry, [source]);

  assert.equal(result.changed, false);
  assert.equal(result.entry.companyIntroData.financing.rounds[0].date, "2024年9月2日");
});

test("current entry snapshot cannot validate a financing date", () => {
  const entry = companyEntry({
    sections: {
      本轮融资: financingTable("2026年7月26日", true)
    },
    formattedSections: {
      本轮融资: financingData("本轮融资", "2026年7月26日")
    }
  });
  const currentSnapshot = {
    id: "src_current_1",
    title: "源品生物 当前正文快照",
    parsedText: "2026年7月26日，源品生物完成A+轮融资。"
  };
  const original = {
    id: "src_original",
    title: "源品生物融资材料",
    parsedText: "近日，源品生物完成A+轮融资，融资日期未披露。"
  };

  const result = canonicalizeCompanyEntry(entry, {
    sources: [currentSnapshot, original]
  });

  assert.match(result.entry.sections.本轮融资, /\| - \| A\+轮 \|/);
  assert.ok(result.changes.some((change) => change.field === "funding.date"));
});

test("funding date evidence requires a financing context", () => {
  assert.equal(hasFundingDateEvidence("2026-07-26", [
    "公司于2026年7月26日发布iPS细胞储存产品。"
  ]), false);
  assert.equal(hasFundingDateEvidence("2026-07-26", [
    "2026年7月26日，公司宣布完成A+轮融资。"
  ]), true);
});

test("historical entries without auditable source identity are not destructively rewritten", () => {
  const entry = companyEntry({
    companyIntroData: {
      financing: {
        rounds: [{ date: "2018年", round: "B轮", investors: "测试基金" }]
      }
    }
  });

  const result = sanitizeUnsupportedFundingDates(entry, [{
    parsedText: "公司曾完成B轮融资。"
  }]);

  assert.equal(result.changed, false);
  assert.equal(result.entry.companyIntroData.financing.rounds[0].date, "2018年");
});

function companyEntry(overrides = {}) {
  return {
    id: "entry_1",
    title: "源品生物",
    type: "公司",
    summary: "源品生物是一家细胞治疗企业。",
    companyIntro: "源品生物是一家细胞治疗企业。",
    companyIntroData: {},
    sections: {},
    formattedSections: {},
    ...overrides
  };
}

function financingData(section, date) {
  return {
    kind: "financingData",
    section,
    rounds: [{
      date,
      round: "A+轮",
      investors: "海南加倍投资有限公司、臻泰"
    }]
  };
}

function financingTable(date, current) {
  const headers = current
    ? "| 时间 | 轮次 | 金额 | 投资方 | 估值 | 资金用途 |\n| --- | --- | --- | --- | --- | --- |"
    : "| 时间 | 轮次 | 金额 | 投资方 | 估值 |\n| --- | --- | --- | --- | --- |";
  return `${headers}\n| ${date} | A+轮 | - | 海南加倍投资有限公司、臻泰 | - |${current ? " - |" : ""}`;
}
