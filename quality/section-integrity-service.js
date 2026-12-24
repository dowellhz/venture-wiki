const { isMissingInfoText } = require("../shared/no-evidence-text.js");
const { normalizeSectionMapLeadingCommas } = require("../text/public.js");

const MISSING_SECTION_VALUE_RE = /暂无可用信息|未提供/;

function repairCompanySectionIntegrity({ type = "", sections = {}, companyIntro = "" } = {}) {
  if (type !== "公司") return { ...(sections || {}) };
  const repaired = normalizeSectionMapLeadingCommas(sections);
  if (isMissingSectionValue(repaired.竞争对手)) {
    const competitor = extractCompetitorSection([
      repaired.竞争对手,
      repaired.行业地位,
      companyIntro
    ].join("\n\n"));
    if (competitor) repaired.竞争对手 = competitor;
  }
  return repaired;
}

function isMissingSectionValue(value) {
  const text = String(value || "").trim();
  return !text || isMissingInfoText(text) || MISSING_SECTION_VALUE_RE.test(text);
}

function extractCompetitorSection(text) {
  const value = String(text || "");
  const table = extractMarkdownTable(value, /竞争对手|竞品|主要玩家/);
  if (table) return table;
  const prose = extractCompetitorProse(value);
  return prose;
}

function extractMarkdownTable(text, headerPattern) {
  const lines = String(text || "").split(/\n+/).map((line) => line.trim()).filter(Boolean);
  for (let index = 0; index < lines.length; index += 1) {
    if (!/^\|.*\|$/.test(lines[index]) || !headerPattern.test(lines[index])) continue;
    const tableLines = [];
    for (let lineIndex = index; lineIndex < lines.length && /^\|.*\|$/.test(lines[lineIndex]); lineIndex += 1) {
      tableLines.push(lines[lineIndex]);
    }
    const normalized = normalizeMarkdownTableLines(tableLines);
    if (normalized) return normalized;
  }
  return extractFlatMarkdownTable(text, headerPattern);
}

function extractFlatMarkdownTable(text, headerPattern) {
  const value = String(text || "");
  const headerMatch = value.match(/\|\s*(?:竞争对手|竞品|主要玩家)\s*\|/);
  if (!headerMatch || !headerPattern.test(headerMatch[0])) return "";
  const tail = value.slice(headerMatch.index);
  const endMatch = tail.slice(1).match(/\s+\d{1,2}\.\s*(?:经营进展|融资与股东|客户与案例|风险与问题)/);
  const tableText = endMatch ? tail.slice(0, endMatch.index + 1) : tail;
  const cells = tableText
    .split("|")
    .map((cell) => cell.trim())
    .filter(Boolean);
  const separatorIndex = cells.findIndex((cell) => /^:?-{2,}:?$/.test(cell));
  if (separatorIndex <= 0) return "";
  const headers = cells.slice(0, separatorIndex);
  const columnCount = headers.length;
  if (columnCount < 2 || columnCount > 6) return "";
  const bodyStart = separatorIndex + columnCount;
  const bodyCells = cells.slice(bodyStart);
  const rows = [];
  for (let index = 0; index + columnCount <= bodyCells.length; index += columnCount) {
    const row = bodyCells.slice(index, index + columnCount);
    if (row.some((cell) => cell && !/^:?-{2,}:?$/.test(cell))) rows.push(row);
  }
  if (!rows.length) return "";
  return renderMarkdownTable(headers, rows);
}

function normalizeMarkdownTableLines(lines) {
  const rows = lines
    .map((line) => line.replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim()))
    .filter((cells) => cells.length >= 2);
  if (rows.length < 3) return "";
  const headers = rows[0];
  const body = rows.slice(2).filter((row) => row.some((cell) => cell && !/^:?-{2,}:?$/.test(cell)));
  if (!body.length) return "";
  return renderMarkdownTable(headers, body);
}

function renderMarkdownTable(headers, rows) {
  const cleanHeaders = headers.map(tableCell).filter(Boolean);
  if (!cleanHeaders.length) return "";
  const columnCount = cleanHeaders.length;
  const cleanRows = rows
    .map((row) => row.slice(0, columnCount).map(tableCell))
    .filter((row) => row.some(Boolean));
  if (!cleanRows.length) return "";
  return [
    `| ${cleanHeaders.join(" | ")} |`,
    `| ${cleanHeaders.map(() => "---").join(" | ")} |`,
    ...cleanRows.map((row) => `| ${row.map((cell) => cell || "-").join(" | ")} |`)
  ].join("\n");
}

function extractCompetitorProse(text) {
  const fragments = String(text || "")
    .split(/(?<=[。！？!?；;])\s*/)
    .map((item) => item.trim())
    .filter(Boolean)
    .filter((item) => /(竞争对手|竞品|竞对|主要玩家|同类公司|同行公司|替代方案|替代产品|竞争格局(?:包括|：))/.test(item))
    .filter((item) => !isMissingSectionValue(item));
  return Array.from(new Set(fragments)).slice(0, 4).join(" ");
}

function tableCell(value) {
  return String(value || "").replace(/\|/g, "／").replace(/\s+/g, " ").trim();
}

module.exports = {
  repairCompanySectionIntegrity,
  extractCompetitorSection,
  isMissingSectionValue
};
