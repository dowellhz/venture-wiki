"use strict";

const {
  FINANCING_HISTORY_SECTION,
  financingDataToMarkdownText,
  normalizeFinancingDataStructure
} = require("../../formatting/company-financing-data-service.js");
const {
  buildFinding,
  clean,
  isRadarQualityProfile
} = require("./company-quality-utils.js");

const ROUND_ORDER = ["天使轮", "Pre-A轮", "A轮", "B轮", "C轮", "C+轮", "D轮", "E轮"];

function inspectFinancingContinuity(entry, sources, findings, options = {}) {
  const history = clean(entry.sections?.融资历史);
  const sourceText = [
    entry.sections?.融资历史,
    entry.sections?.本轮融资,
    entry.companyIntroData?.financing?.content,
    ...(entry.companyIntroData?.financing?.rounds || []).map((round) => Object.values(round || {}).join(" ")),
    ...sources.map(sourceBodyText)
  ].map(clean).filter(Boolean).join("\n");
  const mentioned = collectRounds(sourceText);
  const present = collectRounds(history);
  for (const round of ROUND_ORDER) {
    if (!mentioned.has(round) || present.has(round)) continue;
    findings.push(buildFinding(
      isRadarQualityProfile(options.profile) ? "info" : "warn",
      "financing_history_missing_known_round",
      "融资历史缺少来源中出现的轮次",
      `来源材料出现「${round}」，但融资历史表未记录该轮次，应补搜或标记待核验。`
    ));
  }
}

function buildStructuredFinancingHistory(entry = {}) {
  const structured = normalizeFinancingDataStructure({
    kind: "financingData",
    section: FINANCING_HISTORY_SECTION,
    rounds: entry.companyIntroData?.financing?.rounds || []
  }, { section: FINANCING_HISTORY_SECTION });
  if (!structured?.rounds?.length) return null;
  const present = collectRounds(entry.sections?.融资历史 || "");
  const structuredRounds = collectRounds(structured.rounds.map((round) => Object.values(round || {}).join(" ")).join("\n"));
  const missing = Array.from(structuredRounds).filter((round) => !present.has(round));
  if (!missing.length) return null;
  const text = financingDataToMarkdownText(structured, { section: FINANCING_HISTORY_SECTION });
  return text ? { changed: true, text, missing } : null;
}

function collectRounds(text = "") {
  const normalized = clean(text).replace(/\s+/g, "");
  const rounds = new Set();
  for (const round of ROUND_ORDER) {
    const pattern = round.replace("+", "\\+").replace("-", "[-\\s]?");
    if (new RegExp(pattern, "i").test(normalized)) rounds.add(round);
  }
  for (const match of normalized.matchAll(/Series([A-J])(\+?)/gi)) {
    rounds.add(`${match[1].toUpperCase()}${match[2] || ""}轮`);
  }
  return rounds;
}

function sourceBodyText(source = {}) {
  return [
    source.parsedText,
    source.extractedMarkdown,
    source.summary,
    ...(source.publicPages || []).map((page) => [page.title, page.text, page.parsedText, page.summary].filter(Boolean).join("\n"))
  ].filter(Boolean).join("\n");
}

module.exports = {
  buildStructuredFinancingHistory,
  collectRounds,
  inspectFinancingContinuity
};
