"use strict";

const {
  applyCompanyProfileProjection
} = require("../company/entry-integration-public.js");
const { attachEntryClaims } = require("./entry-claims-service.js");

function createEntryCompanyEvidenceSyncService({
  companyEvidenceService = null,
  citationEvidenceService = null,
  companyProfileV2Options = {}
} = {}) {
  function synchronizePublishedCompanyEvidence({
    entry = null,
    sources = []
  } = {}) {
    if (!entry || entry.type !== "公司") return entry;
    applyProjection(entry);
    rebuildEvidence(entry, sources);
    applyProjection(entry);
    rebuildEvidence(entry, sources);
    return entry;
  }

  function applyProjection(entry) {
    Object.assign(entry, applyCompanyProfileProjection(entry, {
      generatedAt: entry.updatedAt || "",
      ...companyProfileV2Options
    }));
  }

  function rebuildEvidence(entry, sources) {
    if (companyEvidenceService?.buildFieldEvidence) {
      entry.fieldEvidence = companyEvidenceService.buildFieldEvidence(entry, sources);
    }
    if (citationEvidenceService?.buildEntryCitations) {
      entry.citations = citationEvidenceService.buildEntryCitations(entry, sources);
    }
    attachEntryClaims(entry);
  }

  return { synchronizePublishedCompanyEvidence };
}

module.exports = {
  createEntryCompanyEvidenceSyncService
};
