const { companyAliasCandidates, normalizeCompanyLookupName } = require("../../shared-company/company-alias-utils.js");
const { normalizePersonRole } = require("../person-role-normalizer.js");

const PEOPLE_ROLE_SCORE_RULES = Object.freeze([
  [/CEO|首席执行官/, 20],
  [/CTO|CFO|COO|董事长|总经理|负责人/, 8]
]);

function syncPersonLinksToCompanies(state = {}, person = {}, options = {}) {
  if (!state || !Array.isArray(state.entries) || person?.type !== "人物" || !person.id) {
    return { changed: false, linkedCompanies: [] };
  }
  const now = options.now || new Date().toISOString();
  const companies = state.entries.filter((entry) => entry?.type === "公司");
  if (!companies.length) return { changed: false, linkedCompanies: [] };

  const linksByCompanyId = buildPersonCompanyLinks(person, companies, { now });
  let changed = false;
  const linkedCompanies = [];
  state.entries = state.entries.map((entry) => {
    if (entry?.type !== "公司") return entry;
    const incoming = linksByCompanyId.get(entry.id) || [];
    const before = Array.isArray(entry.peopleLinks) ? entry.peopleLinks : [];
    if (!incoming.length && !before.some((link) => link?.personEntryId === person.id && link.source === "person_entry")) return entry;
    const retained = before.filter((link) => link?.personEntryId !== person.id || link.source !== "person_entry");
    const nextLinks = mergePeopleLinks(retained, incoming);
    if (linksEqual(before, nextLinks)) return entry;
    changed = true;
    if (incoming.length) linkedCompanies.push(entry);
    return {
      ...entry,
      peopleLinks: nextLinks,
      updatedAt: options.touchCompany === false ? entry.updatedAt : now
    };
  });
  return { changed, linkedCompanies };
}

function buildPersonCompanyLinks(person = {}, companies = [], { now = "" } = {}) {
  const linksByCompanyId = new Map();
  for (const relation of extractPersonCompanyRelations(person)) {
    const company = resolveCompanyForRelation(relation, companies);
    if (!company?.id) continue;
    const link = normalizePeopleLink({
      personEntryId: person.id,
      personName: person.title || relation.personName || "",
      role: relation.role || person.personProfile?.currentTitle || "职务",
      relationType: relation.relationType || "current_role",
      source: "person_entry",
      updatedAt: now
    });
    if (!link.personEntryId || !link.personName) continue;
    const current = linksByCompanyId.get(company.id) || [];
    current.push(link);
    linksByCompanyId.set(company.id, current);
  }
  return linksByCompanyId;
}

function extractPersonCompanyRelations(person = {}) {
  const rows = [];
  for (const relation of Array.isArray(person.personProfile?.companyRelations) ? person.personProfile.companyRelations : []) {
    rows.push({
      companyEntryId: relation.companyEntryId || relation.companyId || relation.entryId || "",
      companyName: relation.companyName || "",
      companyNames: relation.companyNames || [],
      role: relation.role || person.personProfile?.currentTitle || "职务",
      relationType: relation.relationType || "current_role"
    });
  }
  for (const fact of Array.isArray(person.personFacts) ? person.personFacts : []) {
    if (fact.status && fact.status !== "accepted") continue;
    if (fact.factType !== "current_role" && fact.factType !== "work_experience") continue;
    const value = fact.normalizedValue || fact.value || {};
    if (fact.factType === "work_experience" && !value.isCurrent) continue;
    if (fact.factType === "current_role" && value.entityResolutionStatus && value.entityResolutionStatus !== "resolved") continue;
    rows.push({
      companyEntryId: value.companyEntryId || value.companyId || "",
      companyName: value.resolvedCompanyName || value.organization || value.companyName || "",
      companyNames: [],
      role: value.role || value.title || person.personProfile?.currentTitle || "职务",
      relationType: fact.factType === "current_role" || value.isCurrent ? "current_role" : "work_experience"
    });
  }
  return dedupeRelations(rows);
}

function resolveCompanyForRelation(relation = {}, companies = []) {
  const ids = [relation.companyEntryId, relation.companyId].map((value) => String(value || "").trim()).filter(Boolean);
  if (ids.length) {
    const byId = companies.find((company) => ids.includes(company.id));
    if (byId) return byId;
  }
  const relationNames = [relation.companyName, ...(Array.isArray(relation.companyNames) ? relation.companyNames : [])]
    .map(normalizeCompanyLookupName)
    .filter(Boolean);
  if (!relationNames.length) return null;
  return companies.find((company) => {
    const aliases = companyAliasCandidates(company).map(normalizeCompanyLookupName).filter(Boolean);
    return aliases.some((alias) => relationNames.includes(alias));
  }) || null;
}

function mergePeopleLinks(existing = [], incoming = []) {
  const map = new Map();
  for (const link of [...existing, ...incoming]) {
    const normalized = normalizePeopleLink(link);
    if (!normalized.personEntryId || !normalized.personName) continue;
    const key = peopleLinkKey(normalized);
    map.set(key, preferPeopleLink(map.get(key), normalized));
  }
  return Array.from(map.values()).sort((a, b) => {
    if (a.relationType !== b.relationType) return a.relationType === "current_role" ? -1 : 1;
    return String(a.personName).localeCompare(String(b.personName), "zh-Hans-CN");
  });
}

function normalizePeopleLink(link = {}) {
  return {
    personEntryId: String(link.personEntryId || link.personId || "").trim(),
    personName: String(link.personName || link.name || "").trim(),
    role: normalizePeopleRole(link.role || "职务"),
    relationType: String(link.relationType || "current_role").trim(),
    source: String(link.source || "person_entry").trim(),
    updatedAt: String(link.updatedAt || "").trim()
  };
}

function preferPeopleLink(current = null, incoming = {}) {
  if (!current) return incoming;
  if (current.relationType !== "current_role" && incoming.relationType === "current_role") {
    return { ...current, ...incoming };
  }
  if (current.relationType === "current_role" && incoming.relationType !== "current_role") {
    return current;
  }
  const currentScore = peopleRoleScore(current.role);
  const incomingScore = peopleRoleScore(incoming.role);
  if (incomingScore > currentScore) return { ...current, ...incoming };
  if (incomingScore === currentScore) {
    return { ...current, ...incoming };
  }
  return current;
}

function normalizePeopleRole(value = "") {
  return normalizePersonRole(value, { fallback: "职务" });
}

function peopleRoleScore(role = "") {
  const text = normalizePeopleRole(role);
  let score = Math.min(text.length, 40);
  for (const [pattern, weight] of PEOPLE_ROLE_SCORE_RULES) {
    if (pattern.test(text)) score += weight;
  }
  if (/联合创始人/.test(text)) score += 15;
  else if (/创始人|Founder/i.test(text)) score += 12;
  return score;
}

function dedupeRelations(rows = []) {
  const map = new Map();
  for (const row of rows) {
    const key = [
      row.companyEntryId || "",
      normalizeCompanyLookupName(row.companyName || ""),
      row.role || "",
      row.relationType || ""
    ].join("|");
    if (!map.has(key)) map.set(key, row);
  }
  return Array.from(map.values());
}

function peopleLinkKey(link = {}) {
  return normalizePersonNameKey(link.personName || link.personEntryId || "");
}

function normalizePersonNameKey(value = "") {
  return String(value || "").toLowerCase().replace(/\s+/g, "").trim();
}

function linksEqual(left = [], right = []) {
  return JSON.stringify(left || []) === JSON.stringify(right || []);
}

module.exports = {
  syncPersonLinksToCompanies,
  buildPersonCompanyLinks,
  extractPersonCompanyRelations,
  resolveCompanyForRelation,
  mergePeopleLinks,
  normalizePeopleLink,
  normalizePeopleRole
};
