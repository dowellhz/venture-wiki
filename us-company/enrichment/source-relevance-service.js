"use strict";

const {
  SOURCE_URL_QUERY_POLICY,
  sourceUrlComparisonKey
} = require("../../shared/source-url-identity.js");

const SOURCE_COMPARISON_OPTIONS = Object.freeze({ queryPolicy: SOURCE_URL_QUERY_POLICY.DISCARD });

const {
  buildCompanyIdentityProfile
} = require("../../shared-company/company-identity-profile.js");
const {
  evaluateCompanySourceIdentity
} = require("../../shared-company/company-source-identity-service.js");

function createSourceRelevanceService({
  classifyUsCompanySource,
  hostname,
  extractCompanyNameFromFundingTitle,
  normalizeText
} = {}) {
  const classifySource = requireDependency(classifyUsCompanySource, "classifyUsCompanySource");
  const getHostname = requireDependency(hostname, "hostname");
  const extractCompanyName = requireDependency(extractCompanyNameFromFundingTitle, "extractCompanyNameFromFundingTitle");
  const normalize = requireDependency(normalizeText, "normalizeText");

  function isCandidateRelevantPage(candidate = {}, page = {}, aiPatch = null, originalCandidate = {}) {
    const classification = classifySource(page);
    if (classification.blocked) return false;
    const identityDecision = evaluateCandidatePageIdentity(candidate, page, aiPatch);
    if (identityDecision.decision === "rejected") return false;
    if (identityDecision.decision === "accepted") {
      return pageMentionsCandidateIdentity(candidate, page, originalCandidate);
    }
    if (aiPatch && Array.isArray(aiPatch.relevantSourceUrls)) {
      const pageUrl = normalizeUrlForCompare(page.url || "");
      const relevant = new Set(aiPatch.relevantSourceUrls.map(normalizeUrlForCompare).filter(Boolean));
      if (relevant.size && pageUrl && relevant.has(pageUrl)) return pageMentionsCandidateIdentity(candidate, page, originalCandidate);
    }
    return pageMatchesCandidateSignals(candidate, page, originalCandidate);
  }

  function evaluateCandidatePageIdentity(candidate = {}, page = {}, aiPatch = null) {
    const pageUrl = normalizeUrlForCompare(page.url || "");
    const assessment = (Array.isArray(aiPatch?.sourceIdentityAssessments)
      ? aiPatch.sourceIdentityAssessments
      : []).find((item) => normalizeUrlForCompare(item?.url || item?.sourceUrl) === pageUrl);
    const relevantUrls = new Set((Array.isArray(aiPatch?.relevantSourceUrls)
      ? aiPatch.relevantSourceUrls
      : []).map(normalizeUrlForCompare).filter(Boolean));
    const fallbackAssessment = assessment || (pageUrl && relevantUrls.has(pageUrl)
      ? {
          sameEntity: true,
          confidence: Math.max(0.7, Number(aiPatch?.confidence || 0)),
          reason: "海外候选结构化模型将该页面列为同主体相关来源。",
          evidenceUrls: [page.url]
        }
      : null);
    return evaluateCompanySourceIdentity({
      identity: buildCompanyIdentityProfile(candidate),
      source: page,
      assessment: fallbackAssessment
    });
  }

  function pageMatchesCandidateSignals(candidate = {}, page = {}, originalCandidate = {}) {
    if (pageMentionsCandidateIdentity(candidate, page, originalCandidate)) return true;
    if (isWeakCandidateName(candidate)) return false;
    return false;
  }

  function pageMentionsCandidateIdentity(candidate = {}, page = {}, originalCandidate = {}) {
    if (isKnownBrandCollision(candidate, page, originalCandidate)) return false;
    const aliases = candidateNameAliases(candidate);
    if (!aliases.length) return true;
    const haystack = normalize([page.url, page.title, page.searchSummary, page.searchSnippet, page.rawText].filter(Boolean).join(" ")).toLowerCase();
    if (!haystack) return false;
    return aliases.some((alias) => haystack.includes(alias));
  }

  function isKnownBrandCollision(candidate = {}, page = {}, originalCandidate = {}) {
    const name = normalize(candidate.nameEn || candidate.companyName || "").toLowerCase();
    const url = String(page.url || "").toLowerCase();
    const host = getHostname(url);
    const text = normalize([page.title, page.searchSummary, page.searchSnippet, page.rawText].filter(Boolean).join(" ")).toLowerCase();
    if (name === "omen ai" || candidateLooksLikeOmenAi(originalCandidate)) {
      if (/(\b|\.)(hp\.com|hyperx\.com|omen\.com)$/.test(host) || host === "omengamingsubscription.hp.com") return true;
      if (/\b(hp|omen gaming|gaming pc|gaming laptop|hyperx|laptop subscription)\b/i.test(text)) return true;
    }
    return false;
  }

  function candidateLooksLikeOmenAi(candidate = {}) {
    const text = normalize([
      candidate.nameEn,
      candidate.companyName,
      candidate.candidateName,
      candidate.sourceTitle,
      candidate.sourceExcerpt
    ].filter(Boolean).join(" ")).toLowerCase();
    return /\bomen\s+ai\b/.test(text);
  }

  function isWeakCandidateName(candidate = {}) {
    const name = normalize(candidate.nameEn || candidate.companyName || "").toLowerCase();
    return isWeakAliasName(name);
  }

  function candidateNameAliases(candidate = {}) {
    const primaryName = normalize(candidate.nameEn || candidate.companyName || "").toLowerCase();
    const sourceExtractedName = extractCompanyName([candidate.sourceTitle, candidate.sourceExcerpt].filter(Boolean).join(". "));
    const names = [
      candidate.nameEn,
      candidate.companyName,
      shouldUseSourceExtractedName(primaryName, sourceExtractedName) ? sourceExtractedName : ""
    ];
    const aliases = new Set();
    for (const name of names) {
      const normalized = normalize(name).toLowerCase();
      if (isWeakAliasName(normalized)) continue;
      if (normalized.length >= 3) aliases.add(normalized);
      const legalStripped = normalized
        .replace(/\b(?:inc\.?|llc|ltd\.?|corp\.?|corporation)\b\.?/gi, "")
        .replace(/\s+/g, " ")
        .trim();
      if (isWeakAliasName(legalStripped)) continue;
      if (legalStripped.length >= 3) aliases.add(legalStripped);
      const compact = legalStripped.replace(/[^a-z0-9]+/g, "");
      if (compact.length >= 5) aliases.add(compact);
      const withoutAi = legalStripped.replace(/\s+ai$/i, "").trim();
      if (withoutAi.length >= 5) aliases.add(withoutAi);
      const first = normalized.match(/^[a-z0-9][a-z0-9.-]{2,}/i)?.[0] || "";
      if (shouldUseFirstTokenAlias(normalized, first)) aliases.add(first.replace(/\.$/, ""));
    }
    return Array.from(aliases);
  }

  return {
    candidateNameAliases,
    evaluateCandidatePageIdentity,
    isCandidateRelevantPage,
    normalizeUrlForCompare,
    pageMentionsCandidateIdentity
  };
}

function shouldUseSourceExtractedName(primaryName = "", sourceExtractedName = "") {
  const primary = compactAliasKey(primaryName);
  const extracted = compactAliasKey(sourceExtractedName);
  if (!extracted) return false;
  if (!primary || isWeakAliasName(primaryName)) return true;
  if (primary === extracted) return true;
  return primary.includes(extracted) || extracted.includes(primary);
}

function isWeakAliasName(value = "") {
  const name = String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!name) return true;
  if (/^(robotaxis|general|sector|scaled|sail|ai|a new|this new startup|startup|company|snapshot)$/.test(name)) return true;
  if (/^(?:san francisco\s+)?video search startup$/.test(name)) return true;
  if (/^(?:ai\s+)?search engine startup$/.test(name)) return true;
  return false;
}

function compactAliasKey(value = "") {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function normalizeUrlForCompare(value) {
  return sourceUrlComparisonKey(value, SOURCE_COMPARISON_OPTIONS);
}

function shouldUseFirstTokenAlias(fullName = "", first = "") {
  const token = String(first || "").replace(/\.$/, "").toLowerCase();
  if (token.length < 5) return false;
  if (["the", "inc", "llc", "ltd", "corp", "omen", "sector", "robotaxis", "ai"].includes(token)) return false;
  const words = String(fullName || "").split(/\s+/).filter(Boolean);
  if (words.length <= 1) return false;
  if (/\b(ai|bio|labs?|robotics|systems|software|technologies|technology|health)\b/i.test(fullName)) return false;
  return true;
}

function requireDependency(value, name) {
  if (typeof value !== "function") throw new TypeError(`${name} dependency must be a function`);
  return value;
}

module.exports = {
  createSourceRelevanceService,
  normalizeUrlForCompare
};
