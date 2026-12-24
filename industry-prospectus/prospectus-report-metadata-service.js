"use strict";

const { singleLine } = require("../shared/document-analysis-utils.js");
const { getProspectusMarketDescriptor } = require("./prospectus-market-service.js");

function normalizeProspectusMetadata(value = {}) {
  const market = getProspectusMarketDescriptor(value);
  return {
    companyName: singleLine(value.companyName),
    market: market.code,
    marketLabel: market.marketLabel,
    listingVenue: market.venueLabel,
    marketEvidence: value.marketEvidence && typeof value.marketEvidence === "object" ? value.marketEvidence : {},
    documentVersion: singleLine(value.documentVersion),
    filingDate: singleLine(value.filingDate),
    analysisAsOf: singleLine(value.analysisAsOf),
    filename: singleLine(value.filename),
    pageCount: Number(value.pageCount || 0) || null,
    extractionEngine: singleLine(value.extractionEngine),
    originalUrl: singleLine(value.originalUrl)
  };
}

function buildProspectusSummary(report, metadata, quality) {
  const stance = quality.stance || "待审核";
  const conflict = report.match(/核心矛盾[：:]\s*([^\n]+)/u)?.[1]?.trim() || "核心矛盾待审核";
  const market = getProspectusMarketDescriptor(metadata);
  return `${metadata.companyName || "该公司"}${market.ipoLabel} 基本面判断：${stance}。${conflict}`.slice(0, 300);
}

module.exports = {
  normalizeProspectusMetadata,
  buildProspectusSummary
};
