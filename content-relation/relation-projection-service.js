"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { validateAssertion } = require("./relation-predicate-registry.js");
const { projectCompanyIndustryRelations } = require("./projectors/company-industry-relation-projector.js");
const { projectPersonCompanyRelations } = require("./projectors/person-company-relation-projector.js");
const {
  projectCompanyPersonRelations
} = require("./projectors/company-person-relation-projector.js");
const {
  projectUsCompanyFundingRelations
} = require("./projectors/us-company-funding-relation-projector.js");
const {
  projectPaperReportRelations
} = require("./projectors/paper-report-relation-projector.js");
const {
  projectProspectusReportCompanyRelations
} = require("./projectors/prospectus-report-company-relation-projector.js");
const {
  projectReportIndustryRelations
} = require("./projectors/report-industry-relation-projector.js");
const {
  projectWeeklyFinancingRelations
} = require("./projectors/weekly-financing-relation-projector.js");
const {
  readStructuredIndustryCategories
} = require("./structured-industry-category-reader.js");
const {
  legacyCompanyNames,
  resolveLegacyPersonCompanyRelations
} = require("./person-company-legacy-relation-resolver.js");
const {
  resolveCompanyPersonReferences,
  unresolvedCompanyPersonNames
} = require("./company-person-reference-resolver.js");

const AUTHORITATIVE_PROJECTION_VERSION = "authoritative_v5";
const AUTHORITATIVE_ENTRY_PROJECTOR_KEYS = Object.freeze([
  "person_company_v1",
  "company_person_v1",
  "company_industry_v1",
  "paper_report_v1",
  "prospectus_report_company_v1",
  "report_industry_v1",
  "weekly_financing_v1"
]);

function createRelationProjectionService({
  postgresWikiStore,
  repository,
  now = () => new Date().toISOString()
} = {}) {
  function isEnabled() {
    return Boolean(postgresWikiStore?.isEnabled?.() && repository?.replaceProjection);
  }

  async function projectEntry(entryId, options = {}) {
    const prepared = await prepareEntryProjection(entryId);
    if (prepared.ok === false) return prepared;
    const { id, sourceRevision, projections, ownerUpdatedAt } = prepared;
    const results = [];
    for (const projection of projections) {
      const writeResult = await repository.replaceProjection({
        relationExecution: options.relationExecution,
        ownerUpdatedAt,
        ownerType: "wiki_entry",
        ownerId: id,
        sourceRevision,
        projectionVersion: AUTHORITATIVE_PROJECTION_VERSION,
        projectedAt: now(),
        ...projection
      });
      if (writeResult?.ok === false) return writeResult;
      results.push(writeResult);
    }
    return Result.ok({
      entryId: id,
      sourceRevision,
      projectors: results.map((result, index) => ({
        projectorKey: projections[index].projectorKey,
        nodes: result.nodes,
        assertions: result.assertions,
        evidence: result.evidence
      }))
    });
  }

  async function previewEntry(entryId) {
    const prepared = await prepareEntryProjection(entryId);
    if (prepared.ok === false) return prepared;
    return Result.ok({
      entryId: prepared.id,
      sourceRevision: prepared.sourceRevision,
      projectors: prepared.projections.map((projection) => ({
        projectorKey: projection.projectorKey,
        nodes: projection.nodes.length,
        assertions: projection.assertions.length,
        evidence: projection.evidence.length
      }))
    });
  }

  async function prepareEntryProjection(entryId) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId is required");
    if (!isEnabled()) return Result.fail("content relation projection requires Postgres");
    const readProjectionInput = postgresWikiStore.readEntryRelationProjectionInput
      || postgresWikiStore.readEntryById;
    const entry = await readProjectionInput(id);
    if (!entry) return Result.fail("Entry not found");
    const [personContext, companyPersonContext, paper, prospectusCompany] = await Promise.all([
      readPersonProjectionContext(entry),
      readCompanyPersonProjectionContext(entry),
      readReferencedPaper(entry),
      readReferencedProspectusCompany(entry)
    ]);
    const sourceRevision = contentRevision(relationProjectionSource(entry));
    const companiesById = new Map(personContext.companies
      .filter((company) => company?.id)
      .map((company) => [company.id, company]));
    const peopleById = new Map(companyPersonContext.people
      .filter((person) => person?.id)
      .map((person) => [person.id, person]));
    const projections = [
      projectPersonCompanyRelations(personContext.person, companiesById, { sourceRevision }),
      projectCompanyPersonRelations(entry, peopleById, {
        sourceRevision,
        relations: companyPersonContext.relations
      }),
      projectCompanyIndustryRelations(entry, { sourceRevision }),
      projectPaperReportRelations(entry, paper, { sourceRevision }),
      projectProspectusReportCompanyRelations(entry, prospectusCompany, { sourceRevision }),
      projectReportIndustryRelations(entry, { sourceRevision }),
      projectWeeklyFinancingRelations(entry, { sourceRevision })
    ];
    for (const projection of projections) {
      const validation = validateProjection(projection);
      if (!validation.ok) return validation;
    }
    return Result.ok({ id, sourceRevision, projections, ownerUpdatedAt: entry.updatedAt });
  }

  async function retractEntry(entryId) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId is required");
    if (!isEnabled()) return Result.fail("content relation projection requires Postgres");
    return repository.retractOwner("wiki_entry", id);
  }

  async function projectUsCompany(companyId, options = {}) {
    const id = String(companyId || "").trim();
    if (!id) return Result.fail("companyId is required");
    if (!isEnabled()) return Result.fail("content relation projection requires Postgres");
    if (!postgresWikiStore.readUsCompanyById || !postgresWikiStore.readUsCompanyFundingBundle) {
      return Result.fail("US company funding repository is unavailable");
    }
    const [company, fundingBundle] = await Promise.all([
      postgresWikiStore.readUsCompanyById(id),
      postgresWikiStore.readUsCompanyFundingBundle(id)
    ]);
    if (!company) return Result.fail("US company not found");
    const canonicalEvents = fundingBundle?.canonicalEvents || [];
    const sourceRevision = String(fundingBundle?.projection?.sourceRevision || "").trim()
      || contentRevision({ companyId: id, updatedAt: company.updatedAt || "", canonicalEvents });
    const projection = projectUsCompanyFundingRelations(company, canonicalEvents, { sourceRevision });
    const validation = validateProjection(projection);
    if (!validation.ok) return validation;
    const result = await repository.replaceProjection({
      relationExecution: options.relationExecution,
      ownerUpdatedAt: company.updatedAt,
      fundingRevision: fundingBundle?.projection?.sourceRevision ?? null,
      ownerType: "us_company",
      ownerId: id,
      sourceRevision,
      projectedAt: now(),
      ...projection
    });
    if (result?.ok === false) return result;
    return Result.ok({
      companyId: id,
      sourceRevision,
      projectors: [{
        projectorKey: projection.projectorKey,
        nodes: result.nodes,
        assertions: result.assertions,
        evidence: result.evidence
      }]
    });
  }

  async function retractUsCompany(companyId) {
    const id = String(companyId || "").trim();
    if (!id) return Result.fail("companyId is required");
    if (!isEnabled()) return Result.fail("content relation projection requires Postgres");
    return repository.retractOwner("us_company", id);
  }

  async function readReferencedCompanies(entry = {}) {
    if (entry.type !== "人物" || !postgresWikiStore.readEntryById) return [];
    const ids = Array.from(new Set((entry.personProfile?.companyRelations || [])
      .map((relation) => String(relation?.companyEntryId || relation?.companyId || "").trim())
      .filter(Boolean)));
    return Promise.all(ids.map((id) => postgresWikiStore.readEntryById(id)));
  }

  async function readPersonProjectionContext(entry = {}) {
    if (entry.type !== "人物") return { person: entry, companies: [] };
    const explicitCompanies = await readReferencedCompanies(entry);
    const names = legacyCompanyNames(entry);
    const matchedEntries = names.length && postgresWikiStore.readEntriesByNames
      ? await postgresWikiStore.readEntriesByNames(names)
      : [];
    const legacyRelations = resolveLegacyPersonCompanyRelations(entry, matchedEntries);
    const explicitRelations = Array.isArray(entry.personProfile?.companyRelations)
      ? entry.personProfile.companyRelations
      : [];
    const person = {
      ...entry,
      personProfile: {
        ...(entry.personProfile || {}),
        companyRelations: mergeCompanyRelations(explicitRelations, legacyRelations)
      }
    };
    const companies = Array.from(new Map([
      ...explicitCompanies,
      ...matchedEntries.filter((item) => item?.type === "公司")
    ].filter((item) => item?.id).map((item) => [item.id, item])).values());
    return { person, companies };
  }

  async function readCompanyPersonProjectionContext(entry = {}) {
    if (entry.type !== "公司") return { people: [], relations: [] };
    const explicitIds = Array.from(new Set([
      ...(Array.isArray(entry.peopleLinks) ? entry.peopleLinks : []),
      ...(Array.isArray(entry.companyPeople) ? entry.companyPeople : []),
      ...(Array.isArray(entry.peopleRelations) ? entry.peopleRelations : [])
    ].map((link) => String(link?.personEntryId || link?.personId || "").trim()).filter(Boolean)));
    const explicitPeople = postgresWikiStore.readEntryById
      ? await Promise.all(explicitIds.map((id) => postgresWikiStore.readEntryById(id)))
      : [];
    const names = unresolvedCompanyPersonNames(entry);
    const matchedPeople = names.length && postgresWikiStore.readEntriesByNames
      ? await postgresWikiStore.readEntriesByNames(names)
      : [];
    const people = Array.from(new Map([
      ...explicitPeople,
      ...matchedPeople
    ].filter((person) => person?.type === "人物" && person.id)
      .map((person) => [person.id, person])).values());
    return {
      people,
      relations: resolveCompanyPersonReferences(entry, people)
    };
  }

  async function readReferencedPaper(entry = {}) {
    const paperId = String(entry.researchPlan?.paperId || entry.data?.paperId || "").trim();
    if (entry.researchTemplate !== "paper_analysis"
      || !paperId
      || !postgresWikiStore.readPaperById) return null;
    return postgresWikiStore.readPaperById(paperId);
  }

  async function readReferencedProspectusCompany(entry = {}) {
    const companyEntryId = String(
      entry.researchPlan?.companyEntryId
      || entry.data?.companyEntryId
      || ""
    ).trim();
    if (entry.researchTemplate !== "prospectus_analysis"
      || !companyEntryId
      || !postgresWikiStore.readEntryById) {
      return null;
    }
    return postgresWikiStore.readEntryById(companyEntryId);
  }

  return {
    isEnabled,
    previewEntry,
    projectEntry,
    projectUsCompany,
    authoritativeProjectorKeys: AUTHORITATIVE_ENTRY_PROJECTOR_KEYS,
    projectionVersion: AUTHORITATIVE_PROJECTION_VERSION,
    retractEntry,
    retractUsCompany
  };
}

function validateProjection(projection = {}) {
  const nodesById = new Map((projection.nodes || []).map((node) => [node.id, node]));
  for (const assertion of projection.assertions || []) {
    const result = validateAssertion(assertion, nodesById);
    if (!result.ok) return Result.fail(result.error);
  }
  const assertionIds = new Set((projection.assertions || []).map((assertion) => assertion.id));
  if ((projection.evidence || []).some((item) => !assertionIds.has(item.assertionId))) {
    return Result.fail("relation evidence references missing assertion");
  }
  return Result.ok();
}

function contentRevision(value) {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

function relationProjectionSource(entry = {}) {
  return {
    id: entry.id || "",
    type: entry.type || "",
    title: entry.title || "",
    status: entry.status || "",
    contentHash: entry.contentHash || "",
    updatedAt: entry.updatedAt || "",
    sourceIds: Array.isArray(entry.sourceIds) ? entry.sourceIds : [],
    peopleLinks: Array.isArray(entry.peopleLinks) ? entry.peopleLinks : [],
    companyPeople: Array.isArray(entry.companyPeople) ? entry.companyPeople : [],
    peopleRelations: Array.isArray(entry.peopleRelations) ? entry.peopleRelations : [],
    ceo: entry.companyIntroData?.basicInfo?.CEO || "",
    companyRelations: Array.isArray(entry.personProfile?.companyRelations)
      ? entry.personProfile.companyRelations
      : [],
    legacyCompanyNames: legacyCompanyNames(entry),
    currentRoleText: entry.sections?.当前任职 || entry.sections?.当前身份 || "",
    directoryCategories: Array.isArray(entry.directoryCategoryClassification?.categories)
      ? entry.directoryCategoryClassification.categories
      : [],
    industryCategories: Array.isArray(entry.industryCategories) ? entry.industryCategories : [],
    structuredIndustryCategories: readStructuredIndustryCategories(entry),
    researchTemplate: entry.researchTemplate || "",
    paperId: entry.researchPlan?.paperId || entry.data?.paperId || "",
    prospectusId: entry.researchPlan?.prospectusId || entry.data?.prospectusId || "",
    companyEntryId: entry.researchPlan?.companyEntryId || entry.data?.companyEntryId || "",
    weeklyFinancingEvents: Array.isArray(entry.weeklyFinancing?.events)
      ? entry.weeklyFinancing.events
      : []
  };
}

function mergeCompanyRelations(explicit = [], legacy = []) {
  const result = [...explicit];
  const explicitIds = new Set(explicit
    .map((item) => String(item?.companyEntryId || item?.companyId || "").trim())
    .filter(Boolean));
  for (const relation of legacy) {
    const id = String(relation.companyEntryId || relation.companyId || "").trim();
    if (!id || explicitIds.has(id)) continue;
    explicitIds.add(id);
    result.push(relation);
  }
  return result;
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

module.exports = {
  AUTHORITATIVE_ENTRY_PROJECTOR_KEYS,
  AUTHORITATIVE_PROJECTION_VERSION,
  contentRevision,
  createRelationProjectionService,
  mergeCompanyRelations,
  relationProjectionSource,
  validateProjection
};
