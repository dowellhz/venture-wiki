"use strict";

const { buildCanonicalCompanyIntro } = require("../company/entry-integration-public.js");
const {
  applyCompanyProfileProjection
} = require("../company/entry-integration-public.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { traceApprovalSectionState } = require("./entry-approval-section-trace-service.js");
const {
  reviewCompanyFundingBeforePublication
} = require("../company/entry-integration-public.js");
const { prepareCompanyApprovalContent } = require("./entry-approval-company-content-service.js");

function createEntryApprovalContentPreparationService({
  draftNormalizer,
  entryContentNormalizer,
  normalizeSections,
  normalizeCompanyIntroText,
  normalizeWikiText,
  sanitizePublishedCompanySummary,
  looksLikeCompanyIntroTemplateDump,
  firstUsefulSentence,
  appendAuditEvent,
  reviewCompanyFunding,
  prepareProspectusApprovalContent = async ({ companyIntro }) => companyIntro,
  companyProfileV2Options = {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function prepareApprovalContent({
    draft,
    payload = {},
    repo,
    reviewer,
    options = {}
  }) {
    const normalizedDraft = buildNormalizedApprovalDraft({
      draft,
      payload,
      draftNormalizer
    });
    const prepared = await normalizeApprovalDraftContent({
      draft,
      payload,
      normalizedDraft,
      reviewer,
      entryContentNormalizer,
      normalizeSections,
      appendAuditEvent
    });
    prepared.companyIntro = await prepareProspectusApprovalContent({
      researchTemplate: prepared.researchTemplate,
      companyIntro: prepared.companyIntro,
      options,
      audit,
      reviewer,
      draft,
      title: prepared.title
    });
    const draftSources = repo.findSourcesByIds(normalizedDraft.sourceIds || []);
    const fundingReviewed = await prepareFundingSemanticReview({
      ...prepared,
      draft,
      payload,
      draftSources,
      reviewer,
      options,
      reviewCompanyFunding,
      audit
    });
    const companyContent = await prepareCompanyApprovalContent({
      ...fundingReviewed,
      draft,
      payload,
      draftSources,
      reviewer,
      options,
      sanitizePublishedCompanySummary,
      looksLikeCompanyIntroTemplateDump,
      firstUsefulSentence,
      normalizeCompanyIntroText,
      normalizeWikiText,
      audit
    });
    return applyApprovalCompanyProfile({
      ...companyContent,
      draftSources,
      companyProfileV2Options
    });
  }

  return { prepareApprovalContent };
}

async function prepareFundingSemanticReview(context) {
  const review = await reviewCompanyFundingBeforePublication({
    entry: {
      ...context.normalizedDraft,
      title: context.title,
      type: context.type,
      summary: context.summary,
      companyIntro: context.companyIntro,
      companyIntroData: context.companyIntroData,
      sections: context.sections,
      formattedSections: context.effectiveFormattedSections
    },
    sources: context.draftSources,
    qualityProfile: context.payload.qualityProfile || "",
    reviewCompanyFunding: context.reviewCompanyFunding,
    context: { ...context.options.executionContext, actor: context.reviewer }
  });
  if (!review.changed) return context;
  const entry = review.entry;
  if (context.options.audit !== false) {
    await context.audit.record("company.funding_prepublication_review", {
      actor: context.reviewer,
      draftId: context.draft.id,
      title: context.title,
      status: review.status,
      checkpointReused: Boolean(review.checkpointReused),
      totalEvents: review.events.length,
      decisions: review.reviews.map((item) => item?.decision || "unresolved")
    });
  }
  const rebuiltIntro = buildCanonicalCompanyIntro({
    title: context.title,
    summary: context.summary,
    companyIntro: context.companyIntro,
    companyIntroData: entry.companyIntroData,
    sections: entry.sections,
    formattedSections: entry.formattedSections,
    normalizeCompanyIntroText: context.normalizeCompanyIntroText,
    normalizeWikiText: context.normalizeWikiText,
    preferSections: true
  });
  return {
    ...context,
    normalizedDraft: {
      ...context.normalizedDraft,
      fundingEvents: entry.fundingEvents,
      fundingClaims: entry.fundingClaims,
      canonicalFundingEvents: entry.canonicalFundingEvents,
      fundingProjection: entry.fundingProjection,
      fundingFactsVersion: entry.fundingFactsVersion,
      fundingMigrationStatus: entry.fundingMigrationStatus,
      fundingParticipantReview: entry.fundingParticipantReview,
      formattedSections: entry.formattedSections
    },
    companyIntro: rebuiltIntro.companyIntro || context.companyIntro,
    companyIntroData: rebuiltIntro.companyIntroData || entry.companyIntroData,
    sections: entry.sections,
    effectiveFormattedSections: entry.formattedSections || context.effectiveFormattedSections,
    fundingParticipantReview: entry.fundingParticipantReview
  };
}

function buildNormalizedApprovalDraft({ draft, payload, draftNormalizer }) {
  return draftNormalizer.normalizeDraft({
    ...draft,
    title: payload.title || draft.title,
    type: payload.type || draft.type,
    summary: payload.summary || draft.summary,
    companyIntro: payload.companyIntro || draft.companyIntro || draft.summary,
    companyIntroData: payload.companyIntroData || draft.companyIntroData,
    sections: hasSections(payload.sections) ? payload.sections : draft.sections
  });
}

async function normalizeApprovalDraftContent({
  draft,
  payload,
  normalizedDraft,
  reviewer,
  entryContentNormalizer,
  normalizeSections,
  appendAuditEvent
}) {
  await traceApprovalSectionState("normalized-draft", {
    draft: normalizedDraft,
    actor: reviewer,
    appendAuditEvent
  });
  const renderMode = normalizedDraft.renderMode || draft.renderMode || "";
  const researchTemplate = normalizedDraft.researchTemplate
    || normalizedDraft.researchPlan?.template
    || "";
  const normalizedContent = renderMode === "markdown"
    ? buildMarkdownApprovalContent({
        draft,
        payload,
        normalizedDraft,
        normalizeSections
      })
    : entryContentNormalizer.normalizeCompanyDraftContent(normalizedDraft);
  await traceApprovalSectionState("normalized-content", {
    draft: normalizedDraft,
    content: normalizedContent,
    actor: reviewer,
    appendAuditEvent
  });
  return {
    normalizedDraft,
    renderMode,
    researchTemplate,
    title: normalizedDraft.title,
    type: normalizedDraft.type,
    summary: normalizedContent.summary,
    companyIntro: normalizedContent.companyIntro,
    companyIntroData: normalizedContent.companyIntroData,
    sections: normalizedContent.sections,
    effectiveFormattedSections: normalizedDraft.formattedSections || {}
  };
}

function buildMarkdownApprovalContent({
  draft,
  payload,
  normalizedDraft,
  normalizeSections
}) {
  return {
    summary: normalizedDraft.summary,
    companyIntro: payload.companyIntro
      || draft.companyIntro
      || normalizedDraft.companyIntro
      || draft.summary
      || "",
    companyIntroData: draft.companyIntroData || {},
    sections: normalizeSections(
      normalizedDraft.type,
      hasSections(payload.sections) ? payload.sections : (draft.sections || {})
    )
  };
}

function applyApprovalCompanyProfile(context) {
  let companyProfile = context.normalizedDraft.companyProfile || null;
  let companyProfileQuality = context.normalizedDraft.companyProfileQuality || null;
  let companyIntro = context.companyIntro;
  let companyIntroData = context.companyIntroData;
  let sections = context.sections;
  if (context.type === "公司") {
    const profiled = applyCompanyProfileProjection({
      ...context.normalizedDraft,
      title: context.title,
      type: context.type,
      summary: context.summary,
      companyIntro: context.companyIntro,
      companyIntroData: context.companyIntroData,
      sections,
      formattedSections: context.effectiveFormattedSections,
      fieldEvidence: context.normalizedDraft.fieldEvidence || []
    }, {
      generatedAt: context.normalizedDraft.updatedAt
        || context.normalizedDraft.createdAt
        || "",
      ...context.companyProfileV2Options
    });
    sections = profiled.sections;
    companyProfile = profiled.companyProfile;
    companyProfileQuality = profiled.companyProfileQuality;
    const rebuiltIntro = buildCanonicalCompanyIntro({
      title: context.title,
      summary: context.summary,
      companyIntro,
      companyIntroData: profiled.companyIntroData || companyIntroData,
      sections,
      normalizeCompanyIntroText: context.normalizeCompanyIntroText,
      normalizeWikiText: context.normalizeWikiText,
      preferSections: true
    });
    companyIntro = rebuiltIntro.companyIntro || companyIntro;
    companyIntroData = rebuiltIntro.companyIntroData || profiled.companyIntroData || companyIntroData;
  }
  return {
    normalizedDraft: context.normalizedDraft,
    renderMode: context.renderMode,
    researchTemplate: context.researchTemplate,
    title: context.title,
    type: context.type,
    summary: context.summary,
    companyIntro,
    companyIntroData,
    companyProfile,
    companyProfileQuality,
    sections,
    effectiveFormattedSections: context.effectiveFormattedSections,
    fundingParticipantReview: context.fundingParticipantReview,
    draftSources: context.draftSources
  };
}

function hasSections(sections) {
  return Boolean(sections && Object.keys(sections).length);
}

module.exports = {
  createEntryApprovalContentPreparationService
};
