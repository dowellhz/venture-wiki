const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { normalizeCompactMarkdownTables } = require("../text/markdown-table-normalizer.js");
const {
  FINANCING_HISTORY_SECTION,
  CURRENT_FINANCING_SECTION,
  buildFinancingSectionData,
  normalizeFinancingDataStructure
} = require("./company-financing-data-service.js");
const {
  BASIC_INFO_SECTION,
  buildBasicInfoSectionData,
  normalizeBasicInfoDataStructure
} = require("./company-intro-schema.js");

let cachedFormatters = null;

function buildFormattedSections(sections = {}, existing = {}, options = {}) {
  const next = sanitizeFormattedSections(existing);
  const basicInfo = buildBasicInfoSectionData(options.companyIntroData, { title: options.title })
    || normalizeBasicInfoDataStructure(next[BASIC_INFO_SECTION], { title: options.title });
  if (basicInfo) next[BASIC_INFO_SECTION] = basicInfo;
  else delete next[BASIC_INFO_SECTION];
  const financial = buildFinancialDataStructure(sections?.财务与经营数据, next.财务与经营数据);
  if (financial) next.财务与经营数据 = financial;
  else delete next.财务与经营数据;
  for (const section of [FINANCING_HISTORY_SECTION, CURRENT_FINANCING_SECTION]) {
    const financing = buildFinancingSectionData(sections?.[section], next[section], { section });
    if (financing) next[section] = financing;
    else delete next[section];
  }
  return Object.keys(next).length ? next : {};
}

function buildFinancialDataStructure(text, existing) {
  const current = normalizeFinancialDataStructure(existing);
  if (current) return current;
  const source = normalizeCompactMarkdownTables(String(text || "").trim());
  if (!source) return null;
  const parser = loadFinancialParser();
  if (typeof parser !== "function") return null;
  const parsed = normalizeFinancialDataStructure(parser(source));
  return parsed || null;
}

function sanitizeFormattedSections(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const next = {};
  const basicInfo = normalizeBasicInfoDataStructure(value[BASIC_INFO_SECTION]);
  if (basicInfo) next[BASIC_INFO_SECTION] = basicInfo;
  const financial = normalizeFinancialDataStructure(value.财务与经营数据);
  if (financial) next.财务与经营数据 = financial;
  for (const section of [FINANCING_HISTORY_SECTION, CURRENT_FINANCING_SECTION]) {
    const financing = normalizeFinancingDataStructure(value[section], { section });
    if (financing) next[section] = financing;
  }
  return next;
}

function normalizeFinancialDataStructure(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const tables = Array.isArray(value.tables)
    ? value.tables.map(normalizeFinancialTable).filter(Boolean)
    : [];
  if (!tables.length) return null;
  return { kind: "financialData", tables };
}

function normalizeFinancialTable(table) {
  if (!table || typeof table !== "object" || Array.isArray(table)) return null;
  const headers = normalizeStringArray(table.headers);
  if (headers.length < 2) return null;
  const rows = Array.isArray(table.rows)
    ? table.rows.map((row) => normalizeTableRow(row, headers.length)).filter(Boolean)
    : [];
  if (!rows.length) return null;
  const notes = normalizeStringArray(table.notes || []);
  return {
    title: String(table.title || "").trim(),
    tableType: normalizeFinancialTableType(table.tableType) || inferFinancialTableType({ title: table.title, headers, rows }),
    headers,
    rows,
    ...(notes.length ? { notes } : {})
  };
}

function normalizeFinancialTableType(value) {
  const text = String(value || "").trim();
  return [
    "income_statement",
    "revenue_breakdown",
    "operating_metrics",
    "cash_flow",
    "balance_sheet_risk",
    "other"
  ].includes(text) ? text : "";
}

function inferFinancialTableType({ title = "", headers = [], rows = [] } = {}) {
  const text = [
    title,
    ...(Array.isArray(headers) ? headers : []),
    ...(Array.isArray(rows) ? rows.flat() : [])
  ].join("\n");
  if (/现金流|经营活动现金|投资活动现金|筹资活动现金|现金及现金等价物|现金储备/.test(text)) {
    return "cash_flow";
  }
  if (/资产|负债|所有者权益|流动比率|速动比率|应收账款|存货|偿债|流动性|资产负债率/.test(text)) {
    return "balance_sheet_risk";
  }
  if (/产品|业务|分部|地区|客户类型|收入占比|主营业务收入|收入拆分|收入构成/.test(text)) {
    return "revenue_breakdown";
  }
  if (/客户数|订单|合同|ARR|GMV|留存|续费|装机|出货|产能|交付|活跃用户|付费用户/.test(text)) {
    return "operating_metrics";
  }
  if (/收入|营收|收益|利润|毛利|毛利率|成本|费用|EBITDA|净亏损|净利润/.test(text)) {
    return "income_statement";
  }
  return "other";
}

function normalizeTableRow(row, width) {
  const cells = normalizeStringArray(row);
  if (!cells.length || !cells.some((cell) => cell && cell !== "-")) return null;
  const next = cells.slice(0, width);
  while (next.length < width) next.push("-");
  return next;
}

function normalizeStringArray(value) {
  const values = Array.isArray(value) ? value : [];
  return Array.from(values, (item) => String(item ?? "").trim()).filter((item) => item !== "");
}

function loadFinancialParser() {
  const formatters = loadFormatters();
  return formatters?.parseFinancialDataStructure;
}

function loadFormatters() {
  if (cachedFormatters) return cachedFormatters;
  const companyIntroFormatterFile = path.join(__dirname, "..", "frontend", "company-intro-formatter.js");
  const formatterDir = path.join(__dirname, "..", "frontend", "formatters");
  const formattersFile = path.join(__dirname, "..", "frontend", "formatters.js");
  const context = { window: {} };
  const markupFile = path.join(__dirname, "..", "shared", "markup-text.js");
  vm.runInNewContext(fs.readFileSync(markupFile, "utf8"), context);
  vm.runInNewContext(fs.readFileSync(companyIntroFormatterFile, "utf8"), context);
  for (const file of [
    "html-text-formatters.js",
    "markdown-inline-formatters.js",
    "markdown-table-formatters.js",
    "markdown-document-formatters.js",
    "markdown-formatters.js",
    "period-row-formatters.js",
    "financial-table-repair.js",
    "financial-table-parser.js",
    "financial-data-formatters.js",
    "financing-history-formatters.js"
  ]) {
    vm.runInNewContext(fs.readFileSync(path.join(formatterDir, file), "utf8"), context);
  }
  vm.runInNewContext(fs.readFileSync(formattersFile, "utf8"), context);
  cachedFormatters = context.window.WikiFormatters || {};
  return cachedFormatters;
}

module.exports = {
  buildFormattedSections,
  buildFinancialDataStructure,
  sanitizeFormattedSections,
  normalizeFinancialDataStructure,
  inferFinancialTableType,
  normalizeFinancialTableType
};
