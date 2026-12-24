"use strict";

const {
  companyAliasCandidates,
  normalizeCompanyAliases
} = require("../shared-company/company-alias-utils.js");
const { normalizeCompactCompanyName } = require("../shared/company-name-normalizer.js");
const { stripMissingInfoText } = require("../shared/no-evidence-text.js");

function detectCompanyCompetitionSignal(target = {}, candidate = {}) {
  const targetAliases = buildCompetitionAliases(target);
  const candidateAliases = buildCompetitionAliases(candidate);
  const targetText = readCompetitionText(target);
  const candidateText = readCompetitionText(candidate);
  const targetMention = findMention(targetText, candidateAliases);
  const candidateMention = findMention(candidateText, targetAliases);
  const directions = Number(Boolean(targetMention)) + Number(Boolean(candidateMention));
  return {
    explicit: directions > 0,
    mutual: directions === 2,
    strength: directions === 2 ? 1 : directions === 1 ? 0.8 : 0,
    targetMentionsCandidate: Boolean(targetMention),
    candidateMentionsTarget: Boolean(candidateMention),
    matchedAliases: uniqueStrings([targetMention, candidateMention])
  };
}

function buildCompetitionAliases(company = {}) {
  const aliases = companyAliasCandidates({
    ...company,
    companyAliases: [
      ...normalizeCompanyAliases(company.companyAliases),
      ...normalizeCompanyAliases(company.aliases)
    ]
  });
  const title = String(company.title || "").trim();
  const chineseAiBrand = title.match(/^([\u4e00-\u9fa5]{2,12})\s*AI$/i)?.[1] || "";
  return uniqueStrings([...aliases, chineseAiBrand])
    .map((alias) => ({
      display: alias,
      normalized: normalizeCompactCompanyName(alias)
    }))
    .filter((alias) => isUsefulMentionAlias(alias.normalized));
}

function readCompetitionText(company = {}) {
  return [company.sections?.竞争对手]
    .map((value) => stripMissingInfoText(value))
    .filter(Boolean)
    .join("\n");
}

function findMention(text, aliases = []) {
  const normalizedText = normalizeCompactCompanyName(text);
  if (!normalizedText) return "";
  return aliases.find((alias) => normalizedText.includes(alias.normalized))?.display || "";
}

function isUsefulMentionAlias(alias) {
  const value = String(alias || "");
  if (!value) return false;
  if (/^[a-z0-9]+$/i.test(value)) return value.length >= 4;
  return value.replace(/[^\u4e00-\u9fa5]/g, "").length >= 2;
}

function uniqueStrings(values = []) {
  return Array.from(new Set((values || []).map((value) => String(value || "").trim()).filter(Boolean)));
}

module.exports = {
  buildCompetitionAliases,
  detectCompanyCompetitionSignal,
  readCompetitionText
};
