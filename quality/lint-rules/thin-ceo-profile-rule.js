"use strict";

const { LintRule } = require("./lint-rule.js");

class ThinCeoProfileRule extends LintRule {
  get id() { return "thin-ceo-profile"; }
  get name() { return "CEO 信息结构不足"; }
  get category() { return "structure"; }

  check({ entry }) {
    if (entry.type !== "公司") return [];
    const ceo = String(entry.sections?.CEO || "");
    if (!ceo || /(姓名|创始人|CEO|首席执行官|教育|毕业|履历|曾任|年龄|出生)/.test(ceo)) return [];
    return [{
      category: "thin_ceo_profile",
      severity: "warn",
      targetType: "entry",
      targetId: entry.id,
      title: entry.title,
      message: "CEO 内容缺少姓名、教育背景、过往履历等可读结构。",
      candidates: [{ id: "research_refine_ceo", kind: "web_research", label: "继续检索并精修 CEO 信息" }]
    }];
  }
}

module.exports = {
  ThinCeoProfileRule
};
