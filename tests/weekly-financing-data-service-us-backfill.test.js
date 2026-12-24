const test = require("node:test");
const assert = require("node:assert/strict");

const {
  collectWeeklyFinancingEvents,

} = require("../weekly-financing/weekly-financing-data-service.js");
test("collectWeeklyFinancingEvents ranks US radar candidates by larger disclosed financing amount", () => {
  const events = collectWeeklyFinancingEvents({
    usCompanyRadar: {
      candidates: [{
        id: "small",
        nameEn: "Small AI",
        fundingDate: "2026-07-01",
        fundingAmount: "$10M",
        sourceUrl: "https://example.com/small",
        sourceType: "funding_news",
        status: "published_new",
        publishedUsCompanyId: "us_small"
      }, {
        id: "large",
        nameEn: "Large AI",
        fundingDate: "2026-07-01",
        fundingAmount: "$520M",
        sourceUrl: "https://example.com/large",
        sourceType: "funding_news",
        status: "published_new",
        publishedUsCompanyId: "us_large"
      }]
    }
  }, { from: "2026-06-26", to: "2026-07-02" });

  assert.deepEqual(events.map((event) => event.companyName), ["Large AI", "Small AI"]);
});

test("collectWeeklyFinancingEvents picks latest structured financing round for US company backfill", () => {
  const events = collectWeeklyFinancingEvents({
    usCompanies: [{
      id: "us_latest",
      type: "US公司",
      title: "Latest Funding AI",
      status: "已发布",
      sourceType: "funding_news",
      sourceUrl: "https://example.com/latest-funding-ai",
      createdAt: "2026-07-04T00:00:00.000Z",
      formattedSections: {
        本轮融资: {
          kind: "financingData",
          section: "本轮融资",
          rounds: [{
            date: "2014年",
            round: "A轮",
            amount: "710万美元",
            investors: "Early Fund"
          }, {
            date: "2026年7月",
            round: "E轮",
            amount: "10亿美元",
            investors: "Growth Fund"
          }]
        }
      }
    }]
  }, { from: "2026-06-28", to: "2026-07-04", region: "us", minCompanies: 1, includeManualBackfill: true });

  assert.equal(events.length, 1);
  assert.equal(events[0].companyName, "Latest Funding AI");
  assert.equal(events[0].financingRound, "E轮");
  assert.equal(events[0].financingAmount, "10亿美元");
  assert.equal(events[0].financingDate, "2026-07-01");
});

test("collectWeeklyFinancingEvents only backfills non-manual US records for compare digests", () => {
  const events = collectWeeklyFinancingEvents({
    financingRadar: {
      candidates: [{
        id: "cn_primary",
        companyName: "中国主事件",
        financingDate: "2026-07-02",
        round: "A轮",
        amount: "1亿元",
        autoIngestStatus: "succeeded",
        sourceUrl: "https://example.cn/primary"
      }]
    },
    usCompanyRadar: {
      candidates: [{
        id: "us_primary",
        nameEn: "US Primary",
        fundingDate: "2026-07-02",
        fundingRound: "Series A",
        fundingAmount: "$10M",
        status: "published_new",
        publishedUsCompanyId: "us_primary",
        sourceUrl: "https://example.com/primary"
      }]
    },
    entries: [{
      id: "entry_cn_backfill",
      type: "公司",
      title: "中国补充公司",
      status: "已发布",
      createdAt: "2026-07-04T00:00:00.000Z",
      summary: "北京公司，完成融资。",
      companyIntroData: {
        basicInfo: { 总部地址: "北京" },
        financing: { rounds: [{ date: "2026年7月", round: "B轮", amount: "2亿元" }] }
      }
    }],
    usCompanies: [{
      id: "us_backfill",
      type: "US公司",
      title: "US Backfill",
      status: "已发布",
      sourceType: "funding_news",
      sourceUrl: "https://example.com/us-backfill",
      createdAt: "2026-07-04T00:00:00.000Z",
      formattedSections: {
        本轮融资: {
          kind: "financingData",
          section: "本轮融资",
          rounds: [{ date: "2026-07-01", round: "B轮", amount: "$20M" }]
        }
      }
    }]
  }, { from: "2026-06-28", to: "2026-07-04", region: "all", minCompanies: 2, includeManualBackfill: true });

  assert.equal(events.filter((event) => event.region === "CN").length, 1);
  assert.equal(events.filter((event) => event.region === "OVERSEAS").length, 2);
  assert.deepEqual(new Set(events.map((event) => event.companyName)), new Set(["中国主事件", "US Primary", "US Backfill"]));
});
