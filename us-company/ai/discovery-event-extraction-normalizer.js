"use strict";

const { normalizeDomain } = require("../discovery-entity-candidate-model.js");
const {
  normalizeFundingAmountScope
} = require("../../shared-company/funding/funding-amount-scope.js");

const CLASSIFICATIONS = new Set([
  "operating_company_funding",
  "investor_fundraising",
  "industry_news",
  "non_company",
  "unrelated",
  "insufficient_evidence"
]);

function normalizeDiscoveryEventExtraction(value = {}, event = {}) {
  const classification = CLASSIFICATIONS.has(value.classification)
    ? value.classification
    : "insufficient_evidence";
  const isChineseCompany = value.isChineseCompany === true;
  const chinaCompanyConfidence = confidence(value.chinaCompanyConfidence);
  const events = classification === "operating_company_funding" && !(isChineseCompany && chinaCompanyConfidence >= 0.9)
    ? normalizeFundingEvents(value.events, event)
    : [];
  return {
    classification: events.length ? classification : normalizeEmptyClassification(classification),
    reasonZh: text(value.reasonZh, 300),
    isChineseCompany,
    chinaCompanyConfidence,
    events
  };
}

function normalizeFundingEvents(items, sourceEvent) {
  const sourceUrl = cleanUrl(sourceEvent.sourceUrl);
  const rows = Array.isArray(items) ? items : [];
  const seen = new Set();
  const result = [];
  for (const item of rows) {
    const companyName = text(item?.companyName, 120);
    const evidence = normalizeEvidence(item?.evidence, sourceUrl);
    const hasCompanyEvidence = evidence.some((entry) => entry.field === "company_name");
    const hasFundingEvidence = evidence.some((entry) => entry.field === "funding_event");
    if (!companyName || item?.isOperatingCompany === false || !hasCompanyEvidence || !hasFundingEvidence) continue;
    const website = cleanUrl(item.website);
    const normalized = {
      companyName,
      aliases: uniqueStrings(item.aliases, 12, 120),
      website,
      domain: normalizeDomain(website),
      country: text(item.country, 100),
      fundingDate: normalizeDate(item.fundingDate),
      fundingRound: text(item.fundingRound, 80),
      fundingAmount: text(item.fundingAmount, 80),
      fundingAmountScope: normalizeFundingAmountScope(item.fundingAmountScope),
      investors: uniqueStrings(item.investors, 20, 120),
      isOperatingCompany: true,
      confidence: confidence(item.confidence),
      evidence,
      sourceUrl
    };
    const key = `${normalized.companyName.toLowerCase()}|${normalized.fundingDate}|${normalized.fundingRound.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }
  return result.slice(0, 8);
}

function normalizeEvidence(items, sourceUrl) {
  return (Array.isArray(items) ? items : []).map((item) => ({
    field: ["company_name", "funding_event", "website", "country"].includes(item?.field) ? item.field : "",
    quote: text(item?.quote, 400),
    sourceUrl: cleanUrl(item?.sourceUrl) || sourceUrl
  })).filter((item) => item.field && item.quote && item.sourceUrl).slice(0, 16);
}

function normalizeEmptyClassification(classification) {
  return classification === "operating_company_funding" ? "insufficient_evidence" : classification;
}

function uniqueStrings(value, limit, maxLength) {
  const values = Array.isArray(value) ? value : (value ? [value] : []);
  return Array.from(new Set(values.map((item) => text(item, maxLength)).filter(Boolean))).slice(0, limit);
}

function text(value, maxLength) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function cleanUrl(value) {
  const raw = text(value, 500);
  try {
    const url = new URL(raw);
    return /^https?:$/.test(url.protocol) ? url.toString().replace(/\/$/, "") : "";
  } catch {
    return "";
  }
}

function normalizeDate(value) {
  const timestamp = Date.parse(String(value || ""));
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : "";
}

function confidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, Number(number.toFixed(2)))) : 0;
}

module.exports = { normalizeDiscoveryEventExtraction };
