"use strict";

const { LintRule } = require("./lint-rule.js");

class SourceWithoutBodyRule extends LintRule {
  get id() { return "source-without-body"; }
  get name() { return "来源缺少正文"; }
  get category() { return "evidence"; }

  check({ entry, entrySources, context }) {
    if (!entrySources.length || entrySources.some((source) => context.hasUsableSourceBody(source, context.minParsedTextLength))) return [];
    return [{
      category: "source_without_body",
      severity: "error",
      targetType: "entry",
      targetId: entry.id,
      title: entry.title,
      message: "条目的来源缺少可引用正文或原始网页，问答和发布证据不可验证。",
      candidates: []
    }];
  }
}

module.exports = {
  SourceWithoutBodyRule
};
