"use strict";

const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const { readPrimaryCompanyDirectoryCategory } = require("../shared/company-directory-classification.js");
const { US_COMPANY_LEVEL1_CATEGORIES } = require("./taxonomy.js");

function readStructuredCategory(company = {}) {
  if (company.directoryProjection === true) {
    return normalizeUsCompanyLevel1Name(company.directoryCategoryText) || "其他";
  }
  return readPrimaryCompanyDirectoryCategory(company, investmentFieldTaxonomy);
}

function normalizeStructuredCategory(value = "") {
  const text = valueOrEmpty(value);
  if (!text) return "";
  const level1 = readLabeledCategoryValue(text, "一级类目");
  if (level1) return normalizeUsCompanyLevel1Name(level1);
  const beforeSecondary = text.includes("二级类目") ? text.split("二级类目")[0] : text;
  const primary = beforeSecondary.split("；")[0].split(";")[0].split("：")[0].split(":")[0].trim();
  return primary && primary !== "一级类目" ? normalizeUsCompanyLevel1Name(primary) : "";
}

function normalizeUsCompanyLevel1Name(value = "") {
  const text = valueOrEmpty(value);
  if (!text || text === "一级类目") return "";
  return US_COMPANY_LEVEL1_CATEGORIES.some((item) => item.level1 === text) ? text : "";
}

function readLabeledCategoryValue(text = "", label = "") {
  const labelIndex = text.indexOf(label);
  if (labelIndex < 0) return "";
  const afterLabel = text.slice(labelIndex + label.length);
  const separatorIndex = afterLabel.indexOf("：") >= 0 ? afterLabel.indexOf("：") : afterLabel.indexOf(":");
  if (separatorIndex < 0) return "";
  let value = afterLabel.slice(separatorIndex + 1).trim();
  for (const boundary of ["；", ";", "二级类目", "一级类目"]) {
    const index = value.indexOf(boundary);
    if (index > 0) value = value.slice(0, index).trim();
  }
  return value;
}

function valueOrEmpty(value) {
  return typeof value === "string" ? value.trim() : "";
}

module.exports = {
  normalizeStructuredCategory,
  readStructuredCategory
};
