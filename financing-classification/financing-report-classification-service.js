"use strict";

const {
  createFinancingTopicAssessmentService
} = require("./financing-topic-assessment-service.js");
const {
  createFinancingReportManifestService
} = require("./financing-report-manifest-service.js");

function createFinancingReportClassificationService({
  postgresWikiStore = null,
  structuredJsonModelService = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const assessmentRepository = postgresWikiStore?.readCurrentFinancingTopicAssessments
    && postgresWikiStore?.upsertFinancingTopicAssessments
    ? {
        readCurrentAssessments: (options) => postgresWikiStore.readCurrentFinancingTopicAssessments(options),
        upsertAssessments: (items) => postgresWikiStore.upsertFinancingTopicAssessments(items)
      }
    : null;
  const manifestRepository = postgresWikiStore?.upsertFinancingReportManifest
    ? { upsertReportManifest: (manifest) => postgresWikiStore.upsertFinancingReportManifest(manifest) }
    : null;
  const assessmentService = createFinancingTopicAssessmentService({
    assessmentRepository,
    structuredJsonModelService,
    appendAuditEvent,
    now
  });
  return createFinancingReportManifestService({
    assessmentService,
    manifestRepository,
    now
  });
}

module.exports = { createFinancingReportClassificationService };
