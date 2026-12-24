"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildCompanyDirectoryEntryProjection,
  resolveCompanyDirectoryStage
} = require("../company/company-directory-entry-projection.js");

test("company directory projection prefers a valid explicit financing stage", () => {
  const projection = buildCompanyDirectoryEntryProjection({
    title: "医疗机器人公司",
    type: "公司",
    status: "已发布",
    summary: "提供手术机器人。",
    companyAliases: ["Robot Co"],
    ingestedAt: "2026-08-20T00:00:00.000Z",
    companyIntroData: {
      basicInfo: { 公司阶段: "A轮" },
      financing: { rounds: [{ date: "2026年", round: "B轮" }] }
    }
  }, {
    categories: [{ level1: "医疗健康", level2: "医疗器械" }]
  });

  assert.equal(projection.companyStage, "A轮");
  assert.equal(projection.categoryLevel1, "医疗健康");
  assert.equal(projection.categoryLevel2, "医疗器械");
  assert.equal(projection.sortKey, "2026-08-20T00:00:00.000Z");
  assert.deepEqual(projection.listData.companyAliases, ["Robot Co"]);
  assert.equal(Object.hasOwn(projection.listData, "companyIntroData"), false);
});

test("company directory projection resolves the latest dated financing round", () => {
  assert.equal(resolveCompanyDirectoryStage({
    companyIntroData: {
      financing: {
        rounds: [
          { date: "2026年2月", round: "B轮" },
          { date: "2024年", round: "种子轮" },
          { date: "2025年6月", round: "A轮" }
        ]
      }
    }
  }), "B轮");
});
