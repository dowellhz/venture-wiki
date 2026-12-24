"use strict";

const { LintRule } = require("./lint-rule.js");

class MissingSourceRule extends LintRule {
  get id() { return "missing-source"; }
  get name() { return "条目缺少来源"; }
  get category() { return "evidence"; }

  check({ entry, entrySources }) {
    if (entrySources.length) return [];
    return [{
      category: "missing_source",
      severity: "error",
      targetType: "entry",
      targetId: entry.id,
      title: entry.title,
      message: "条目没有可追溯来源，不能验证正文事实。",
      candidates: []
    }];
  }
}

module.exports = {
  MissingSourceRule
};
