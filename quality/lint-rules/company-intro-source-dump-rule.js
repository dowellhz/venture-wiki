"use strict";

const { LintRule } = require("./lint-rule.js");

class CompanyIntroSourceDumpRule extends LintRule {
  get id() { return "company-intro-source-dump"; }
  get name() { return "公司介绍包含来源噪声"; }
  get category() { return "structure"; }

  check({ entry, context }) {
    if (entry.type !== "公司") return [];
    const intro = String(entry.companyIntro || entry.sections?.公司介绍 || "");
    if (!context.isSourceDumpCompanyIntro(intro)) return [];
    return [{
      category: "company_intro_source_dump",
      severity: "error",
      targetType: "entry",
      targetId: entry.id,
      title: entry.title,
      message: "公司介绍疑似直接拼入网页标题、跳转链接、URL 编码或新闻站导航，没有按公司模板整理。",
      candidates: [{ id: "rebuild_company_intro", kind: "rebuild_company_intro", label: "从来源正文重建公司介绍" }]
    }];
  }
}

module.exports = {
  CompanyIntroSourceDumpRule
};
