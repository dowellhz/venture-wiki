"use strict";

const { normalizeUsCompanyIdentityName } = require("../../../shared/company-name-normalizer.js");

function rowToCompany(row = {}) {
  if (!row?.id) return null;
  const data = row.data && typeof row.data === "object" ? row.data : {};
  return {
    ...data,
    id: row.id,
    title: row.title || data.title || "",
    type: data.type || "US公司",
    status: row.status || data.status || "",
    summary: row.summary || data.summary || "",
    website: row.website || data.website || "",
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : data.updatedAt || "",
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : data.createdAt || "",
    usCompanyStorageVersion: data.usCompanyStorageVersion || 2
  };
}

function dedupeCompaniesByName(companies = []) {
  const byKey = new Map();
  for (const company of companies || []) {
    const key = companyIdentityKey(company);
    if (!key) continue;
    const previous = byKey.get(key);
    if (!previous || compareCompanyCompleteness(company, previous) > 0) {
      byKey.set(key, company);
    }
  }
  const unique = [];
  const seen = new Set();
  for (const company of companies || []) {
    const key = companyIdentityKey(company);
    if (!key || seen.has(key)) continue;
    const selected = byKey.get(key) || company;
    unique.push(selected);
    seen.add(key);
  }
  return unique;
}

function companyIdentityKey(company = {}) {
  const name = normalizeCompanyNameForIdentity(company.title || company.nameEn || company.companyName || "");
  if (name) return `name:${name}`;
  return company.id ? `id:${company.id}` : "";
}

function normalizeCompanyNameForIdentity(value = "") {
  return normalizeUsCompanyIdentityName(value);
}

function compareCompanyCompleteness(next = {}, previous = {}) {
  const updated = Date.parse(next.updatedAt || "") - Date.parse(previous.updatedAt || "");
  if (Number.isFinite(updated) && updated !== 0) return updated;
  const nextScore = companyCompletenessScore(next);
  const previousScore = companyCompletenessScore(previous);
  if (nextScore !== previousScore) return nextScore - previousScore;
  return String(previous.id || "").localeCompare(String(next.id || ""));
}

function companyCompletenessScore(company = {}) {
  return [
    company.summary,
    company.website,
    company.companyIntroData,
    company.formattedSections,
    company.sections,
    company.updatedAt
  ].filter(Boolean).length;
}

function rowToVersion(row = {}) {
  if (!row?.id) return null;
  return {
    id: row.id,
    companyId: row.company_id || "",
    versionNo: Number(row.version_no || 0) || 0,
    snapshot: row.snapshot && typeof row.snapshot === "object" ? row.snapshot : {},
    diff: row.diff && typeof row.diff === "object" ? row.diff : null,
    reason: row.reason || "",
    actor: row.actor || "",
    source: row.source || "",
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : ""
  };
}

module.exports = {
  dedupeCompaniesByName,
  normalizeCompanyNameForIdentity,
  rowToCompany,
  rowToVersion
};
