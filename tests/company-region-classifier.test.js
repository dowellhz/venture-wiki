"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  classifyCompanyRegion,
  hasChinaCompanyEvidence,
  isLatinCompanyName
} = require("../shared/company-region-classifier.js");

test("classifyCompanyRegion prioritizes structured headquarters and registration fields", () => {
  assert.deepEqual(pick(classifyCompanyRegion({
    companyName: "星河医疗",
    basicInfo: { 总部地址: "上海市浦东新区" }
  })), {
    region: "CN",
    countryCode: "CN",
    confidence: "high"
  });

  assert.deepEqual(pick(classifyCompanyRegion({
    companyName: "Alpha Health",
    basicInfo: { 注册地: "Delaware, United States" }
  })), {
    region: "OVERSEAS",
    countryCode: "US",
    confidence: "high"
  });
});

test("classifyCompanyRegion resolves structured locations outside the original city list", () => {
  assert.deepEqual(pick(classifyCompanyRegion({
    companyName: "Addi",
    basicInfo: { 总部地址: "哥伦比亚" }
  })), {
    region: "OVERSEAS",
    countryCode: "CO",
    confidence: "high"
  });

  assert.deepEqual(pick(classifyCompanyRegion({
    companyName: "URTOPIA",
    basicInfo: { 总部地址: "浙江省嘉兴市桐乡市" }
  })), {
    region: "CN",
    countryCode: "CN",
    confidence: "high"
  });
});

test("classifyCompanyRegion detects overseas companies beyond US", () => {
  const singapore = classifyCompanyRegion({
    companyName: "CareLoop",
    summary: "CareLoop is headquartered in Singapore and builds healthcare workflow software."
  });

  assert.equal(singapore.region, "OVERSEAS");
  assert.equal(singapore.countryCode, "SG");
  assert.equal(singapore.confidence, "medium");
});

test("classifyCompanyRegion treats Chinese Silicon Valley text as US location", () => {
  const result = classifyCompanyRegion({
    companyName: "Sunday Robotics",
    headquarters: "硅谷",
    financingAmount: "$165,000,000",
    evidenceTexts: ["完成1.65亿美元（约合人民币11.39亿元）的B轮融资。"]
  });

  assert.deepEqual(pick(result), {
    region: "OVERSEAS",
    countryCode: "US",
    confidence: "high"
  });
});

test("classifyCompanyRegion avoids market-only country mentions", () => {
  const result = classifyCompanyRegion({
    companyName: "Alpha Health",
    summary: "Alpha Health plans to enter the China market after raising a Series A round."
  });

  assert.equal(result.region, "UNKNOWN");
  assert.equal(result.confidence, "low");
});

test("classifyCompanyRegion avoids investor and market geography as company location", () => {
  assert.equal(classifyCompanyRegion({
    companyName: "Beeline",
    summary: "Beeline completed funding with Canada Pension Plan Investment Board participating."
  }).region, "UNKNOWN");

  assert.equal(classifyCompanyRegion({
    companyName: "闪梭科技",
    summary: "公司以美国市场为支点拓展海外市场。"
  }).region, "UNKNOWN");

  assert.equal(classifyCompanyRegion({
    companyName: "可灵AI",
    summary: "在AI视频生成领域，可灵AI的主要竞争对手包括美国企业Runway。"
  }).region, "UNKNOWN");
});

test("classifyCompanyRegion detects country plus entity descriptions", () => {
  assert.deepEqual(pick(classifyCompanyRegion({
    companyName: "10Beauty",
    summary: "10Beauty是美国一家智能美甲服务提供商。"
  })), {
    region: "OVERSEAS",
    countryCode: "US",
    confidence: "medium"
  });
});

test("classifyCompanyRegion does not treat overseas award locations as headquarters", () => {
  const result = classifyCompanyRegion({
    companyName: "术也科技",
    evidenceTexts: [
      "术也科技@Pette系列智能移液器已获得德国红点奖、伦敦设计金奖三大国际工业设计奖项；公司累计拥有85项以上知识产权。"
    ]
  });

  assert.equal(result.region, "UNKNOWN");
  assert.equal(result.countryCode, "");
});

test("classifyCompanyRegion uses Chinese legal and financing evidence conservatively", () => {
  assert.equal(classifyCompanyRegion({
    companyName: "智造未来科技有限公司",
    financingAmount: "3000万元"
  }).region, "CN");

  assert.equal(hasChinaCompanyEvidence("融资金额为3000万美元，计划进入中国市场"), false);
  assert.equal(hasChinaCompanyEvidence("这是一家总部位于中国的AI公司"), true);
  assert.equal(hasChinaCompanyEvidence("融资金额为3000万美元，计划进入欧洲市场"), false);
});

test("isLatinCompanyName only accepts latin-only company names", () => {
  assert.equal(isLatinCompanyName("Flare Therapeutics"), true);
  assert.equal(isLatinCompanyName("MiniMax 上海稀宇科技"), false);
});

function pick(result = {}) {
  return {
    region: result.region,
    countryCode: result.countryCode,
    confidence: result.confidence
  };
}
