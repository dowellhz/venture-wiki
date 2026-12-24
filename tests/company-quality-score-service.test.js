const test = require("node:test");
const assert = require("node:assert/strict");
const { computeCompanyCompletenessScore } = require("../company/quality/company-quality-score-service.js");

test("company completeness score ranks richer evidence-backed profiles above sparse profiles", () => {
  const sparse = computeCompanyCompletenessScore({
    draft: companyDraft({
      sections: sectionMap(7),
      evidence: evidenceList(5, 6),
      intro: "公司介绍".repeat(80)
    }),
    sources: [{ parsedText: "单一融资新闻正文".repeat(20) }]
  });
  const rich = computeCompanyCompletenessScore({
    draft: companyDraft({
      sections: sectionMap(12),
      evidence: evidenceList(10, 3),
      intro: "完整公司介绍".repeat(180)
    }),
    sources: [{
      parsedText: "融资新闻正文".repeat(20),
      publicPages: [{ rawText: "公司官网正文".repeat(20) }, { rawText: "可信媒体正文".repeat(20) }]
    }]
  });

  assert.ok(rich.score > sparse.score);
  assert.ok(rich.metrics.coveredSections > sparse.metrics.coveredSections);
  assert.ok(rich.metrics.verifiedEvidence > sparse.metrics.verifiedEvidence);
});

test("company completeness score does not count placeholders as section coverage", () => {
  const result = computeCompanyCompletenessScore({
    draft: companyDraft({
      sections: {
        公司简介: "当前来源未找到相关可确认信息，需补充材料或人工核验。",
        核心业务: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
      },
      evidence: [],
      intro: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
    }),
    sources: []
  });

  assert.equal(result.metrics.coveredSections, 0);
  assert.equal(result.metrics.evidenceDocuments, 0);
});

test("company completeness score preserves facts next to removable placeholder text", () => {
  const result = computeCompanyCompletenessScore({
    draft: companyDraft({
      sections: {
        核心业务: "测试公司提供企业知识管理产品。当前来源未找到相关可确认信息，需补充材料或人工核验。"
      },
      evidence: evidenceList(1, 0),
      intro: "测试公司是一家面向企业客户提供知识管理产品的软件公司。"
    }),
    sources: [{ parsedText: "测试公司提供企业知识管理产品。未披露具体收入数据。" }]
  });

  assert.equal(result.metrics.coveredSections, 2);
  assert.equal(result.metrics.evidenceDocuments, 1);
});

function companyDraft({ sections, evidence, intro }) {
  return {
    type: "公司",
    summary: "测试公司是一家面向企业客户提供智能化产品和服务的科技公司。",
    companyIntro: intro,
    companyIntroData: {
      oneLine: { content: "测试公司是一家面向企业客户提供智能化产品和服务的科技公司。" }
    },
    sections,
    fieldEvidence: evidence
  };
}

function sectionMap(count) {
  const names = ["公司简介", "投资领域", "CEO", "创始团队", "核心业务", "商业模式", "本轮融资", "融资历史", "财务与经营数据", "行业地位", "竞争对手", "近期动态", "风险与问题", "观点"];
  return Object.fromEntries(names.slice(0, count).map((name) => [name, `${name}已有来源支持的有效内容。`]));
}

function evidenceList(verified, weak) {
  return [
    ...Array.from({ length: verified }, (_, index) => ({ fieldLabel: `已验证字段${index}`, status: "verified" })),
    ...Array.from({ length: weak }, (_, index) => ({ fieldLabel: `弱证据字段${index}`, status: "weak" }))
  ];
}
