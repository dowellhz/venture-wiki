"use strict";

const { normalizeCompanyTaxonomy } = require("../shared/company-investment-category-matcher.js");

function mergeCompanyTaxonomyAdditions(current = [], defaults = [], options = {}) {
  const targetLevel1 = String(options.level1 || "").trim();
  const configured = normalizeCompanyTaxonomy(current);
  const normalizedDefaults = normalizeCompanyTaxonomy(defaults);
  if (!configured.length) return normalizedDefaults;
  const additions = normalizedDefaults
    .filter((item) => !targetLevel1 || item.level1 === targetLevel1);
  const byLevel1 = new Map(configured.map((item) => [item.level1, { ...item, level2: [...item.level2] }]));
  for (const addition of additions) {
    const existing = byLevel1.get(addition.level1);
    if (!existing) {
      byLevel1.set(addition.level1, { ...addition, level2: [...addition.level2] });
      continue;
    }
    existing.level2 = Array.from(new Set([...existing.level2, ...addition.level2]));
  }
  const configuredOrder = configured.map((item) => item.level1);
  const appended = additions.map((item) => item.level1).filter((level1) => !configuredOrder.includes(level1));
  return [...configuredOrder, ...appended].map((level1) => byLevel1.get(level1)).filter(Boolean);
}

module.exports = { mergeCompanyTaxonomyAdditions };
