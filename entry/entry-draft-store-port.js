"use strict";

const { Result } = require("../shared/result.js");

function createEntryDraftStorePort(store = null) {
  async function writeIndustryAnalysisDraft({ source, draft, pipelineItem } = {}) {
    if (store?.commitIngestResultState) {
      const result = await store.commitIngestResultState({ source, draft, pipelineItem });
      return result?.ok === false ? result : Result.ok({ draftId: draft.id, sourceId: source.id });
    }
    if (store?.writeSourceRecord) {
      const sourceResult = await store.writeSourceRecord(source);
      if (sourceResult?.ok === false) return sourceResult;
    }
    if (store?.writeDraftRecord) {
      const draftResult = await store.writeDraftRecord(draft);
      return draftResult?.ok === false ? draftResult : Result.ok({ draftId: draft.id, sourceId: source.id });
    }
    return Result.ok({ draft, source, pipelineItem });
  }
  return {
    writeIndustryAnalysisDraft,
    writePaperAnalysisDraft: writeIndustryAnalysisDraft
  };
}

module.exports = {
  createEntryDraftStorePort
};
