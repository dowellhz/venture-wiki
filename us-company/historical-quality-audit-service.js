"use strict";

const { normalizeUsCompanyLookupName } = require("./name-utils.js");
const { normalizeDomain } = require("./discovery-entity-candidate-model.js");
const { isWeakDiscoveryCompanyName } = require("./discovery-candidate-service.js");

function createUsCompanyHistoricalQualityAuditService() {
  function audit(companies = []) {
    const rows = (companies || []).map(toAuditIdentity);
    const duplicateNames = duplicateGroups(rows, "normalizedName");
    const duplicateDomains = duplicateGroups(rows, "domain");
    const findings = [];
    for (const row of rows) {
      const reasons = [];
      if (!row.title) reasons.push("公司名称为空");
      if (row.title.length > 100) reasons.push("公司名称异常过长");
      if (isWeakDiscoveryCompanyName(row.title)) reasons.push("公司名称像泛称或新闻标题");
      if (!row.domain && !row.website) reasons.push("缺少官网域名，实体身份难以稳定核验");
      if (duplicateNames.some((group) => group.key === row.normalizedName)) reasons.push("规范化名称重复");
      if (duplicateDomains.some((group) => group.key === row.domain)) reasons.push("官网域名重复");
      if (reasons.length) findings.push({
        companyId: row.id,
        title: row.title,
        website: row.website,
        reasons
      });
    }
    return {
      totalCompanies: rows.length,
      findings,
      findingCount: findings.length,
      duplicateNames,
      duplicateDomains,
      note: "本报告只标记确定性身份异常候选，不修改线上记录；语义修复必须另行使用来源和结构化 AI 核验。"
    };
  }

  return { audit };
}

function toAuditIdentity(company = {}) {
  const title = String(company.title || company.nameEn || company.companyName || "").trim();
  const website = String(company.website || "").trim();
  return {
    id: String(company.id || ""),
    title,
    website,
    normalizedName: normalizeUsCompanyLookupName(title),
    domain: normalizeDomain(website || company.domain)
  };
}

function duplicateGroups(rows, key) {
  const grouped = new Map();
  for (const row of rows) {
    const value = row[key];
    if (!value) continue;
    if (!grouped.has(value)) grouped.set(value, []);
    grouped.get(value).push({ companyId: row.id, title: row.title });
  }
  return Array.from(grouped.entries())
    .filter(([, companies]) => companies.length > 1)
    .map(([value, companies]) => ({ key: value, companies }));
}

module.exports = {
  createUsCompanyHistoricalQualityAuditService,
  duplicateGroups
};
