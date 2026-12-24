"use strict";

const { isOverseasDigestRegion } = require("./weekly-financing-region.js");

const COMPANY_REF_TYPES = Object.freeze({
  WIKI_ENTRY: "wiki_entry",
  US_COMPANY: "us_company"
});

function createWikiEntryCompanyReference(id = "") {
  return createCompanyReference(COMPANY_REF_TYPES.WIKI_ENTRY, id);
}

function createUsCompanyReference(id = "") {
  return createCompanyReference(COMPANY_REF_TYPES.US_COMPANY, id);
}

function createCompanyReference(type = "", id = "") {
  const companyRefType = normalizeCompanyRefType(type);
  const companyRefId = String(id || "").trim();
  if (!companyRefType || !companyRefId) return { companyRefType: "", companyRefId: "" };
  return { companyRefType, companyRefId };
}

function resolveWeeklyCompanyReference(event = {}) {
  const explicit = createCompanyReference(event.companyRefType, event.companyRefId);
  if (explicit.companyRefId) return explicit;

  const wikiEntryId = String(event.radarEntryId || event.publishedEntryId || "").trim();
  if (wikiEntryId) return createWikiEntryCompanyReference(wikiEntryId);

  const usCompanyId = String(event.publishedUsCompanyId || "").trim();
  if (usCompanyId) return createUsCompanyReference(usCompanyId);

  const legacyEntryId = String(event.entryId || "").trim();
  if (!legacyEntryId) return createCompanyReference();
  return isOverseasDigestRegion(event.region)
    ? createUsCompanyReference(legacyEntryId)
    : createWikiEntryCompanyReference(legacyEntryId);
}

function companyReferenceUrl(reference = {}) {
  const resolved = createCompanyReference(reference.companyRefType, reference.companyRefId);
  if (resolved.companyRefType === COMPANY_REF_TYPES.WIKI_ENTRY) {
    return `/?view=wiki&entry=${encodeURIComponent(resolved.companyRefId)}&type=${encodeURIComponent("公司")}`;
  }
  if (resolved.companyRefType === COMPANY_REF_TYPES.US_COMPANY) {
    return `/?view=us&usCompany=${encodeURIComponent(resolved.companyRefId)}`;
  }
  return "";
}

function normalizeCompanyRefType(value = "") {
  const type = String(value || "").trim().toLowerCase();
  return Object.values(COMPANY_REF_TYPES).includes(type) ? type : "";
}

module.exports = {
  COMPANY_REF_TYPES,
  companyReferenceUrl,
  createUsCompanyReference,
  createWikiEntryCompanyReference,
  resolveWeeklyCompanyReference
};
