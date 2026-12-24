const test = require("node:test");
const assert = require("node:assert/strict");
const {
  companyAliasCandidates,
  generateCompanyAliases,
  normalizeCompanyLookupName,
  normalizeAsciiAlias,
  isUsefulCompanyAlias,
  isUrlOrDomainAlias
} = require("../company/model/company-alias-utils.js");

test("company aliases only use explicit title and alias list", () => {
  const aliases = companyAliasCandidates({
    title: "北京星辰天合科技股份有限公司",
    companyAliases: "星辰天合\nXSKY",
    summary: "简称 XSKY 星辰天合，官网：www.xsky.com",
    companyIntroData: {
      basicInfo: {
        "公司名称": "北京星辰天合科技股份有限公司（XSKY 星辰天合）",
        "官网 / 产品链接": "https://www.xsky.com"
      }
    },
    companyIntro: "英文缩写：XSKY。"
  });

  assert(aliases.includes("星辰天合"));
  assert(aliases.includes("XSKY"));
  assert(!aliases.some(value => value === "www.xsky.com"));
  assert(!aliases.some(value => value === "https://www.xsky.com"));
});

test("company alias generator extracts visible aliases for existing entries", () => {
  const aliases = generateCompanyAliases({
    title: "速达非",
    summary: "速达非（Speedaf Express）行业研究报告",
    companyIntro: "速达非 Speedaf Express 是跨境物流公司，提供货到付款服务。"
  });

  assert(aliases.includes("Speedaf Express"));
  assert(!aliases.includes("Speedaf"));
  assert(!aliases.includes("Express"));
  assert.equal(isUsefulCompanyAlias("销售数据"), false);
  assert.equal(isUsefulCompanyAlias("客户"), false);
  assert.equal(normalizeAsciiAlias("CEO"), "");
});



test("company alias generator adds brand alias from generic company suffix", () => {
  const aliases = generateCompanyAliases({ title: "智元机器人", summary: "智元机器人（AgiBot）是一家具身智能公司。" });
  assert(aliases.includes("智元"));
  assert(aliases.includes("AgiBot"));
  assert(!aliases.includes("机器人"));
});

test("company alias generator rejects urls and domains from website fields", () => {
  const aliases = generateCompanyAliases({
    title: "月之暗面",
    summary: "官网：www.moonshot.cn，英文名：Moonshot AI。",
    companyIntroData: {
      basicInfo: {
        公司名称: "北京月之暗面科技有限公司",
        "官网 / 产品链接": "https://www.moonshot.cn"
      }
    },
    companyIntro: "1. 公司基本信息\n官网 / 产品链接：https://www.moonshot.cn\n英文名：Moonshot AI"
  });

  assert(aliases.includes("Moonshot AI"));
  assert(!aliases.includes("www.moonshot.cn"));
  assert(!aliases.includes("moonshot.cn"));
  assert(!aliases.some(value => value === "https://www.moonshot.cn"));
  assert.equal(isUsefulCompanyAlias("https://www.stepfun.com/"), false);
  assert.equal(isUsefulCompanyAlias("stepfun.com"), false);
  assert.equal(isUrlOrDomainAlias("www.kokoni.ltd"), true);
});

test("company alias generator rejects sentence fragments", () => {
  const aliases = generateCompanyAliases({
    title: "智谱AI",
    companyAliases: ["智谱AI是全球首家以通用人工智能", "智谱AI是全球首家以通用人工", "AGI"],
    summary: "智谱AI是全球首家以通用人工智能（AGI）基座模型为核心业务的上市公司。",
    companyIntro: "智谱AI是一家以通用人工智能（AGI）基座模型为核心业务的上市公司。产品包括智谱清言、ChatGLM、GLM。"
  });

  assert(!aliases.includes("智谱AI是全球首家以通用人工智能"));
  assert(!aliases.includes("智谱AI是全球首家以通用人工"));
  assert(!aliases.includes("AGI"));
});

test("company lookup normalization strips location and company suffixes", () => {
  assert.equal(normalizeCompanyLookupName("北京星辰天合科技股份有限公司"), normalizeCompanyLookupName("星辰天合"));
  assert.notEqual(normalizeCompanyLookupName("Omen AI Inc."), normalizeCompanyLookupName("Omen AI"));
  assert.notEqual(normalizeCompanyLookupName("Acme Corporation"), normalizeCompanyLookupName("Acme"));
  assert.equal(normalizeCompanyLookupName("https://www.xsky.com"), "xsky");
});

test("Feishu and QA reject ambiguous aliases without selecting by storage order or falling back to a draft", () => {
  const { findCompanyRecord, findCompanyMentionRecord } = require("../connectors/feishu/company-records.js");
  const { resolveDirectCompanyLookup, resolveQuestionCompanyEntry } = require("../qa/company-resolver.js");
  const companies = ["北辰科技", "南星信息"].map(title => ({
    title, type: "公司", status: "已发布", companyAliases: ["StarlinkX"]
  }));
  for (const entries of [companies, [...companies].reverse()]) {
    const state = { entries, drafts: [{ title: "StarlinkX", type: "公司" }] };
    assert.equal(findCompanyRecord(state, "StarlinkX"), null);
    assert.equal(findCompanyMentionRecord(state, "StarlinkX 的业务"), null);
    assert.equal(resolveDirectCompanyLookup(state, "StarlinkX"), null);
    assert.equal(resolveQuestionCompanyEntry(state, "StarlinkX 的业务"), null);
    const exact = { title: "StarlinkX", type: "公司", status: "已发布" };
    state.entries = [...entries, exact];
    assert.equal(resolveDirectCompanyLookup(state, "StarlinkX"), exact);
    assert.equal(findCompanyRecord(state, "StarlinkX").item, exact);
  }
});
