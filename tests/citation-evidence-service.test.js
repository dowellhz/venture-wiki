const test = require("node:test");
const assert = require("node:assert/strict");
const { createCitationEvidenceService, extractEntryClaims } = require("../quality/citation-evidence-service.js");

test("buildEntryCitations creates verifiable source quotes for entry claims", () => {
  const service = createCitationEvidenceService();
  const entry = {
    title: "测试公司",
    summary: "测试公司成立于2020年，主要提供数据平台。",
    companyIntro: "测试公司服务企业客户，产品覆盖数据治理和数据分析。",
    sections: { CEO: "创始人张三毕业于清华大学。" }
  };
  const sources = [{
    id: "src1",
    title: "测试资料",
    parsedText: "测试公司成立于2020年，主要提供数据平台。测试公司服务企业客户，产品覆盖数据治理和数据分析。创始人张三毕业于清华大学。"
  }];

  const citations = service.buildEntryCitations(entry, sources);
  const values = Object.values(citations);

  assert.ok(values.length >= 2);
  assert.equal(values.every((item) => sources[0].parsedText.includes(item.quote)), true);
  assert.equal(service.verifyEntryCitations({ ...entry, citations }, sources).every((item) => item.ok), true);
});

test("extractEntryClaims ignores empty and missing-info fields", () => {
  const claims = extractEntryClaims({
    summary: "暂无。",
    companyIntro: "公司介绍",
    sections: { CEO: "王潜，首席执行官。" }
  });

  assert.deepEqual(claims.map((item) => item.text), ["王潜，首席执行官。"]);
});

test("citation evidence treats research citations as source markers", () => {
  const service = createCitationEvidenceService();
  const entry = {
    title: "测试公司",
    summary: "测试公司完成数亿元A轮融资，资金将用于产品研发和市场拓展。[R1]",
    sections: {}
  };
  const sources = [{
    id: "src1",
    title: "测试资料",
    parsedText: "测试公司完成数亿元A轮融资，资金将用于产品研发和市场拓展。"
  }];

  const citations = service.buildEntryCitations(entry, sources);

  assert.ok(Object.keys(citations).length >= 1);
  assert.equal(Object.values(citations).every((item) => sources[0].parsedText.includes(item.quote)), true);
});
