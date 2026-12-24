"use strict";

const {
  applyCompanyProfileProjection
} = require("../company/entry-integration-public.js");
const {
  canonicalizeCompanyEntry,
  inspectCompanyQuality
} = require("../company/entry-integration-public.js");

function createEntryPublishedCompanyQualityService({
  canonicalizeEntry = canonicalizeCompanyEntry,
  inspectQuality = inspectCompanyQuality,
  applyProfileProjection = applyCompanyProfileProjection
} = {}) {
  function finalizeMergedCompanyPublication(entry = {}, {
    sources = [],
    qualityProfile = "",
    companyProfileV2Options = {}
  } = {}) {
    if (entry?.type !== "公司") {
      return {
        entry,
        changes: [],
        audit: { findings: [], suggestions: [] }
      };
    }
    const canonicalized = canonicalizeEntry(entry, {
      sources,
      profile: qualityProfile
    });
    const projected = applyProfileProjection(canonicalized.entry, {
      generatedAt: canonicalized.entry.updatedAt || "",
      ...companyProfileV2Options
    });
    return {
      entry: projected,
      changes: canonicalized.changes,
      audit: inspectQuality(projected, {
        sources,
        profile: qualityProfile
      })
    };
  }

  return { finalizeMergedCompanyPublication };
}

module.exports = {
  createEntryPublishedCompanyQualityService
};
