const { buildFinancialDataStructure, normalizeFinancialDataStructure } = require("./company-financial-section-structure.js");

const FINANCIAL_SECTION = "财务与经营数据";
const MIN_TABLE_COLUMNS = 2;
const MIN_TABLE_ROWS = 1;

function buildFinancialSectionData(text, existing) {
  return buildFinancialDataStructure(text, existing);
}

function getFinancialSectionData(source = {}) {
  return normalizeFinancialDataStructure(source?.formattedSections?.[FINANCIAL_SECTION])
    || normalizeFinancialDataStructure(source?.[FINANCIAL_SECTION])
    || buildFinancialSectionData(source?.sections?.[FINANCIAL_SECTION] || source?.[FINANCIAL_SECTION] || "");
}

function hasValidFinancialData(value) {
  return scoreFinancialData(value).valid;
}

function scoreFinancialData(value) {
  const normalized = normalizeFinancialDataStructure(value);
  if (!normalized) return { valid: false, score: 0, tables: 0, rows: 0, columns: 0, tableTypes: {} };
  const tables = normalized.tables.filter(isUsefulFinancialTable);
  const rows = tables.reduce((sum, table) => sum + table.rows.length, 0);
  const columns = tables.reduce((max, table) => Math.max(max, table.headers.length), 0);
  const tableTypes = summarizeFinancialTableTypes(tables);
  const score = tables.reduce((sum, table) => {
    const headerScore = table.headers.some(hasFinancialHeaderSignal) ? 2 : 1;
    const rowScore = Math.min(table.rows.length, 8);
    const titleScore = table.title ? 1 : 0;
    return sum + headerScore + rowScore + titleScore;
  }, 0);
  return { valid: tables.length > 0, score, tables: tables.length, rows, columns, tableTypes };
}

function isUsefulFinancialTable(table) {
  if (!table || !Array.isArray(table.headers) || !Array.isArray(table.rows)) return false;
  if (table.headers.length < MIN_TABLE_COLUMNS || table.rows.length < MIN_TABLE_ROWS) return false;
  if (!table.headers.some((header) => String(header || "").trim())) return false;
  return table.rows.some((row) => Array.isArray(row) && row.some((cell) => String(cell || "").trim() && String(cell || "").trim() !== "-"));
}

function hasFinancialHeaderSignal(value) {
  return /指标|项目|年份|年度|收入|营收|收益|利润|毛利|成本|费用|现金流|客户|合同|订单|ARR|GMV|产品|业务/.test(String(value || ""));
}

function summarizeFinancialTableTypes(tables = []) {
  return tables.reduce((summary, table) => {
    const key = table.tableType || "other";
    summary[key] = (summary[key] || 0) + 1;
    return summary;
  }, {});
}

function mergeFormattedSections(existing = {}, incoming = {}, sections = {}) {
  const next = { ...(existing || {}) };
  const incomingFinancial = normalizeFinancialDataStructure(incoming?.[FINANCIAL_SECTION]);
  if (incomingFinancial) {
    next[FINANCIAL_SECTION] = incomingFinancial;
  } else {
    const parsed = buildFinancialSectionData(sections?.[FINANCIAL_SECTION], next[FINANCIAL_SECTION]);
    if (parsed) next[FINANCIAL_SECTION] = parsed;
    else delete next[FINANCIAL_SECTION];
  }
  return Object.keys(next).length ? next : {};
}

function financialDataToMarkdownText(value) {
  const normalized = normalizeFinancialDataStructure(value);
  if (!normalized) return "";
  return normalized.tables.map((table) => {
    const headers = table.headers || [];
    const rows = table.rows || [];
    if (headers.length < 2 || !rows.length) return "";
    const lines = [
      table.title ? `${table.title}` : "",
      `| ${headers.map(tableCell).join(" | ")} |`,
      `| ${headers.map(() => "---").join(" | ")} |`,
      ...rows.map((row) => `| ${normalizeRow(row, headers.length).map(tableCell).join(" | ")} |`),
      ...(Array.isArray(table.notes) && table.notes.length ? table.notes.map((note) => `注：${tableCell(note)}`) : [])
    ].filter(Boolean);
    return lines.join("\n");
  }).filter(Boolean).join("\n\n");
}

function normalizeRow(row, width) {
  const cells = Array.isArray(row) ? row.map(tableCell) : [];
  const next = cells.slice(0, width);
  while (next.length < width) next.push("-");
  return next;
}

function tableCell(value) {
  return String(value ?? "")
    .replace(/\r?\n+/g, " ")
    .replace(/[|｜]/g, "/")
    .trim() || "-";
}

function buildFinancialExtractionInstruction() {
  return [
    "财务与经营数据字段必须同时输出结构化表格。",
    "输出 JSON 对象格式：{\"text\":\"财务字段的可读说明或 Markdown 表格\",\"formatted\":{\"kind\":\"financialData\",\"tables\":[{\"title\":\"表格标题\",\"tableType\":\"income_statement\",\"headers\":[\"指标\",\"2023年\"],\"rows\":[[\"收入\",\"166,841\"]],\"notes\":[\"单位：人民币千元\"]}]}}。",
    "formatted 是权威数据源；每个独立表格必须是 tables 数组里的独立对象。",
    "tableType 必须从 income_statement、revenue_breakdown、operating_metrics、cash_flow、balance_sheet_risk、other 中选择；收入利润表用 income_statement，产品/业务/地区收入拆分用 revenue_breakdown，客户数/订单/ARR/GMV 等用 operating_metrics，现金流用 cash_flow，资产负债或偿债风险用 balance_sheet_risk。",
    "必须区分财务口径：实际确认收入/营收/利润才能进入 income_statement；目标营收、预计收入、预测收入、冲刺目标、估算收入不得与实际收入混在同一表，应单独作为 other 或写入 notes 并明确标注目标/预测；合同额、订单额、客户数、员工数、研发人员占比属于 operating_metrics，不得当作收入。",
    "不要把表格标题、说明文字、备注写进 rows；每行列数必须与 headers 完全一致；没有值写 \"-\"。",
    "如果来源里有多个财务/经营表，例如收入利润、产品收入、经营指标、客户指标，要拆成多个 tables，不能合并成一张大表。",
    "text 可以为空或作为人工审核说明，但完整表格必须放在 formatted。"
  ].join("\n");
}

module.exports = {
  FINANCIAL_SECTION,
  buildFinancialSectionData,
  getFinancialSectionData,
  hasValidFinancialData,
  scoreFinancialData,
  summarizeFinancialTableTypes,
  mergeFormattedSections,
  financialDataToMarkdownText,
  buildFinancialExtractionInstruction
};
