"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { mergeCompanyTaxonomyAdditions } = require("../company/company-taxonomy-addition-merge.js");

test("taxonomy addition merge expands only the selected category and preserves custom values", () => {
  const current = [
    { level1: "量子科技", level2: ["量子计算", "自定义量子赛道"] },
    { level1: "自定义一级分类", level2: ["自定义二级分类"] }
  ];
  const defaults = [
    { level1: "量子科技", level2: ["量子计算", "量子通信与安全", "量子精密测量与传感", "量子器件与基础设施"] },
    { level1: "AI 与智能化", level2: ["大模型"] }
  ];

  const merged = mergeCompanyTaxonomyAdditions(current, defaults, { level1: "量子科技" });

  assert.deepEqual(merged, [
    {
      level1: "量子科技",
      level2: ["量子计算", "自定义量子赛道", "量子通信与安全", "量子精密测量与传感", "量子器件与基础设施"]
    },
    { level1: "自定义一级分类", level2: ["自定义二级分类"] }
  ]);
  assert.deepEqual(
    mergeCompanyTaxonomyAdditions(merged, defaults, { level1: "量子科技" }),
    merged
  );
});

test("taxonomy addition merge can append a missing selected category", () => {
  const merged = mergeCompanyTaxonomyAdditions(
    [{ level1: "AI 与智能化", level2: ["大模型"] }],
    [{ level1: "量子科技", level2: ["量子计算", "量子通信与安全"] }],
    { level1: "量子科技" }
  );

  assert.deepEqual(merged, [
    { level1: "AI 与智能化", level2: ["大模型"] },
    { level1: "量子科技", level2: ["量子计算", "量子通信与安全"] }
  ]);
});

test("taxonomy addition merge restores the complete defaults when persisted config is empty", () => {
  const defaults = [
    { level1: "AI 与智能化", level2: ["大模型"] },
    { level1: "量子科技", level2: ["量子计算", "量子通信与安全"] },
    { level1: "其他", level2: ["未明确领域"] }
  ];

  assert.deepEqual(
    mergeCompanyTaxonomyAdditions([], defaults, { level1: "量子科技" }),
    defaults
  );
});
