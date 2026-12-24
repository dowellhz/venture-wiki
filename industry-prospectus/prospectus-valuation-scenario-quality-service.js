"use strict";

const { normalizeDocumentText } = require("../shared/document-analysis-utils.js");
const {
  buildProspectusValuationModel
} = require("./prospectus-valuation-model.js");
const {
  buildProspectusValuationScenarioTable
} = require("./prospectus-valuation-table-builder.js");

const SCENARIOS = ["bear", "base", "bull"];

function inspectProspectusValuationScenarios(markdown = "", { applies = true, researchDossier = null } = {}) {
  if (!applies) return { ok: true, applies: false };
  const text = normalizeDocumentText(markdown);
  const section = readValuationScenarioSection(text);
  if (!section) return fail("缺少 Bear/Base/Bull 估值情景正文", section);
  if (!/(?:系统情景假设|敏感性分析|非事实)/u.test(section)) {
    return fail("估值情景未标注系统假设与事实边界", section);
  }
  const currentContract = Number(researchDossier?.version || 0) >= 5;
  const valuationModel = currentContract ? buildProspectusValuationModel(researchDossier) : null;
  if (currentContract && !valuationModel.ok) {
    return inspectQualitativeScenarios(section, valuationModel);
  }
  if (!/(?:第\s*\d+\s*页|Page\s*\d+|P\.?\s*\d+)/iu.test(section)) {
    return fail("估值情景收入基数缺少招股书页码", section);
  }
  const table = readScenarioTable(section);
  if (!table) return fail("Bear/Base/Bull 估值情景缺少可解析表格", section);
  const indexes = findRequiredColumnIndexes(table.headers);
  const missingColumn = Object.entries(indexes).find(([, index]) => index < 0)?.[0];
  if (missingColumn) return fail(`估值情景缺少${columnLabel(missingColumn)}列`, section);
  const rows = new Map(table.rows.map((row) => [normalizeScenario(row[0]), row]));
  for (const scenario of SCENARIOS) {
    const row = rows.get(scenario);
    if (!row) return fail(`估值情景缺少 ${capitalize(scenario)} 行`, section);
    for (const key of ["revenue", "multiple", "value"]) {
      if (!hasNumericValue(row[indexes[key]])) {
        return fail(`${capitalize(scenario)} 情景${columnLabel(key)}为空或不可计算`, section);
      }
    }
    const formula = row[indexes.formula] || "";
    if (!/(?:×|\bx\b|\*)/iu.test(formula) || !/=|＝/u.test(formula)) {
      return fail(`${capitalize(scenario)} 情景缺少收入×倍数=估值公式`, section);
    }
  }
  if (/P\s*\/\s*S/iu.test(section) && /隐含企业价值/u.test(section) && !hasNetDebtBridge(section)) {
    return fail("P/S 情景把结果误写为企业价值且缺少净债务桥接", section);
  }
  if (currentContract) {
    const canonical = inspectCanonicalScenarioCells(table, researchDossier);
    if (!canonical.ok) return fail(canonical.reason, section);
  }
  return { ok: true, applies: true, scenarios: SCENARIOS, sectionChars: section.length };
}

function inspectCanonicalScenarioCells(table, researchDossier) {
  const canonical = buildProspectusValuationScenarioTable(researchDossier);
  if (!canonical.ok) return { ok: false, reason: canonical.error };
  const expectedTable = readScenarioTable(canonical.table);
  const actualIndexes = findRequiredColumnIndexes(table.headers);
  const expectedIndexes = findRequiredColumnIndexes(expectedTable.headers);
  const actualRows = new Map(table.rows.map((row) => [normalizeScenario(row[0]), row]));
  const expectedRows = new Map(expectedTable.rows.map((row) => [normalizeScenario(row[0]), row]));
  for (const scenario of SCENARIOS) {
    const actual = actualRows.get(scenario);
    const expected = expectedRows.get(scenario);
    for (const key of ["revenue", "multiple", "value", "formula"]) {
      if (normalizeCell(actual?.[actualIndexes[key]]) !== normalizeCell(expected?.[expectedIndexes[key]])) {
        return {
          ok: false,
          reason: `${capitalize(scenario)} 情景${columnLabel(key)}与结构化估值模型不一致`
        };
      }
    }
  }
  return { ok: true };
}

function normalizeCell(value = "") {
  return String(value || "").replace(/\s+/gu, "").replace(/[，,]/gu, "");
}

function inspectQualitativeScenarios(section, valuationModel) {
  if (!/估值暂不量化/u.test(section)) {
    return fail(`结构化估值模型不可用，但报告仍保留自由量化数字：${valuationModel.error}`, section);
  }
  const table = readScenarioTable(section, { requireRevenueHeader: false });
  if (!table) return fail("定性估值情景缺少可解析表格", section);
  const scenarioIndex = table.headers.findIndex((cell) => /情景/u.test(cell));
  const modeIndex = table.headers.findIndex((cell) => /估值方式|量化状态/u.test(cell));
  if (scenarioIndex < 0 || modeIndex < 0) return fail("定性估值情景缺少情景或估值方式列", section);
  const rows = new Map(table.rows.map((row) => [normalizeScenario(row[scenarioIndex]), row]));
  for (const scenario of SCENARIOS) {
    const row = rows.get(scenario);
    if (!row || !/暂不量化/u.test(row[modeIndex] || "")) {
      return fail(`定性估值情景缺少 ${capitalize(scenario)} 行或降级标记`, section);
    }
  }
  return {
    ok: true,
    applies: true,
    mode: "qualitative",
    scenarios: SCENARIOS,
    sectionChars: section.length,
    warning: `估值因结构化输入不足暂不量化：${valuationModel.error}`
  };
}

function readValuationScenarioSection(text = "") {
  const match = /(?:^|\n)#{2,6}\s*Bear\s*\/\s*Base\s*\/\s*Bull\s*估值情景\s*(?:\n|$)/iu.exec(text);
  if (!match) return "";
  const start = match.index + match[0].length;
  const remainder = text.slice(start);
  const next = remainder.search(/\n#{1,2}\s+/u);
  return (next >= 0 ? remainder.slice(0, next) : remainder).trim();
}

function readScenarioTable(section = "", { requireRevenueHeader = true } = {}) {
  const rows = section.split("\n").map(parseMarkdownRow).filter(Boolean);
  const headerIndex = rows.findIndex((row) => row.some((cell) => /情景/u.test(cell))
    && (!requireRevenueHeader || row.some((cell) => /收入/u.test(cell))));
  if (headerIndex < 0) return null;
  const dataRows = rows.slice(headerIndex + 1).filter((row) => !row.every(isDividerCell));
  return { headers: rows[headerIndex], rows: dataRows };
}

function parseMarkdownRow(line = "") {
  const value = String(line || "").trim();
  if (!value.startsWith("|") || !value.endsWith("|")) return null;
  return value.slice(1, -1).split("|").map((cell) => cell.trim().replace(/[*_`]/gu, ""));
}

function findRequiredColumnIndexes(headers = []) {
  return {
    revenue: headers.findIndex((cell) => /收入/u.test(cell)),
    multiple: headers.findIndex((cell) => /倍数|P\s*\/\s*S|EV\s*\/\s*Sales/iu.test(cell)),
    value: findValueColumnIndex(headers),
    formula: headers.findIndex((cell) => /计算|公式/u.test(cell))
  };
}

function findValueColumnIndex(headers = []) {
  const explicit = headers.findIndex((cell) => /价值/u.test(cell));
  if (explicit >= 0) return explicit;
  return headers.findIndex((cell) => /估值/u.test(cell) && !/倍数|指标/u.test(cell));
}

function normalizeScenario(value = "") {
  const normalized = String(value || "").toLowerCase();
  return SCENARIOS.find((scenario) => normalized.includes(scenario)) || "";
}

function hasNumericValue(value = "") {
  const text = String(value || "").trim();
  return !/^(?:-|—|–|n\/?a|待核验|待定)?$/iu.test(text) && /\d/u.test(text);
}

function isDividerCell(value = "") {
  return /^:?-{3,}:?$/u.test(String(value || "").trim());
}

function hasNetDebtBridge(section = "") {
  return /(?:净现金|净债务).{0,80}股权价值|股权价值.{0,80}(?:净现金|净债务)/u.test(section);
}

function columnLabel(key) {
  return { revenue: "收入基数", multiple: "估值倍数", value: "隐含价值", formula: "计算公式" }[key] || key;
}

function capitalize(value) {
  return `${value.slice(0, 1).toUpperCase()}${value.slice(1)}`;
}

function fail(reason, section) {
  return {
    ok: false,
    applies: true,
    reason,
    repairFindings: [{
      code: "valuation_scenarios_incomplete",
      category: "valuation_scenario_structure",
      reportMatch: section,
      reportClaim: "Bear/Base/Bull 估值情景",
      requiredCorrection: "优先使用可追踪收入事实和倍数依据重写可复算三行情景表；结构化输入不足时自动降级为明确标注“估值暂不量化”的定性 Bear/Base/Bull 情景。"
    }]
  };
}

module.exports = {
  inspectProspectusValuationScenarios,
  readScenarioTable,
  readValuationScenarioSection
};
