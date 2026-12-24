const {
  COMPANY_INTRO_MODULES,
  PROGRESS_SUBSECTIONS
} = require("./company-intro-schema-definition.js");
const {
  renderFinancingSummary
} = require("./company-intro-financing.js");
const {
  normalizeFinancialMetricsProgressText,
  normalizeFinancialRow,
  removeFinancialTableCoveredText,
  renderProgressRowsAsText
} = require("./company-intro-progress.js");
const { normalizeCompanyIntroData } = require("./company-intro-normalizer.js");
const { cleanValue } = require("./company-intro-text-utils.js");

function renderCompanyIntroData(data, options = {}) {
  const normalized = normalizeCompanyIntroData(data, options);
  const blocks = [];
  COMPANY_INTRO_MODULES.forEach((module) => {
    const value = normalized[module.key];
    if (!value) return;
    const lines = renderModuleLines(module, value);
    if (!lines.length) return;
    blocks.push([`${blocks.length + 1}. ${module.title}`, ...lines].join("\n"));
  });
  return blocks.join("\n\n");
}

function renderModuleLines(module, value) {
  if (module.key === "basicInfo") {
    return module.fields
      .map((field) => value[field] ? `${field}：${value[field]}` : "")
      .filter(Boolean);
  }
  if (module.key === "financing") {
    const rounds = Array.isArray(value.rounds) ? value.rounds : [];
    const summary = renderFinancingSummary(rounds);
    return [summary, cleanValue(value.content || "")].filter(Boolean);
  }
  if (module.key === "progress") {
    const rows = Array.isArray(value.rows) ? value.rows.map(normalizeFinancialRow).filter(Boolean) : [];
    const progressText = renderProgressRowsAsText(rows);
    return PROGRESS_SUBSECTIONS.map((section) => {
      const text = cleanValue(value[section.key] || "");
      const body = section.key === "financialMetrics"
        ? [progressText, normalizeFinancialMetricsProgressText(removeFinancialTableCoveredText(text, rows))].filter(Boolean).join(" ")
        : text;
      return body ? section.title + "：" + body : "";
    }).filter(Boolean);
  }
  return cleanValue(value.content || "") ? [value.content] : [];
}

module.exports = {
  renderCompanyIntroData
};
