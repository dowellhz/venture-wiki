import financialDataService from "../company/formatting/company-financial-data-service.js";

const { getFinancialSectionData, scoreFinancialData } = financialDataService;

export const FINANCIAL_SECTION_TITLE = "财务与经营数据";

export function evaluateFinancialApiCompleteness(entry = {}, options = {}) {
  const sectionText = String(entry?.sections?.[FINANCIAL_SECTION_TITLE] || "").trim();
  const formattedTables = Array.isArray(entry?.formattedSections?.[FINANCIAL_SECTION_TITLE]?.tables)
    ? entry.formattedSections[FINANCIAL_SECTION_TITLE].tables
    : [];
  const structuredData = getFinancialSectionData(entry);
  const structuredScore = scoreFinancialData(structuredData);
  const minTables = options.minTables || 1;
  const failures = [];

  if (entry?.type !== "公司") failures.push(`unexpected type: ${entry?.type || "missing"}`);
  if (!sectionText && !formattedTables.length) failures.push("financial section is missing");
  if (sectionText && /正在加载|后端未连接/.test(sectionText)) failures.push("financial section contains loading or error text");
  if (structuredScore.tables < minTables) failures.push(`API financial structured table count ${structuredScore.tables} below ${minTables}`);

  return {
    ok: failures.length === 0,
    failures,
    sectionChars: sectionText.length,
    hasMarkdownTableHint: hasMarkdownTableHint(sectionText),
    structuredTables: formattedTables.length,
    parsedStructuredTables: structuredScore.tables,
    parsedStructuredRows: structuredScore.rows,
    parsedStructuredColumns: structuredScore.columns,
    parsedStructuredTableTypes: structuredScore.tableTypes,
    expectedMinTables: minTables
  };
}

export function evaluateFinancialTableDomSnapshot(snapshot = {}, options = {}) {
  const minTables = options.minTables || 1;
  const expectedTitles = options.expectedTitles || [];
  const expectedCells = options.expectedCells || [];
  const titleText = normalizeComparableText((snapshot.titles || []).join(" "));
  const cellText = normalizeComparableText(snapshot.cellText || "");
  const failures = [];

  if (!snapshot.sectionFound) failures.push("financial section not found");
  if ((snapshot.tableCount || 0) < minTables) failures.push(`financial table count ${snapshot.tableCount || 0} below ${minTables}`);
  if (snapshot.rawMarkdownTableText) failures.push("financial section still contains raw markdown table text");
  for (const title of expectedTitles) {
    if (!titleText.includes(normalizeComparableText(title))) failures.push(`expected table title missing: ${title}`);
  }
  for (const cell of expectedCells) {
    if (!cellText.includes(normalizeComparableText(cell))) failures.push(`expected table cell text missing: ${cell}`);
  }
  if (Array.isArray(snapshot.malformedTables) && snapshot.malformedTables.length) {
    failures.push(`malformed financial tables: ${snapshot.malformedTables.map((item) => item.index).join(",")}`);
  }

  return {
    ok: failures.length === 0,
    failures,
    minTables,
    expectedTitles,
    expectedCells,
    ...snapshot
  };
}

function hasMarkdownTableHint(text = "") {
  const value = String(text || "");
  return /\|.+\|/.test(value) && /\|\s*:?-{3,}:?\s*\|/.test(value);
}

function normalizeComparableText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}
