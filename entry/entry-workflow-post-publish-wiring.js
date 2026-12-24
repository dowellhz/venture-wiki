"use strict";
const { createEntryPublicationEffectsService } = require("./entry-publication-effects-service.js");
const { Result, resultToError } = require("../shared/result.js");
const { observeModelCall, recordModelCallWarnings } = require("../shared/model-call-observation.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { createCompanyCeoRecoveryJobService } = require("../company/entry-integration-public.js");

const {
  createCompanyProfileRemediationJobService
} = require("../company/entry-integration-public.js");
const {
  createCompanyDirectoryClassificationJobService
} = require("../company/entry-integration-public.js");

function createEntryWorkflowPostPublishHooks({
  entryPostPublishHooks,
  personCeoIngestService,
  modelAnalysisService,
  appendAuditEvent,
  enqueuePersonCeoEnrichmentJobs,
  enqueuePersistedJob,
  enqueueClassificationJob,
  companyProfileRemediationConfig = {},
  readEntry,
  eventBus,
  now,
  id
} = {}) {
  const ceoIngestService = personCeoIngestService({ now, id });
  const remediationConfig = companyProfileRemediationConfig || {};
  const companyProfileRemediationJobs = createCompanyProfileRemediationJobService({
    enqueuePersistedJob,
    appendAuditEvent,
    enabled: remediationConfig.enabled === true,
    maxDeferredCycles: remediationConfig.maxDeferredCycles,
    now
  });
  const companyDirectoryClassificationJobs = createCompanyDirectoryClassificationJobService({
    enqueueClassificationJob,
    enqueuePersistedJob,
    appendAuditEvent,
    now
  });
  const enqueueCeo = payload => enqueuePersonCeoEnrichmentJobs({ ...payload, enqueuePersistedJob, appendAuditEvent });
  const ceoRecoveryJobs = createCompanyCeoRecoveryJobService({ enqueuePersistedJob, appendAuditEvent, now });
  const enqueueRemediation = payload => companyProfileRemediationJobs.enqueueForPublishedEntry(payload);
  const hooks = entryPostPublishHooks({
    appendAuditEvent,
    classifyCompanyDirectory: async (company = {}, taxonomy = [], meta = {}) => {
      if (!modelAnalysisService?.classifyCompanyDirectory) return null;
      const classification = await modelAnalysisService.classifyCompanyDirectory(company, taxonomy, meta);
      if (classification) {
        await appendAuditEvent("company.directory_category_classification.applied", {
          actor: meta.actor || "公司目录分类",
          entryId: company.id || "",
          companyName: company.title || "",
          categories: classification.categories
        }).catch(() => {});
      }
      return classification;
    },
    extractCompanyCeoNames: async (company = {}, meta = {}) => {
      if (!modelAnalysisService?.extractCompanyCeoNames) {
        const failure = Result.fail("CEO 姓名模型服务不可用", { code: "CEO_EXTRACTION_UNAVAILABLE" });
        recordModelCallWarnings(meta, [failure]);
        throw resultToError(failure);
      }
      const names = await modelAnalysisService.extractCompanyCeoNames(company, {
        ...meta,
        modelCallWarnings: meta.modelCallWarnings ||= [],
        reportProgress: meta.reportProgress || (() => {})
      });
      if (names.length) {
        await observeModelCall(meta, "CEO_EXTRACTION_APPLIED_AUDIT_UNCONFIRMED", () => appendAuditEvent("person.ceo_name_extraction.applied", {
          actor: meta.actor || "人物入库",
          draftId: meta.draftId || "",
          entryId: meta.entryId || company.id || "",
          companyId: company.id || "",
          companyName: company.title || "",
          names
        }));
      }
      return names;
    },
    upsertCeoPersonsForCompany: (state, company, options) => ceoIngestService.upsertCeoPersonsForCompany(state, company, options),
    enqueuePersonCeoEnrichmentJobs: enqueueCeo,
    enqueueCompanyDirectoryClassificationRetry: (payload) => (
      companyDirectoryClassificationJobs.enqueueForEntry(payload)
    ),
    enqueueCompanyProfileRemediation: enqueueRemediation
  });
  return {
    ...hooks,
    ...createEntryPublicationEffectsService({
      readEntry,
      enqueueCeo,
      enqueueCeoRecovery: payload => ceoRecoveryJobs.enqueueForEntry(payload),
      enqueueRemediation,
      eventBus,
      audit: createAuditRecorder(appendAuditEvent)
    }),
    enqueueCompanyDirectoryClassificationRetry: (payload) => (
      companyDirectoryClassificationJobs.enqueueForEntry(payload)
    )
  };
}

module.exports = {
  createEntryWorkflowPostPublishHooks
};
