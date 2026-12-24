const { ENTRY_EVENTS } = require("../shared/domain-events.js");
const {
  enqueueEntrySearchIndexJob,
  prepareEntrySearchIndexJob
} = require("../entry/entry-search-index-job.js");
const { entrySearchSourceId } = require("../entry/entry-search-index-service.js");
const { isSmokeFixtureEvent } = require("../shared/transient-entry-policy.js");

function registerDomainEventSubscribers({
  eventBus,
  audit,
  feishuConnector,
  wikiLintService,
  contentRelationService,
  recommendationService,
  searchIndexService,
  vectorStore,
  enqueuePersistedJob,
  entryPresentationJobService,
  serverLogger,
  env = process.env
} = {}) {
  const durablePublicationConsumersEnabled = env.ENTRY_PUBLICATION_DURABLE_CONSUMERS_ENABLED === "1";
  eventBus.on(ENTRY_EVENTS.PUBLISHED, async (event = {}) => {
    await audit.record("draft.approve", {
      actor: event.actor || "更新人",
      draftId: event.draftId || "",
      entryId: event.entryId || "",
      title: event.title || event.entry?.title || "",
      edited: Boolean(event.edited),
      sourceIds: event.sourceIds || [],
      autoApproved: Boolean(event.autoApproved),
      bypassQualityGate: Boolean(event.bypassQualityGate),
      ...(event.publicationId ? { publicationId: event.publicationId } : {})
    });
  }, { id: "publication-audit-v1", replaySafe: true });
  eventBus.on(ENTRY_EVENTS.DELETED, async (event = {}) => {
    await audit.record("entry.delete", {
      actor: event.actor || "当前用户",
      entryId: event.entryId || "",
      title: event.title || event.entry?.title || "",
      type: event.type || event.entry?.type || "",
      sourceIds: event.sourceIds || [],
      vectorDelete: event.vectorDelete || {}
    });
  });
  const enqueueRelations = async (event = {}) => {
    if (isSmokeFixtureEvent(event)) return;
    if (!event.entryId || typeof contentRelationService?.enqueueEntry !== "function") return;
    const result = await contentRelationService.enqueueEntry(event.entryId, {
      actor: event.actor || "关系更新事件",
      sourceRevision: event.sourceRevision || ""
    });
    if (result?.ok === false) throw new Error(result.error || "Content relation enqueue failed");
  };
  eventBus.on(ENTRY_EVENTS.PUBLISHED, enqueueRelations, { id: "publication-relations-v1", replaySafe: true });
  eventBus.on(ENTRY_EVENTS.UPDATED, enqueueRelations);
  const enqueueRecommendations = async (event = {}) => {
    if (isSmokeFixtureEvent(event)) return;
    if (!event.entryId || typeof recommendationService?.enqueue !== "function") return;
    const type = String(event.type || event.entry?.type || "").trim();
    const recommendationTypes = type === "公司"
      ? ["company_similarity", "company_related_research"]
      : type === "行业"
        ? ["report_further_reading"]
        : type === "速递" ? ["funding_brief_related"] : [];
    for (const recommendationType of recommendationTypes) {
      const result = await recommendationService.enqueue({
        recommendationType,
        subjectRefType: "wiki_entry",
        subjectRefId: event.entryId,
        requestedRevision: event.sourceRevision || event.entry?.contentHash || "",
        reason: "entry_changed",
        actor: event.actor || "推荐更新事件"
      });
      if (result?.ok === false) throw new Error(result.error || "Recommendation enqueue failed");
    }
  };
  eventBus.on(ENTRY_EVENTS.PUBLISHED, enqueueRecommendations, { id: "publication-recommendations-v1", replaySafe: true });
  eventBus.on(ENTRY_EVENTS.UPDATED, enqueueRecommendations);
  const enqueueSearchIndex = async (event = {}) => {
    if (durablePublicationConsumersEnabled) return;
    if (isSmokeFixtureEvent(event)) return;
    const job = prepareEntrySearchIndexJob({
      entry: event.entry,
      entryId: event.entryId,
      reason: event.reason || "entry changed"
    });
    if (!job) return;
    const result = await enqueueEntrySearchIndexJob(job, {
      enqueuePersistedJob,
      appendAuditEvent: (...args) => audit.record(...args)
    });
    if (result?.ok === false) throw new Error(result.error || "Entry search index enqueue failed");
  };
  eventBus.on(ENTRY_EVENTS.PUBLISHED, enqueueSearchIndex, { id: "publication-search-index-v1", replaySafe: true });
  eventBus.on(ENTRY_EVENTS.UPDATED, enqueueSearchIndex);
  const enqueuePresentation = async (event = {}) => {
    if (isSmokeFixtureEvent(event)) return;
    const entryId = String(event.entryId || event.entry?.id || "").trim();
    const type = String(event.type || event.entry?.type || "").trim();
    if (!entryId || !["行业", "速递"].includes(type)) return;
    if (typeof entryPresentationJobService?.ensurePresentation !== "function") return;
    const result = await entryPresentationJobService.ensurePresentation(entryId, {
      reason: event.reason || "entry_changed",
      actor: event.actor || "条目变更事件"
    });
    if (result?.ok === false) throw new Error(result.error || "PPT task enqueue failed");
  };
  eventBus.on(ENTRY_EVENTS.PUBLISHED, enqueuePresentation, { id: "publication-presentation-v1", replaySafe: true });
  eventBus.on(ENTRY_EVENTS.UPDATED, enqueuePresentation);
  eventBus.on(ENTRY_EVENTS.DELETED, async (event = {}) => {
    if (isSmokeFixtureEvent(event)) return;
    if (!event.entryId || typeof contentRelationService?.retractEntry !== "function") return;
    const result = await contentRelationService.retractEntry(event.entryId);
    if (result?.ok === false) throw new Error(result.error || "Content relation retraction failed");
  });
  eventBus.on(ENTRY_EVENTS.DELETED, (event = {}) => {
    if (isSmokeFixtureEvent(event)) return;
    if (!event.entryId || typeof entryPresentationJobService?.invalidateEntry !== "function") return;
    return entryPresentationJobService.invalidateEntry(event.entryId, "entry_deleted");
  });
  eventBus.on(ENTRY_EVENTS.DELETED, async (event = {}) => {
    if (isSmokeFixtureEvent(event)) return;
    if (!event.entryId || typeof recommendationService?.invalidate !== "function") return;
    const result = await recommendationService.invalidate({
      subjectRefType: "wiki_entry",
      subjectRefId: event.entryId
    });
    if (result?.ok === false) throw new Error(result.error || "Recommendation invalidation failed");
  });
  eventBus.on(ENTRY_EVENTS.DELETED, async (event = {}) => {
    if (isSmokeFixtureEvent(event)) return;
    if (!event.entryId) return;
    if (typeof searchIndexService?.invalidateEntry === "function") {
      const result = await searchIndexService.invalidateEntry(event.entryId);
      if (result?.ok === false) throw new Error(result.error || "Entry search index deletion failed");
      return;
    }
    if (typeof vectorStore?.deleteBySourceIds !== "function") return;
    if (typeof vectorStore.isEnabled === "function" && !vectorStore.isEnabled()) return;
    const result = await vectorStore.deleteBySourceIds([entrySearchSourceId(event.entryId)]);
    if (result?.ok === false) throw new Error(result.error || "Entry search index deletion failed");
  });
  eventBus.on(ENTRY_EVENTS.DRAFT_CREATED, async (event = {}) => {
    await audit.record("draft.created", {
      actor: event.actor || "资料入库",
      draftId: event.draftId || event.draft?.id || "",
      title: event.title || event.draft?.title || "",
      type: event.type || event.draft?.type || "",
      sourceId: event.sourceId || event.source?.id || "",
      channel: event.channel || event.pipelineItem?.channel || ""
    });
  });
  eventBus.on(ENTRY_EVENTS.PUBLISHED, async (event = {}) => {
    if (durablePublicationConsumersEnabled) return;
    if (isSmokeFixtureEvent(event)) return;
    if (env.FEISHU_ENTRY_EVENT_NOTIFY !== "1" || typeof feishuConnector?.broadcastText !== "function") return;
    const title = event.title || event.entry?.title || event.entryId || "条目";
    const delivered = await feishuConnector.broadcastText({ text: `条目「${title}」已发布。`, entryId: event.entryId || "" });
    if (delivered?.ok === false || Number(delivered?.failed || 0) > 0) {
      throw new Error(delivered?.error || "发布事件飞书通知未全部确认送达");
    }
  }, { id: "publication-feishu-v1", replaySafe: false });
  const refreshLint = async (event = {}) => {
    if (isSmokeFixtureEvent(event)) return;
    if (typeof wikiLintService?.invalidateCache !== "function") return;
    await wikiLintService.invalidateCache(event.entryId || event.draftId || "");
  };
  eventBus.on(ENTRY_EVENTS.PUBLISHED, refreshLint, { id: "publication-lint-v1", replaySafe: true });
  eventBus.on(ENTRY_EVENTS.DRAFT_CREATED, refreshLint);
  serverLogger.info(`registered domain event subscribers: ${[
    ENTRY_EVENTS.PUBLISHED,
    ENTRY_EVENTS.UPDATED,
    ENTRY_EVENTS.DELETED,
    ENTRY_EVENTS.DRAFT_CREATED
  ].map((eventName) => `${eventName}=${eventBus.listenerCount(eventName)}`).join(", ")}`);
}

module.exports = {
  registerDomainEventSubscribers
};
