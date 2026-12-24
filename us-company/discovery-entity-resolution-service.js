"use strict";

const { normalizeUsCompanyLookupName } = require("./name-utils.js");
const { normalizeDomain } = require("./discovery-entity-candidate-model.js");

function createUsCompanyDiscoveryEntityResolutionService({
  readCompanies = async () => [],
  readEntityCandidates = async () => []
} = {}) {
  async function resolve(candidate = {}) {
    const pendingMatch = await resolvePendingEntity(candidate);
    const companies = await readCompanies();
    const candidateDomain = normalizeDomain(candidate.website || candidate.domain);
    const candidateNames = normalizedNames([
      candidate.nameEn,
      candidate.companyName,
      ...(candidate.companyAliases || candidate.aliases || [])
    ]);
    const matches = [];
    for (const company of companies || []) {
      const companyDomain = normalizeDomain(company.website || company.domain);
      const companyNames = normalizedNames([
        company.nameEn,
        company.companyName,
        company.title,
        ...(company.companyAliases || company.aliases || [])
      ]);
      const domainMatch = Boolean(candidateDomain && companyDomain && candidateDomain === companyDomain);
      const nameMatch = candidateNames.some((name) => companyNames.includes(name));
      if (!domainMatch && !nameMatch) continue;
      matches.push({
        company,
        domainMatch,
        nameMatch,
        strength: domainMatch ? 2 : 1
      });
    }
    matches.sort((left, right) => right.strength - left.strength);
    const strongest = matches[0];
    const equallyStrong = matches.filter((item) => item.strength === strongest?.strength);
    if (!strongest) return {
      status: "new_entity",
      existingCompanyId: "",
      confidence: 0.8,
      reason: pendingMatch ? "已合并到现有待处理实体" : "未匹配现有海外公司",
      entityCandidateId: pendingMatch?.id || "",
      entityKey: pendingMatch?.entityKey || ""
    };
    if (equallyStrong.length > 1) {
      return {
        status: "ambiguous",
        existingCompanyId: "",
        confidence: 0,
        reason: "多个现有公司具有相同强度的实体匹配"
      };
    }
    return {
      status: "linked_existing",
      existingCompanyId: strongest.company.id || "",
      existingCompanyName: strongest.company.nameEn || strongest.company.title || "",
      confidence: strongest.domainMatch ? 1 : 0.94,
      reason: strongest.domainMatch ? "官网域名精确匹配" : "规范化名称或别名精确匹配"
    };
  }

  async function resolvePendingEntity(candidate) {
    const matches = await readEntityCandidates({
      canonicalName: candidate.nameEn || candidate.companyName || "",
      websiteDomain: normalizeDomain(candidate.website || candidate.domain)
    });
    if (!Array.isArray(matches) || matches.length !== 1) return null;
    return matches[0];
  }

  return { resolve };
}

function normalizedNames(values = []) {
  return Array.from(new Set(values
    .map((value) => normalizeUsCompanyLookupName(value))
    .filter(Boolean)));
}

module.exports = {
  createUsCompanyDiscoveryEntityResolutionService,
  normalizedNames
};
