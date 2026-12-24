"use strict";

const { findSectionsWithOrphanLeadingCommas } = require("../../text/section-punctuation-normalizer.js");
const { LintRule } = require("./lint-rule.js");

class CompanySectionLeadingCommaRule extends LintRule {
  get id() { return "company-section-leading-comma"; }
  get name() { return "公司栏目孤立开头逗号"; }
  get category() { return "format"; }

  check({ entry }) {
    if (entry.type !== "公司") return [];
    const sectionNames = findSectionsWithOrphanLeadingCommas(entry.sections);
    if (!sectionNames.length) return [];
    return [{
      category: "company_section_orphan_leading_comma",
      severity: "info",
      targetType: "entry",
      targetId: entry.id,
      title: entry.title,
      message: `公司栏目存在引用清理后遗留的孤立逗号：${sectionNames.join("、")}。`,
      detail: { sectionNames },
      candidates: [{
        id: "normalize_section_punctuation",
        kind: "normalize_section_punctuation",
        label: "清理栏目孤立开头逗号",
        autoApply: true
      }]
    }];
  }
}

module.exports = {
  CompanySectionLeadingCommaRule
};
