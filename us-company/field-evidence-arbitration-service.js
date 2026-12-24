"use strict";

const { classifyUsCompanySource, sourceStrengthRank } = require("./source-classifier.js");
const {
  SOURCE_URL_QUERY_POLICY,
  sourceUrlComparisonKey
} = require("../shared/source-url-identity.js");

const SOURCE_COMPARISON_OPTIONS = Object.freeze({ queryPolicy: SOURCE_URL_QUERY_POLICY.DISCARD });

function createUsCompanyFieldEvidenceArbitrationService() {
  function shouldReplaceWebsite(candidate = {}, patch = {}) {
    const current = normalizeUrl(candidate.website || "");
    const proposed = normalizeUrl(patch.website || "");
    if (!proposed || current === proposed) return false;
    if (!current) return true;

    const proposedAuthority = patchUrlAuthority(patch, proposed);
    const currentAuthority = candidateFieldAuthority(candidate, "website", current);
    if (isExplicitlyRejectedUrl(patch, current)) return proposedAuthority >= 20;
    return proposedAuthority >= 20 && proposedAuthority > currentAuthority;
  }

  function shouldAcceptFundingPatch(candidate = {}, patch = {}, {
    allowFundingClear = true
  } = {}) {
    const fields = ["fundingAmount", "fundingRound", "investors"];
    if (!fields.some((field) => Object.prototype.hasOwnProperty.call(patch, field))) return false;
    const hasProposedFunding = fields.some((field) => hasValue(patch[field]));
    if (!hasProposedFunding) return allowFundingClear;

    const proposedAuthority = patchFundingAuthority(patch);
    if (!proposedAuthority) return false;
    if (!fields.some((field) => hasValue(candidate[field]))) return true;

    const currentDate = latestFundingDate(candidate);
    const proposedDate = latestFundingDate(patch);
    if (currentDate && proposedDate && proposedDate < currentDate) return false;

    const currentAuthority = Math.max(...fields.map((field) => candidateFieldAuthority(candidate, field)));
    if (!currentAuthority) return true;
    return proposedAuthority > currentAuthority;
  }

  return { shouldAcceptFundingPatch, shouldReplaceWebsite };
}

function patchFundingAuthority(patch = {}) {
  const eventUrls = (Array.isArray(patch.fundingEvents) ? patch.fundingEvents : [])
    .map((event) => event?.sourceUrl)
    .filter(Boolean);
  const urls = eventUrls.length
    ? eventUrls
    : [...(patch.strongSourceUrls || []), ...(patch.relevantSourceUrls || [])];
  return urls.reduce((best, url) => Math.max(best, patchUrlAuthority(patch, url)), 0);
}

function latestFundingDate(value = {}) {
  const dates = [
    value.fundingDate,
    ...(Array.isArray(value.fundingEvents) ? value.fundingEvents.map((event) => event?.date) : [])
  ].map(normalizeFundingDate).filter(Boolean);
  return dates.sort().at(-1) || "";
}

function normalizeFundingDate(value = "") {
  const match = String(value || "").trim().match(/^(20\d{2})(?:-(\d{2}))?(?:-(\d{2}))?/);
  if (!match) return "";
  return `${match[1]}-${match[2] || "00"}-${match[3] || "00"}`;
}

function patchUrlAuthority(patch = {}, value = "") {
  const target = normalizeUrl(value);
  const targetHost = hostname(target);
  if (!target || !targetHost) return 0;
  const strong = new Set((patch.strongSourceUrls || []).map(normalizeUrl).filter(Boolean));
  if ([...strong].some((url) => sameHost(url, target))) return 30 + sourceTypeAuthority(target);
  const relevant = new Set((patch.relevantSourceUrls || []).map(normalizeUrl).filter(Boolean));
  if ([...relevant].some((url) => sameHost(url, target))) return 20 + sourceTypeAuthority(target);
  const assessment = (patch.sourceIdentityAssessments || []).find((item) => (
    item?.sameEntity === true
      && Number(item.confidence || 0) >= 0.85
      && sameHost(item.url, target)
  ));
  return assessment ? 20 + sourceTypeAuthority(target) : 0;
}

function candidateFieldAuthority(candidate = {}, field = "", targetUrl = "") {
  const rows = [
    ...(Array.isArray(candidate.sourceEvidence) ? candidate.sourceEvidence : []),
    ...(Array.isArray(candidate.fieldConfidence) ? candidate.fieldConfidence : [])
  ].filter((item) => item?.field === field);
  let best = rows.reduce((rank, item) => {
    if (targetUrl && item.sourceUrl && !sameHost(item.sourceUrl, targetUrl)) return rank;
    return Math.max(rank, (sourceStrengthRank(item.sourceStrength) * 10) + sourceTypeAuthority(item.sourceUrl, item.sourceType));
  }, 0);
  if (field === "website" && targetUrl) {
    for (const item of Array.isArray(candidate.sourceMaterials) ? candidate.sourceMaterials : []) {
      if (!sameHost(item?.sourceUrl || item?.url, targetUrl)) continue;
      const classification = classifyUsCompanySource(item);
      if (!classification.blocked) {
        best = Math.max(
          best,
          (sourceStrengthRank(item.sourceStrength || classification.sourceStrength) * 10)
            + sourceTypeAuthority(item.sourceUrl || item.url, item.sourceType || classification.sourceType)
        );
      }
    }
  }
  return best;
}

function isExplicitlyRejectedUrl(patch = {}, value = "") {
  return (patch.sourceIdentityAssessments || []).some((item) => (
    item?.sameEntity === false
      && Number(item.confidence || 0) >= 0.85
      && sameHost(item.url, value)
  ));
}

function sourceTypeAuthority(url = "", explicitType = "") {
  const sourceType = explicitType || classifyUsCompanySource({ url }).sourceType;
  if (["official_site", "press_release"].includes(sourceType)) return 5;
  if (["funding_news", "company_blog"].includes(sourceType)) return 3;
  if (["external_article", "accelerator_profile", "product_page"].includes(sourceType)) return 2;
  return 0;
}

function sameHost(left = "", right = "") {
  const leftHost = hostname(left);
  const rightHost = hostname(right);
  return Boolean(leftHost && rightHost && leftHost === rightHost);
}

function hostname(value = "") {
  try {
    return new URL(value).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function normalizeUrl(value = "") {
  return sourceUrlComparisonKey(value, SOURCE_COMPARISON_OPTIONS);
}

function hasValue(value) {
  if (Array.isArray(value)) return value.length > 0;
  return String(value || "").trim().length > 0;
}

module.exports = { createUsCompanyFieldEvidenceArbitrationService };
