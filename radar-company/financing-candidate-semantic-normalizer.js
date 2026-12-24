"use strict";

const { cleanCell } = require("./auto-ingest-text-utils.js");
const { cleanCompanyName, hasFinancingHeadlineNoise } = require("./title-utils.js");

function prepareCandidateForSemanticNormalization(candidate = {}, reason = "awaiting-ai") {
  const previous = candidate.semanticNormalization && typeof candidate.semanticNormalization === "object"
    ? candidate.semanticNormalization
    : {};
  return {
    ...candidate,
    investors: "",
    industry: "",
    semanticNormalization: {
      status: "pending",
      source: "structured-ai",
      reason,
      attempts: finiteNumber(previous.attempts, 0),
      lastAttemptAt: cleanCell(previous.lastAttemptAt),
      nextRetryAt: cleanCell(previous.nextRetryAt),
      blockingCode: cleanCell(previous.blockingCode),
      warnings: ["投资方、行业及融资主体尚未完成 AI 证据核验"]
    }
  };
}

function applyAiCandidateSemanticNormalization(candidate = {}, aiResult = {}, options = {}) {
  const prepared = prepareCandidateForSemanticNormalization(candidate);
  const minConfidence = finiteNumber(options.minConfidence, 0.7);
  const confidence = finiteNumber(aiResult.confidence, 0);
  const sourceText = semanticSourceText(candidate);
  const warnings = [];

  if (confidence < minConfidence) {
    return withSemanticStatus(prepared, "warning", "low-confidence", confidence, [
      `AI 语义核验置信度 ${confidence.toFixed(2)} 低于阈值 ${minConfidence.toFixed(2)}`
    ]);
  }

  if (aiResult.financingSubjectConfirmed === false) {
    return withSemanticStatus(prepared, "rejected", "financing-subject-not-confirmed", confidence, [
      cleanCell(aiResult.reason) || "AI 未确认该材料描述的是目标公司的融资事件"
    ]);
  }
  if (aiResult.financingSubjectConfirmed !== true) {
    return withSemanticStatus(prepared, "warning", "financing-subject-not-evaluated", confidence, [
      "AI 未明确确认融资主体，候选已保留并等待重试"
    ]);
  }

  const companyName = groundedCompanyName(aiResult, sourceText);
  if (!companyName) warnings.push("AI 返回的融资主体缺少可核验原文证据，保留候选名等待重试");

  const investors = groundedInvestors(aiResult.investors, sourceText);
  if (hasNonEmptyInvestors(aiResult.investors) && !investors) {
    warnings.push("AI 返回的投资方无法在原文中定位，已留空");
  }

  const industry = groundedIndustry(aiResult, sourceText);
  if (cleanCell(aiResult.industry) && !industry) {
    warnings.push("AI 返回的行业判断缺少原文证据，已留空");
  }

  const next = {
    ...prepared,
    companyName: companyName || prepared.companyName,
    investors,
    industry,
    entityRouting: groundedEntityRouting(aiResult, sourceText, confidence)
  };
  const status = companyName ? "confirmed" : "warning";
  return withSemanticStatus(next, status, status === "confirmed" ? "ai-grounded" : "company-name-not-grounded", confidence, warnings, {
    aiReason: cleanCell(aiResult.reason),
    evidence: {
      companyName: cleanCell(aiResult.companyNameEvidenceQuote),
      industry: cleanCell(aiResult.industryEvidenceQuote),
      investors: normalizedInvestorEvidence(aiResult.investors)
    }
  });
}

function groundedEntityRouting(aiResult = {}, sourceText = "", confidence = 0) {
  const requested = cleanCell(aiResult.targetLibrary).toLowerCase();
  const targetLibrary = ["domestic", "overseas"].includes(requested) ? requested : "unknown";
  const countryOrRegion = cleanCell(aiResult.companyCountryOrRegion);
  const evidenceQuote = cleanCell(aiResult.companyCountryEvidenceQuote);
  const grounded = targetLibrary !== "unknown"
    && Boolean(countryOrRegion)
    && isGroundedQuote(evidenceQuote, sourceText)
    && containsNormalized(evidenceQuote, countryOrRegion);
  return {
    targetLibrary: grounded ? targetLibrary : "unknown",
    countryOrRegion: grounded ? countryOrRegion : "",
    evidenceQuote: grounded ? evidenceQuote : "",
    confidence,
    status: grounded ? "grounded" : "unknown",
    evidenceTrace: { version: "country-grounding-v1", requestedTargetLibrary: targetLibrary,
      requestedCountryOrRegion: countryOrRegion, submittedQuote: evidenceQuote,
      quoteGrounded: isGroundedQuote(evidenceQuote, sourceText),
      countryMentioned: containsNormalized(evidenceQuote, countryOrRegion),
      reason: grounded ? "verified_source_quote" : !evidenceQuote ? "country_quote_missing"
        : !isGroundedQuote(evidenceQuote, sourceText) ? "country_quote_not_in_sources" : "country_not_in_quote" }
  };
}

function groundedCompanyName(aiResult = {}, sourceText = "") {
  const companyName = cleanCompanyName(aiResult.companyName || aiResult.name || "");
  const quote = cleanCell(aiResult.companyNameEvidenceQuote);
  if (!companyName || companyName.length > 30 || hasFinancingHeadlineNoise(companyName)) return "";
  if (!isGroundedQuote(quote, sourceText) || !containsNormalized(quote, companyName)) return "";
  return companyName;
}

function groundedInvestors(value, sourceText = "") {
  return normalizeInvestorItems(value)
    .filter((item) => item.name && !hasFinancingHeadlineNoise(item.name))
    .filter((item) => isGroundedQuote(item.evidenceQuote, sourceText))
    .filter((item) => containsNormalized(item.evidenceQuote, item.name))
    .map((item) => item.name)
    .filter((name, index, names) => names.indexOf(name) === index)
    .join("、");
}

function groundedIndustry(aiResult = {}, sourceText = "") {
  const industry = cleanCell(aiResult.industry);
  const quote = cleanCell(aiResult.industryEvidenceQuote);
  if (!industry || industry.length > 80 || !isGroundedQuote(quote, sourceText)) return "";
  return industry;
}

function normalizeInvestorItems(value) {
  const items = Array.isArray(value) ? value : [];
  return items.map((item) => {
    if (typeof item === "string") return { name: cleanCell(item), evidenceQuote: "" };
    return {
      name: cleanCell(item?.name || item?.investor),
      evidenceQuote: cleanCell(item?.evidenceQuote || item?.quote)
    };
  });
}

function normalizedInvestorEvidence(value) {
  return normalizeInvestorItems(value).filter((item) => item.name || item.evidenceQuote);
}

function hasNonEmptyInvestors(value) {
  return normalizeInvestorItems(value).some((item) => item.name);
}

function isGroundedQuote(quote, sourceText) {
  const normalizedQuote = normalizeComparableText(quote);
  const normalizedSource = normalizeComparableText(sourceText);
  return normalizedQuote.length >= 4 && normalizedSource.includes(normalizedQuote);
}

function containsNormalized(container, value) {
  const normalizedContainer = normalizeComparableText(container);
  const normalizedValue = normalizeComparableText(value);
  return Boolean(normalizedValue) && normalizedContainer.includes(normalizedValue);
}

function normalizeComparableText(value) {
  return String(value || "").replace(/[\s“”"'‘’]/g, "").toLowerCase();
}

function semanticSourceText(candidate = {}) {
  return cleanCell([
    candidate.sourceTitle,
    candidate.sourceText,
    candidate.summary
  ].filter(Boolean).join(" "));
}

function withSemanticStatus(candidate, status, reason, confidence, warnings = [], extra = {}) {
  const previous = candidate.semanticNormalization && typeof candidate.semanticNormalization === "object"
    ? candidate.semanticNormalization
    : {};
  return {
    ...candidate,
    semanticNormalization: {
      status,
      source: "structured-ai",
      reason,
      confidence,
      attempts: finiteNumber(previous.attempts, 0),
      lastAttemptAt: cleanCell(previous.lastAttemptAt),
      nextRetryAt: cleanCell(previous.nextRetryAt),
      blockingCode: cleanCell(previous.blockingCode),
      warnings: warnings.filter(Boolean),
      ...extra
    }
  };
}

function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

module.exports = {
  applyAiCandidateSemanticNormalization,
  prepareCandidateForSemanticNormalization
};
