"use strict";

const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  buildCompanyIdentityProfile
} = require("../shared-company/company-identity-profile.js");
const {
  evaluateCompanySourceIdentity,
  toRejectedSourceAttempt,
  toWithheldSourceAttempt
} = require("../shared-company/company-source-identity-service.js");

function createEntryRegenerationSourceRelevanceService({
  modelAnalysisService = null,
  appendAuditEvent = async () => {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function filterRegenerationSourcePages({ entry = {}, sources = [], context = {} } = {}) {
    if (entry.type !== "公司" || !modelAnalysisService?.classifyCompanySourcePages) return sources;
    const pageRefs = collectPublicPageRefs(sources);
    if (!pageRefs.length) return sources;
    const reviews = await modelAnalysisService.classifyCompanySourcePages(
      entry,
      pageRefs.map((item) => item.page),
      { ...context, actor: context.actor || "条目重生成来源审校" }
    );
    if (!reviews.length) return sources;
    const identity = buildCompanyIdentityProfile(entry);
    const rejected = [];
    const withheld = [];
    for (const review of reviews) {
      const ref = pageRefs[review.index];
      if (!ref) continue;
      const decision = evaluateCompanySourceIdentity({
        identity,
        source: ref.page,
        assessment: review,
        requireReadableBody: true,
        requireBodyEvidenceQuote: true
      });
      ref.page.entityRelevance = decision;
      ref.page.entityRelevant = decision.decision === "accepted"
        ? true
        : (decision.decision === "rejected" ? false : null);
      if (decision.decision === "rejected") {
        const attempt = toRejectedSourceAttempt(decision);
        rejected.push({ sourceId: ref.source.id, ...attempt });
        ref.source.rejectedSourceAttempts = mergeSourceAttempts(
          ref.source.rejectedSourceAttempts,
          [attempt]
        );
      } else if (decision.decision === "unknown") {
        const attempt = toWithheldSourceAttempt(decision);
        withheld.push({ sourceId: ref.source.id, ...attempt });
        ref.source.withheldSourceAttempts = mergeSourceAttempts(
          ref.source.withheldSourceAttempts,
          [attempt]
        );
      }
    }
    for (const source of sources) {
      const beforeCount = (source.publicPages || []).length;
      source.publicPages = (source.publicPages || []).filter((page) => page?.entityRelevance?.decision === "accepted");
      if (source.publicPages.length < beforeCount && (!source.uploadedFile || source.uploadedText)) {
        const retainedText = [
          source.uploadedText || "",
          ...source.publicPages
            .map((page) => page.rawText || page.rawMarkdown || page.text || page.markdown || "")
        ]
          .filter(Boolean)
          .join("\n\n")
          .trim();
        source.parsedText = retainedText;
      }
    }
    if (!rejected.length && !withheld.length) return sources;
    await audit.record("entry.regenerate.source_entity_filter", {
      actor: context.actor || "条目重生成来源审校",
      entryId: entry.id || "",
      title: entry.title || "",
      rejected,
      withheld
    });
    return sources;
  }

  return { filterRegenerationSourcePages };
}

function mergeSourceAttempts(previous = [], next = []) {
  const byKey = new Map();
  for (const item of [
    ...(Array.isArray(previous) ? previous : []),
    ...(Array.isArray(next) ? next : [])
  ]) {
    const key = `${item?.sourceUrl || ""}|${item?.reasonCode || ""}`.toLowerCase();
    if (!key.replace("|", "")) continue;
    byKey.set(key, item);
  }
  return Array.from(byKey.values()).slice(0, 30);
}

function collectPublicPageRefs(sources = []) {
  const refs = [];
  for (const source of Array.isArray(sources) ? sources : []) {
    for (const page of Array.isArray(source?.publicPages) ? source.publicPages : []) {
      const text = String(page?.rawText || page?.rawMarkdown || page?.searchSummary || page?.searchSnippet || "").trim();
      if (!text && !page?.title) continue;
      refs.push({ source, page });
    }
  }
  return refs.slice(0, 20);
}

module.exports = {
  collectPublicPageRefs,
  createEntryRegenerationSourceRelevanceService,
  mergeRejectedSourceAttempts: mergeSourceAttempts,
  mergeSourceAttempts
};
