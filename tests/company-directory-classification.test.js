"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const {
  buildUnclassifiedCompanyDirectoryClassification,
  normalizeCompanyDirectoryClassification,
  resolveCompanyDirectoryClassificationStatus,
  readPrimaryCompanyDirectoryCategory
} = require("../shared/company-directory-classification.js");

test("company directory classification accepts only taxonomy-backed categories", () => {
  const company = { id: "blue_origin", title: "Blue Origin", summary: "可重复使用航天器公司" };
  const classification = normalizeCompanyDirectoryClassification({
    method: "ai",
    categories: [
      { level1: "航空航天与低空经济", level2: "商业航天", confidence: 0.98, reason: "主营航天器" },
      { level1: "法律科技", level2: "合同", confidence: 1, reason: "非法类目" }
    ]
  }, company, investmentFieldTaxonomy, { refreshSignatures: true, classifiedAt: "2026-07-14T00:00:00.000Z" });

  assert.equal(classification.version, 2);
  assert.equal(classification.categories.length, 1);
  assert.equal(classification.categories[0].level1, "航空航天与低空经济");
  assert.equal(readPrimaryCompanyDirectoryCategory({ ...company, directoryCategoryClassification: classification }, investmentFieldTaxonomy), "航空航天与低空经济");
});

test("company directory classification expires when business evidence changes", () => {
  const company = { id: "positron", title: "Positron", summary: "AI 推理芯片公司" };
  const classification = normalizeCompanyDirectoryClassification({
    method: "ai",
    categories: [{ level1: "半导体与硬件", level2: "AI 芯片", confidence: 0.97, reason: "销售推理芯片" }]
  }, company, investmentFieldTaxonomy, { refreshSignatures: true });

  assert.equal(readPrimaryCompanyDirectoryCategory({ ...company, directoryCategoryClassification: classification }, investmentFieldTaxonomy), "半导体与硬件");
  assert.equal(readPrimaryCompanyDirectoryCategory({ ...company, summary: "业务已变更", directoryCategoryClassification: classification }, investmentFieldTaxonomy), "其他");
});

test("additive taxonomy changes preserve classifications whose categories remain valid", () => {
  const previousTaxonomy = investmentFieldTaxonomy.filter((item) => item.level1 !== "量子科技");
  const company = { id: "positron", title: "Positron", summary: "AI 推理芯片公司" };
  const classification = normalizeCompanyDirectoryClassification({
    method: "ai",
    categories: [{ level1: "半导体与硬件", level2: "AI 芯片", confidence: 0.97, reason: "销售推理芯片" }]
  }, company, previousTaxonomy, { refreshSignatures: true });

  assert.equal(readPrimaryCompanyDirectoryCategory({ ...company, directoryCategoryClassification: classification }, investmentFieldTaxonomy), "半导体与硬件");
  assert.equal(readPrimaryCompanyDirectoryCategory({ ...company, directoryCategoryClassification: classification }, [
    { level1: "量子科技", level2: ["量子计算"] }
  ]), "其他");
});

test("shared taxonomy supports quantum technology child tracks for Chinese and overseas companies", () => {
  const company = { id: "oratomic", title: "Oratomic", summary: "中性原子容错量子计算机公司" };
  const classification = normalizeCompanyDirectoryClassification({
    method: "ai",
    categories: [{ level1: "量子科技", level2: "量子计算", confidence: 0.98, reason: "主营容错量子计算机" }]
  }, company, investmentFieldTaxonomy, { refreshSignatures: true });

  assert.deepEqual(
    investmentFieldTaxonomy.find((item) => item.level1 === "量子科技"),
    {
      level1: "量子科技",
      level2: ["量子计算", "量子通信与安全", "量子精密测量与传感", "量子器件与基础设施"]
    }
  );
  assert.equal(readPrimaryCompanyDirectoryCategory({ ...company, directoryCategoryClassification: classification }, investmentFieldTaxonomy), "量子科技");
});

test("shared taxonomy includes governed child categories discovered by the company audit", () => {
  const expected = new Map([
    ["半导体与硬件", "半导体材料"],
    ["企业服务", "数据存储"],
    ["汽车与出行", "汽车零部件"],
    ["先进制造", "超导磁体与强磁场系统"],
    ["新能源与双碳", "地热能源"],
    ["文娱与内容", "文旅运营"],
    ["房地产与城市科技", "地产开发服务"]
  ]);

  for (const [level1, level2] of expected) {
    assert.ok(investmentFieldTaxonomy.find((item) => item.level1 === level1)?.level2.includes(level2));
  }
  for (const [level1, level2] of [
    ["企业服务", "网络安全"],
    ["企业服务", "电信服务"],
    ["新能源与双碳", "核能"],
    ["新能源与双碳", "天然气发电"],
    ["新能源与双碳", "环保与资源循环"],
    ["文娱与内容", "文化服务"],
    ["国防与安全", "国防科技"],
    ["国防与安全", "防空与反制"],
    ["国防与安全", "军用通信与导航"],
    ["国防与安全", "无人作战系统"]
  ]) {
    assert.ok(investmentFieldTaxonomy.find((item) => item.level1 === level1)?.level2.includes(level2));
  }
  assert.equal(investmentFieldTaxonomy.find((item) => item.level1 === "其他")?.level2.includes("国防科技"), false);
});

test("unclassified company uses the canonical other category", () => {
  const company = { id: "unknown", title: "Unknown" };
  const classification = buildUnclassifiedCompanyDirectoryClassification(company, investmentFieldTaxonomy, {
    reason: "证据不足"
  });

  assert.equal(classification.method, "unclassified");
  assert.deepEqual(classification.categories[0], {
    level1: "其他",
    level2: "未明确领域",
    confidence: 0,
    reason: "证据不足"
  });
});

test("company directory status distinguishes pending, missing, stale, and explicit unclassified", () => {
  const company = { id: "status_company", title: "状态公司", summary: "主营企业软件" };
  const unclassified = buildUnclassifiedCompanyDirectoryClassification(company, investmentFieldTaxonomy);
  const stale = { ...unclassified, method: "ai", sourceSignature: "stale_signature" };

  assert.equal(resolveCompanyDirectoryClassificationStatus({ ...company, directoryCategoryStatus: "pending" }, investmentFieldTaxonomy), "pending");
  assert.equal(resolveCompanyDirectoryClassificationStatus(company, investmentFieldTaxonomy), "missing");
  assert.equal(resolveCompanyDirectoryClassificationStatus({ ...company, directoryCategoryClassification: stale }, investmentFieldTaxonomy), "stale");
  assert.equal(resolveCompanyDirectoryClassificationStatus({ ...company, directoryCategoryClassification: unclassified }, investmentFieldTaxonomy), "unclassified");
});

test("unclassified company can preserve a governed child-category gap proposal", () => {
  const company = { id: "cross_border", title: "跨境服务公司" };
  const classification = normalizeCompanyDirectoryClassification({
    method: "unclassified",
    categories: [{ level1: "其他", level2: "未明确领域", confidence: 0, reason: "没有适合子类" }],
    taxonomyGap: {
      level1: "金融科技",
      proposedLevel2: "跨境支付",
      confidence: 0.91,
      reason: "主营跨境收付款服务"
    }
  }, company, investmentFieldTaxonomy, { refreshSignatures: true });

  assert.equal(classification.taxonomyGap.proposedLevel2, "跨境支付");
});
