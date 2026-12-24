"use strict";

const { create: createPersonFactModel } = require("../model/person-fact-model.js");
const { normalizeCompanyLookupName } = require("../../shared-company/company-alias-utils.js");
const { normalizePersonName, splitCompanyNames } = require("./person-ceo-name-utils.js");
const {
  buildCompanyNameOptions,
  buildPersonSeedsForCompany,
  extractCeoNames,
  extractTeamPersonSeeds
} = require("./person-ceo-seeds.js");
const { createPersonCeoEntryBuilder } = require("./person-ceo-entry-builder.js");

function createPersonCeoIngestService({
  now = () => new Date().toISOString(),
  id = stableId,
  resolveEntityBeforeCreate = null,
  personFactModel = createPersonFactModel({ now, id })
} = {}) {
  const entryBuilder = createPersonCeoEntryBuilder({ personFactModel, now, id });

  function upsertCeoPersonsForCompany(state = {}, company = {}, options = {}) {
    if (typeof resolveEntityBeforeCreate === "function") {
      return upsertCeoPersonsWithIdentityResolution(state, company, options);
    }
    return upsertCeoPersons(state, company, options);
  }

  function upsertCeoPersons(state = {}, company = {}, options = {}, resolutions = new Map()) {
    if (!company || company.type !== "公司") return { changed: false, persons: [] };
    const seeds = buildPersonSeedsForCompany(company, options);
    if (!seeds.length) return { changed: false, persons: [] };
    const entries = Array.isArray(state.entries) ? state.entries : [];
    const companyNames = buildCompanyNameOptions(company);
    const upserted = [];
    for (const seed of seeds) {
      const existing = findMatchingPerson(entries, seed.name, companyNames)
        || findResolvedPerson(entries, resolutions.get(seed.name));
      if (!existing && resolutions.has(seed.name) && !resolutions.get(seed.name)?.allowCreate) continue;
      const nextPerson = existing
        ? entryBuilder.enrichExistingPerson(existing, company, seed.name, companyNames, state.companyTaxonomy, seed)
        : entryBuilder.buildPersonFromCompanyCeo(company, seed.name, companyNames, state.companyTaxonomy, seed);
      if (existing) {
        const index = entries.findIndex((entry) => entry.id === existing.id);
        if (index >= 0) entries[index] = nextPerson;
      } else {
        entries.push(nextPerson);
      }
      upserted.push(nextPerson);
    }
    state.entries = entries;
    return { changed: upserted.length > 0, persons: upserted };
  }

  async function upsertCeoPersonsWithIdentityResolution(state = {}, company = {}, options = {}) {
    if (!company || company.type !== "公司") return { changed: false, persons: [] };
    const seeds = buildPersonSeedsForCompany(company, options);
    if (!seeds.length) return { changed: false, persons: [] };
    const entries = Array.isArray(state.entries) ? state.entries : [];
    const companyNames = buildCompanyNameOptions(company);
    const resolutions = new Map();
    const identityReviews = [];
    for (const seed of seeds) {
      if (findMatchingPerson(entries, seed.name, companyNames)) continue;
      const resolution = await resolveEntityBeforeCreate({
        entityType: "person",
        name: seed.name,
        scopeKey: `resource:company:${company.id || company.title || "unknown"}`,
        subjectType: "company_person_seed",
        subjectId: `${company.id || company.title || "company"}:${seed.name}`,
        subjectRevision: String(company.entryRevision ?? company.updatedAt ?? company.createdAt ?? "unversioned"),
        record: seed,
        evidence: {
          companyEntryId: company.id || "",
          companyName: company.title || "",
          role: seed.role || "CEO",
          sourcePath: seed.sourcePath || ""
        }
      });
      resolutions.set(seed.name, resolution);
      if (!resolution?.ok || (!resolution.allowCreate && !findResolvedPerson(entries, resolution))) {
        identityReviews.push({
          name: seed.name,
          code: resolution?.code || (resolution?.requiresManualReview
            ? "IDENTITY_MANUAL_REVIEW_REQUIRED"
            : "IDENTITY_RESOLUTION_FAILED"),
          resolution
        });
      }
    }
    return { ...upsertCeoPersons(state, company, options, resolutions), identityReviews };
  }

  function findMatchingPerson(entries = [], name = "", companyNames = []) {
    const normalizedName = normalizePersonName(name);
    const companyKeys = new Set(companyNames.map(normalizeCompanyLookupName).filter(Boolean));
    const sameNamePeople = entries.filter(
      (entry) => entry?.type === "人物" && normalizePersonName(entry.title) === normalizedName
    );
    return sameNamePeople.find((person) => personHasCompanyOverlap(person, companyKeys)) || null;
  }

  function findResolvedPerson(entries = [], resolution = null) {
    if (!resolution?.ok || !resolution.matchedIdentityId) return null;
    const candidate = (resolution.candidates || []).find(
      (item) => item.identityId === resolution.matchedIdentityId
    );
    if (candidate?.canonicalResourceType !== "wiki_entry") return null;
    return entries.find(
      (entry) => entry?.type === "人物" && entry.id === candidate.canonicalResourceId
    ) || null;
  }

  return {
    upsertCeoPersonsForCompany,
    extractCeoNames,
    extractTeamPersonSeeds,
    buildPersonSeedsForCompany,
    buildCompanyNameOptions,
    findMatchingPerson
  };
}

function personHasCompanyOverlap(person = {}, companyKeys = new Set()) {
  if (!companyKeys.size) return false;
  const values = [
    ...(person.personProfile?.currentCompanies || []),
    ...(person.personProfile?.companyRelations || []).flatMap((relation) => [
      relation.companyName,
      ...(relation.companyNames || []),
      ...(relation.companyNameOptions || [])
    ]),
    person.sections?.关联公司 || ""
  ];
  const personKeys = new Set(
    values.flatMap(splitCompanyNames).map(normalizeCompanyLookupName).filter(Boolean)
  );
  return Array.from(companyKeys).some((key) => personKeys.has(key));
}

function stableId(prefix, parts = []) {
  const text = parts.map((item) => String(item || "")).join("|");
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) - hash + text.charCodeAt(index)) | 0;
  }
  return `${prefix}_${Math.abs(hash).toString(36)}`;
}

module.exports = { createPersonCeoIngestService };
