"use strict";

const { normalizeText } = require("./candidate-utils.js");

function buildUsCompanySearchIdentityContext(company = {}) {
  const name = normalizeText(company.nameEn || company.companyName || company.title || "");
  const companyHost = hostnameFromUrl(
    company.website
    || company.domain
    || company.companyIdentity?.website
    || company.companyIdentity?.domain
    || ""
  );
  const descriptor = buildBusinessDescriptor(company, name);
  const founders = collectFounderNames(company).slice(0, 2);
  return {
    name,
    companyHost,
    domainQualifier: companyHost ? `"${companyHost}"` : "",
    descriptor,
    descriptorQualifier: descriptor ? `"${descriptor}"` : "",
    founders,
    founderQualifier: founders[0] ? `"${founders[0]}"` : "",
    hasDiscriminator: Boolean(companyHost || descriptor || founders.length)
  };
}

function buildBusinessDescriptor(company = {}, name = "") {
  const source = normalizeText(
    company.searchIdentity?.businessDescriptor
    || company.companyIdentity?.businessDescriptor
    || company.oneLinerEn
    || company.aiNormalization?.oneLinerEn
    || ""
  );
  if (!source) return "";
  const withoutName = name
    ? source.replace(new RegExp(`^${escapeRegExp(name)}\\s*(?:is|builds|provides|offers|develops)?\\s*`, "i"), "")
    : source;
  const phrase = withoutName
    .replace(/^(?:is\s+)?(?:a|an|the)\s+/i, "")
    .split(/\b(?:that|which|who|whose|for|helping|designed)\b|[,;.!?]/i)[0]
    .trim();
  const words = phrase.split(/\s+/).filter(Boolean).slice(0, 6);
  if (words.length < 2) return "";
  return words.join(" ").slice(0, 80).trim();
}

function collectFounderNames(company = {}) {
  return [
    ...(Array.isArray(company.founders) ? company.founders : []),
    ...(Array.isArray(company.companyIdentity?.founders) ? company.companyIdentity.founders : []),
    ...(Array.isArray(company.aiNormalization?.founders) ? company.aiNormalization.founders : []),
    ...(Array.isArray(company.founderProfiles) ? company.founderProfiles.map((item) => item?.name) : []),
    ...(Array.isArray(company.aiNormalization?.founderProfiles)
      ? company.aiNormalization.founderProfiles.map((item) => item?.name)
      : [])
  ].map(normalizeText).filter(Boolean).filter((value, index, values) => values.indexOf(value) === index);
}

function hostnameFromUrl(value = "") {
  const raw = String(value || "").trim();
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(raw)) return raw.replace(/^www\./i, "").toLowerCase();
  try {
    return new URL(raw).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function escapeRegExp(value = "") {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  buildBusinessDescriptor,
  buildUsCompanySearchIdentityContext,
  collectFounderNames,
  hostnameFromUrl
};
