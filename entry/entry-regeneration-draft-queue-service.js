"use strict";

const { computeDraftQuality } = require("../quality/public.js");
const { EntryBuilder } = require("./entry-builder.js");
const { emitEntryDraftFieldUpdateEvents } = require("./entry-regeneration-progress-service.js");
const { ENTRY_EVENTS } = require("../shared/domain-events.js");

function createEntryRegenerationDraftQueueService({
  id,
  now,
  minParsedTextLength,
  syncCompanyIntroSection,
  draftNormalizer,
  appendAuditEvent,
  eventBus = null,
  traceApprovalSectionState = async () => {}
} = {}) {
  async function queueRegenerationDraft({
    state,
    repo,
    entry,
    type,
    analysis,
    analysisDraftData,
    material,
    workingSources,
    currentContentSource,
    supplemental = {},
    payload = {},
    context = {},
    qaExtractionEvidence = null
  }) {
    const {
      summary,
      selectedSections,
      companyIntro,
      companyIntroData,
      companyProfile,
      companyProfileQuality,
      formattedSections,
      fieldEvidence
    } = analysisDraftData;
    const draft = EntryBuilder.from({}, { now })
      .withId(id("draft"))
      .withTitle(entry.title)
      .withType(type)
      .withSummary(summary)
      .withCompanyIntro(companyIntro)
      .withCompanyIntroData(companyIntroData)
      .assign(companyProfile ? { companyProfile } : {})
      .assign(companyProfileQuality ? { companyProfileQuality } : {})
      .withSections(selectedSections, { syncCompanyIntroSection, type, companyIntro })
      .withFormattedSectionsValue(formattedSections)
      .assign({ fieldEvidence })
      .assign({ qualityProfile: payload.qualityProfile || entry.qualityProfile || "" })
      .withTags([type, "AI 草稿", "重新生成", ...(entry.tags || []).filter((tag) => tag !== "已发布")])
      .withSources((workingSources || []).map((source) => source.id))
      .assign({ confidence: analysis.confidence ? `置信度 ${analysis.confidence}` : "置信度 0.78" })
      .withCreatedAt(now())
      .build();
    await traceApprovalSectionState("regeneration-draft-built", {
      draft,
      actor: payload.actor || "当前用户",
      appendAuditEvent
    });
    Object.assign(draft, draftNormalizer.normalizeDraft(draft));
    await traceApprovalSectionState("regeneration-draft-normalized", {
      draft,
      actor: payload.actor || "当前用户",
      appendAuditEvent
    });
    draft.quality = computeDraftQuality({
      draft,
      sources: workingSources,
      material,
      minParsedTextLength,
      qualityProfile: payload.qualityProfile || entry.qualityProfile || ""
    });
    emitEntryDraftFieldUpdateEvents(entry, draft, context);
    repo.addSource(currentContentSource);
    if (supplemental.source) repo.addSource(supplemental.source);
    repo.addDraft(draft);
    const pipelineItem = {
      id: id("pipe"),
      title: draft.title,
      channel: "条目重新生成",
      status: "待更新",
      stepsDone: 5,
      createdAt: draft.createdAt
    };
    repo.addPipelineItem(pipelineItem);
    if (eventBus?.emit) {
      await eventBus.emit(ENTRY_EVENTS.DRAFT_CREATED, {
        actor: payload.actor || "当前用户",
        draft,
        draftId: draft.id,
        title: draft.title,
        type: draft.type,
        sourceId: currentContentSource.id,
        source: currentContentSource,
        pipelineItem,
        channel: "条目重新生成",
        entryId: entry.id
      });
    }
    await appendAuditEvent("entry.regenerate", {
      actor: payload.actor || "当前用户",
      entryId: entry.id,
      title: entry.title,
      draftId: draft.id,
      sources: (workingSources || []).length,
      qaExtractionEvidence: Boolean(qaExtractionEvidence),
      supplementalSearch: supplemental.plan?.length || 0,
      autoApproved: payload.autoApprove !== false
    });
    return { state, draft, pipelineItem };
  }

  return { queueRegenerationDraft };
}

module.exports = {
  createEntryRegenerationDraftQueueService
};
