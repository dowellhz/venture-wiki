"use strict";

const { Result } = require("../shared/result.js");
const { createEntryDraftStorePort } = require("../entry/entry-draft-store-port.js");
const { inspectPaperAnalysisQuality } = require("./paper-quality-gate-service.js");

function createPaperDraftStorePort(store = null, {
  inspectQuality = inspectPaperAnalysisQuality
} = {}) {
  const basePort = createEntryDraftStorePort(store);

  async function writePaperAnalysisDraft({ source, draft, pipelineItem } = {}) {
    if (!draft?.id || !store?.readDraftById || !store?.commitIngestResultState) {
      return basePort.writePaperAnalysisDraft({ source, draft, pipelineItem });
    }
    const existing = await store.readDraftById(draft.id);
    if (!existing || !belongsToSamePaper(existing, draft)) {
      return basePort.writePaperAnalysisDraft({ source, draft, pipelineItem });
    }
    const retainedQuality = inspectQuality(existing.companyIntro || "");
    const incomingQuality = inspectQuality(draft.companyIntro || "");
    if (!shouldPreserveExistingPaperDraft(retainedQuality, incomingQuality)) {
      return basePort.writePaperAnalysisDraft({ source, draft, pipelineItem });
    }
    const retainedDraft = attachSource(existing, source?.id);
    const result = await store.commitIngestResultState({ source, draft: retainedDraft, pipelineItem });
    if (result?.ok === false) return result;
    return Result.ok({
      draftId: retainedDraft.id,
      sourceId: retainedDraft.sourceIds?.[0] || source?.id || "",
      draft: retainedDraft,
      preservedBestDraft: true,
      regressedSourceId: source?.id || "",
      retainedQuality,
      incomingQuality
    });
  }

  return { ...basePort, writePaperAnalysisDraft };
}

function shouldPreserveExistingPaperDraft(existing = {}, incoming = {}) {
  if (!existing.ok) return false;
  if (!incoming.ok) return true;
  const existingSections = existing.presentSections?.length || 0;
  const incomingSections = incoming.presentSections?.length || 0;
  if (existingSections > incomingSections) return true;
  return existingSections === incomingSections
    && Number(existing.claimCount || 0) > 0
    && Number(incoming.claimCount || 0) === 0;
}

function belongsToSamePaper(existing = {}, incoming = {}) {
  const existingPaperId = existing.researchPlan?.paperId || existing.data?.paperId || "";
  const incomingPaperId = incoming.researchPlan?.paperId || incoming.data?.paperId || "";
  return !existingPaperId || !incomingPaperId || existingPaperId === incomingPaperId;
}

function attachSource(draft = {}, sourceId = "") {
  const sourceIds = [...new Set([...(draft.sourceIds || []), sourceId].filter(Boolean))];
  return { ...draft, sourceIds };
}

module.exports = {
  createPaperDraftStorePort,
  shouldPreserveExistingPaperDraft
};
