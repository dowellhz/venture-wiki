const { createWikiRepository } = require("../repositories/wiki-repository.js");
const { createDraftNormalizationService } = require("../quality/public.js");
const { createEntryContentNormalizer } = require("./entry-content-normalizer.js");
const {
  buildRegenerationMaterialText,
  hydrateArchivedUploadedText,
  selectUsableSourceText,
  sourceTrustRank,
  sortSourcesByTrustPriority
} = require("./entry-source-material.js");
const {
  buildCanonicalCompanyIntro,
  createCompanyDraftQualityPolicy,
  mergePublishedCompanyAliases,
  createCompanyEvidenceService
} = require("../company/entry-integration-public.js");
const { createPersonCeoIngestService } = require("../person/ceo/person-ceo-ingest-service.js");
const { enqueuePersonCeoEnrichmentJobs } = require("../person/ceo/person-ceo-enrichment-queue.js");
const { createWikiRepositoryV2 } = require("../repositories/wiki-repository-v2.js");
const { createEntryPostPublishHooks } = require("./entry-post-publish-hooks.js");
const {
  createEntryCompanyEvidenceSyncService
} = require("./entry-company-evidence-sync-service.js");
const { draftHasNoEvidence } = require("./entry-draft-evidence-guard.js");
const {
  isStructuredCompanyIntro,
  buildCompanyIntroFromDraftSections
} = require("./entry-company-intro-draft-utils.js");
const { clonePlainObject } = require("./entry-workflow-state-utils.js");

module.exports = {
  createWikiRepository,
  createDraftNormalizationService,
  createEntryContentNormalizer,
  buildCanonicalCompanyIntro,
  createCompanyDraftQualityPolicy,
  buildRegenerationMaterialText,
  hydrateArchivedUploadedText,
  selectUsableSourceText,
  sourceTrustRank,
  sortSourcesByTrustPriority,
  mergePublishedCompanyAliases,
  createCompanyEvidenceService,
  createPersonCeoIngestService,
  enqueuePersonCeoEnrichmentJobs,
  createWikiRepositoryV2,
  createEntryPostPublishHooks,
  createEntryCompanyEvidenceSyncService,
  draftHasNoEvidence,
  isStructuredCompanyIntro,
  buildCompanyIntroFromDraftSections,
  clonePlainObject
};
