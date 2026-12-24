"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  constrainPublishedCompanyRemediation,
  constrainRegenerationDraftData
} = require("../entry/entry-targeted-regeneration-merge.js");

function buildEntry() {
  const companyIntro = [
    "1. 一句话简介",
    "Acme 是一家企业软件公司。",
    "",
    "2. 公司基本信息",
    "公司成立于 2018 年，总部位于上海。",
    "",
    "3. 产品与服务",
    "公司提供企业数据平台、工作流产品和实施服务。"
  ].join("\n").repeat(12);
  return {
    id: "entry_1",
    type: "公司",
    title: "Acme",
    summary: "Acme 是一家企业软件公司。",
    companyIntro,
    companyIntroData: {
      oneLine: { content: "Acme 是一家企业软件公司。" }
    },
    sections: {
      公司简介: "Acme 是一家企业软件公司。",
      核心业务: "公司提供企业数据平台、工作流产品和实施服务。"
    },
    formattedSections: {},
    fieldEvidence: [],
    sourceIds: []
  };
}

test("targeted draft keeps a complete company introduction when AI returns only one line", () => {
  const baseline = buildEntry();
  const draft = constrainRegenerationDraftData({
    entry: baseline,
    targetSections: ["公司简介"],
    draftData: {
      companyIntro: "Acme 为企业提供数据平台。",
      companyIntroData: {
        oneLine: { content: "Acme 为企业提供数据平台。" }
      },
      selectedSections: {
        公司简介: "Acme 为企业提供数据平台。"
      }
    }
  });

  assert.equal(draft.companyIntro, baseline.companyIntro);
  assert.equal(draft.selectedSections.公司简介, "Acme 为企业提供数据平台。");
  assert.equal(
    draft.targetedMergeDecisions.find((item) => item.field === "完整公司介绍").reason,
    "content_shrink"
  );
});

test("published auto remediation cannot replace a complete introduction with its one-line section", () => {
  const baseline = buildEntry();
  const entry = {
    ...buildEntry(),
    companyIntro: "Acme 为企业提供数据平台。",
    companyIntroData: {
      oneLine: { content: "Acme 为企业提供数据平台。" }
    },
    sections: {
      ...buildEntry().sections,
      公司简介: "Acme 为企业提供数据平台。"
    }
  };

  constrainPublishedCompanyRemediation({
    baseline,
    entry,
    targetSections: ["公司简介"],
    companyProfileV2Options: { mode: "write" }
  });

  assert.equal(entry.companyIntro, baseline.companyIntro);
  assert.equal(entry.sections.公司简介, "Acme 为企业提供数据平台。");
  assert.equal(entry.companyIntroData.oneLine.content, "Acme 为企业提供数据平台。");
});

test("targeted remediation still accepts a genuinely fuller company introduction", () => {
  const baseline = buildEntry();
  const expanded = `${baseline.companyIntro}\n\n4. 经营进展\n公司已经服务超过 100 家客户。`;
  const entry = {
    ...buildEntry(),
    companyIntro: expanded
  };

  constrainPublishedCompanyRemediation({
    baseline,
    entry,
    targetSections: ["公司简介"],
    companyProfileV2Options: { mode: "write" }
  });

  assert.equal(entry.companyIntro, expanded);
});
