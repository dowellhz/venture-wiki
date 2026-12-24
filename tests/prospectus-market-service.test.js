"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  inferProspectusMarket,
  getProspectusMarketDescriptor
} = require("../industry-prospectus/prospectus-market-service.js");
const {
  buildProspectusMetadata
} = require("../industry-prospectus/prospectus-parser-service.js");
const {
  buildProspectusAnalysisDraft
} = require("../industry-prospectus/prospectus-analysis-report-builder.js");

test("科创板招股书正文覆盖错误提交的 HK 默认值", () => {
  const metadata = buildProspectusMetadata({
    market: "HK",
    originalUrl: "https://static.sse.com.cn/stock/disclosure/announcement/c/example.pdf",
    filename: "example.pdf"
  }, {
    pageCount: 2,
    engine: "pdf-parse"
  }, [
    {
      page: 1,
      text: "宇树科技股份有限公司首次公开发行 A 股股票并在科创板上市招股说明书"
    },
    {
      page: 2,
      text: "保荐机构：中信证券股份有限公司"
    }
  ]);

  assert.equal(metadata.market, "SSE_STAR");
  assert.equal(metadata.marketLabel, "科创板");
  assert.equal(metadata.listingVenue, "上海证券交易所科创板");
  assert.deepEqual(metadata.marketEvidence, {
    source: "document",
    confidence: "high",
    submittedMarket: "HK",
    conflict: true
  });
});

test("港交所正式招股材料仍识别为港股", () => {
  const market = inferProspectusMarket({
    text: "本公司申请于香港联合交易所有限公司主板上市，并进行香港公开发售及国际发售。",
    originalUrl: "https://www1.hkexnews.hk/listedco/listconews/sehk/example.pdf"
  });

  assert.equal(market.code, "HK");
  assert.equal(market.ipoLabel, "港股 IPO");
  assert.equal(market.evidence.source, "document");
  assert.equal(market.evidence.conflict, false);
});

test("仅有上交所 URL 时使用 A 股而不误写港股", () => {
  const market = inferProspectusMarket({
    originalUrl: "https://static.sse.com.cn/stock/disclosure/announcement/c/example.pdf"
  });

  assert.equal(market.code, "A_SHARE");
  assert.equal(getProspectusMarketDescriptor(market).ipoLabel, "A 股 IPO");
  assert.equal(market.evidence.source, "official_url");
});

test("科创板元数据生成科创板标题、标签和报告头", () => {
  const draft = buildProspectusAnalysisDraft({
    prospectus: {
      id: "prospectus_unitree",
      companyName: "宇树科技股份有限公司",
      data: {}
    },
    parsed: {
      metadata: {
        companyName: "宇树科技股份有限公司",
        market: "SSE_STAR",
        documentVersion: "正式招股书",
        filingDate: "2026-03-20"
      }
    },
    analysisMarkdown: "# 30秒结论\n基本面判断：谨慎。",
    quality: { stance: "谨慎" },
    reviewDisposition: {},
    now: () => new Date("2026-07-24T00:00:00.000Z"),
    id: (prefix) => `${prefix}_unitree`
  });

  assert.equal(draft.title, "宇树科技股份有限公司科创板 IPO 招股书解读");
  assert.ok(draft.tags.includes("科创板 IPO"));
  assert.match(draft.companyIntro, /> 市场：上海证券交易所科创板/);
  assert.match(draft.summary, /^宇树科技股份有限公司科创板 IPO 基本面判断：谨慎。/);
  assert.equal(draft.researchPlan.metadata.market, "SSE_STAR");
});
