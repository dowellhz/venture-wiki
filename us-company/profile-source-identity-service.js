"use strict";

const { buildCompanyIdentityProfile } = require("../shared-company/company-identity-profile.js");
const { evaluateCompanySourceIdentity } = require("../shared-company/company-source-identity-service.js");
const { buildUsCompanySearchIdentityContext, hostnameFromUrl } = require("./search-identity-context.js");

const GENERIC_DESCRIPTOR_TOKENS = new Set([
  "artificial", "intelligence", "platform", "software", "startup", "company",
  "solution", "solutions", "service", "services", "technology", "technologies",
  "application", "applications", "tool", "tools", "enterprise", "automation",
  "real", "time", "team", "teams"
]);

function evaluateProfileSourceIdentity(company = {}, source = {}) {
  const identity = buildUsCompanySearchIdentityContext(company);
  const domainIdentity = buildCompanyIdentityProfile(company);
  const suppliedAssessment = source.sourceIdentityAssessment || source.identityAssessment || null;
  const suppliedDecision = evaluateCompanySourceIdentity({
    identity: domainIdentity,
    source,
    assessment: suppliedAssessment,
    requireReadableBody: true
  });
  if (suppliedDecision.decision !== "unknown") return suppliedDecision;

  const name = identity.name;
  const haystack = normalizeComparableText(readProfileSourceText(source));
  if (!name || !haystack || !hasCompanyNameSignal(name, haystack)) {
    return buildUnknownDecision(source, "missing_company_name_signal", "来源未同时提供目标公司名称和可读正文。");
  }

  const signals = collectIdentitySignals(company, source, identity, haystack);
  const hasStrongExactSignal = signals.founderMatches.length > 0 || signals.domainMentioned;
  const hasBusinessFingerprint = signals.descriptorMatches.length >= 2;
  const hasFundingCorroboration = signals.fundingMatches.length > 0 && signals.descriptorMatches.length > 0;
  if (!hasStrongExactSignal && !hasBusinessFingerprint && !hasFundingCorroboration) {
    return buildUnknownDecision(
      source,
      "insufficient_identity_corroboration",
      "来源只命中公司名称，缺少官网域名、创始人、业务指纹或融资事实的交叉印证。"
    );
  }

  const evidence = [
    ...signals.founderMatches.map((value) => `founder:${value}`),
    ...(signals.domainMentioned ? [`domain:${identity.companyHost}`] : []),
    ...signals.descriptorMatches.map((value) => `business:${value}`),
    ...signals.fundingMatches.map((value) => `funding:${value}`)
  ];
  return evaluateCompanySourceIdentity({
    identity: domainIdentity,
    source,
    assessment: {
      sameEntity: true,
      confidence: hasStrongExactSignal ? 0.9 : 0.82,
      reason: `来源名称命中，并由独立身份信号交叉确认：${evidence.join("、")}`,
      matchedEntity: name,
      evidenceUrls: [source.url || source.sourceUrl || ""]
    },
    requireReadableBody: true
  });
}

function collectIdentitySignals(company = {}, source = {}, identity = buildUsCompanySearchIdentityContext(company), haystack = "") {
  const body = haystack || normalizeComparableText(readProfileSourceText(source));
  const descriptorTokens = significantDescriptorTokens(identity.descriptor);
  const founderMatches = identity.founders.filter((founder) => body.includes(normalizeComparableText(founder)));
  const descriptorMatches = descriptorTokens.filter((token) => body.includes(token));
  const fundingMatches = collectFundingSignatures(company).filter((value) => body.includes(value));
  return {
    domainMentioned: Boolean(identity.companyHost && body.includes(normalizeComparableText(identity.companyHost))),
    founderMatches,
    descriptorMatches,
    fundingMatches,
    sourceHost: hostnameFromUrl(source.url || source.sourceUrl || "")
  };
}

function significantDescriptorTokens(value = "") {
  return Array.from(new Set(normalizeComparableText(value)
    .split(" ")
    .filter((token) => token.length >= 4 && !GENERIC_DESCRIPTOR_TOKENS.has(token))));
}

function collectFundingSignatures(company = {}) {
  const values = [
    company.fundingAmount,
    ...(Array.isArray(company.fundingEvents) ? company.fundingEvents.map((event) => event?.amount) : [])
  ];
  return Array.from(new Set(values
    .map((value) => normalizeComparableText(value).replace(/\s+/g, ""))
    .filter((value) => /\d/.test(value) && value.length >= 3)));
}

function readProfileSourceText(source = {}) {
  return [
    source.url,
    source.sourceUrl,
    source.title,
    source.sourceTitle,
    source.searchSummary,
    source.searchSnippet,
    source.rawText,
    source.text,
    source.content,
    source.excerpt
  ].filter(Boolean).join(" ");
}

function normalizeComparableText(value = "") {
  return String(value || "").toLowerCase().replace(/[^a-z0-9.$]+/g, " ").replace(/\s+/g, " ").trim();
}

function hasCompanyNameSignal(name = "", haystack = "") {
  const normalizedName = normalizeComparableText(name);
  if (normalizedName.length < 4) return false;
  return haystack.includes(normalizedName)
    || haystack.replace(/\s+/g, "").includes(normalizedName.replace(/\s+/g, ""));
}

function buildUnknownDecision(source = {}, reasonCode = "", reason = "") {
  return {
    schemaVersion: 1,
    decision: "unknown",
    evidenceState: "withheld_ambiguous",
    blocking: false,
    confidence: 0,
    reasonCode,
    reason,
    matchedEntity: "",
    sourceUrl: String(source.url || source.sourceUrl || "").trim(),
    sourceTitle: String(source.title || source.sourceTitle || "").trim(),
    evidenceUrls: []
  };
}

module.exports = {
  collectFundingSignatures,
  collectIdentitySignals,
  evaluateProfileSourceIdentity,
  hasCompanyNameSignal,
  readProfileSourceText,
  significantDescriptorTokens
};
