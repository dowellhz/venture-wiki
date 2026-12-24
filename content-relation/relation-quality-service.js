"use strict";

const { Result } = require("../shared/result.js");
const { isMissingInfoText } = require("../shared/no-evidence-text.js");
const {
  assessCompanySimilarityData,
  buildCompanySimilarityFeatures
} = require("../company-similarity/company-similarity-score-service.js");
const { buildPersonSeedsForCompany } = require("../person/ceo/person-ceo-seeds.js");

function createRelationQualityService({
  repository,
  postgresWikiStore
} = {}) {
  async function inspect() {
    if (!repository?.readQualitySnapshot || !postgresWikiStore?.readEntriesByType) {
      return Result.fail("关系质量服务未启用");
    }
    const [relation, projectionTasks, projectionRuns, companies, people] = await Promise.all([
      repository.readQualitySnapshot(),
      repository.readProjectionTaskSnapshot
        ? repository.readProjectionTaskSnapshot()
        : Promise.resolve({ pending: 0, running: 0, failed: 0, deadLetter: 0 }),
      repository.readProjectionRunSnapshot
        ? repository.readProjectionRunSnapshot()
        : Promise.resolve({ completed: 0, deferred: 0, failed: 0, byProjector: {} }),
      postgresWikiStore.readCompanySimilarityEntries(),
      postgresWikiStore.readEntriesByType("人物")
    ]);
    const companyPersonIds = new Set(relation.companyPersonIds || []);
    const personCompanyIds = new Set(relation.personCompanyIds || []);
    const companyIndustryIds = new Set(relation.companyIndustryIds || []);
    const companiesWithPlaceholders = companies.filter(hasMissingCompanyText);
    const companiesInsufficientSimilarity = companies.filter((company) => (
      !assessCompanySimilarityData(buildCompanySimilarityFeatures(company)).ready
    ));
    const companiesMissingCeoRelation = companies.filter((company) => (
      hasCeoSeed(company) && !companyPersonIds.has(company.id)
    ));
    const companiesMissingIndustryRelation = companies.filter((company) => !companyIndustryIds.has(company.id));
    const peopleMissingStructuredRole = people.filter((person) => (
      !hasStructuredPersonRole(person) || !personCompanyIds.has(person.id)
    ));
    return Result.ok({
      generatedAt: new Date().toISOString(),
      metrics: {
        companies: companies.length,
        people: people.length,
        activeAssertions: relation.activeAssertions,
        pendingCandidates: relation.pendingCandidates,
        conflictedAssertions: relation.conflictedAssertions,
        evidenceLessAssertions: relation.evidenceLessAssertions,
        pendingProjectionTasks: projectionTasks.pending,
        runningProjectionTasks: projectionTasks.running,
        failedProjectionTasks: projectionTasks.failed,
        deadLetterProjectionTasks: projectionTasks.deadLetter,
        completedProjectionRuns: projectionRuns.completed,
        deferredProjectionRuns: projectionRuns.deferred,
        failedProjectionRuns: projectionRuns.failed,
        companiesWithPersonRelations: companyPersonIds.size,
        companiesWithIndustryRelations: companyIndustryIds.size,
        peopleWithCompanyRelations: personCompanyIds.size,
        companiesReadyForSimilarity: companies.length - companiesInsufficientSimilarity.length
      },
      issues: {
        projectionTasks: projectionTasks.byProjector || {},
        projectionRuns: projectionRuns.byProjector || {},
        companiesMissingCeoRelation: summarize(companiesMissingCeoRelation),
        companiesMissingIndustryRelation: summarize(companiesMissingIndustryRelation),
        peopleMissingStructuredRole: summarize(peopleMissingStructuredRole),
        companiesInsufficientSimilarity: summarize(companiesInsufficientSimilarity),
        companiesWithPlaceholders: summarize(companiesWithPlaceholders)
      }
    });
  }

  return { inspect };
}

function hasCeoSeed(company = {}) {
  return buildPersonSeedsForCompany(company).some((seed) => /CEO|首席执行官/i.test(seed.role || ""));
}

function hasStructuredPersonRole(person = {}) {
  const profile = person.personProfile || {};
  return Boolean(
    String(profile.currentTitle || "").trim()
    && Array.isArray(profile.currentCompanies)
    && profile.currentCompanies.length
    && Array.isArray(profile.companyRelations)
    && profile.companyRelations.length
  );
}

function hasMissingCompanyText(company = {}) {
  return Object.values(company.sections || {}).some((value) => isMissingInfoText(value));
}

function summarize(entries = []) {
  return entries.slice(0, 30).map((entry) => ({
    id: entry.id || "",
    title: entry.title || ""
  }));
}

module.exports = {
  createRelationQualityService,
  hasStructuredPersonRole
};
