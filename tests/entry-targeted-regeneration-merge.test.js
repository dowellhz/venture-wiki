"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  constrainPublishedCompanyRemediation,
  constrainRegenerationDraftData,
  resolveTargetSections
} = require("../entry/entry-targeted-regeneration-merge.js");
const {
  getCompanyDirectoryClassificationSignature
} = require("../shared/company-investment-category-matcher.js");
const {
  buildRegenerationAnalysisContext
} = require("../entry/entry-regeneration-command.js");

function buildEntry() {
  return {
    id: "entry_1",
    type: "公司",
    title: "Acme",
    companyAliases: ["Acme Ltd."],
    summary: "Original summary",
    companyIntro: "Original introduction",
    companyIntroData: { officialName: "Acme Ltd." },
    sections: {
      公司定位: "Original positioning remains unchanged.",
      产品与服务: "",
      经营进展: "Original progress remains unchanged."
    },
    formattedSections: {
      经营进展: { narrative: "original" }
    },
    fieldEvidence: [
      { field: "公司定位", status: "accepted", sources: [{ sourceId: "old-positioning" }] },
      { field: "产品与服务", status: "weak", sources: [] }
    ],
    citations: {
      c1: { id: "c1", target: "sections.公司定位", claim: "old positioning" }
    },
    sourceIds: ["source_old"],
    tags: ["公司"],
    updatedAt: "2026-07-26T00:00:00.000Z"
  };
}

test("targeted regeneration draft keeps all non-target company content", () => {
  const entry = buildEntry();
  const draft = constrainRegenerationDraftData({
    entry,
    targetSections: ["产品与服务"],
    draftData: {
      summary: "Rewritten summary",
      companyIntro: "Rewritten introduction",
      companyIntroData: {
        officialName: "Wrong replacement",
        products: { content: "Acme provides a verified enterprise product suite." }
      },
      selectedSections: {
        公司定位: "",
        产品与服务: "",
        经营进展: ""
      },
      formattedSections: {
        产品与服务: { narrative: "new product" },
        经营进展: { narrative: "wrong progress" }
      },
      fieldEvidence: [
        { field: "公司定位", status: "weak", sources: [] },
        { field: "产品与服务", status: "accepted", sources: [{ sourceId: "new-product" }] }
      ]
    }
  });

  assert.equal(draft.summary, entry.summary);
  assert.equal(draft.companyIntro, entry.companyIntro);
  assert.equal(draft.companyIntroData.officialName, entry.companyIntroData.officialName);
  assert.equal(
    draft.companyIntroData.products.content,
    "Acme provides a verified enterprise product suite."
  );
  assert.equal(draft.selectedSections.公司定位, entry.sections.公司定位);
  assert.equal(draft.selectedSections.经营进展, entry.sections.经营进展);
  assert.equal(draft.selectedSections.产品与服务, "Acme provides a verified enterprise product suite.");
  assert.deepEqual(draft.formattedSections.经营进展, entry.formattedSections.经营进展);
  assert.equal(draft.fieldEvidence.find((item) => item.field === "产品与服务").status, "accepted");
});

test("published remediation guard restores non-target changes after approval normalization", () => {
  const baseline = buildEntry();
  const entry = {
    ...buildEntry(),
    companyAliases: ["Wrong alias"],
    tags: ["公司", "AI 草稿", "重新生成"],
    sourceIds: ["source_new"],
    summary: "Unexpected rewritten summary",
    companyIntro: "Unexpected rewritten introduction",
    companyIntroData: { officialName: "Wrong replacement" },
    sections: {
      公司定位: "",
      产品与服务: "Acme provides a verified enterprise product suite.",
      经营进展: ""
    },
    formattedSections: {
      产品与服务: { narrative: "new product" },
      经营进展: { narrative: "wrong progress" }
    },
    fieldEvidence: [
      { field: "公司定位", status: "weak", sources: [] },
      { field: "产品与服务", status: "accepted", sources: [{ sourceId: "new-product" }] }
    ],
    citations: {
      c1: { id: "c1", target: "sections.公司定位", claim: "rewritten positioning" },
      c2: { id: "c2", target: "sections.产品与服务", claim: "new product" }
    }
  };

  constrainPublishedCompanyRemediation({
    baseline,
    entry,
    targetSections: ["产品与服务"],
    companyProfileV2Options: { mode: "write" }
  });

  assert.equal(entry.summary, baseline.summary);
  assert.equal(entry.companyIntro, baseline.companyIntro);
  assert.deepEqual(entry.companyIntroData, baseline.companyIntroData);
  assert.equal(entry.sections.公司定位, baseline.sections.公司定位);
  assert.equal(entry.sections.经营进展, baseline.sections.经营进展);
  assert.equal(entry.sections.产品与服务, "Acme provides a verified enterprise product suite.");
  assert.deepEqual(entry.formattedSections.经营进展, baseline.formattedSections.经营进展);
  assert.equal(entry.citations.c1.claim, "old positioning");
  assert.equal(Object.values(entry.citations).some((citation) => citation.claim === "new product"), true);
  assert.deepEqual(entry.companyAliases, baseline.companyAliases);
  assert.deepEqual(entry.tags, baseline.tags);
  assert.deepEqual(entry.sourceIds, ["source_old", "source_new"]);
  assert.equal(entry.companyProfile.schemaVersion, 2);
});

test("published remediation guard drops regenerated source links when no target field is accepted", () => {
  const baseline = buildEntry();
  const entry = {
    ...buildEntry(),
    sections: {
      公司定位: "",
      产品与服务: "",
      经营进展: ""
    },
    sourceIds: ["source_old", "source_unused"],
    tags: ["公司", "重新生成"]
  };

  constrainPublishedCompanyRemediation({
    baseline,
    entry,
    targetSections: ["产品与服务"],
    companyProfileV2Options: { mode: "write" }
  });

  assert.deepEqual(entry.sourceIds, baseline.sourceIds);
  assert.deepEqual(entry.tags, baseline.tags);
  assert.equal(entry.sections.公司定位, baseline.sections.公司定位);
  assert.equal(entry.sections.经营进展, baseline.sections.经营进展);
});

test("targeted remediation can clear weak unsupported leadership without shrinking other content", () => {
  const baseline = {
    ...buildEntry(),
    companyIntroData: {
      basicInfo: { CEO: "胡波" },
      foundingTeam: { content: "胡波，法定代表人" }
    },
    sections: {
      ...buildEntry().sections,
      CEO: "胡波",
      创始团队: "胡波，法定代表人",
      核心业务: "已有完整核心业务正文。".repeat(20)
    },
    fieldEvidence: [{
      fieldKey: "sections.CEO",
      fieldLabel: "CEO",
      status: "weak",
      sources: []
    }, {
      fieldKey: "sections.创始团队",
      fieldLabel: "创始团队",
      status: "pending",
      sources: [{ sourceId: "src_current_1", sourceTrust: "current_snapshot" }]
    }]
  };
  const draft = constrainRegenerationDraftData({
    entry: baseline,
    targetSections: ["CEO", "创始团队"],
    draftData: {
      summary: "不应替换摘要",
      companyIntro: "不应替换公司介绍",
      companyIntroData: {},
      selectedSections: { CEO: "", 创始团队: "", 核心业务: "" },
      formattedSections: {},
      fieldEvidence: []
    }
  });

  assert.equal(draft.selectedSections.CEO, "");
  assert.equal(draft.selectedSections.创始团队, "");
  assert.equal(draft.companyIntroData.basicInfo.CEO, "");
  assert.equal(draft.companyIntroData.foundingTeam, "");
  assert.equal(draft.selectedSections.核心业务, baseline.sections.核心业务);
  assert.equal(draft.summary, baseline.summary);
  assert.equal(draft.companyIntro, baseline.companyIntro);
});

test("published remediation preserves explicit empty targets after generic merge and syncs financing", () => {
  const repeated = "公司持续推进产品研发并拓展客户合作。".repeat(20);
  const baseline = {
    ...buildEntry(),
    companyIntroData: {
      basicInfo: { CEO: "胡波" },
      foundingTeam: { content: "胡波，法定代表人" },
      financing: {
        rounds: [{ date: "2026年7月26日", round: "A+轮", investors: "测试基金" }]
      }
    },
    sections: {
      ...buildEntry().sections,
      CEO: "胡波",
      创始团队: "胡波，法定代表人",
      经营进展: repeated,
      观点: repeated,
      本轮融资: "| 时间 | 轮次 | 投资方 |\n| --- | --- | --- |\n| 2026年7月26日 | A+轮 | 测试基金 |"
    },
    fieldEvidence: [{
      fieldKey: "sections.CEO",
      status: "weak",
      sources: []
    }, {
      fieldKey: "sections.创始团队",
      status: "pending",
      sources: []
    }]
  };
  const entryAfterGenericMerge = JSON.parse(JSON.stringify(baseline));
  const targetedSource = {
    companyIntroData: {
      basicInfo: { CEO: "" },
      foundingTeam: { content: "" },
      financing: {
        rounds: [{ date: "", round: "A+轮", investors: "测试基金" }]
      }
    },
    sections: {
      CEO: "",
      创始团队: "",
      观点: "",
      本轮融资: "| 时间 | 轮次 | 投资方 |\n| --- | --- | --- |\n| - | A+轮 | 测试基金 |"
    },
    formattedSections: {
      本轮融资: {
        kind: "financingData",
        section: "本轮融资",
        rounds: [{ date: "", round: "A+轮", investors: "测试基金" }]
      }
    },
    fieldEvidence: []
  };

  constrainPublishedCompanyRemediation({
    baseline,
    entry: entryAfterGenericMerge,
    targetedSource,
    targetSections: ["CEO", "创始团队", "观点", "本轮融资"],
    companyProfileV2Options: { mode: "write" }
  });

  assert.equal(entryAfterGenericMerge.sections.CEO, "");
  assert.equal(entryAfterGenericMerge.sections.创始团队, "");
  assert.equal(entryAfterGenericMerge.sections.观点, "");
  assert.equal(entryAfterGenericMerge.sections.经营进展, repeated);
  assert.equal(entryAfterGenericMerge.companyIntroData.basicInfo.CEO, "");
  assert.equal(entryAfterGenericMerge.companyIntroData.foundingTeam.content, "");
  assert.equal(entryAfterGenericMerge.companyIntroData.financing.rounds[0].date, "");
  assert.match(entryAfterGenericMerge.sections.本轮融资, /\| - \| A\+轮 \| 测试基金 \|/);
});

test("targeted remediation can replace a long duplicated opinion with a concise distinct judgment", () => {
  const repeated = "公司持续推进产品研发并拓展客户合作。".repeat(20);
  const baseline = {
    ...buildEntry(),
    sections: {
      ...buildEntry().sections,
      经营进展: repeated,
      观点: repeated,
      核心业务: "已有完整核心业务正文。".repeat(20)
    }
  };
  const draft = constrainRegenerationDraftData({
    entry: baseline,
    targetSections: ["观点"],
    draftData: {
      summary: "",
      companyIntro: "",
      companyIntroData: {},
      selectedSections: {
        观点: "公司具备细胞治疗全产业链能力，但临床转化周期与商业化兑现仍需持续观察。"
      },
      formattedSections: {},
      fieldEvidence: []
    }
  });

  assert.equal(
    draft.selectedSections.观点,
    "公司具备细胞治疗全产业链能力，但临床转化周期与商业化兑现仍需持续观察。"
  );
  assert.equal(draft.selectedSections.经营进展, repeated);
  assert.equal(draft.selectedSections.核心业务, baseline.sections.核心业务);
  assert.equal(
    draft.targetedMergeDecisions.find((item) => item.field === "观点").reason,
    "targeted_duplicate_rewrite"
  );
});

test("targeted remediation can clear only an unsupported duplicated opinion", () => {
  const repeated = "公司持续推进产品研发并拓展客户合作。".repeat(20);
  const baseline = {
    ...buildEntry(),
    sections: {
      ...buildEntry().sections,
      经营进展: repeated,
      观点: repeated,
      核心业务: "已有完整核心业务正文。".repeat(20)
    }
  };
  const draft = constrainRegenerationDraftData({
    entry: baseline,
    targetSections: ["观点"],
    draftData: {
      summary: "",
      companyIntro: "",
      companyIntroData: {},
      selectedSections: { 观点: "" },
      formattedSections: {},
      fieldEvidence: []
    }
  });

  assert.equal(draft.selectedSections.观点, "");
  assert.equal(draft.selectedSections.经营进展, repeated);
  assert.equal(draft.selectedSections.核心业务, baseline.sections.核心业务);
  assert.equal(
    draft.targetedMergeDecisions.find((item) => item.field === "观点").reason,
    "targeted_duplicate_clear"
  );
});

test("published remediation guard refreshes a corroborated classification after target content changes", () => {
  const companyTaxonomy = [{
    level1: "AI 与智能化",
    level2: ["大模型"]
  }];
  const baseline = {
    ...buildEntry(),
    summary: "Acme develops large language models.",
    sections: {
      ...buildEntry().sections,
      投资领域: "AI 与智能化 / 大模型"
    },
    companyIntroData: {
      basicInfo: { 投资领域: "AI 与智能化 / 大模型" }
    }
  };
  baseline.directoryCategoryClassification = {
    version: 2,
    method: "ai",
    model: "test-model",
    classifiedAt: "2026-07-26T00:00:00.000Z",
    sourceSignature: getCompanyDirectoryClassificationSignature(baseline),
    categories: [{
      level1: "AI 与智能化",
      level2: "大模型",
      confidence: 0.95,
      reason: "主营大模型"
    }]
  };
  const entry = {
    ...JSON.parse(JSON.stringify(baseline)),
    sections: {
      ...baseline.sections,
      产品与服务: "Acme released a new verified model API."
    }
  };

  constrainPublishedCompanyRemediation({
    baseline,
    entry,
    targetSections: ["产品与服务"],
    companyTaxonomy,
    companyProfileV2Options: { mode: "write" }
  });

  assert.equal(
    entry.directoryCategoryClassification.sourceSignature,
    getCompanyDirectoryClassificationSignature(entry)
  );
  assert.equal(entry.directoryCategoryClassification.categories[0].level2, "大模型");
  assert.equal(entry.sections.投资领域, "AI 与智能化 / 大模型");
});

test("target fields resolve from explicit payload before remediation plan", () => {
  assert.deepEqual(resolveTargetSections({
    targetFields: ["sections.产品与服务"],
    remediationPlan: { targetSections: ["经营进展"] }
  }), ["产品与服务"]);
});

test("regeneration analysis context restricts model generation to requested sections", () => {
  const baseContext = { actor: "test", reportProgress: () => {} };
  const targeted = buildRegenerationAnalysisContext(baseContext, {
    targetFields: ["sections.产品与服务"],
    remediationPlan: { targetSections: ["经营进展"] }
  });
  assert.equal(targeted.restrictAnalysisToTargetFields, true);
  assert.deepEqual(targeted.analysisTargetSections, ["产品与服务"]);
  assert.equal(targeted.actor, "test");
  assert.equal(
    buildRegenerationAnalysisContext(baseContext, {}),
    baseContext
  );
});
