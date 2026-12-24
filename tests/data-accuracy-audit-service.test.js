const test = require("node:test");
const assert = require("node:assert/strict");
const {
  auditDraftAccuracy,
  rankSupplementalPages,
  scoreSupplementalPage,
  extractEvidenceTokens
} = require("../quality/data-accuracy-audit-service.js");

test("accuracy audit warns when key numeric facts are not evidenced by sources", () => {
  const result = auditDraftAccuracy({
    draft: {
      type: "公司",
      title: "测试公司",
      sections: {
        财务与经营数据: "| 年份 | 营收 |\n| --- | --- |\n| 2025年 | 9亿元 |",
        CEO: "王强"
      }
    },
    sources: [{ parsedText: "测试公司 2025年收入为1亿元，创始人为李四。" }]
  });

  assert(result.findings.some((finding) => finding.category === "field_evidence_missing_tokens"));
  assert(result.findings.some((finding) => finding.category === "field_evidence_missing_person"));
});

test("accuracy audit accepts alternate date formats", () => {
  const result = auditDraftAccuracy({
    draft: {
      type: "公司",
      title: "测试公司",
      sections: {
        本轮融资: "2026年7月2日完成1.5亿美元A+轮融资。"
      }
    },
    sources: [{ parsedText: "测试公司于2026-07-02完成1.5亿美元A+轮融资。" }]
  });

  assert.equal(result.findings.some((finding) => finding.category === "field_evidence_missing_tokens"), false);
});

test("accuracy audit softens missing numeric tokens for financing radar profile", () => {
  const result = auditDraftAccuracy({
    draft: {
      type: "公司",
      title: "测试公司",
      sections: {
        本轮融资: "2026年7月2日完成1.5亿美元A+轮融资。"
      }
    },
    sources: [{ parsedText: "测试公司完成A+轮融资。" }],
    profile: "financing_radar"
  });

  assert.equal(result.findings.find((finding) => finding.category === "field_evidence_missing_tokens")?.severity, "info");
});

test("accuracy audit flags financial section polluted by financing facts", () => {
  const result = auditDraftAccuracy({
    draft: {
      type: "公司",
      title: "测试公司",
      sections: {
        财务与经营数据: "A轮融资金额1亿元，投资方包括示例创投。"
      }
    },
    sources: [{ parsedText: "测试公司完成A轮融资，金额1亿元，投资方包括示例创投。" }]
  });

  assert(result.findings.some((finding) => finding.category === "financial_contains_financing_only"));
});

test("accuracy audit flags financial section polluted by section heading dumps", () => {
  const result = auditDraftAccuracy({
    draft: {
      type: "公司",
      title: "逸文科技Even Realities",
      sections: {
        财务与经营数据: "商业模式 ## 投资领域 AI与智能化：AI应用 ## 本轮融资 1.5亿美元 ## 核心业务 AR眼镜研发 ## 近期动态 完成Pre-B轮融资。"
      }
    },
    sources: [{ parsedText: "逸文科技完成Pre-B轮融资，主要从事AR眼镜研发。" }]
  });

  assert(result.findings.some((finding) => finding.category === "cross_section_heading_dump"));
});

test("supplemental pages rank target company and field evidence first", () => {
  const pages = [
    { title: "无关公司", rawText: "无关公司完成融资。" },
    { title: "测试公司 CEO", rawText: "测试公司创始人兼CEO为李四，曾任产品负责人。" },
    { title: "测试公司摘要", searchSummary: "测试公司是一家公司。" }
  ];
  const ranked = rankSupplementalPages(pages, {
    companyName: "测试公司",
    plan: [{ section: "CEO" }]
  });

  assert.equal(ranked[0].page.title, "测试公司 CEO");
  assert(scoreSupplementalPage(ranked[0].page, { companyName: "测试公司", fields: ["CEO"] }) > 0);
});

test("evidence token extraction keeps financial and round tokens", () => {
  const tokens = extractEvidenceTokens("2025年营收1.5亿元，同比增长32%，完成Pre-A轮融资。");

  assert(tokens.includes("2025年"));
  assert(tokens.includes("1.5亿元"));
  assert(tokens.includes("32%"));
  assert(tokens.includes("Pre-A轮"));
});
