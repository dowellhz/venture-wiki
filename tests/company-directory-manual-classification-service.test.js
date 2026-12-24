"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createCompanyDirectoryManualClassificationService
} = require("../company/company-directory-manual-classification-service.js");

const taxonomy = [
  { level1: "海洋与船舶科技", level2: ["智能船舶"] },
  { level1: "其他", level2: ["未明确领域"] }
];

test("manual company directory classification validates and synchronizes the authoritative field", () => {
  const service = createCompanyDirectoryManualClassificationService({ now: () => "2026-07-22T10:00:00.000Z" });
  const result = service.build({
    id: "boat-1",
    type: "公司",
    title: "同舟智航",
    summary: "智能船舶系统提供商",
    sourceIds: ["source-1"],
    sections: { 投资领域: "机器人 / 无人系统", 核心业务: "船舶智能驾驶" }
  }, taxonomy, {
    level1: "海洋与船舶科技",
    level2: "智能船舶",
    reason: "主营船舶智能驾驶系统"
  });

  assert.equal(result.ok, true);
  assert.equal(result.investmentField, "海洋与船舶科技 / 智能船舶");
  assert.equal(result.entry.sections.投资领域, result.investmentField);
  assert.equal(result.classification.method, "manual");
  assert.deepEqual(result.classification.evidenceSourceIds, ["source-1"]);
  assert.equal(result.classification.classifiedAt, "2026-07-22T10:00:00.000Z");
});

test("manual company directory classification rejects categories outside the configured taxonomy", () => {
  const service = createCompanyDirectoryManualClassificationService();
  const result = service.build({ type: "公司", title: "测试公司" }, taxonomy, {
    level1: "机器人",
    level2: "无人系统"
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /不在当前分类树/);
});
