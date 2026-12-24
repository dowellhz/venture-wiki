"use strict";

const { getFinancingSectionData } = require("../../shared-company/company-financing-data-service.js");
const { createUsCompanyFundingService } = require("./us-company-funding-service.js");
const { normalizeUsFundingRoundForCompanyFormatter } = require("../profile-financing-section-builder.js");

const FINANCING_SECTIONS = ["本轮融资", "融资历史"];
const FINANCING_FIELDS = [
  "date",
  "round",
  "amount",
  "transactionQualifier",
  "investors",
  "debtProviders",
  "otherParticipants",
  "valuation",
  "useOfFunds"
];

function createFundingProjectionDriftService({ fundingService = createUsCompanyFundingService() } = {}) {
  function compare(company = {}) {
    const canonical = fundingService.build(company);
    const sections = FINANCING_SECTIONS.map((section) => compareSection(
      section,
      readStoredProjection(company, section),
      canonical.projection.formattedSections[section]
    ));
    const mismatches = sections.flatMap((item) => item.mismatches);
    return {
      companyId: company.id || "",
      title: company.title || company.nameEn || "",
      drifted: mismatches.length > 0,
      mismatchCount: mismatches.length,
      mismatches,
      sections,
      sourceRevision: canonical.projection.sourceRevision
    };
  }
  return { compare };
}

function readStoredProjection(company, section) {
  if (Number(company?.fundingFactsVersion || 0) >= 1) {
    return company?.fundingProjection?.formattedSections?.[section]
      || company?.formattedSections?.[section]
      || null;
  }
  return getFinancingSectionData(company, section);
}

function compareSection(section, legacyData, projectedData) {
  const legacy = comparableRows(legacyData?.rounds);
  const projected = comparableRows(projectedData?.rounds);
  const mismatches = [];
  const remaining = projected.map((row, index) => ({ row, index }));
  for (let index = 0; index < legacy.length; index += 1) {
    const before = legacy[index];
    const matchIndex = bestRowMatchIndex(before, remaining);
    const matched = matchIndex >= 0 ? remaining.splice(matchIndex, 1)[0] : null;
    const after = matched?.row || null;
    if (!before || !after) {
      mismatches.push({ section, row: index, field: "row", before, after });
      continue;
    }
    for (const field of FINANCING_FIELDS) {
      if (before[field] === after[field]) continue;
      mismatches.push({ section, row: index, field, before: before[field], after: after[field] });
    }
  }
  for (const item of remaining) mismatches.push({ section, row: item.index, field: "row", before: null, after: item.row });
  return { section, legacyRows: legacy.length, projectedRows: projected.length, mismatches };
}

function comparableRows(rows = []) {
  return (Array.isArray(rows) ? rows : []).map((row) => Object.fromEntries(
    FINANCING_FIELDS.map((field) => [field, normalizeComparableValue(field, row?.[field])])
  ));
}

function normalizeComparableValue(field, value) {
  const text = String(value || "").normalize("NFKC").replace(/\s+/g, " ").trim();
  if (field === "date") return normalizeDate(text);
  if (field === "round") return normalizeUsFundingRoundForCompanyFormatter(text).toLowerCase();
  if (field === "amount" || field === "valuation") return normalizeMoney(text) || text.toLowerCase().replace(/[\s,，]/g, "");
  if (["investors", "debtProviders", "otherParticipants"].includes(field)) {
    return text
      .replace(/[（(](?:领投|联合领投|跟投|参投|战略投资|贷款方|顾问)[）)]/g, "")
      .replace(/\s*[,，、;；]\s*/g, "、")
      .toLowerCase();
  }
  return text;
}

function normalizeDate(text) {
  const match = text.match(/(\d{4})(?:[-/.年](\d{1,2}))?(?:[-/.月](\d{1,2}))?/);
  if (!match) return text.toLowerCase();
  return [match[1], match[2] ? String(Number(match[2])).padStart(2, "0") : "", match[3] ? String(Number(match[3])).padStart(2, "0") : ""].filter(Boolean).join("-");
}

function normalizeMoney(text) {
  const chinese = text.match(/([0-9]+(?:\.[0-9]+)?)\s*(亿|万)?\s*(美元|美金)/i);
  if (chinese) return `usd:${Math.round(Number(chinese[1]) * (chinese[2] === "亿" ? 100_000_000 : chinese[2] === "万" ? 10_000 : 1))}`;
  const usd = text.match(/(?:US)?\$\s*([0-9][0-9,.]*)\s*(billion|bn|b|million|mn|m|thousand|k)?/i);
  if (!usd) return "";
  const number = Number(usd[1].replace(/,/g, ""));
  const unit = String(usd[2] || "").toLowerCase();
  const multiplier = /^(?:billion|bn|b)$/.test(unit) ? 1_000_000_000 : /^(?:million|mn|m)$/.test(unit) ? 1_000_000 : /^(?:thousand|k)$/.test(unit) ? 1_000 : 1;
  return Number.isFinite(number) ? `usd:${Math.round(number * multiplier)}` : "";
}

function bestRowMatchIndex(row, candidates) {
  let best = { index: -1, score: 0 };
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index].row;
    const score = (row.date && row.date === candidate.date ? 3 : 0)
      + (row.round && row.round === candidate.round ? 3 : 0)
      + (row.amount && row.amount === candidate.amount ? 2 : 0);
    if (score > best.score) best = { index, score };
  }
  return best.score >= 2 ? best.index : -1;
}

module.exports = { createFundingProjectionDriftService };
