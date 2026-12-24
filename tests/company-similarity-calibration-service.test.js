"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  calibrateMatchPercent,
  classifyMatchLevel
} = require("../company-similarity/company-similarity-calibration-service.js");

test("similarity calibration caps matches without an exact lane or competitor at 55 percent", () => {
  const percent = calibrateMatchPercent({
    dimensions: { industry: 1, product: 1, businessModel: 1 },
    matchedCategories: ["半导体与硬件 / 芯片设计"],
    productTerms: ["芯片", "销售", "客户", "方案"],
    businessTerms: ["直销", "定制"],
    hasExactLaneEvidence: false
  });

  assert.equal(percent, 55);
  assert.equal(classifyMatchLevel(percent), "medium");
});

test("similarity calibration keeps explicit competitors above the recommendation threshold", () => {
  const percent = calibrateMatchPercent({
    dimensions: {},
    competition: { explicit: true, mutual: false }
  });

  assert.equal(percent, 75);
  assert.equal(classifyMatchLevel(percent), "strong");
});

test("similarity calibration keeps an exact shared product lane recommendable", () => {
  const percent = calibrateMatchPercent({
    dimensions: { industry: 0.3, product: 0.2, businessModel: 0 },
    hasExactLaneEvidence: true,
    hasSharedProductLane: true
  });

  assert.equal(percent, 65);
  assert.equal(classifyMatchLevel(percent), "strong");
});
