"use strict";

const {
  resolvePersonCurrentRoleForCompany,
  splitCompanyNames
} = require("../person/person-current-role-summary.js");

function resolveLegacyPersonCompanyRelations(person = {}, matchedEntries = []) {
  if (person?.type !== "人物") return [];
  const companies = (Array.isArray(matchedEntries) ? matchedEntries : [])
    .filter((entry) => entry?.type === "公司" && entry.id);
  const names = legacyCompanyNames(person);
  const relations = [];
  for (const name of names) {
    const matches = companies.filter((company) => companyMatchesName(company, name));
    if (matches.length !== 1) continue;
    const company = matches[0];
    const currentRole = findCurrentRole(person, name);
    relations.push({
      companyEntryId: company.id,
      companyId: company.id,
      companyName: company.title || name,
      role: currentRole.role,
      relationType: currentRole.matched ? "current_role" : "legacy_association",
      data: { sourcePath: currentRole.matched ? "sections.当前任职" : "sections.关联公司" }
    });
  }
  return relations;
}

function legacyCompanyNames(person = {}) {
  const values = [
    ...(Array.isArray(person.personProfile?.currentCompanies)
      ? person.personProfile.currentCompanies
      : []),
    ...splitCompanyNames(person.sections?.关联公司)
  ];
  return Array.from(new Set(values.map(clean).filter(Boolean)));
}

function findCurrentRole(person = {}, companyName = "") {
  const resolved = resolvePersonCurrentRoleForCompany(person, companyName);
  if (resolved.matched) return resolved;
  return {
    matched: false,
    role: String(person.personProfile?.currentTitle || "").trim()
  };
}

function companyMatchesName(company = {}, name = "") {
  const candidates = [
    company.title,
    ...(Array.isArray(company.companyAliases) ? company.companyAliases : []),
    ...(Array.isArray(company.aliases) ? company.aliases : [])
  ];
  return candidates.some((candidate) => sameName(candidate, name));
}

function sameName(left, right) {
  return clean(left).toLocaleLowerCase("zh-Hans-CN") === clean(right).toLocaleLowerCase("zh-Hans-CN");
}

function clean(value) {
  return String(value || "").trim();
}

module.exports = {
  legacyCompanyNames,
  resolveLegacyPersonCompanyRelations
};
