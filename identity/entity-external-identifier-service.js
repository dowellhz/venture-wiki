"use strict";

function collectEntityExternalIdentifiers(record = {}, entityType = "company", options = {}) {
  if (entityType === "person") return collectPersonIdentifiers(record);
  return collectCompanyIdentifiers(record, options);
}

function collectCompanyIdentifiers(record = {}, options = {}) {
  const basic = record.companyIntroData?.basicInfo || {};
  return uniqueIdentifiers([
    value("cn_unified_social_credit_code", firstValue(
      record.unifiedSocialCreditCode,
      basic.统一社会信用代码,
      basic.unifiedSocialCreditCode
    ), "cn"),
    value("registration_number", firstValue(
      record.registrationNumber,
      basic.工商注册号,
      basic.注册号,
      basic.registrationNumber
    ), resolveRegistrationScope(record, options.defaultRegistrationScope)),
    value("lei", firstValue(record.lei, basic.LEI, basic.lei), "global"),
    value("website_domain", firstValue(
      record.website,
      record.officialWebsite,
      basic.官网,
      basic.官方网站,
      basic.website
    ), "")
  ]);
}

function collectPersonIdentifiers(record = {}) {
  const profile = record.personProfile || {};
  return uniqueIdentifiers([
    value("orcid", firstValue(record.orcid, profile.orcid), "global"),
    value("linkedin", firstValue(record.linkedin, profile.linkedin), "global")
  ]);
}

function resolveRegistrationScope(record = {}, fallback = "cn") {
  const country = String(
    record.country
    || record.headquartersCountry
    || record.companyIntroData?.basicInfo?.国家
    || ""
  ).trim().toLowerCase();
  if (!country) return String(fallback || "cn");
  if (country === "中国" || country === "china" || country === "cn") return "cn";
  return country;
}

function value(type, identifierValue, scopeKey) {
  const normalized = String(identifierValue || "").trim();
  return normalized ? { type, value: normalized, scopeKey } : null;
}

function firstValue(...values) {
  return values.find((item) => String(item || "").trim()) || "";
}

function uniqueIdentifiers(identifiers = []) {
  return Array.from(new Map(identifiers.filter(Boolean).map((identifier) => [
    `${identifier.type}:${identifier.value}:${identifier.scopeKey}`,
    identifier
  ])).values());
}

module.exports = {
  collectCompanyIdentifiers,
  collectEntityExternalIdentifiers,
  collectPersonIdentifiers,
  resolveRegistrationScope
};
