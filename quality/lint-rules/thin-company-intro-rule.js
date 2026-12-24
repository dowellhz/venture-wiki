"use strict";

const { LintRule } = require("./lint-rule.js");

class ThinCompanyIntroRule extends LintRule {
  get id() { return "thin-company-intro"; }
  get name() { return "公司介绍过短"; }
  get category() { return "structure"; }

  check({ entry, context }) {
    if (entry.type !== "公司") return [];
    const intro = String(entry.companyIntro || entry.sections?.公司介绍 || "");
    if (context.stripCitations(intro).length >= 180) return [];
    return [{
      category: "thin_company_intro",
      severity: "warn",
      targetType: "entry",
      targetId: entry.id,
      title: entry.title,
      message: "公司介绍过短，建议按公司模板补齐基本信息、团队、产品、商业模式和融资股东。",
      candidates: [{ id: "research_refine_company_intro", kind: "web_research", label: "继续检索并精修公司介绍" }]
    }];
  }
}

module.exports = {
  ThinCompanyIntroRule
};
