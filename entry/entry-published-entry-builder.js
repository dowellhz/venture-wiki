"use strict";

const { normalizeTimestamp } = require("../shared/date-utils.js");
const {
  applyCompanyProfileProjection
} = require("../company/entry-integration-public.js");
const { EntryBuilder } = require("./entry-builder.js");
const { ENTRY_STATES } = require("./entry-state-machine.js");

function createEntryPublishedEntryBuilder({
  id,
  now,
  citationEvidenceService = null,
  companyEvidenceService = null,
  companyProfileV2Options = {}
} = {}) {
  function buildPublishedEntryFromDraft({
    draft,
    normalizedDraft,
    draftSources,
    repo,
    reviewer,
    reason,
    title,
    type,
    summary,
    companyIntro,
    companyIntroData,
    sections,
    effectiveFormattedSections,
    renderMode,
    researchTemplate
  }) {
    const entryCreatedAt = normalizeTimestamp(draft.createdAt) ||
      normalizeTimestamp((draftSources || []).map((source) => source.createdAt).find(Boolean)) ||
      now();
    const entry = EntryBuilder.from({}, { now })
      .withId(id("entry"))
      .withTitle(title)
      .withType(type)
      .withStatus(ENTRY_STATES.PUBLISHED)
      .withOwner(reviewer)
      .withLifecycleTimestamps({ createdAt: entryCreatedAt, ingestedAt: entryCreatedAt, updatedAt: now() })
      .assign({ watch: type === "公司" || type === "行业" })
      .withSummary(summary)
      .withCompanyIntro(companyIntro)
      .withCompanyIntroData(companyIntroData)
      .withTags(normalizedDraft.tags || [], { exclude: ["AI 草稿"] })
      .withResearchMetadata({ renderMode, researchTemplate, researchPlan: normalizedDraft.researchPlan || null })
      .assign(preservedDraftMetadata(normalizedDraft, draft))
      .withSections(sections)
      .withFormattedSections(effectiveFormattedSections, { companyIntroData, title })
      .withCitations(citationEvidenceService, draftSources)
      .withFieldEvidence(companyEvidenceService, draftSources, { type, fallback: normalizedDraft.fieldEvidence || [] })
      .withTimeline([{ date: new Date().getFullYear().toString(), text: "由上传资料自动生成初版并发布更新" }])
      .withSources(normalizedDraft.sourceIds, { repo, mode: "set" })
      .withVersion({ at: now(), by: reviewer, reason: `${reason}并发布初版` })
      .withClaims()
      .withCompanyAliases()
      .build();
    return type === "公司"
      ? applyCompanyProfileProjection(entry, {
        generatedAt: entry.updatedAt || "",
        ...companyProfileV2Options
      })
      : entry;
  }

  return { buildPublishedEntryFromDraft };
}

function preservedDraftMetadata(normalizedDraft = {}, draft = {}) {
  const source = { ...draft, ...normalizedDraft };
  const preserved = {};
  for (const key of ["sourceType", "channel", "path", "originalPath", "industryReportId", "translationProvenance"]) {
    if (source[key]) preserved[key] = source[key];
  }
  for (const key of [
    "fundingEvents",
    "fundingClaims",
    "canonicalFundingEvents",
    "fundingProjection",
    "fundingFactsVersion",
    "fundingMigrationStatus",
    "fundingParticipantReview"
  ]) {
    if (source[key] !== undefined && source[key] !== null) preserved[key] = source[key];
  }
  if (Array.isArray(source.publicPages) && source.publicPages.length) {
    preserved.publicPages = source.publicPages;
  }
  if (source.data && typeof source.data === "object" && Object.keys(source.data).length) {
    preserved.data = source.data;
  }
  return preserved;
}

module.exports = {
  createEntryPublishedEntryBuilder,
  preservedDraftMetadata
};
