"use strict";

const MARKET_DEFINITIONS = Object.freeze({
  HK: Object.freeze({
    code: "HK",
    marketLabel: "港股",
    venueLabel: "香港联合交易所",
    ipoLabel: "港股 IPO"
  }),
  SSE_STAR: Object.freeze({
    code: "SSE_STAR",
    marketLabel: "科创板",
    venueLabel: "上海证券交易所科创板",
    ipoLabel: "科创板 IPO"
  }),
  SSE_MAIN: Object.freeze({
    code: "SSE_MAIN",
    marketLabel: "沪市主板",
    venueLabel: "上海证券交易所主板",
    ipoLabel: "沪市主板 IPO"
  }),
  SZSE_GEM: Object.freeze({
    code: "SZSE_GEM",
    marketLabel: "创业板",
    venueLabel: "深圳证券交易所创业板",
    ipoLabel: "创业板 IPO"
  }),
  SZSE_MAIN: Object.freeze({
    code: "SZSE_MAIN",
    marketLabel: "深市主板",
    venueLabel: "深圳证券交易所主板",
    ipoLabel: "深市主板 IPO"
  }),
  BSE: Object.freeze({
    code: "BSE",
    marketLabel: "北交所",
    venueLabel: "北京证券交易所",
    ipoLabel: "北交所 IPO"
  }),
  A_SHARE: Object.freeze({
    code: "A_SHARE",
    marketLabel: "A 股",
    venueLabel: "中国境内证券交易所",
    ipoLabel: "A 股 IPO"
  }),
  UNKNOWN: Object.freeze({
    code: "",
    marketLabel: "待识别市场",
    venueLabel: "待识别上市市场",
    ipoLabel: "IPO"
  })
});

const MARKET_ALIASES = new Map([
  ["HK", "HK"],
  ["H股", "HK"],
  ["港股", "HK"],
  ["香港联合交易所", "HK"],
  ["香港联交所", "HK"],
  ["SSE_STAR", "SSE_STAR"],
  ["STAR", "SSE_STAR"],
  ["科创板", "SSE_STAR"],
  ["SSE_MAIN", "SSE_MAIN"],
  ["沪市主板", "SSE_MAIN"],
  ["上交所主板", "SSE_MAIN"],
  ["SZSE_GEM", "SZSE_GEM"],
  ["GEM", "SZSE_GEM"],
  ["创业板", "SZSE_GEM"],
  ["SZSE_MAIN", "SZSE_MAIN"],
  ["深市主板", "SZSE_MAIN"],
  ["深交所主板", "SZSE_MAIN"],
  ["BSE", "BSE"],
  ["北交所", "BSE"],
  ["北京证券交易所", "BSE"],
  ["A_SHARE", "A_SHARE"],
  ["A股", "A_SHARE"],
  ["A 股", "A_SHARE"]
]);

const DOCUMENT_MARKET_RULES = Object.freeze([
  Object.freeze({
    code: "SSE_STAR",
    pattern: /(?:首次公开发行\s*A\s*股股票并在科创板上市|上海证券交易所科创板上市|上交所科创板上市|科创板首次公开发行)/iu
  }),
  Object.freeze({
    code: "SZSE_GEM",
    pattern: /(?:首次公开发行\s*A\s*股股票并在创业板上市|深圳证券交易所创业板上市|深交所创业板上市|创业板首次公开发行)/iu
  }),
  Object.freeze({
    code: "BSE",
    pattern: /(?:向不特定合格投资者公开发行股票并在北京证券交易所上市|北京证券交易所上市|北交所上市)/u
  }),
  Object.freeze({
    code: "SSE_MAIN",
    pattern: /(?:首次公开发行\s*A\s*股股票并在上海证券交易所主板上市|上海证券交易所主板上市|上交所主板上市)/iu
  }),
  Object.freeze({
    code: "SZSE_MAIN",
    pattern: /(?:首次公开发行\s*A\s*股股票并在深圳证券交易所主板上市|深圳证券交易所主板上市|深交所主板上市)/iu
  }),
  Object.freeze({
    code: "HK",
    pattern: /(?:申请在香港联合交易所有限公司(?:主板|创业板)?上市|于香港联合交易所有限公司(?:主板|创业板)?上市|香港公开发售及国际发售|GLOBAL\s+OFFERING)/iu
  })
]);

function normalizeProspectusMarketCode(value = "") {
  const normalized = String(value || "").trim();
  if (!normalized) return "";
  return MARKET_ALIASES.get(normalized)
    || MARKET_ALIASES.get(normalized.toUpperCase())
    || "";
}

function getProspectusMarketDescriptor(value = "") {
  const code = normalizeProspectusMarketCode(
    value && typeof value === "object" ? value.market || value.code : value
  );
  return MARKET_DEFINITIONS[code] || MARKET_DEFINITIONS.UNKNOWN;
}

function inferProspectusMarket({ text = "", originalUrl = "", submittedMarket = "" } = {}) {
  const documentText = String(text || "").slice(0, 120000);
  const submittedCode = normalizeProspectusMarketCode(submittedMarket);
  const documentMatch = DOCUMENT_MARKET_RULES.find((rule) => rule.pattern.test(documentText));
  if (documentMatch) {
    return buildMarketResolution(documentMatch.code, {
      source: "document",
      confidence: "high",
      submittedCode,
      conflict: Boolean(submittedCode && submittedCode !== documentMatch.code)
    });
  }
  const urlCode = inferMarketFromOfficialUrl(originalUrl);
  if (urlCode) {
    return buildMarketResolution(urlCode, {
      source: "official_url",
      confidence: urlCode === "HK" ? "high" : "medium",
      submittedCode,
      conflict: Boolean(submittedCode && submittedCode !== urlCode)
    });
  }
  if (submittedCode) {
    return buildMarketResolution(submittedCode, {
      source: "submitted",
      confidence: "medium",
      submittedCode,
      conflict: false
    });
  }
  return buildMarketResolution("", {
    source: "unresolved",
    confidence: "low",
    submittedCode: "",
    conflict: false
  });
}

function inferMarketFromOfficialUrl(value = "") {
  let hostname = "";
  try {
    hostname = new URL(String(value || "")).hostname.toLowerCase();
  } catch {
    return "";
  }
  if (hostname === "hkexnews.hk" || hostname.endsWith(".hkexnews.hk")) return "HK";
  if (hostname === "sse.com.cn" || hostname.endsWith(".sse.com.cn")) return "A_SHARE";
  if (hostname === "szse.cn" || hostname.endsWith(".szse.cn")) return "A_SHARE";
  if (hostname === "bse.cn" || hostname.endsWith(".bse.cn")) return "BSE";
  return "";
}

function buildMarketResolution(code, evidence) {
  const descriptor = MARKET_DEFINITIONS[code] || MARKET_DEFINITIONS.UNKNOWN;
  return {
    ...descriptor,
    evidence: {
      source: evidence.source,
      confidence: evidence.confidence,
      submittedMarket: evidence.submittedCode || "",
      conflict: Boolean(evidence.conflict)
    }
  };
}

module.exports = {
  MARKET_DEFINITIONS,
  normalizeProspectusMarketCode,
  getProspectusMarketDescriptor,
  inferProspectusMarket
};
