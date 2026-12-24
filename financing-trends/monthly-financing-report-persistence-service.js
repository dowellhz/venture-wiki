"use strict";

const path = require("node:path");

function createMonthlyFinancingReportPersistenceService({
  store,
  linkReportCompanies,
  buildSummary,
  buildEntry,
  buildDraft,
  repoRoot,
  now = () => new Date().toISOString()
} = {}) {
  async function publish(input) {
    const shared = await buildSharedRecordInput(input);
    const entry = buildEntry(shared);
    const result = await store.commitApprovedDraftState({
      draftId: `draft_${input.id}`,
      entry,
      publicationEvent: {
        actor: "融资月报自动发布",
        autoApproved: true,
        occurredAt: now()
      }
    });
    if (!result?.ok) throw new Error(result?.error || "Failed to publish financing trend report");
    return entry;
  }

  async function preserveDraft(input) {
    const shared = await buildSharedRecordInput(input);
    const draft = buildDraft(shared);
    const result = await store.writeDraftRecord(draft);
    if (!result?.ok) throw new Error(result?.error || "Failed to preserve financing trend draft");
    return draft;
  }

  async function buildSharedRecordInput(input) {
    const linkedReport = await linkReportCompanies(input.report.trim(), input.digest, store);
    return {
      id: input.id,
      title: input.title,
      linkedReport,
      summary: buildSummary(linkedReport, input.digest),
      digest: input.digest,
      research: input.researchResult,
      evidenceBundle: input.evidenceBundle,
      evidenceArtifactRef: input.evidenceArtifactRef,
      variant: input.variant,
      variantConfig: input.variantConfig,
      outputPath: path.relative(repoRoot, input.outputDir).split(path.sep).join("/"),
      now: now()
    };
  }

  return { preserveDraft, publish };
}

module.exports = { createMonthlyFinancingReportPersistenceService };
