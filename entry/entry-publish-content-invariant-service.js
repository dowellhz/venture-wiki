"use strict";

function createEntryPublishContentInvariantService({
  sanitizePublishedCompanySummary
} = {}) {
  return {
    enforceApprovedIngestEntries: (state, ingestResults) => enforceApprovedIngestEntries({
      state,
      ingestResults,
      sanitizePublishedCompanySummary
    })
  };
}

function enforceApprovedIngestEntries({
  state = {},
  ingestResults = [],
  sanitizePublishedCompanySummary
} = {}) {
  if (typeof sanitizePublishedCompanySummary !== "function") return [];
  const entries = Array.isArray(state.entries) ? state.entries : [];
  const approvedEntryIds = new Set((Array.isArray(ingestResults) ? ingestResults : [])
    .filter((result) => result?.autoApproval?.ok)
    .map((result) => result?.autoApproval?.entryId)
    .filter(Boolean));
  const changes = [];
  for (const entry of entries) {
    if (!approvedEntryIds.has(entry?.id) || entry?.type !== "公司") continue;
    const previousSummary = String(entry.summary || "").trim();
    const summary = sanitizePublishedCompanySummary({
      title: entry.title,
      summary: previousSummary,
      companyIntro: entry.companyIntro,
      companyIntroData: entry.companyIntroData,
      sections: entry.sections
    });
    if (!summary || summary === previousSummary) continue;
    entry.summary = summary;
    changes.push({
      entryId: entry.id,
      title: entry.title || "",
      field: "summary",
      reason: "发布持久化前重建公司定义式摘要"
    });
  }
  return changes;
}

module.exports = { createEntryPublishContentInvariantService, enforceApprovedIngestEntries };
