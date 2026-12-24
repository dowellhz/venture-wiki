"use strict";

const fullIndustryBody = "# 摘要\n\n完整行业研究正文。\n\n# 正文\n\n行业趋势和公司样本。";
const fullSpeedBody = "# 摘要\n\n完整速递正文。\n\n# 本周融资\n\n融资事件列表。";

function createLegacyIndustryEntry(overrides = {}) {
  return {
    id: "entry_legacy_industry",
    title: "具身智能行业研究",
    type: "行业",
    status: "已发布",
    summary: "行业摘要",
    sourceIds: null,
    ...overrides
  };
}

function createLegacySpeedEntry(overrides = {}) {
  return {
    id: "entry_legacy_speed",
    title: "本周投融资速递",
    type: "速递",
    status: "已发布",
    summary: "速递摘要",
    renderMode: "",
    sourceIds: "src_speed",
    ...overrides
  };
}

function createIndustryReportRecord(overrides = {}) {
  return {
    id: "industry_report_entry_legacy_industry",
    entryId: "entry_legacy_industry",
    title: "具身智能行业研究",
    researchTemplate: "industry_overview",
    status: "已发布",
    reportRef: "objects/entries/entry_legacy_industry/companyIntro.md",
    reportPreview: fullIndustryBody.slice(0, 500),
    reportBytes: Buffer.byteLength(fullIndustryBody),
    data: {
      renderMode: "markdown",
      sourceIds: ["src_industry"],
      sections: { 摘要: "完整行业研究正文。" }
    },
    ...overrides
  };
}

function createSpeedReportRecord(overrides = {}) {
  return {
    id: "industry_report_entry_legacy_speed",
    entryId: "entry_legacy_speed",
    title: "本周投融资速递",
    researchTemplate: "weekly_financing",
    status: "已发布",
    reportRef: "objects/entries/entry_legacy_speed/companyIntro.md",
    reportPreview: fullSpeedBody.slice(0, 500),
    reportBytes: Buffer.byteLength(fullSpeedBody),
    data: {
      renderMode: "markdown",
      sourceIds: ["src_speed"],
      sections: {}
    },
    ...overrides
  };
}

module.exports = {
  fullIndustryBody,
  fullSpeedBody,
  createLegacyIndustryEntry,
  createLegacySpeedEntry,
  createIndustryReportRecord,
  createSpeedReportRecord
};
