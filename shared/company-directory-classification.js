"use strict";

const {
  getCompanyDirectoryClassificationSignature,
  getCompanyDirectoryTaxonomySignature,
  isCurrentCompanyDirectoryClassificationSignature,
  normalizeCompanyTaxonomy
} = require("./company-investment-category-matcher.js");

const DIRECTORY_CLASSIFICATION_VERSION = 2;
const UNCLASSIFIED_CATEGORY = Object.freeze({ level1: "其他", level2: "未明确领域" });
const ALLOWED_METHODS = new Set(["ai", "manual", "unclassified"]);

function normalizeCompanyDirectoryClassification(value = null, company = {}, taxonomy = [], options = {}) {
  if (!value || typeof value !== "object") return null;
  const normalizedTaxonomy = normalizeCompanyTaxonomy(taxonomy);
  const allowed = new Set(normalizedTaxonomy.flatMap((item) => item.level2.map((level2) => `${item.level1}/${level2}`)));
  const sourceSignature = getCompanyDirectoryClassificationSignature(company);
  const taxonomySignature = getCompanyDirectoryTaxonomySignature(normalizedTaxonomy);
  if (!options.refreshSignatures && !isCurrentCompanyDirectoryClassificationSignature(value.sourceSignature, company)) return null;
  const categories = normalizeCategories(value.categories, allowed);
  if (!categories.length) return null;
  const method = ALLOWED_METHODS.has(value.method) ? value.method : "unclassified";
  return {
    version: DIRECTORY_CLASSIFICATION_VERSION,
    method,
    model: method === "ai" ? String(value.model || "").trim() : "",
    classifiedAt: String(value.classifiedAt || options.classifiedAt || "").trim(),
    sourceSignature,
    taxonomySignature,
    evidenceSourceIds: normalizeIds(value.evidenceSourceIds || options.evidenceSourceIds),
    categories,
    rejected: normalizeRejected(value.rejected, allowed),
    taxonomyGap: normalizeTaxonomyGap(value.taxonomyGap, categories, normalizedTaxonomy)
  };
}

function buildUnclassifiedCompanyDirectoryClassification(company = {}, taxonomy = [], options = {}) {
  return normalizeCompanyDirectoryClassification({
    method: "unclassified",
    classifiedAt: options.classifiedAt || "",
    sourceSignature: getCompanyDirectoryClassificationSignature(company),
    taxonomySignature: getCompanyDirectoryTaxonomySignature(taxonomy),
    evidenceSourceIds: options.evidenceSourceIds,
    categories: [{
      ...UNCLASSIFIED_CATEGORY,
      confidence: 0,
      reason: String(options.reason || "主营业务分类证据不足").trim()
    }],
    rejected: []
  }, company, taxonomy);
}

function readPrimaryCompanyDirectoryCategory(company = {}, taxonomy = []) {
  const classification = normalizeCompanyDirectoryClassification(
    company.directoryCategoryClassification,
    company,
    taxonomy
  );
  return classification?.categories?.[0]?.level1 || UNCLASSIFIED_CATEGORY.level1;
}

function isUnclassifiedCompanyDirectoryClassification(company = {}, taxonomy = []) {
  const classification = normalizeCompanyDirectoryClassification(
    company.directoryCategoryClassification,
    company,
    taxonomy
  );
  const primary = classification?.categories?.[0];
  return primary?.level1 === UNCLASSIFIED_CATEGORY.level1
    && primary?.level2 === UNCLASSIFIED_CATEGORY.level2;
}

function hasUnclassifiedCompanyDirectoryCategory(value = null) {
  const primary = value?.categories?.[0];
  return String(primary?.level1 || "").trim() === UNCLASSIFIED_CATEGORY.level1
    && String(primary?.level2 || "").trim() === UNCLASSIFIED_CATEGORY.level2;
}

function resolveCompanyDirectoryClassificationStatus(company = {}, taxonomy = []) {
  const value = company.directoryCategoryClassification;
  if (!value || typeof value !== "object") {
    return company.directoryCategoryStatus === "pending" ? "pending" : "missing";
  }
  const classification = normalizeCompanyDirectoryClassification(value, company, taxonomy);
  if (!classification) return "stale";
  return hasUnclassifiedCompanyDirectoryCategory(classification) ? "unclassified" : "classified";
}

function normalizeCategories(items = [], allowed = new Set()) {
  const seen = new Set();
  return (Array.isArray(items) ? items : []).map((item) => {
    const level1 = String(item?.level1 || "").trim();
    const level2 = String(item?.level2 || "").trim();
    const key = `${level1}/${level2}`;
    if (!allowed.has(key) || seen.has(key)) return null;
    seen.add(key);
    return {
      level1,
      level2,
      confidence: clampConfidence(item?.confidence),
      reason: String(item?.reason || "").replace(/\s+/g, " ").trim().slice(0, 240)
    };
  }).filter(Boolean).slice(0, 1);
}

function normalizeRejected(items = [], allowed = new Set()) {
  const seen = new Set();
  return (Array.isArray(items) ? items : []).map((item) => {
    const level1 = String(item?.level1 || "").trim();
    const level2 = String(item?.level2 || "").trim();
    const key = `${level1}/${level2}`;
    if (!allowed.has(key) || seen.has(key)) return null;
    seen.add(key);
    return {
      level1,
      level2,
      reason: String(item?.reason || "").replace(/\s+/g, " ").trim().slice(0, 240)
    };
  }).filter(Boolean);
}

function normalizeTaxonomyGap(value = null, categories = [], taxonomy = []) {
  if (!value || typeof value !== "object") return null;
  const primary = categories[0];
  if (primary?.level1 !== "其他" || primary?.level2 !== "未明确领域") return null;
  const level1 = String(value.level1 || "").replace(/\s+/g, " ").trim().slice(0, 60);
  const proposedLevel2 = String(value.proposedLevel2 || "").replace(/\s+/g, " ").trim().slice(0, 60);
  const parent = taxonomy.find((item) => item.level1 === level1);
  const confidence = clampConfidence(value.confidence);
  if (!parent || !proposedLevel2 || parent.level2.includes(proposedLevel2) || confidence < 0.8) return null;
  return {
    level1,
    proposedLevel2,
    confidence,
    reason: String(value.reason || "").replace(/\s+/g, " ").trim().slice(0, 240)
  };
}

function normalizeIds(values = []) {
  return Array.from(new Set((Array.isArray(values) ? values : []).map((value) => String(value || "").trim()).filter(Boolean)));
}

function clampConfidence(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(1, number));
}

module.exports = {
  DIRECTORY_CLASSIFICATION_VERSION,
  UNCLASSIFIED_CATEGORY,
  buildUnclassifiedCompanyDirectoryClassification,
  hasUnclassifiedCompanyDirectoryCategory,
  isUnclassifiedCompanyDirectoryClassification,
  normalizeCompanyDirectoryClassification,
  resolveCompanyDirectoryClassificationStatus,
  readPrimaryCompanyDirectoryCategory
};
