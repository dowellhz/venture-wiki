"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const companyPublic = require("../company/public.js");

test("Company public boundary exposes stable section synchronization", () => {
  assert.equal(typeof companyPublic.createCompanyModelAnalysisCapabilities, "function");
  assert.equal(typeof companyPublic.createResearchAgentService, "function");
  assert.equal(typeof companyPublic.syncCompanySectionsFromIntroData, "function");
  const sections = companyPublic.syncCompanySectionsFromIntroData({}, {
    basicInfo: { 所属行业: "人工智能" }
  });
  assert.equal(sections.投资领域, "人工智能");
});
