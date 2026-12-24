const { normalizeFinancingRound } = require("../normalizers/financing-normalizer.js");
const {
  FINANCING_HISTORY_SECTION,
  CURRENT_FINANCING_SECTION,
  NON_FINANCING_EVENT_ROUND,
  CAPITAL_MARKET_EVENT,
  PARTNERSHIP_EVENT,
  FINANCING_EVENT_TYPES
} = require("./company-financing-constants.js");
const { cleanCell, stripEmptyFields } = require("./company-financing-cell-utils.js");

function normalizeFinancingEvents(value, options = {}) {
  const section = normalizeSectionName(options.section || value?.section);
  const items = Array.isArray(value)
    ? value
    : (Array.isArray(value?.events) ? value.events : value?.rounds);
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => normalizeFinancingEvent(item, { section }))
    .filter(Boolean);
}

function normalizeFinancingEvent(item, options = {}) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const section = normalizeSectionName(options.section || item.section);
  const originalRound = cleanCell(item.round || item.stage || item["轮次"] || item["阶段"]);
  const row = normalizeFinancingRowFields(item, section, originalRound);
  const explicitType = cleanCell(item.type || item.eventType || item["类型"]);
  const inferredType = inferFinancingEventType(item, row, originalRound);
  const type = normalizeFinancingEventType(explicitType) || inferredType;
  if (type === "financing_round" && inferredType && inferredType !== "financing_round") {
    return normalizeFinancingEvent({ ...item, type: inferredType }, { section });
  }
  if (!type) return null;
  return stripEmptyFields({
    type,
    date: row.date,
    round: row.round,
    amount: row.amount,
    equityInvestors: row.equityInvestors,
    debtProviders: row.debtProviders,
    otherParticipants: row.otherParticipants,
    transactionQualifier: row.transactionQualifier,
    investors: row.equityInvestors,
    valuation: row.valuation,
    useOfFunds: row.useOfFunds,
    sourceRefs: Array.isArray(item.sourceRefs) ? item.sourceRefs.filter(Boolean) : undefined,
    fieldEvidence: item.fieldEvidence && typeof item.fieldEvidence === "object"
      ? item.fieldEvidence
      : undefined,
    participantReviewStatus: cleanCell(item.participantReviewStatus),
    reviewStatus: cleanCell(item.reviewStatus),
    confidence: cleanCell(item.confidence || item["置信度"]),
    status: cleanCell(item.status || item["状态"])
  });
}

function normalizeFinancingRowFields(row, section, originalRound = "") {
  const next = {
    date: normalizeFinancingDateCell(row.date || row.time || row["时间"] || row["日期"] || row["年份"]),
    round: normalizeFinancingRound(originalRound),
    amount: cleanCell(row.amount || row["金额"] || row["融资金额"] || row["融资额"]),
    equityInvestors: cleanCell(formatParticipantCell(
      row.equityInvestors
      || row.investors
      || row.investor
      || row["股权投资方"]
      || row["投资方"]
      || row["投资人"]
      || row["投资机构"]
    )),
    debtProviders: cleanCell(formatParticipantCell(
      row.debtProviders
      || row.lenders
      || row["债务资金方"]
      || row["贷款方"]
      || row["贷款机构"]
    )),
    otherParticipants: cleanCell(formatParticipantCell(row.otherParticipants || row["其他参与方"])),
    transactionQualifier: cleanCell(
      row.transactionQualifier
      || row["交易阶段"]
      || row["关闭阶段"]
      || row["交割阶段"]
    ),
    valuation: cleanCell(row.valuation || row["估值"] || row["投后估值"] || row["投前估值"])
  };
  const useOfFunds = cleanCell(row.useOfFunds || row["资金用途"] || row["用途"] || row["募投项目"]);
  if (isAmountDuplicatedFromValuation(next.amount, next.valuation)) next.amount = "";
  if (section === CURRENT_FINANCING_SECTION || useOfFunds) next.useOfFunds = useOfFunds;
  next.investors = next.equityInvestors;
  return next;
}

function formatParticipantCell(value) {
  if (!Array.isArray(value)) return value;
  return value
    .map((participant) => typeof participant === "object" ? participant.name : participant)
    .filter(Boolean)
    .join("、");
}

function isAmountDuplicatedFromValuation(amount, valuation) {
  const amountText = cleanCell(amount);
  const valuationText = cleanCell(valuation);
  if (!amountText || !valuationText) return false;
  if (!/(?:投前|投后)?估值|市值/.test(valuationText)) return false;
  if (/(?:融资金额|融资额|募资|募集|募得|融资总额)/.test(amountText)) return false;
  const amountToken = normalizeAmountToken(amountText);
  const valuationToken = normalizeAmountToken(valuationText);
  return Boolean(amountToken && valuationToken && amountToken === valuationToken);
}

function normalizeAmountToken(value) {
  const text = cleanCell(value).replace(/^(?:超|近|约)/, "");
  const match = text.match(/\d+(?:\.\d+)?\s*(?:亿|万)(?:元|人民币|美元|美金|港元)?|数(?:十|百|千)?万(?:元|人民币|美元|美金)?|数亿(?:元|人民币|美元|美金)?|亿元(?:人民币|美元|美金)?|千万级(?:人民币|元)?/i);
  return cleanCell(match?.[0] || "").replace(/\s+/g, "").toLowerCase();
}

function inferFinancingEventType(item = {}, row = {}, originalRound = "") {
  const text = eventText(item, row, originalRound);
  if (isEquityChangeEvent(originalRound)) return "equity_change";
  if (isCapitalMarketListingEvent(text, row.round)) return "ipo";
  if (PARTNERSHIP_EVENT.test(text) && !hasFinancingRoundLabel(row.round)) return "partnership";
  if (hasFinancingRoundLabel(row.round)) return "financing_round";
  if (/(?:补助|拨款|资助|grant)/i.test(text)) return "grant";
  return row.date || row.amount || row.equityInvestors || row.debtProviders || row.valuation ? "other" : "";
}

function normalizeFinancingEventType(value) {
  const text = String(value || "").trim();
  return FINANCING_EVENT_TYPES.has(text) ? text : "";
}

function normalizeFinancingDateCell(value) {
  const text = cleanCell(value);
  if (!text) return "";
  if (/^(?:今日|今天|昨日|昨天|近日|近期|本周|上周|本月|上月|today|yesterday|recently)$/i.test(text)) return "";
  return text;
}

function isNonFinancingEventRound(value) {
  return isEquityChangeEvent(value);
}

function isEquityChangeEvent(value) {
  return NON_FINANCING_EVENT_ROUND.test(cleanCell(value));
}

function isCapitalMarketListingEvent(text, round = "") {
  const normalizedRound = normalizeFinancingRound(round);
  if (/^(?:Pre-IPO轮|上市前融资)$/i.test(normalizedRound)) return false;
  if (/^IPO$/i.test(normalizedRound)) return true;
  return CAPITAL_MARKET_EVENT.test(cleanCell(text));
}

function eventText(item = {}, row = {}, round = "") {
  return cleanCell([
    round,
    row.round,
    row.date,
    row.amount,
    row.equityInvestors,
    row.debtProviders,
    row.otherParticipants,
    row.transactionQualifier,
    row.valuation,
    row.useOfFunds,
    item.type,
    item.eventType,
    item.event,
    item.title,
    item.description,
    item.date,
    item.time,
    item["类型"],
    item["事件"],
    item["标题"],
    item["描述"],
    item["轮次"],
    item["阶段"],
    item["时间"],
    item["日期"]
  ].filter(Boolean).join(" "));
}

function hasFinancingRoundLabel(value, section = FINANCING_HISTORY_SECTION) {
  const text = normalizeFinancingRound(cleanCell(value));
  if (!text || isNonFinancingEventRound(text)) return false;
  if (section === CURRENT_FINANCING_SECTION) return true;
  return /^(?:种子(?:\+{1,2})?轮|天使\+?轮|Pre-[A-J]\+?轮|[A-J](?:-\d+)?\+?轮|首轮融资|新一轮融资|孵化轮融资|Pre-IPO轮|上市前融资|IPO|上市|战略融资|股权融资|债权融资)$/i.test(text);
}

function normalizeSectionName(section) {
  return section === CURRENT_FINANCING_SECTION ? CURRENT_FINANCING_SECTION : FINANCING_HISTORY_SECTION;
}

module.exports = {
  hasFinancingRoundLabel,
  normalizeFinancingEvent,
  normalizeFinancingEvents,
  normalizeFinancingRowFields
};
