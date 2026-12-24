"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { toSimplifiedChinese } = require("../shared/chinese-text-normalizer.js");

test("shared Chinese normalizer converts traditional issuer names for web search", () => {
  assert.equal(
    toSimplifiedChinese("深圳市愛德泰科技股份有限公司"),
    "深圳市爱德泰科技股份有限公司"
  );
  assert.equal(toSimplifiedChinese("公司發展歷程與財務資料"), "公司发展历程与财务资料");
});
