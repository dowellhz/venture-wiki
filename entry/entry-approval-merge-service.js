const { buildCanonicalCompanyIntro } = require("../company/entry-integration-public.js");
const {
  applyCompanyProfileProjection
} = require("../company/entry-integration-public.js");
const {
  resetCompanyFundingProjectionState
} = require("../company/entry-integration-public.js");
const { mergeCompanyIntroData } = require("../company/entry-integration-public.js");
const {
  INVALID_EXISTING_FINANCIAL_CLEAR_REASON,
  decideTextUpdate,
  mergeProtectedSections,
  summarizeRejectedDecisions
} = require("../quality/public.js");
const { buildFormattedSections } = require("../company/entry-integration-public.js");
const { FINANCIAL_SECTION, hasValidFinancialData } = require("../company/entry-integration-public.js");
const { FINANCING_SECTIONS, hasValidFinancingData } = require("../company/entry-integration-public.js");
const { normalizeTimestamp, resolveEntryIngestedAt } = require("../shared/date-utils.js");
const { EntryBuilder } = require("./entry-builder.js");
const { attachEntryClaims } = require("./entry-claims-service.js");
const { createEntryCompanySummaryGuard } = require("./entry-company-summary-guard.js");
const { ENTRY_STATES } = require("./entry-state-machine.js");

function mergeDraftIntoExistingEntry({
  existing,
  normalizedDraft,
  content,
  repo,
  draft,
  reviewer,
  reason,
  now,
  normalizeSections,
  normalizeCompanyIntroText,
  normalizeWikiText,
  citationEvidenceService = null,
  companyEvidenceService = null,
  mergePublishedCompanyAliases,
  companyProfileV2Options = {}
}) {
  const { summary, companyIntro, companyIntroData, sections } = content;
  if (normalizedDraft.renderMode === "markdown") {
    const createdAt = normalizeTimestamp(existing.createdAt)
      || normalizeTimestamp(resolveEntryIngestedAt(existing, repo.getEntrySources(existing)))
      || normalizeTimestamp(draft.createdAt)
      || now();
    EntryBuilder.mutate(existing, { now })
      .withStatus(ENTRY_STATES.PUBLISHED)
      .withLifecycleTimestamps({ createdAt, ingestedAt: normalizeTimestamp(existing.ingestedAt) || createdAt })
      .withSummary(summary)
      .withCompanyIntro(companyIntro)
      .withCompanyIntroData(companyIntroData || {})
      .withSections(sections || {}, { normalizeSections, type: existing.type })
      .withFormattedSections(normalizedDraft.formattedSections, { companyIntroData: existing.companyIntroData, title: existing.title })
      .withResearchMetadata({
        renderMode: "markdown",
        researchTemplate: normalizedDraft.researchTemplate || normalizedDraft.researchPlan?.template || existing.researchTemplate || "",
        researchPlan: normalizedDraft.researchPlan || existing.researchPlan || null
      })
      .withCompanyAliases(mergePublishedCompanyAliases)
      .withSources(normalizedDraft.sourceIds, { repo, mode: "add" })
      .withCitations(citationEvidenceService, repo.getEntrySources(existing), { fallback: existing.citations || {} })
      .withFieldEvidence(companyEvidenceService, repo.getEntrySources(existing), { type: existing.type, fallback: existing.fieldEvidence || normalizedDraft.fieldEvidence || [] })
      .withClaims()
      .withTags(normalizedDraft.tags || [], { merge: true })
      .withUpdatedAt()
      .withVersion({ at: now(), by: reviewer, reason: `${reason}并更新 Markdown 研究报告` }, { prepend: true })
      .build();
    refreshExistingCompanyProfile(existing, {
      companyEvidenceService,
      sources: repo.getEntrySources(existing),
      companyProfileV2Options
    });
    return { existing, decisions: [] };
  }
  const createdAt = normalizeTimestamp(existing.createdAt)
    || normalizeTimestamp(resolveEntryIngestedAt(existing, repo.getEntrySources(existing)))
    || normalizeTimestamp(draft.createdAt)
    || now();
  const summaryUpdate = decideCompanySummaryUpdate({
    title: existing.title,
    current: existing.summary,
    incoming: summary,
    normalizeWikiText
  });
  const introUpdate = decideTextUpdate("公司介绍", existing.companyIntro, companyIntro, { minCurrentLength: 120, minLengthRatio: 0.5 });
  const sectionUpdate = mergeExistingSections(existing, sections, normalizedDraft.formattedSections, {
    clearSections: normalizedDraft.clearedSections
  });
  const nextCompanyIntroData = mergeCompanyIntroData(existing.companyIntroData || {}, companyIntroData || {});
  const nextSections = normalizeSections(existing.type, sectionUpdate.sections);
  const canonicalExistingIntro = buildCanonicalCompanyIntro({
    title: existing.title,
    summary: summaryUpdate.value,
    companyIntro: introUpdate.value,
    companyIntroData: nextCompanyIntroData,
    sections: nextSections,
    normalizeCompanyIntroText,
    normalizeWikiText,
    preferSections: true
  });
  const rejected = summarizeRejectedDecisions([summaryUpdate.decision, introUpdate.decision, ...sectionUpdate.decisions]);
  EntryBuilder.mutate(existing, { now })
    .withStatus(ENTRY_STATES.PUBLISHED)
    .withLifecycleTimestamps({ createdAt, ingestedAt: normalizeTimestamp(existing.ingestedAt) || createdAt })
    .withSummary(summaryUpdate.value)
    .withCompanyIntro(canonicalExistingIntro.companyIntro || introUpdate.value)
    .withCompanyIntroData(canonicalExistingIntro.companyIntroData || nextCompanyIntroData)
    .withSections(nextSections)
    .withFormattedSectionsValue(buildAcceptedFormattedSections(
      { ...existing, summary: summaryUpdate.value, companyIntro: canonicalExistingIntro.companyIntro || introUpdate.value, companyIntroData: canonicalExistingIntro.companyIntroData || nextCompanyIntroData },
      normalizedDraft.formattedSections,
      nextSections,
      sectionUpdate.decisions,
      companyIntroData
    ))
    .withCompanyAliases(mergePublishedCompanyAliases)
    .withSources(normalizedDraft.sourceIds, { repo, mode: "add" })
    .withCitations(citationEvidenceService, repo.getEntrySources(existing), { fallback: existing.citations || {} })
    .withFieldEvidence(companyEvidenceService, repo.getEntrySources(existing), { type: existing.type, fallback: existing.fieldEvidence || normalizedDraft.fieldEvidence || [] })
    .withClaims()
    .withTags(normalizedDraft.tags || [], { merge: true })
    .withUpdatedAt()
    .withVersion({
      at: now(),
      by: reviewer,
      reason: rejected.length ? `${reason}并更新条目；保留旧值 ${rejected.join("，")}` : `${reason}并更新条目`
    }, { prepend: true })
    .build();
  if (hasAcceptedFinancingUpdate(sectionUpdate.decisions)) {
    Object.assign(existing, resetCompanyFundingProjectionState(existing));
  }
  refreshExistingCompanyProfile(existing, {
    companyEvidenceService,
    sources: repo.getEntrySources(existing),
    companyProfileV2Options
  });
  return { existing, decisions: [summaryUpdate.decision, introUpdate.decision, ...sectionUpdate.decisions] };
}

function decideCompanySummaryUpdate({
  title = "",
  current = "",
  incoming = "",
  normalizeWikiText
} = {}) {
  const guarded = decideTextUpdate("摘要", current, incoming, {
    minCurrentLength: 60,
    minLengthRatio: 0.45
  });
  if (guarded.decision.reason !== "content_shrink" || typeof normalizeWikiText !== "function") {
    return guarded;
  }
  const summaryGuard = createEntryCompanySummaryGuard({ normalizeWikiText });
  const conciseDefinition = summaryGuard.firstUsefulCompanyEncyclopedicSummary(incoming, { title });
  if (!conciseDefinition) return guarded;
  return {
    value: String(incoming || "").trim(),
    decision: {
      ...guarded.decision,
      action: "accept",
      reason: "concise_company_summary_upgrade"
    }
  };
}

function hasAcceptedFinancingUpdate(decisions = []) {
  return decisions.some((decision) => (
    FINANCING_SECTIONS.has(decision.field) && decision.action === "accept"
  ));
}

function refreshExistingCompanyProfile(entry, {
  companyEvidenceService = null,
  sources = [],
  companyProfileV2Options = {}
} = {}) {
  Object.assign(entry, applyCompanyProfileProjection(entry, {
    generatedAt: entry.updatedAt || "",
    ...companyProfileV2Options
  }));
  if (companyEvidenceService?.buildFieldEvidence) {
    entry.fieldEvidence = companyEvidenceService.buildFieldEvidence(entry, sources);
    attachEntryClaims(entry);
    Object.assign(entry, applyCompanyProfileProjection(entry, {
      generatedAt: entry.updatedAt || "",
      ...companyProfileV2Options
    }));
  }
  return entry;
}

function mergeExistingSections(existingEntryOrSections = {}, incomingSections = {}, incomingFormattedSections = {}, options = {}) {
  const existingSections = existingEntryOrSections.sections || existingEntryOrSections || {};
  const existingFormattedSections = existingEntryOrSections.formattedSections || {};
  return mergeProtectedSections(existingSections, incomingSections, {
    currentFormatted: existingFormattedSections,
    incomingFormatted: incomingFormattedSections,
    clearSections: options.clearSections
  });
}

function buildAcceptedFormattedSections(existingEntry = {}, incomingFormattedSections = {}, mergedSections = {}, decisions = [], incomingCompanyIntroData = null) {
  const preferredFormatted = { ...(existingEntry.formattedSections || {}) };
  const financialDecision = decisions.find((item) => item.field === FINANCIAL_SECTION);
  if (
    financialDecision?.reason === "validated_clear"
    || financialDecision?.reason === INVALID_EXISTING_FINANCIAL_CLEAR_REASON
  ) {
    delete preferredFormatted[FINANCIAL_SECTION];
  } else if (financialDecision?.action === "accept" && hasValidFinancialData(incomingFormattedSections?.[FINANCIAL_SECTION])) {
    preferredFormatted[FINANCIAL_SECTION] = incomingFormattedSections[FINANCIAL_SECTION];
  }
  for (const field of FINANCING_SECTIONS) {
    const financingDecision = decisions.find((item) => item.field === field);
    if (financingDecision?.action === "accept" && hasValidFinancingData(incomingFormattedSections?.[field], { section: field })) {
      preferredFormatted[field] = incomingFormattedSections[field];
    }
  }
  return buildFormattedSections(mergedSections, preferredFormatted, {
    companyIntroData: mergeCompanyIntroData(existingEntry.companyIntroData || {}, incomingCompanyIntroData || {}),
    title: existingEntry.title
  });
}

module.exports = {
  mergeDraftIntoExistingEntry,
  mergeExistingSections,
  buildAcceptedFormattedSections,
  decideCompanySummaryUpdate,
  hasAcceptedFinancingUpdate,
  refreshExistingCompanyProfile
};
