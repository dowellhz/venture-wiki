"use strict";

const COMPANY_SEARCH_ROUTES = Object.freeze({
  DEFAULT: "default",
  ENGLISH: "english_company",
  US_RADAR: "us_radar"
});

function resolveCompanySearchRoute({
  material = {},
  context = {},
  isUsCompanyRadarPayload = () => false
} = {}) {
  if (isUsCompanyRadarPayload(material)) return COMPANY_SEARCH_ROUTES.US_RADAR;
  if (!isCompanyMaterial(material, context)) return COMPANY_SEARCH_ROUTES.DEFAULT;
  return isEnglishCompanyName(readCompanyName(material, context))
    ? COMPANY_SEARCH_ROUTES.ENGLISH
    : COMPANY_SEARCH_ROUTES.DEFAULT;
}

function isEnglishCompanyName(value = "") {
  const name = String(value || "").normalize("NFKC").trim();
  if (!name || /\p{Script=Han}/u.test(name)) return false;
  return /\p{Script=Latin}/u.test(name);
}

function isCompanyMaterial(material = {}, context = {}) {
  const types = [
    material.type,
    material.entryType,
    material.draftType,
    context.type,
    context.entryType,
    context.draftType
  ].map((value) => String(value || "").trim()).filter(Boolean);
  if (types.length && !types.includes("公司")) return false;
  return Boolean(readCompanyName(material, context));
}

function readCompanyName(material = {}, context = {}) {
  return String(
    material.companyName
      || context.companyName
      || material.requestedCompanyName
      || ""
  ).trim();
}

module.exports = {
  COMPANY_SEARCH_ROUTES,
  isEnglishCompanyName,
  resolveCompanySearchRoute
};
