const test = require("node:test");
const assert = require("node:assert/strict");
const {
  companyNamesBrandOrLegalEquivalent,
  companyNamesExactOrSafeNested
} = require("../company/model/company-name-match-utils.js");

test("company name matcher preserves exact domain brand matching without prefix collisions", () => {
  assert.equal(companyNamesExactOrSafeNested("Super.com", "Super"), true);
  assert.equal(companyNamesExactOrSafeNested("Super.com", "SuperPlane"), false);
  assert.equal(companyNamesExactOrSafeNested("XSKY", "https://www.xsky.com"), true);
});

test("company name matcher only accepts known ASCII company suffixes", () => {
  assert.equal(companyNamesExactOrSafeNested("Omen AI", "Omen AI Inc."), true);
  assert.equal(companyNamesExactOrSafeNested("Acme", "Acme Holdings"), true);
  assert.equal(companyNamesExactOrSafeNested("Super", "SuperPlane"), false);
});

test("company name matcher recognizes a distinctive brand inside a Chinese legal name", () => {
  assert.equal(companyNamesBrandOrLegalEquivalent("杉岩数据", "深圳市杉岩数据技术有限公司"), true);
  assert.equal(companyNamesBrandOrLegalEquivalent("蚂蚁动力", "江苏蚂蚁动力科技有限公司"), true);
  assert.equal(companyNamesBrandOrLegalEquivalent("智推时代", "上海小哥引擎"), false);
});
