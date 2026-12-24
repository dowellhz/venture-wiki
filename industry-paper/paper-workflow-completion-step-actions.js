"use strict";

const { Result } = require("../shared/result.js");
const {
  buildPaperAnalysisDraft,
  buildPaperAnalysisPipelineItem,
  buildPaperAnalysisSourceRecord
} = require("./paper-analysis-report-builder.js");
const { nowIso } = require("./paper-utils.js");

function createPaperCompletionStepActions(deps = {}) {
  return {
    quality: createQualityAction(deps),
    persist: createPersistAction(deps),
    publish: createPublishAction(deps),
    fail: createFailAction(deps)
  };
}

function createQualityAction({ stopWithFailure }) {
  return async function quality(workflowContext = {}) {
    const qualityResult = workflowContext.quality || {
      ok: false,
      reason: "质量检查未执行"
    };
    if (!qualityResult.ok) {
      return stopWithFailure(
        workflowContext,
        `论文解读质量不足：${qualityResult.reason}`,
        "paper-quality"
      );
    }
    return workflowContext;
  };
}

function createPersistAction({
  writeDraft,
  paperStore,
  updateStatus,
  stopWithFailure,
  audit = { record: async () => {} },
  now,
  id
}) {
  return async function persist(workflowContext = {}) {
    const {
      paper,
      industryEntry,
      acquired,
      metadata,
      parsed,
      analysisGeneration,
      analysisReport,
      quality,
      paperSource
    } = workflowContext;
    const sourceRecord = buildPaperAnalysisSourceRecord({
      paper,
      source: acquired,
      metadata,
      parsedPaper: parsed,
      analysisMarkdown: analysisReport,
      generation: analysisGeneration,
      now,
      id
    });
    const draft = buildPaperAnalysisDraft({
      industryEntry,
      paper,
      source: acquired,
      metadata,
      analysisMarkdown: analysisReport,
      generation: analysisGeneration,
      quality,
      now,
      id,
      sourceId: sourceRecord.id
    });
    const pipelineItem = buildPaperAnalysisPipelineItem({ draft, paper, now, id });
    const writeResult = await writeDraft({ source: sourceRecord, draft, pipelineItem });
    if (!writeResult.ok) {
      return stopWithFailure(workflowContext, writeResult.error, "paper-persist");
    }
    const persistedDraft = writeResult.draft || draft;
    const persistedQuality = writeResult.retainedQuality || quality;
    const publishedSourceId = writeResult.sourceId || sourceRecord.id;
    if (writeResult.preservedBestDraft) {
      contextProgress(workflowContext, "检测到新成稿结构退化，已保留现有最佳草稿。");
      await audit.record("industry.paper.best_draft_preserved", {
        paperId: paper.id,
        draftId: persistedDraft.id,
        retainedSectionCount: persistedQuality.presentSections?.length || 0,
        incomingSectionCount: writeResult.incomingQuality?.presentSections?.length || 0,
        regressedSourceId: writeResult.regressedSourceId || "",
        preservedAt: nowIso(now)
      });
    }
    await paperStore.upsertPaperSource({
      ...paperSource,
      parsedTextRef: `wiki_source:${sourceRecord.id}:parsedText`,
      pageCount: parsed.pageCount || parsed.pages?.length || 0,
      data: {
        ...(paperSource.data || {}),
        parseEngine: parsed.engine || "",
        textPreview: parsed.textPreview || "",
        sourceRecordId: sourceRecord.id
      },
      updatedAt: nowIso(now)
    });
    await updateStatus(paper, "draft", {
      quality: persistedQuality,
      data: {
        ...(paper.data || {}),
        draftId: persistedDraft.id,
        sourceId: publishedSourceId
      }
    });
    return {
      ...workflowContext,
      sourceRecord,
      draft: persistedDraft,
      pipelineItem,
      quality: persistedQuality,
      publishedSourceId,
      bestDraftPreserved: Boolean(writeResult.preservedBestDraft)
    };
  };
}

function createPublishAction({
  publishDraft,
  updateStatus,
  audit,
  stopWithFailure,
  now
}) {
  return async function publish(workflowContext = {}) {
    const { paper, draft, metadata, quality } = workflowContext;
    const publishResult = await publishDraft({ paper, draft });
    if (!publishResult.ok) {
      return stopWithFailure(
        workflowContext,
        publishResult.error,
        "paper-publish"
      );
    }
    if (publishResult.status !== "published") {
      await recordCompletion(audit, paper, draft, now);
      return finishWorkflow(workflowContext, publishResult, {
        paperId: paper.id,
        status: "draft",
        draftId: draft.id,
        draftTitle: draft.title,
        report: draft.companyIntro,
        metadata,
        quality
      });
    }
    const entryId = publishResult.entryId || "";
    await updateStatus(paper, "published", {
      finalEntryId: entryId,
      data: {
        ...(paper.data || {}),
        draftId: draft.id,
        sourceId: workflowContext.publishedSourceId || workflowContext.sourceRecord.id,
        publishedEntryId: entryId
      }
    });
    await recordCompletion(audit, paper, draft, now, entryId);
    return finishWorkflow(workflowContext, publishResult, {
      paperId: paper.id,
      status: "published",
      draftId: draft.id,
      entryId,
      draftTitle: draft.title,
      report: draft.companyIntro,
      metadata,
      quality
    });
  };
}

function contextProgress(workflowContext, detail) {
  workflowContext.jobContext?.reportProgress?.({
    stage: "paper-persist",
    stageIndex: 6,
    message: "已保留结构更完整的论文解读草稿。",
    detail
  });
}

async function recordCompletion(audit, paper, draft, now, entryId = "") {
  await audit.record("industry.paper.complete", {
    paperId: paper.id,
    draftId: draft.id,
    ...(entryId ? { entryId } : {}),
    title: draft.title,
    reportLength: draft.companyIntro.length,
    completedAt: nowIso(now)
  });
}

function finishWorkflow(workflowContext, publishResult, result) {
  return {
    ...workflowContext,
    publishResult,
    shouldStop: true,
    finalResult: Result.ok(result)
  };
}

function createFailAction({ stopWithFailure }) {
  return async function fail(workflowContext = {}, reason = "", failedStep = "") {
    return stopWithFailure(
      workflowContext,
      reason,
      failedStep || workflowContext.currentStep
    );
  };
}

module.exports = {
  createPaperCompletionStepActions
};
