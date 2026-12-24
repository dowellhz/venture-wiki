const { cleanValue, tableCell } = require("./company-intro-text-utils.js");
const { financingRoundRank } = require("./company-financing-data-service.js");

const FINANCING_TABLE_HEADERS = new Map([
  ["时间", "date"],
  ["日期", "date"],
  ["年份", "date"],
  ["轮次", "round"],
  ["融资轮次", "round"],
  ["阶段", "round"],
  ["金额", "amount"],
  ["融资金额", "amount"],
  ["融资额", "amount"],
  ["交易阶段", "transactionQualifier"],
  ["关闭阶段", "transactionQualifier"],
  ["股权投资方", "equityInvestors"],
  ["投资方", "equityInvestors"],
  ["投资人", "equityInvestors"],
  ["投资机构", "equityInvestors"],
  ["领投方", "equityInvestors"],
  ["债务资金方", "debtProviders"],
  ["贷款方", "debtProviders"],
  ["贷款机构", "debtProviders"],
  ["其他参与方", "otherParticipants"],
  ["估值", "valuation"],
  ["投后估值", "valuation"],
  ["投前估值", "valuation"],
  ["资金用途", ""]
]);

function normalizeFinancingRound(round) {
  if (!round) return null;
  if (typeof round === "string") return parseFinancingRound(round);
  const equityInvestors = cleanFinancingCell(round.equityInvestors || round.investors || round.investor || round.股权投资方 || round.投资方 || "");
  const item = {
    date: cleanFinancingCell(round.date || round.time || round.时间 || ""),
    round: cleanFinancingCell(round.round || round.stage || round.轮次 || ""),
    amount: cleanFinancingCell(round.amount || round.金额 || ""),
    investors: equityInvestors,
    valuation: cleanFinancingCell(round.valuation || round.估值 || round.postMoney || "")
  };
  const sourceRefs = (Array.isArray(round.sourceRefs) ? round.sourceRefs : [])
    .filter(hasFundingEvidenceRef)
    .map((source) => ({ ...source }));
  if (sourceRefs.length) item.sourceRefs = sourceRefs;
  const transactionQualifier = cleanFinancingCell(round.transactionQualifier || round.交易阶段 || "");
  const debtProviders = cleanFinancingCell(round.debtProviders || round.债务资金方 || "");
  const otherParticipants = cleanFinancingCell(round.otherParticipants || round.其他参与方 || "");
  if (round.equityInvestors != null || round.股权投资方 != null) item.equityInvestors = equityInvestors;
  if (transactionQualifier) item.transactionQualifier = transactionQualifier;
  if (debtProviders) item.debtProviders = debtProviders;
  if (otherParticipants) item.otherParticipants = otherParticipants;
  if (/当前来源未找到|需补充材料|人工核验/.test(Object.values(item).join(" "))) return null;
  if (isInvalidFinancingRoundItem(item)) return null;
  if (!item.date && !item.amount && !item.investors && !item.debtProviders && !item.valuation
    && !sourceRefs.length) return null;
  if (/当前来源未找到|需补充材料|人工核验/.test(item.round)) return null;
  return Object.values(item).some(Boolean) ? item : null;
}

function hasFundingEvidenceRef(source = {}) {
  return [source.evidenceId, source.sourceId, source.url, source.title, source.quote]
    .some((value) => cleanValue(value));
}

function cleanFinancingCell(value) {
  const text = cleanValue(value);
  return /^(?:-|--|—|N\/A)$/i.test(text) ? "" : text;
}

function dedupeFinancingRounds(rounds = []) {
  const seen = new Map();
  const result = [];
  for (const round of rounds) {
    const item = normalizeFinancingRound(round);
    if (!item) continue;
    const cells = [
      item.date,
      item.round,
      item.amount,
      item.transactionQualifier,
      item.equityInvestors,
      item.debtProviders,
      item.otherParticipants,
      item.valuation
    ].map(normalizeFinancingComparableCell);
    const key = cells.slice(0, 3).filter(Boolean).length >= 2 ? cells.slice(0, 3).join("|") : cells.join("|");
    const index = seen.get(key);
    if (index !== undefined) {
      if (Object.values(item).join("").length > Object.values(result[index] || {}).join("").length) result[index] = item; continue;
    }
    seen.set(key, result.length);
    result.push(item);
  }
  return result;
}

function normalizeFinancingComparableCell(value) {
  return cleanValue(value)
    .replace(/^(?:-|未披露|不详|无)$/i, "")
    .replace(/人民币|元|\s+/g, "")
    .toLowerCase();
}

function isInvalidFinancingRoundItem(item = {}) {
  const text = Object.values(item).join(" ");
  if (/公司披露或检索到\s*\d+\s*轮融资记录|最近一轮为/.test(text)) return true;
  if (/^(?:轮次|融资轮次|阶段|stage)$/i.test(cleanValue(item.round || ""))) return true;
  if (cleanValue(item.date || "").length > 40 && /融资记录|最近一轮/.test(item.date)) return true;
  return false;
}

function parseFinancingRound(line) {
  const parts = String(line || "").split(/[｜|]/).map((part) => part.trim()).filter(Boolean);
  const item = {
    date: "",
    round: "",
    amount: "",
    transactionQualifier: "",
    equityInvestors: "",
    debtProviders: "",
    otherParticipants: "",
    investors: "",
    valuation: ""
  };
  for (const part of parts) {
    if (/^(金额|融资金额)[:：]/.test(part)) item.amount = cleanValue(part.replace(/^(金额|融资金额)[:：]/, ""));
    else if (/^(股权投资方|投资方|投资人|主要投资方)[:：]/.test(part)) {
      item.equityInvestors = cleanValue(part.replace(/^(股权投资方|投资方|投资人|主要投资方)[:：]/, ""));
      item.investors = item.equityInvestors;
    } else if (/^(债务资金方|贷款方)[:：]/.test(part)) {
      item.debtProviders = cleanValue(part.replace(/^(债务资金方|贷款方)[:：]/, ""));
    } else if (/^(其他参与方)[:：]/.test(part)) {
      item.otherParticipants = cleanValue(part.replace(/^(其他参与方)[:：]/, ""));
    } else if (/^(交易阶段|关闭阶段)[:：]/.test(part)) {
      item.transactionQualifier = cleanValue(part.replace(/^(交易阶段|关闭阶段)[:：]/, ""));
    }
    else if (/^(投后估值|投前估值|估值)[:：]/.test(part)) item.valuation = cleanValue(part);
    else if (!item.date && /\d{4}|年|月/.test(part)) item.date = cleanValue(part);
    else if (!item.round && /(轮|融资|IPO|上市)/i.test(part)) item.round = cleanValue(part);
    else if (!item.amount && /万元|亿元|美元|RMB|USD/i.test(part)) item.amount = cleanValue(part);
  }
  return Object.values(item).some(Boolean) ? item : null;
}

function parseMarkdownFinancingTableRows(text) {
  const lines = String(text || "")
    .replace(/｜/g, "|")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.includes("|"));
  if (!lines.length) return [];
  let headers = [];
  const rows = [];
  for (const line of lines) {
    const cells = splitMarkdownTableCells(line);
    if (!cells.length) continue;
    let cursor = 0;
    while (cursor < cells.length) {
      if (cursor > 0 && !cells[cursor]) {
        cursor += 1;
        continue;
      }
      const tableHeaders = readFinancingTableHeaders(cells, cursor);
      if (tableHeaders.length) {
        headers = tableHeaders;
        cursor += tableHeaders.length;
        continue;
      }
      if (!headers.length) break;
      const rowCells = cells.slice(cursor, cursor + headers.length);
      if (rowCells.length < headers.length) break;
      cursor += headers.length;
      if (rowCells.every(isMarkdownSeparatorCell)) continue;
      rows.push(normalizeFinancingRound(mapFinancingTableRow(headers, rowCells)));
    }
  }
  return rows.filter(Boolean);
}

function readFinancingTableHeaders(cells, startIndex) {
  const headers = [];
  for (let index = startIndex; index < cells.length; index += 1) {
    if (!FINANCING_TABLE_HEADERS.has(cells[index])) break;
    headers.push(cells[index]);
  }
  const fields = headers.map((header) => FINANCING_TABLE_HEADERS.get(header)).filter(Boolean);
  const identifiesFinancingTable = fields.includes("round")
    && fields.some((field) => ["amount", "equityInvestors", "valuation"].includes(field));
  return identifiesFinancingTable ? headers : [];
}

function mapFinancingTableRow(headers, cells) {
  const item = {};
  headers.forEach((header, index) => {
    const field = FINANCING_TABLE_HEADERS.get(header);
    if (!field) return;
    item[field] = cells[index];
    if (field === "equityInvestors") item.investors = cells[index];
  });
  return item;
}

function isMarkdownSeparatorCell(cell) {
  return /^:?-{2,}:?$/.test(String(cell || ""));
}

function containsFinancingMarkdownTable(text) {
  const cells = splitMarkdownTableCells(String(text || "").replace(/｜/g, "|"));
  return cells.some((_, index) => readFinancingTableHeaders(cells, index).length > 0);
}

function splitMarkdownTableCells(line) {
  return String(line || "")
    .replace(/^\s*\|/, "")
    .replace(/\|\s*$/, "")
    .split("|")
    .map((cell) => cleanValue(cell));
}

function renderFinancingRound(round) {
  const item = normalizeFinancingRound(round);
  if (!item) return "";
  return [
    item.date,
    item.round,
    item.amount ? `金额：${item.amount}` : "",
    item.transactionQualifier ? `交易阶段：${item.transactionQualifier}` : "",
    (item.equityInvestors || item.investors) ? `投资方：${item.equityInvestors || item.investors}` : "",
    item.debtProviders ? `债务资金方：${item.debtProviders}` : "",
    item.otherParticipants ? `其他参与方：${item.otherParticipants}` : "",
    item.valuation || ""
  ].filter(Boolean).join("｜");
}

function renderFinancingTable(rounds) {
  const items = Array.isArray(rounds) ? rounds.map(normalizeFinancingRound).filter(Boolean) : [];
  if (!items.length) return [];
  return [
    "| 年份 | 轮次 | 投资方 | 融资金额 | 估值 |",
    "| --- | --- | --- | --- | --- |",
    ...items.map((item) => `| ${tableCell(item.date)} | ${tableCell(item.round)} | ${tableCell(item.investors)} | ${tableCell(item.amount)} | ${tableCell(normalizeValuationCell(item.valuation))} |`)
  ];
}

function renderFinancingSummary(rounds) {
  const items = Array.isArray(rounds) ? rounds.map(normalizeFinancingRound).filter(Boolean) : [];
  if (!items.length) return "";
  const latest = getLatestFinancingRound(items);
  const investors = Array.from(new Set(items.flatMap((item) => String(item.investors || "").split(/[、，,]/).map((part) => part.trim()).filter(Boolean)))).slice(0, 8);
  const parts = [
    `公司披露或检索到 ${items.length} 轮融资记录`,
    latest ? `最近一轮为${[latest.date, latest.round].filter(Boolean).join(" ")}${latest.amount ? `，融资金额${latest.amount}` : ""}${latest.valuation ? `，${formatValuationSummary(latest.valuation)}` : ""}` : "",
    investors.length ? `主要投资方包括${investors.join("、")}` : ""
  ].filter(Boolean);
  return parts.length ? `${parts.join("；")}。` : "";
}

function getLatestFinancingRound(rounds = []) {
  return (Array.isArray(rounds) ? rounds : [])
    .map((round, index) => ({ round: normalizeFinancingRound(round), index }))
    .filter((item) => item.round)
    .sort(compareFinancingRecency)
    .at(-1)?.round || null;
}

function compareFinancingRecency(left, right) {
  const leftDate = financingDateScore(left.round.date);
  const rightDate = financingDateScore(right.round.date);
  if (leftDate && rightDate && leftDate !== rightDate) return leftDate - rightDate;
  const roundDelta = financingRoundRank(left.round.round) - financingRoundRank(right.round.round);
  if (roundDelta) return roundDelta;
  return leftDate - rightDate || left.index - right.index;
}

function financingDateScore(value = "") {
  const match = String(value || "").match(/(19\d{2}|20\d{2})(?:[年\-\/.](\d{1,2}))?(?:[月\-\/.](\d{1,2}))?/);
  if (!match) return 0;
  return Number(match[1]) * 10000 + Number(match[2] || 12) * 100 + Number(match[3] || 28);
}

function normalizeValuationCell(value) {
  return cleanValue(String(value || "").replace(/^(?:投前估值|投后估值|估值)[:：]?/, ""));
}

function formatValuationSummary(value) {
  const text = cleanValue(value);
  if (/^(?:投前估值|投后估值|估值)/.test(text)) return text.replace(/[:：]/, "");
  return `估值${normalizeValuationCell(text)}`;
}

function looksLikeFinancingRound(line) {
  return /\d{4}.*(?:轮|融资|投资|\$|美元|USD|RMB|人民币|万元|亿元)|(?:天使轮|种子(?:\+{1,2})?轮|战略投资|战略融资|股权融资|Pre-?A|A轮|B轮|C轮|D轮|E轮|F轮|pre-IPO|IPO)/i.test(String(line || ""));
}

module.exports = {
  normalizeFinancingRound,
  dedupeFinancingRounds,
  parseFinancingRound,
  parseMarkdownFinancingTableRows,
  renderFinancingRound,
  renderFinancingTable,
  renderFinancingSummary,
  getLatestFinancingRound,
  financingDateScore,
  looksLikeFinancingRound,
  containsFinancingMarkdownTable
};
