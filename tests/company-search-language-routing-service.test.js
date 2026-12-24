"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  COMPANY_SEARCH_ROUTES,
  isEnglishCompanyName,
  resolveCompanySearchRoute
} = require("../company/research/company-search-language-routing-service.js");

test("English-only company names use the dedicated English search route", () => {
  for (const name of ["OpenAI", "Mistral AI", "xAI, Inc.", "H2O.ai", "３M Company"]) {
    assert.equal(isEnglishCompanyName(name), true, name);
    assert.equal(resolveCompanySearchRoute({
      material: { type: "公司", companyName: name }
    }), COMPANY_SEARCH_ROUTES.ENGLISH);
  }
});

test("Chinese and mixed company names stay on Chromium search", () => {
  for (const name of ["商汤医疗", "商汤 SenseTime", "北京 OpenAI 科技", "智谱AI", "株式会社"] ) {
    assert.equal(resolveCompanySearchRoute({
      material: { type: "公司", companyName: name }
    }), COMPANY_SEARCH_ROUTES.DEFAULT, name);
  }
});

test("US radar route remains authoritative over company-name language", () => {
  const route = resolveCompanySearchRoute({
    material: { type: "公司", companyName: "OpenAI", sourceType: "US公司雷达" },
    isUsCompanyRadarPayload: () => true
  });

  assert.equal(route, COMPANY_SEARCH_ROUTES.US_RADAR);
});

test("non-company material does not switch search providers", () => {
  assert.equal(resolveCompanySearchRoute({
    material: { type: "行业", companyName: "Artificial Intelligence" }
  }), COMPANY_SEARCH_ROUTES.DEFAULT);
});
