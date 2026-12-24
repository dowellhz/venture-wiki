"use strict";

const { Result } = require("../shared/result.js");
const { singleLine } = require("../shared/document-analysis-utils.js");
const {
  SCENARIOS,
  buildProspectusValuationModel,
  findLatestRevenueFact,
  normalizeCurrency,
  parseFirstMoney,
  parseMultipleRange
} = require("./prospectus-valuation-model.js");

function applyStructuredProspectusValuationTable(markdown = "", researchDossier = {}) {
  const built = buildProspectusValuationScenarioTable(researchDossier);
  if (!built.ok) return built;
  const report = String(markdown || "");
  const range = findValuationSectionRange(report);
  if (!range) return Result.fail("缺少 Bear/Base/Bull 估值情景章节");
  const section = report.slice(range.start, range.end);
  const nextSection = normalizeScenarioValueTerms(replaceScenarioTable(section, built.table), built.metric);
  return Result.ok({ report: `${report.slice(0, range.start)}${nextSection}${report.slice(range.end)}`, anchor: built.anchor });
}

function applySafeProspectusValuationTable(markdown = "", researchDossier = {}) {
  const structured = applyStructuredProspectusValuationTable(markdown, researchDossier);
  if (structured.ok || Number(researchDossier.version || 0) < 5) return structured;
  const report = String(markdown || "");
  const range = findValuationSectionRange(report);
  if (!range) return Result.fail("缺少 Bear/Base/Bull 估值情景章节");
  const qualitative = buildQualitativeProspectusValuationScenarioTable(researchDossier, structured);
  const nextSection = [
    "",
    "系统情景假设（非事实）：估值量化仅在收入事实、倍数基准和计算口径均可追踪时启用。",
    "",
    qualitative.table,
    ""
  ].join("\n");
  return Result.ok({
    report: `${report.slice(0, range.start)}${nextSection}${report.slice(range.end)}`,
    anchor: null,
    mode: "qualitative",
    diagnostic: { code: structured.code || "valuation_model_unavailable", message: structured.error }
  });
}

function completeProspectusValuationScenarioTable(markdown = "") {
  const report = String(markdown || "");
  const range = findValuationSectionRange(report);
  if (!range) return Result.fail("缺少 Bear/Base/Bull 估值情景章节");
  const section = report.slice(range.start, range.end);
  const lines = section.split("\n");
  const headerIndex = lines.findIndex((line) => /^\s*\|.*情景.*收入.*\|\s*$/u.test(line));
  if (headerIndex < 0) return Result.fail("Bear/Base/Bull 估值情景缺少可解析表格");
  const headers = parseTableRow(lines[headerIndex]);
  const indexes = {
    scenario: headers.findIndex((cell) => /情景/u.test(cell)),
    revenue: headers.findIndex((cell) => /收入基数/u.test(cell)),
    assumption: headers.findIndex((cell) => /增长|假设/u.test(cell)),
    multiple: headers.findIndex((cell) => /倍数|P\s*\/\s*S|EV\s*\/\s*Sales/iu.test(cell)),
    value: findValueColumnIndex(headers),
    formula: headers.findIndex((cell) => /计算|公式/u.test(cell))
  };
  if (Object.values(indexes).some((index) => index < 0)) return Result.fail("Bear/Base/Bull 估值情景表缺少必需列");
  const seen = new Set();
  let tableCurrency = "UNKNOWN";
  let changed = false;
  for (let index = headerIndex + 1; index < lines.length; index += 1) {
    const cells = parseTableRow(lines[index]);
    if (!cells.length || cells.every((cell) => /^:?-{3,}:?$/u.test(cell))) continue;
    const scenario = SCENARIOS.find((key) => cells[indexes.scenario].toLowerCase().includes(key));
    if (!scenario) continue;
    const revenue = readScenarioRevenue(cells[indexes.assumption]) || readScenarioRevenue(cells[indexes.revenue]);
    const multiple = parseMultipleRange(cells[indexes.multiple]);
    if (!revenue || !multiple) return Result.fail(`${scenario} 情景缺少可计算收入或倍数`);
    if (tableCurrency === "UNKNOWN" && revenue.currency !== "UNKNOWN") tableCurrency = revenue.currency;
    if (tableCurrency !== "UNKNOWN" && revenue.currency !== "UNKNOWN" && revenue.currency !== tableCurrency) {
      return Result.fail(`${scenario} 情景收入币种与估值表其他情景不一致，缺少可核验汇率和日期`);
    }
    const currency = revenue.currency === "UNKNOWN" ? tableCurrency : revenue.currency;
    const low = revenue.valueYi * multiple.low;
    const high = revenue.valueYi * multiple.high;
    const value = low === high ? formatNumber(low) : `${formatNumber(low)}-${formatNumber(high)}`;
    const multipleText = multiple.low === multiple.high
      ? `${formatNumber(multiple.low)}x`
      : `${formatNumber(multiple.low)}x-${formatNumber(multiple.high)}x`;
    const nextValue = `${formatMoney(value, currency)}（系统敏感性）`;
    const nextFormula = `${formatMoney(formatNumber(revenue.valueYi), currency)} × ${multipleText} = ${formatMoney(value, currency)}`;
    if (cells[indexes.value] !== nextValue || cells[indexes.formula] !== nextFormula) changed = true;
    cells[indexes.value] = nextValue;
    cells[indexes.formula] = nextFormula;
    lines[index] = formatTableRow(cells);
    seen.add(scenario);
  }
  if (seen.size !== SCENARIOS.length) return Result.fail("Bear/Base/Bull 估值情景行不完整");
  if (!changed) return Result.ok({ report, changed: false });
  const nextSection = lines.join("\n");
  return Result.ok({
    report: `${report.slice(0, range.start)}${nextSection}${report.slice(range.end)}`,
    changed: true
  });
}

function buildProspectusValuationScenarioTable(researchDossier = {}) {
  const valuation = buildProspectusValuationModel(researchDossier);
  if (!valuation.ok) return valuation;
  const { model, diagnostics } = valuation;
  const { metric, factAnchor: anchor, scenarios } = model;
  const rows = [];
  for (const scenario of scenarios) {
    const label = `${scenario.scenario.slice(0, 1).toUpperCase()}${scenario.scenario.slice(1)}`;
    const period = scenario.revenue.periodType === "forecast" ? "E" : "A";
    const revenueValue = formatMoney(formatNumber(scenario.revenue.valueYi), scenario.revenue.currency);
    const revenue = `${scenario.revenue.year}${period} ${revenueValue}${scenario.revenue.page ? `（Page ${scenario.revenue.page}）` : ""}`;
    const interimAssumption = scenario.interimFloor
      ? `${scenario.interimFloor.period}已实现累计收入${formatMoney(formatNumber(scenario.interimFloor.valueYi), scenario.interimFloor.currency)}（Page ${scenario.interimFloor.page}）；全年剩余收入需达到${formatMoney(formatNumber(scenario.remainingRevenueYi), scenario.revenue.currency)}`
      : "";
    const assumptions = [...scenario.assumptions, interimAssumption].filter(Boolean).join("；") || "未提供额外增长假设";
    const multipleText = scenario.multiple.low === scenario.multiple.high
      ? `${formatNumber(scenario.multiple.low)}x`
      : `${formatNumber(scenario.multiple.low)}x-${formatNumber(scenario.multiple.high)}x`;
    const valueNumber = scenario.impliedValue.lowYi === scenario.impliedValue.highYi
      ? formatNumber(scenario.impliedValue.lowYi)
      : `${formatNumber(scenario.impliedValue.lowYi)}-${formatNumber(scenario.impliedValue.highYi)}`;
    const value = formatMoney(valueNumber, scenario.impliedValue.currency);
    const formula = `${revenueValue} × ${multipleText} = ${value}（程序计算）`;
    rows.push(`| ${label} | ${revenue} | ${escapeCell(assumptions)} | ${multipleText} | ${value} | ${formula} | ${escapeCell(scenario.triggers.join("；") || "触发条件待跟踪")} |`);
  }
  const valueLabel = metric === "P/S" ? "隐含股权价值（系统敏感性）" : "隐含企业价值（系统敏感性）";
  return Result.ok({
    anchor,
    model,
    diagnostics,
    metric,
    table: [
      `| 情景 | 收入基数 | 收入/增长假设 | ${metric}倍数 | ${valueLabel} | 计算公式 | 触发条件 |`,
      "|:---|:---|:---|:---|:---|:---|:---|",
      ...rows
    ].join("\n")
  });
}

function buildQualitativeProspectusValuationScenarioTable(researchDossier = {}, failure = {}) {
  const proposals = new Map((researchDossier.valuationScenarios || []).map((item) => [singleLine(item?.scenario).toLowerCase(), item]));
  const reason = escapeCell(failure.error || "收入事实或估值倍数依据不足");
  const rows = SCENARIOS.map((scenario) => {
    const proposal = proposals.get(scenario) || {};
    const label = `${scenario.slice(0, 1).toUpperCase()}${scenario.slice(1)}`;
    const assumptions = (proposal.assumptions || []).map(singleLine).filter(Boolean).join("；") || "关键经营和行业假设待跟踪";
    const triggers = (proposal.triggers || []).map(singleLine).filter(Boolean).join("；") || "触发条件待跟踪";
    const invalidators = (proposal.invalidators || []).map(singleLine).filter(Boolean).join("；") || "失效条件待核验";
    return `| ${label} | 暂不量化 | ${escapeCell(assumptions)} | ${escapeCell(triggers)} | ${escapeCell(invalidators)} |`;
  });
  return {
    mode: "qualitative",
    table: [
      `估值暂不量化：${reason}。系统已保留定性 Bear/Base/Bull 情景，取得可追踪收入事实和倍数依据后可自动重算。`,
      "",
      "| 情景 | 估值方式 | 核心假设 | 触发条件 | 失效条件 |",
      "|:---|:---|:---|:---|:---|",
      ...rows
    ].join("\n")
  };
}

function normalizeScenarioValueTerms(section, metric) {
  if (metric !== "P/S" || hasNetDebtBridge(section)) return section;
  return section.replace(/隐含企业价值/gu, "隐含股权价值");
}

function hasNetDebtBridge(section) {
  return /(?:净现金|净债务).{0,80}股权价值|股权价值.{0,80}(?:净现金|净债务)/u.test(section);
}

function findRevenueAnchor(dossier = {}, scenarios = []) {
  const proposals = Array.isArray(scenarios) ? scenarios : [];
  return findLatestRevenueFact(dossier, proposals);
}

function readScenarioRevenue(value) {
  return parseFirstMoney(value);
}

function parseTableRow(line = "") {
  const value = String(line || "").trim();
  if (!value.startsWith("|") || !value.endsWith("|")) return [];
  return value.slice(1, -1).split("|").map((cell) => cell.trim());
}

function formatTableRow(cells = []) {
  return `| ${cells.join(" | ")} |`;
}

function findValueColumnIndex(headers = []) {
  const explicit = headers.findIndex((cell) => /价值/u.test(cell));
  if (explicit >= 0) return explicit;
  return headers.findIndex((cell) => /估值/u.test(cell) && !/倍数|指标/u.test(cell));
}

function findValuationSectionRange(report) {
  const heading = /(?:^|\n)#{2,6}\s*Bear\s*\/\s*Base\s*\/\s*Bull\s*估值情景\s*(?:\n|$)/iu.exec(report);
  if (!heading) return null;
  const start = heading.index + heading[0].length;
  const remainder = report.slice(start);
  const next = remainder.search(/\n#{1,2}\s+/u);
  return { start, end: next >= 0 ? start + next : report.length };
}

function replaceScenarioTable(section, table) {
  const lines = section.split("\n");
  const tableStart = lines.findIndex((line) => /^\s*\|.*情景.*\|\s*$/u.test(line));
  if (tableStart < 0) return `${section.trimEnd()}\n\n${table}\n`;
  let tableEnd = tableStart;
  while (tableEnd < lines.length && /^\s*\|.*\|\s*$/u.test(lines[tableEnd])) tableEnd += 1;
  return [...lines.slice(0, tableStart), table, ...lines.slice(tableEnd)].join("\n");
}

function escapeCell(value) {
  return singleLine(value).replace(/\|/gu, "／");
}

function formatNumber(value) {
  return Number(value).toFixed(3).replace(/\.?0+$/u, "");
}

function formatMoney(value, currency = "UNKNOWN") {
  const normalized = normalizeCurrency(currency);
  if (normalized === "CNY") return `${value}亿元人民币`;
  if (normalized === "HKD") return `${value}亿港元`;
  if (normalized === "USD") return `${value}亿美元`;
  return `${value}亿元`;
}

module.exports = {
  applySafeProspectusValuationTable,
  applyStructuredProspectusValuationTable,
  buildQualitativeProspectusValuationScenarioTable,
  buildProspectusValuationScenarioTable,
  completeProspectusValuationScenarioTable,
  findRevenueAnchor,
  normalizeScenarioValueTerms
};
