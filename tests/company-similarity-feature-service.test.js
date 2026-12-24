"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildCompanySimilarityFeatures,
  resolvePrimaryCategory,
  tokenize
} = require("../company-similarity/company-similarity-feature-service.js");

test("company similarity feature service builds canonical comparison features", () => {
  const features = buildCompanySimilarityFeatures({
    directoryCategories: [
      { level1: "企业服务", level2: "数据智能" },
      { level1: "先进制造", level2: "机器人" }
    ],
    sections: {
      投资领域: "先进制造 / 机器人",
      核心业务: "工业机器人运动控制平台",
      产品与服务: "机器人控制器与智能产线",
      商业模式: "销售控制器并收取软件订阅费"
    },
    companyIntroData: {
      basicInfo: { 公司阶段: " 成长期 " }
    }
  });

  assert.deepEqual(features.categories, [
    "企业服务 / 数据智能",
    "先进制造 / 机器人"
  ]);
  assert.equal(features.primaryCategory, "先进制造 / 机器人");
  assert.equal(features.stage, "成长期");
  assert.ok(features.productTerms.includes("控制器"));
  assert.ok(features.businessTerms.length > 0);
  assert.ok(Array.isArray(features.productLanes));
  assert.ok(Array.isArray(features.marketLayers));
});

test("company similarity feature service normalizes empty and noisy tokens", () => {
  assert.deepEqual(tokenize(""), []);
  assert.equal(tokenize("公司 提供 AI 平台 2026").includes("公司"), false);
  assert.equal(tokenize("公司 提供 AI 平台 2026").includes("2026"), false);
  assert.deepEqual(tokenize("旗下 过去 Fast 500 2亿美元"), []);
  assert.equal(resolvePrimaryCategory([], {}, []), "");
});
