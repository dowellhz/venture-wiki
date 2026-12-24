"use strict";

class LintRule {
  get id() {
    throw new Error("LintRule.id not implemented");
  }

  get name() {
    throw new Error("LintRule.name not implemented");
  }

  get category() {
    return "general";
  }

  check() {
    throw new Error("LintRule.check not implemented");
  }
}

function filterLintRules(rules = [], { ruleIds = null, categories = null } = {}) {
  const idFilter = normalizeFilter(ruleIds);
  const categoryFilter = normalizeFilter(categories);
  return (Array.isArray(rules) ? rules : []).filter((rule) => {
    if (idFilter && !idFilter.has(rule.id)) return false;
    if (categoryFilter && !categoryFilter.has(rule.category)) return false;
    return true;
  });
}

function normalizeFilter(value) {
  const values = Array.isArray(value) ? value : String(value || "").split(",");
  const normalized = values.map((item) => String(item || "").trim()).filter(Boolean);
  return normalized.length ? new Set(normalized) : null;
}

module.exports = {
  LintRule,
  filterLintRules
};
