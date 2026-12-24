"use strict";

function buildUsCompanyDomainHypothesisPages(subject = "") {
  const slug = buildCompanyDomainSlug(subject);
  if (!slug) return [];
  return ["ai", "com"].map((tld, index) => ({
    url: `https://${slug}.${tld}/`,
    title: `${subject} possible official domain`,
    scope: "us_company_radar",
    intent: "DomainHypothesis/company_profile",
    query: subject,
    queryKey: "domain_hypothesis",
    section: "company_profile",
    researchGroup: "company_profile",
    searchSnippet: "",
    resultRank: index + 1,
    sourceAcquisitionStatus: "unverified_domain_hypothesis"
  }));
}

function buildCompanyDomainSlug(subject = "") {
  const tokens = String(subject || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  while (tokens.length > 1 && DOMAIN_SUFFIX_TOKENS.has(tokens[tokens.length - 1])) tokens.pop();
  const slug = tokens.join("");
  if (slug.length < 3 || slug.length > 48 || /^\d+$/.test(slug)) return "";
  return slug;
}

const DOMAIN_SUFFIX_TOKENS = new Set([
  "ai",
  "company",
  "corp",
  "corporation",
  "inc",
  "labs",
  "limited",
  "llc",
  "ltd",
  "technologies",
  "technology"
]);

module.exports = {
  buildCompanyDomainSlug,
  buildUsCompanyDomainHypothesisPages
};
