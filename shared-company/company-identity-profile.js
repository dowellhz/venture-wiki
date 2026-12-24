"use strict";

const { createHash } = require("node:crypto");
const {
  normalizeCompanyLookupName,
  normalizeUsCompanyIdentityName
} = require("../shared/company-name-normalizer.js");

const COMPANY_IDENTITY_SCHEMA_VERSION = 1;
const SHARED_HOSTS = new Set([
  "crunchbase.com",
  "facebook.com",
  "github.com",
  "linkedin.com",
  "medium.com",
  "substack.com",
  "twitter.com",
  "wikipedia.org",
  "x.com"
]);

function buildCompanyIdentityProfile(record = {}) {
  const current = record.companyIdentity && typeof record.companyIdentity === "object"
    ? record.companyIdentity
    : {};
  const profileIdentity = record.companyProfile?.identity || {};
  const canonicalName = cleanText(
    current.canonicalName
      || profileIdentity.canonicalName
      || record.title
      || record.nameEn
      || record.companyName
  );
  const legalName = cleanText(current.legalName || profileIdentity.legalName || record.legalName);
  const aliases = uniqueStrings([
    ...asStrings(current.aliases),
    ...asStrings(profileIdentity.aliases),
    ...asStrings(record.companyAliases),
    ...asStrings(record.aliases),
    legalName
  ]).filter((name) => name !== canonicalName);
  // Top-level fields are the operational projection updated by evidence
  // arbitration. Nested identity/profile snapshots may describe an older
  // source set, so they must not overwrite a newly reconciled official site.
  const website = cleanText(record.website || current.website || profileIdentity.website);
  const domain = normalizeOfficialDomain(
    website
      || record.domain
      || current.domain
      || profileIdentity.domain
  );
  const normalizedNames = uniqueStrings([canonicalName, legalName, ...aliases]
    .flatMap((name) => [
      normalizeCompanyLookupName(name),
      normalizeUsCompanyIdentityName(name)
    ])
    .filter(Boolean));
  const keyBasis = domain
    ? `domain:${domain}`
    : (normalizedNames[0] ? `name:${normalizedNames[0]}` : "");
  return {
    schemaVersion: COMPANY_IDENTITY_SCHEMA_VERSION,
    canonicalName,
    legalName,
    aliases,
    normalizedNames,
    website,
    domain,
    headquarters: cleanText(current.headquarters || profileIdentity.headquarters || record.headquartersText),
    foundedAt: cleanText(current.foundedAt || profileIdentity.foundedAt || record.foundedAt),
    founders: uniqueStrings([
      ...asStrings(current.founders),
      ...asStrings(record.founders)
    ]),
    businessFingerprint: cleanText(current.businessFingerprint) || buildBusinessFingerprint(record),
    canonicalIdentityKey: cleanText(record.canonicalIdentityKey || current.canonicalIdentityKey)
      || (keyBasis ? buildCanonicalIdentityKey(keyBasis) : ""),
    identityKeyBasis: domain ? "official_domain" : (normalizedNames[0] ? "normalized_name" : ""),
    relatedCompanyIds: uniqueStrings([
      ...asStrings(current.relatedCompanyIds),
      ...asStrings(profileIdentity.relatedCompanyIds),
      ...asStrings(record.relatedCompanyIds)
    ]),
    confidence: clampConfidence(current.confidence ?? profileIdentity.confidence ?? record.identityConfidence)
  };
}

function buildRelatedCompanyIds(identity = {}, candidates = []) {
  const related = new Set(asStrings(identity.relatedCompanyIds));
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    const candidateIdentity = buildCompanyIdentityProfile(candidate);
    const candidateId = cleanText(candidate.id || candidate.entryId || candidate.companyId);
    if (!candidateId || !identitiesCanBeRelated(identity, candidateIdentity, candidate.identityLinkAssessment)) continue;
    related.add(candidateId);
  }
  return Array.from(related);
}

function identitiesCanBeRelated(left = {}, right = {}, assessment = null) {
  if (!left.canonicalIdentityKey || left.canonicalIdentityKey !== right.canonicalIdentityKey) {
    return hasExplicitSameEntityAssessment(assessment);
  }
  if (left.domain && right.domain && left.domain === right.domain) return true;
  return hasExplicitSameEntityAssessment(assessment);
}

function hasExplicitSameEntityAssessment(assessment = null) {
  return Boolean(
    assessment
      && assessment.sameEntity === true
      && clampConfidence(assessment.confidence) >= 0.9
      && asStrings(assessment.evidenceUrls).length
  );
}

function buildCanonicalIdentityKey(value = "") {
  return `company-identity:${COMPANY_IDENTITY_SCHEMA_VERSION}:${createHash("sha256")
    .update(cleanText(value).toLowerCase())
    .digest("hex")
    .slice(0, 24)}`;
}

function buildBusinessFingerprint(record = {}) {
  const profileBusiness = record.companyProfile?.business;
  const sections = record.sections || {};
  const values = profileBusiness
    ? [
        profileBusiness.introduction?.value,
        profileBusiness.positioning?.value,
        profileBusiness.coreBusiness?.value,
        profileBusiness.products?.value
      ]
    : [
        record.oneLinerEn,
        record.oneLinerZh,
        record.descriptionZh,
        record.summary,
        sections["公司简介"],
        sections["核心业务"],
        sections["产品与服务"]
      ];
  const text = cleanText(values.filter(Boolean).join(" "));
  if (!text) return "";
  return createHash("sha256").update(text.toLowerCase()).digest("hex").slice(0, 20);
}

function normalizeOfficialDomain(value = "") {
  const raw = cleanText(value).toLowerCase();
  if (!raw) return "";
  let domain = raw;
  try {
    domain = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`)
      .hostname
      .replace(/^www\./i, "");
  } catch {
    return "";
  }
  if (!domain || Array.from(SHARED_HOSTS).some((host) => domain === host || domain.endsWith(`.${host}`))) return "";
  return domain;
}

function asStrings(value) {
  const values = Array.isArray(value)
    ? value
    : String(value || "").split(/[、,，;；\n]+/);
  return values.map((item) => cleanText(item?.name || item)).filter(Boolean);
}

function uniqueStrings(values = []) {
  return Array.from(new Set(values.map(cleanText).filter(Boolean)));
}

function clampConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  COMPANY_IDENTITY_SCHEMA_VERSION,
  buildCanonicalIdentityKey,
  buildCompanyIdentityProfile,
  buildRelatedCompanyIds,
  identitiesCanBeRelated,
  normalizeOfficialDomain
};
