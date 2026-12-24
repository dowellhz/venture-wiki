const test = require("node:test");
const assert = require("node:assert/strict");

const {
  collectWeeklyFinancingEvents,
  parseFinancingAmountCny
} = require("../weekly-financing/weekly-financing-data-service.js");

test("collectWeeklyFinancingEvents filters healthcare weekly events", () => {
  const events = collectWeeklyFinancingEvents({
    financingRadar: {
      candidates: [{
        id: "cn_med_1",
        companyName: "康宁医疗",
        financingDate: "2026-07-02",
        round: "A轮",
        amount: "5000万元",
        investors: ["医疗基金"],
        industry: "医疗器械",
        summary: "研发医院手术设备。",
        sourceUrl: "https://example.cn/med",
        status: "已生成",
        autoIngestStatus: "succeeded",
        publishedEntryId: "entry_cn_med"
      }, {
        id: "cn_ai_1",
        companyName: "通用智能",
        financingDate: "2026-07-02",
        round: "A轮",
        amount: "5000万元",
        industry: "企业软件",
        sourceUrl: "https://example.cn/ai",
        status: "已生成",
        autoIngestStatus: "succeeded",
        publishedEntryId: "entry_cn_ai"
      }]
    },
    usCompanyRadar: {
      candidates: [{
        id: "us_med_1",
        nameEn: "CareLoop",
        discoveredAt: "2026-07-01T12:00:00.000Z",
        fundingRound: "Seed",
        fundingAmount: "$8M",
        investors: ["Health Fund"],
        industry: "healthcare AI",
        summary: "Patient care workflow software.",
        sourceUrl: "https://example.com/careloop",
        status: "published"
      }, {
        id: "us_dev_1",
        nameEn: "DevTool AI",
        discoveredAt: "2026-07-01T12:00:00.000Z",
        fundingRound: "Seed",
        fundingAmount: "$8M",
        industry: "developer tools",
        sourceUrl: "https://example.com/devtool",
        status: "published"
      }]
    }
  }, { from: "2026-06-26", to: "2026-07-02", variant: "healthcare" });

  assert.deepEqual(events.map((event) => event.companyName).sort(), ["CareLoop", "康宁医疗"]);
});

test("collectWeeklyFinancingEvents restores KRW unit from source title context", () => {
  const events = collectWeeklyFinancingEvents({
    usCompanyRadar: {
      candidates: [{
        id: "linqalpha_1",
        nameEn: "LinqAlpha",
        discoveredAt: "2026-07-02T12:00:00.000Z",
        fundingAmount: "34 billion",
        investors: ["AVP", "Atinum Investment", "GFT Ventures"],
        industry: "AI / 金融",
        summary: "Builds AI-native alpha intelligence for public markets.",
        sourceUrl: "https://example.com/linqalpha",
        sourceTitle: "LinqAlpha secures 34 billion won as global funds and Korea brokers back AI",
        status: "published"
      }]
    }
  }, { from: "2026-06-29", to: "2026-07-05" });

  assert.equal(events.length, 1);
  assert.equal(events[0].financingAmount, "34 billion won");
  assert.equal(parseFinancingAmountCny(events[0].financingAmount), 176_800_000);
});

test("collectWeeklyFinancingEvents filters excluded and out-of-window candidates", () => {
  const events = collectWeeklyFinancingEvents({
    financingRadar: {
      candidates: [{
        companyName: "旧公司",
        financingDate: "2026-06-01",
        sourceUrl: "https://example.cn/old"
      }, {
        companyName: "失败公司",
        financingDate: "2026-07-02",
        status: "失败",
        sourceUrl: "https://example.cn/failed"
      }]
    }
  }, { from: "2026-06-26", to: "2026-07-02" });

  assert.equal(events.length, 0);
});

test("collectWeeklyFinancingEvents excludes CN radar candidates when auto ingest failed", () => {
  const events = collectWeeklyFinancingEvents({
    financingRadar: {
      candidates: [{
        id: "cn_auto_ingest_failed",
        companyName: "智巨人",
        status: "新公司，待入库",
        autoIngestStatus: "failed",
        financingDate: "2026-07-02",
        round: "A轮",
        amount: "2000万元",
        investors: ["测试资本"],
        industry: "AI应用聚合平台与全链路服务商",
        summary: "杭州智巨人是一家AI应用聚合平台与全链路服务商。",
        sourceUrl: "https://www.itjuzi.com/investevent/14699718"
      }]
    }
  }, { from: "2026-06-26", to: "2026-07-02" });

  assert.equal(events.length, 0);
});

test("collectWeeklyFinancingEvents includes successful radar-origin entries", () => {
  const events = collectWeeklyFinancingEvents({
    entries: [{
      id: "entry_kling",
      type: "公司",
      title: "可灵AI",
      status: "已发布",
      createdAt: "2026-07-02T07:56:47.754Z",
      sourceIds: ["src_kling"],
      summary: "快手推出的AI创意生产力平台。",
      companyIntroData: {
        financing: {
          rounds: [{
            date: "2026年7月",
            round: "首轮融资",
            amount: "30亿美元（约200亿元人民币）",
            investors: "腾讯",
            valuation: "180亿美元"
          }]
        },
        basicInfo: { 所属行业: "AI与智能化" }
      }
    }],
    sources: [{
      id: "src_kling",
      title: "可灵AI 融资雷达 2026-07-02",
      channel: "融资雷达 + 互联网自动补全",
      url: "https://example.cn/kling"
    }]
  }, { from: "2026-06-26", to: "2026-07-02" });

  assert.equal(events.length, 1);
  assert.equal(events[0].companyName, "可灵AI");
  assert.equal(events[0].financingAmount, "30亿美元（约200亿元人民币）");
  assert.equal(events[0].status, "published");
  assert.equal(events[0].radarCandidateId, "src_kling");
});

test("collectWeeklyFinancingEvents only uses radar candidates by default", () => {
  const events = collectWeeklyFinancingEvents({
    usCompanyRadar: {
      candidates: [{
        id: "synthetic_record",
        nameEn: "Generated AI",
        fundingDate: "2026-07-01",
        fundingRound: "Series A",
        fundingAmount: "$20M",
        investors: ["Example Ventures"],
        sourceUrl: "https://example.com/generated",
        status: "published_new",
        syntheticRadarCandidate: true,
        sourceType: "us_company_record"
      }, {
        id: "radar_found",
        nameEn: "Radar AI",
        fundingDate: "2026-07-01",
        fundingRound: "Series A",
        fundingAmount: "$30M",
        investors: ["Radar Ventures"],
        sourceUrl: "https://example.com/radar",
        status: "published_new",
        publishedUsCompanyId: "us_radar"
      }]
    },
    usCompanies: [{
      id: "us_generated",
      title: "Generated AI",
      fundingRound: "Series A",
      fundingAmount: "$20M",
      investors: ["Example Ventures"],
      updatedAt: "2026-07-01T00:00:00.000Z",
      website: "https://generated.example"
    }],
    entries: [{
      id: "entry_recent",
      type: "公司",
      title: "最近入库公司",
      status: "已发布",
      createdAt: "2026-07-01T00:00:00.000Z",
      financingHistory: [{ financingDate: "2026-07-01", round: "A轮", amount: "1亿元" }]
    }]
  }, { from: "2026-06-26", to: "2026-07-02", minCompanies: 10 });

  assert.deepEqual(events.map((event) => event.companyName), ["Radar AI"]);
  assert.equal(events.every((event) => event.radarCandidateId), true);
});

test("collectWeeklyFinancingEvents does not backfill CN digest from normal company entries", () => {
  const events = collectWeeklyFinancingEvents({
    financingRadar: {
      candidates: [{
        id: "cn_1",
        companyName: "本周融资公司",
        financingDate: "2026-07-02",
        round: "A轮",
        sourceUrl: "https://example.cn/week",
        autoIngestStatus: "succeeded",
        publishedEntryId: "entry_week"
      }]
    },
    entries: [{
      id: "entry_recent",
      type: "公司",
      title: "最近入库公司",
      status: "已发布",
      createdAt: "2026-07-01T00:00:00.000Z",
      summary: "最近入库且多轮融资。",
      sourceIds: ["src_recent"],
      financingHistory: [
        { financingDate: "2026-06-01", round: "B轮", amount: "1亿元", investors: ["测试资本"] },
        { financingDate: "2025-01-01", round: "A轮" }
      ]
    }, {
      id: "entry_old",
      type: "公司",
      title: "较早入库公司",
      status: "已发布",
      createdAt: "2026-06-01T00:00:00.000Z",
      summary: "也有融资。",
      financingHistory: [{ financingDate: "2025-01-01", round: "A轮" }]
    }],
    sources: [{
      id: "src_recent",
      title: "最近入库公司融资新闻",
      url: "https://example.cn/recent"
    }]
  }, { from: "2026-06-26", to: "2026-07-02", minCompanies: 2, includeManualBackfill: true });

  assert.equal(events.length, 1);
  assert.equal(events.some((event) => event.companyName === "本周融资公司" && !event.isBackfill), true);
  assert.equal(events.some((event) => event.companyName === "最近入库公司"), false);
});
