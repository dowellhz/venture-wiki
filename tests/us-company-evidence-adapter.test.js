const assert = require("node:assert/strict");
const test = require("node:test");
const { buildUsCompanyProfile } = require("../us-company/profile-builder.js");

test("US company profile evidence service reads native rawText sources", () => {
  const profile = buildUsCompanyProfile({
    id: "progress-ai",
    title: "Progress AI",
    oneLinerZh: "Progress AI 是一家企业 AI 平台公司。",
    sections: {
      经营进展: "Progress AI 发布企业平台并扩大客户合作。"
    }
  }, {
    sources: [{
      id: "source_official",
      title: "官网",
      url: "https://progress.ai/about",
      rawText: "Progress AI 发布企业平台并扩大客户合作。"
    }]
  });

  const progressEvidence = profile.fieldEvidence.find((item) => item.fieldKey === "sections.经营进展");

  assert.equal(progressEvidence?.status, "verified");
  assert.equal(progressEvidence.sources[0].sourceId, "source_official");
  assert.match(progressEvidence.sources[0].quote, /发布企业平台/);
});
