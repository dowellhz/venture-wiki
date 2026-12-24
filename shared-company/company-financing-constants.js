const FINANCING_HISTORY_SECTION = "融资历史";
const CURRENT_FINANCING_SECTION = "本轮融资";
const FINANCING_SECTIONS = new Set([FINANCING_HISTORY_SECTION, CURRENT_FINANCING_SECTION]);

const CURRENT_FINANCING_EVIDENCE_KEYWORDS = Object.freeze([
  "本轮融资", "最近一轮", "融资", "投资方", "领投", "跟投", "估值", "资金用途",
  "funding", "financing", "raised", "raises", "raise", "led by", "investor", "investors",
  "valuation", "use of funds", "Series", "seed", "pre-seed", "IPO"
]);
const FINANCING_HISTORY_EVIDENCE_KEYWORDS = Object.freeze([
  "融资历史", "历史融资", "轮融资", "A轮", "B轮", "C轮", "D轮", "E轮", "F轮", "Pre-A", "天使轮", "股东",
  ...CURRENT_FINANCING_EVIDENCE_KEYWORDS
]);

const NON_FINANCING_EVENT_ROUND = /^(?:增资|历次增资|注册资本变更|股权转让|股份转让|工商变更|认缴|实缴|出资|增资扩股)$/;
const CAPITAL_MARKET_EVENT = /(?:IPO|上市|递表|上市申请|发行|募资安排|募投项目|招股|港交所|科创板)/i;
const PARTNERSHIP_EVENT = /(?:合作|订单|合同|授权|license|licence|管线合作|商业化协议|里程碑付款)/i;
const FINANCING_EVENT_TYPES = new Set([
  "financing_round",
  "ipo",
  "listing",
  "partnership",
  "grant",
  "equity_change",
  "other"
]);

const FIELD_ALIASES = {
  date: /^(?:时间|日期|年份|年度|融资时间|披露时间)$/i,
  round: /^(?:轮次|阶段|融资轮次|融资阶段|事件)$/i,
  amount: /^(?:金额|融资金额|融资额|募资|募集资金|发行规模)$/i,
  equityInvestors: /^(?:股权投资方|投资方|投资人|投资机构|股东|认购方|战略投资者|领投方)$/i,
  debtProviders: /^(?:债务资金方|债务融资方|贷款方|贷款机构|授信方|债权人)$/i,
  otherParticipants: /^(?:其他参与方|财务顾问|承销商)$/i,
  transactionQualifier: /^(?:交易阶段|关闭阶段|交割阶段)$/i,
  valuation: /^(?:估值|投后估值|投前估值|市值)$/i,
  useOfFunds: /^(?:资金用途|用途|募投项目|募集资金用途)$/i
};

const FIELD_FOR_HEADER = {
  时间: "date",
  轮次: "round",
  金额: "amount",
  交易阶段: "transactionQualifier",
  股权投资方: "equityInvestors",
  债务资金方: "debtProviders",
  其他参与方: "otherParticipants",
  估值: "valuation",
  资金用途: "useOfFunds"
};

module.exports = {
  FINANCING_HISTORY_SECTION,
  CURRENT_FINANCING_SECTION,
  FINANCING_SECTIONS,
  CURRENT_FINANCING_EVIDENCE_KEYWORDS,
  FINANCING_HISTORY_EVIDENCE_KEYWORDS,
  NON_FINANCING_EVENT_ROUND,
  CAPITAL_MARKET_EVENT,
  PARTNERSHIP_EVENT,
  FINANCING_EVENT_TYPES,
  FIELD_ALIASES,
  FIELD_FOR_HEADER
};
