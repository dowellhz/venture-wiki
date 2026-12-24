"use strict";

const { buildCanonicalCompanyIntro, canonicalizeCompanyEntry } = require("../company/entry-integration-public.js");

async function prepareCompanyApprovalContent(context) {
  if (context.type !== "公司") return context;
  return canonicalizeApprovalCompanyContent(sanitizeCompanyApprovalContent(context));
}

function sanitizeCompanyApprovalContent(context) {
  let { summary, companyIntro, sections } = context;
  summary = context.sanitizePublishedCompanySummary({
    title: context.title, summary, companyIntro,
    companyIntroData: context.companyIntroData, sections
  });
  const isRegenerationDraft = [
    ...(context.normalizedDraft.tags || []),
    ...(context.draft.tags || [])
  ].includes("重新生成");
  if (isRegenerationDraft && context.looksLikeCompanyIntroTemplateDump(companyIntro)) {
    const compactIntro = context.firstUsefulSentence(sections?.公司简介)
      || context.firstUsefulSentence(companyIntro)
      || summary;
    if (compactIntro) {
      companyIntro = compactIntro;
      sections = { ...(sections || {}), 公司简介: compactIntro };
    }
  }
  return { ...context, summary, companyIntro, sections };
}

async function canonicalizeApprovalCompanyContent(context) {
  const canonicalized = canonicalizeCompanyEntry({
    ...context.draft,
    title: context.title,
    type: context.type,
    summary: context.summary,
    companyIntro: context.companyIntro,
    companyIntroData: context.companyIntroData,
    sections: context.sections,
    fundingParticipantReview: context.fundingParticipantReview
  }, {
    sources: context.draftSources,
    profile: context.payload.qualityProfile || ""
  });
  if (!canonicalized.changes.length) return context;
  const normalized = rebuildCanonicalizedApprovalContent(context, canonicalized);
  if (context.options.audit !== false) {
    await context.audit.record("company.canonicalize", {
      actor: context.reviewer,
      draftId: context.draft.id,
      title: context.title,
      changes: canonicalized.changes
    });
  }
  return normalized;
}

function rebuildCanonicalizedApprovalContent(context, canonicalized) {
  const effectiveFormattedSections = { ...(context.effectiveFormattedSections || {}) };
  const invalidatedFinancingSections = new Set(canonicalized.changes
    .map((change) => String(change.field || "").replace(/^sections\./, ""))
    .filter((field) => ["本轮融资", "融资历史"].includes(field)));
  if (canonicalized.changes.some((change) => change.field === "funding.date")) {
    for (const section of ["本轮融资", "融资历史"]) {
      if (invalidatedFinancingSections.has(section)) continue;
      if (canonicalized.entry.formattedSections?.[section]) {
        effectiveFormattedSections[section] = canonicalized.entry.formattedSections[section];
      } else {
        delete effectiveFormattedSections[section];
      }
    }
  }
  for (const section of invalidatedFinancingSections) delete effectiveFormattedSections[section];
  const summary = canonicalized.entry.summary;
  let companyIntroData = canonicalized.entry.companyIntroData || context.companyIntroData || {};
  let sections = canonicalized.entry.sections || context.sections || {};
  const rebuilt = buildCanonicalCompanyIntro({
    title: context.title,
    summary,
    companyIntro: context.companyIntro,
    companyIntroData,
    sections,
    formattedSections: effectiveFormattedSections,
    normalizeCompanyIntroText: context.normalizeCompanyIntroText,
    normalizeWikiText: context.normalizeWikiText,
    preferSections: true
  });
  const companyIntro = rebuilt.companyIntro || context.companyIntro;
  companyIntroData = rebuilt.companyIntroData || companyIntroData;
  if (summary && sections?.公司简介 !== summary) sections = { ...(sections || {}), 公司简介: summary };
  return {
    ...context, summary, companyIntro, companyIntroData, sections, effectiveFormattedSections
  };
}

module.exports = { prepareCompanyApprovalContent };
