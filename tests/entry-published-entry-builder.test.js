"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createEntryPublishedEntryBuilder
} = require("../entry/entry-published-entry-builder.js");
const {
  COMPANY_PROFILE_CORE_SECTIONS
} = require("../shared-company/company-profile-section-contract.js");

test("published company entry stores profile v2 after final evidence is built", () => {
  const now = () => "2026-07-25T10:00:00.000Z";
  const builder = createEntryPublishedEntryBuilder({
    id: (prefix) => `${prefix}-1`,
    now,
    companyEvidenceService: {
      buildFieldEvidence: () => [{
        fieldKey: "sections.公司定位",
        fieldLabel: "公司定位",
        status: "verified",
        confidence: 0.9,
        sources: [{
          sourceId: "source-1",
          sourcePath: "https://example.com/about",
          quote: "企业协作软件提供商"
        }]
      }]
    }
  });
  const entry = builder.buildPublishedEntryFromDraft({
    draft: { createdAt: "2026-07-24T10:00:00.000Z" },
    normalizedDraft: {
      tags: ["AI 草稿", "企业软件"],
      sourceIds: ["source-1"],
      fieldEvidence: []
    },
    draftSources: [{ id: "source-1", createdAt: "2026-07-24T09:00:00.000Z" }],
    repo: {},
    reviewer: "自动审核",
    reason: "自动确认",
    title: "示例科技",
    type: "公司",
    summary: "示例科技是一家企业协作软件公司。",
    companyIntro: "示例科技是一家企业协作软件公司。",
    companyIntroData: {
      positioning: { content: "企业协作软件提供商。" },
      products: { content: "提供协作工作台。" }
    },
    sections: { 公司简介: "示例科技是一家企业协作软件公司。" },
    effectiveFormattedSections: {},
    renderMode: "",
    researchTemplate: ""
  });

  assert.equal(entry.companyProfile.schemaVersion, 2);
  assert.equal(entry.companyProfileQuality.blocking, false);
  assert.equal(entry.companyProfile.business.positioning.status, "verified");
  assert.equal(entry.companyProfile.business.positioning.sourceRefs[0].sourceId, "source-1");
  assert.deepEqual(COMPANY_PROFILE_CORE_SECTIONS.filter((section) => !(section in entry.sections)), []);
  assert.equal(entry.sections.公司定位, "企业协作软件提供商。");
  assert.equal(entry.sections.产品与服务, "提供协作工作台。");
});

test("published company entry respects off and shadow profile modes", () => {
  const drift = [];
  const common = {
    id: (prefix) => `${prefix}-mode`,
    now: () => "2026-07-25T10:00:00.000Z"
  };
  const payload = {
    draft: { createdAt: "2026-07-24T10:00:00.000Z" },
    normalizedDraft: { tags: [], sourceIds: [], fieldEvidence: [] },
    draftSources: [],
    repo: {},
    reviewer: "自动审核",
    reason: "自动确认",
    title: "模式公司",
    type: "公司",
    summary: "模式公司提供企业软件。",
    companyIntro: "模式公司提供企业软件。",
    companyIntroData: { products: { content: "企业软件平台。" } },
    sections: { 公司简介: "模式公司提供企业软件。" },
    effectiveFormattedSections: {},
    renderMode: "",
    researchTemplate: ""
  };
  const off = createEntryPublishedEntryBuilder({
    ...common,
    companyProfileV2Options: { mode: "off" }
  }).buildPublishedEntryFromDraft(payload);
  const shadow = createEntryPublishedEntryBuilder({
    ...common,
    companyProfileV2Options: {
      mode: "shadow",
      recordShadowDrift: (report) => drift.push(report)
    }
  }).buildPublishedEntryFromDraft(payload);

  assert.equal(off.companyProfile, undefined);
  assert.equal(shadow.companyProfile, undefined);
  assert.equal(off.sections.产品与服务, undefined);
  assert.equal(shadow.sections.产品与服务, undefined);
  assert.equal(drift.length, 1);
  assert.equal(drift[0].entryId, "entry-mode");
});
