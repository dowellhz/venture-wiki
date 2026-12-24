const test = require("node:test");
const assert = require("node:assert/strict");

const {
  collectWeeklyFinancingEvents,
  dedupeWeeklyEvents,
  normalizeDateWindow,
  parseFinancingAmountCny
} = require("../weekly-financing/weekly-financing-data-service.js");

test("parseFinancingAmountCny handles Chinese USD units and vague large amounts", () => {
  assert.equal(parseFinancingAmountCny("30亿美元（约200亿元人民币）"), 21_600_000_000);
  assert.equal(parseFinancingAmountCny("超1亿美元"), 720_000_000);
  assert.equal(parseFinancingAmountCny("$520M"), 3_744_000_000);
  assert.equal(parseFinancingAmountCny("34 billion won"), 176_800_000);
  assert.equal(parseFinancingAmountCny("34亿韩元"), 17_680_000);
  assert.equal(parseFinancingAmountCny("40亿人民币"), 4_000_000_000);
  assert.equal(parseFinancingAmountCny("数亿元"), 200_000_000);
  assert.equal(parseFinancingAmountCny("超亿元"), 100_000_000);
  assert.equal(parseFinancingAmountCny("近千万美金"), 72_000_000);
  assert.equal(parseFinancingAmountCny("千万级"), 10_000_000);
});

test("parseFinancingAmountCny excludes valuation figures and converts explicit overseas currencies", () => {
  assert.equal(parseFinancingAmountCny("$100 billion (valuation) in talks"), 0);
  assert.equal(parseFinancingAmountCny("$830M at $7.5B valuation"), 5_976_000_000);
  assert.equal(parseFinancingAmountCny("3.35 billion yen"), 160_800_000);
  assert.equal(parseFinancingAmountCny("€411 million"), 3_246_900_000);
  assert.equal(parseFinancingAmountCny("4.11亿欧元"), 3_246_900_000);
  assert.equal(parseFinancingAmountCny("£30M"), 276_000_000);
  assert.equal(parseFinancingAmountCny("C$50M"), 265_000_000);
});

test("collectWeeklyFinancingEvents cleans weekly report names, valuation-only amounts, and industries", () => {
  const events = collectWeeklyFinancingEvents({
    usCompanyRadar: {
      candidates: [{
        id: "anthropic",
        nameEn: "Anthropic",
        fundingDate: "2026-07-01",
        fundingRound: "Series H",
        fundingAmount: "$65B",
        sourceUrl: "https://www.anthropic.com/news/series-h",
        sourceTitle: "Manual US radar company: Anthropic",
        status: "published",
        publishedUsCompanyId: "us_anthropic"
      }, {
        id: "lmarena",
        nameEn: "LMArena",
        fundingDate: "2026-07-01",
        fundingAmount: "$1.7B",
        sourceUrl: "https://techcrunch.com/lmarena",
        sourceTitle: "LMArena lands $1.7B valuation four months after launching its product",
        status: "published",
        publishedUsCompanyId: "us_lmarena"
      }, {
        id: "etched",
        nameEn: "Etched",
        fundingDate: "2026-07-01",
        fundingRound: "Series C",
        fundingAmount: "$300 million",
        sourceUrl: "https://www.etched.com/progress/frontier-inference-clusters",
        sourceTitle: "Etched raises $300 million at a $10.3 billion valuation",
        status: "published",
        publishedUsCompanyId: "us_etched"
      }, {
        id: "anduril",
        nameEn: "Anduril Industries",
        fundingDate: "2026-07-01",
        fundingAmount: "$100 billion (valuation) in talks",
        sourceUrl: "https://example.com/anduril",
        sourceTitle: "Anduril in talks to raise funding at about $100 billion valuation",
        status: "published",
        publishedUsCompanyId: "us_anduril"
      }, {
        id: "apptronik",
        nameEn: "Amid Record Robotics Funding, Apptronik",
        fundingDate: "2026-07-01",
        fundingRound: "Series A",
        fundingAmount: "$520M",
        sourceUrl: "https://news.crunchbase.com/venture/ai-humanoid-robot-funding-apptronik/",
        sourceTitles: [
          "Amid Record Robotics Funding",
          "Apptronik Raises $520M Series A Extension To Boost Production Of Humanoid Robot Apollo"
        ],
        status: "published",
        publishedUsCompanyId: "us_apptronik"
      }, {
        id: "venice",
        nameEn: "Private",
        fundingDate: "2026-07-02",
        fundingAmount: "$65M",
        sourceUrl: "https://www.geekwire.com/2026/private-ai-venice-ai-raises-65m/",
        sourceTitles: ["Private AI: Venice.ai", "raises $65M"],
        status: "published",
        publishedUsCompanyId: "us_venice"
      }, {
        id: "probook",
        nameEn: "Probook",
        fundingDate: "2026-07-02",
        fundingRound: "Seed and Series A",
        fundingAmount: "$40M",
        summary: "为家庭服务企业提供AI操作系统",
        sourceUrl: "https://sg.finance.yahoo.com/news/probook-raises-40m.html",
        sourceTitle: "Probook Raises $40M from Andreessen Horowitz and Sequoia to Scale the AI Operating System for Home Services",
        status: "published",
        publishedUsCompanyId: "us_probook"
      }, {
        id: "sail",
        nameEn: "Sail Research",
        fundingDate: "2026-07-01",
        fundingRound: "seed",
        fundingAmount: "$80M",
        summary: "Sail Research 专注于通过重新构建推理引擎和沙盒环境降低 AI 智能体运行成本。",
        sourceUrl: "https://finance.example.com/sail-research",
        sourceTitle: "Sail Research Raises $80M in Seed and Series A Funding",
        status: "published",
        publishedUsCompanyId: "us_sail"
      }, {
        id: "baz",
        nameEn: "Baz",
        fundingDate: "2026-06-29",
        fundingRound: "Extended",
        investors: ["Battery Ventures"],
        industry: "新能源 / 气候科技",
        summary: "Baz 是一家智能编程平台公司，提供 AI 代码审查和 Baz Planner。",
        sourceUrl: "https://www.globenewswire.com/news-release/agentic-coding-company-baz.html",
        sourceTitle: "Agentic Coding Company Baz Announces Planner That Lets Engineering Teams Eliminate Entire Classes of Bugs",
        status: "published",
        publishedUsCompanyId: "us_baz"
      }, {
        id: "rever",
        nameEn: "REVER",
        fundingDate: "2026-07-02",
        sourceUrl: "https://www.prnewswire.com/news-releases/rever-launches-million-mile-challenge-supporting-pediatric-brain-tumor-foundation.html",
        sourceTitle: "REVER Launches Million Mile Challenge Supporting Pediatric Brain Tumor Foundation",
        status: "published",
        publishedUsCompanyId: "us_rever"
      }]
    }
  }, { from: "2026-06-26", to: "2026-07-02" });

  const byName = new Map(events.map((event) => [event.companyName, event]));
  assert.equal(byName.get("Anthropic").financingAmount, "");
  assert.equal(byName.get("Anthropic").financingValuation, "$65B");
  assert.equal(byName.get("LMArena").financingAmount, "");
  assert.equal(byName.get("LMArena").financingValuation, "$1.7B");
  assert.equal(byName.get("Etched").financingAmount, "$300 million");
  assert.equal(byName.get("Etched").financingValuation, "");
  assert.equal(byName.get("Anduril Industries").financingAmount, "");
  assert.equal(byName.get("Anduril Industries").financingValuation, "$100 billion (valuation) in talks");
  assert.equal(byName.has("Apptronik"), true);
  assert.equal(byName.has("Venice AI"), true);
  assert.equal(byName.get("Probook").industry, "AI / 垂直应用");
  assert.equal(byName.get("Sail Research").industry, "AI 基础设施");
  assert.equal(byName.get("LMArena").industry, "AI / 评测");
  assert.equal(byName.get("Baz").industry, "AI / 软件");
  assert.equal(byName.has("REVER"), false);
});

test("dedupeWeeklyEvents merges source URLs for same event", () => {
  const events = dedupeWeeklyEvents([{
    id: "a",
    region: "CN",
    companyName: "测试公司",
    displayName: "测试公司",
    financingDate: "2026-07-02",
    financingRound: "A轮",
    sourceUrls: ["https://example.com/a"],
    investors: ["A"]
  }, {
    id: "b",
    region: "CN",
    companyName: "测试公司",
    displayName: "测试公司",
    financingDate: "2026-07-02",
    financingRound: "A轮",
    sourceUrls: ["https://example.com/b"],
    investors: ["B"]
  }]);

  assert.equal(events.length, 1);
  assert.deepEqual(events[0].sourceUrls.sort(), ["https://example.com/a", "https://example.com/b"]);
  assert.deepEqual(events[0].investors.sort(), ["A", "B"]);
});

test("dedupeWeeklyEvents merges one financing transaction reported on nearby dates", () => {
  const events = dedupeWeeklyEvents([{
    id: "entry_event",
    entryId: "entry_chai",
    region: "OVERSEAS",
    companyName: "Chai Discovery",
    displayName: "Chai Discovery",
    financingDate: "2026-07-14",
    financingRound: "C轮",
    financingAmount: "4亿美元",
    sourceUrls: ["https://example.com/chai-entry"]
  }, {
    id: "us_event",
    entryId: "us_chai",
    region: "OVERSEAS",
    companyName: "Chai Discovery",
    displayName: "Chai Discovery",
    financingDate: "2026-07-16",
    financingRound: "C轮",
    financingAmount: "$400M",
    investors: ["Index Ventures"]
  }]);

  assert.equal(events.length, 1);
  assert.deepEqual(events[0].investors, ["Index Ventures"]);
  assert.deepEqual(events[0].sourceUrls, ["https://example.com/chai-entry"]);
});

test("dedupeWeeklyEvents keeps different transactions for the same company", () => {
  const events = dedupeWeeklyEvents([{
    id: "a",
    region: "OVERSEAS",
    companyName: "Example Bio",
    financingDate: "2026-07-01",
    financingRound: "A轮",
    financingAmount: "$20M"
  }, {
    id: "b",
    region: "OVERSEAS",
    companyName: "Example Bio",
    financingDate: "2026-07-20",
    financingRound: "A轮",
    financingAmount: "$20M"
  }, {
    id: "c",
    region: "OVERSEAS",
    companyName: "Example Bio",
    financingDate: "2026-07-02",
    financingRound: "A轮",
    financingAmount: "$25M"
  }]);

  assert.equal(events.length, 3);
});

test("normalizeDateWindow defaults to past seven days", () => {
  const window = normalizeDateWindow({ now: new Date("2026-07-02T10:00:00.000Z") });

  assert.equal(window.fromDate, "2026-06-26");
  assert.equal(window.toDate, "2026-07-02");
});
