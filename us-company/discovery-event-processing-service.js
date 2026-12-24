"use strict";

const { createDiscoveryEntityCandidate } = require("./discovery-entity-candidate-model.js");
const { assessExtractedDiscoveryEvent } = require("./discovery-event-quality-gate.js");
const { transitionDiscoveryEvent } = require("./discovery-event-model.js");
const { withRetry } = require("../shared/retry-core.js");
const { markCandidateEntityAmbiguous } = require("./candidate-enrichment-lifecycle.js");

const DEFAULT_SOURCE_FAIR_SHARE = 2;
const DEFAULT_SOURCE_OUTCOME_WINDOW_DAYS = 30;

function createUsCompanyDiscoveryEventProcessingService({
  store = null,
  extractor = null,
  prepareModelExecution = null,
  entityResolver = null,
  audit = { record: async () => {} },
  now = () => new Date().toISOString(),
  id = defaultId
} = {}) {
  async function processPending(options = {}) {
    if (typeof store?.claimDiscoveryEvents !== "function"
      || typeof store?.updateDiscoveryEventProcessing !== "function"
      || typeof extractor !== "function") {
      return { enabled: false, claimed: 0, processed: 0, rejected: 0, failed: 0, candidates: [] };
    }
    const claimed = await store.claimDiscoveryEvents({
      limit: Math.max(1, Number(options.limit || 8)),
      staleAfterMinutes: Math.max(1, Number(options.staleAfterMinutes || 30)),
      fairSharePerSource: Math.max(1, Number(options.fairSharePerSource || DEFAULT_SOURCE_FAIR_SHARE)),
      outcomeWindowDays: Math.max(1, Number(options.outcomeWindowDays || DEFAULT_SOURCE_OUTCOME_WINDOW_DAYS))
    });
    const summary = {
      enabled: true,
      claimed: claimed.length,
      processed: 0,
      rejected: 0,
      failed: 0,
      persistenceFailed: 0,
      errors: [],
      candidates: []
    };
    for (const event of claimed) {
      await processOne(event, options, summary);
    }
    await audit.record("us_company.discovery.event_processing", {
      discoveryRunId: options.discoveryRunId || "",
      claimed: summary.claimed,
      processed: summary.processed,
      rejected: summary.rejected,
      failed: summary.failed,
      persistenceFailed: summary.persistenceFailed,
      errors: summary.errors,
      candidates: summary.candidates.length
    }).catch(() => {});
    return summary;
  }

  async function processOne(event, options, summary) {
    let ownedEvent = event;
    let modelExecution = null;
    try {
      let extractionContext = options;
      if (prepareModelExecution) {
        const prepared = await prepareModelExecution(event);
        if (!prepared?.ok) throw resultError(prepared, "发现事件模型执行准备失败");
        modelExecution = prepared;
        extractionContext = { ...options, ...prepared.context };
        ownedEvent = prepared.currentEvent();
      }
      const extraction = await extractor(ownedEvent, extractionContext);
      if (modelExecution) ownedEvent = modelExecution.currentEvent();
      const accepted = (extraction.events || []).map((item) => ({
        item,
        assessment: assessExtractedDiscoveryEvent(item, extraction)
      })).filter((row) => row.assessment.accepted);
      if (!accepted.length) {
        const rejected = transitionDiscoveryEvent(ownedEvent, "rejected", {
          extraction,
          rejectionReasons: rejectionReasons(extraction)
        });
        await updateOwnedEvent(ownedEvent, rejected);
        summary.rejected += 1;
        return;
      }
      const extracted = transitionDiscoveryEvent(ownedEvent, "extracted", {
        extraction,
        companyName: accepted[0].item.companyName,
        processedAt: now(),
        lastError: "",
        nextRetryAt: ""
      });
      const entities = [];
      for (const row of accepted) {
        let candidate = buildRadarCandidate(ownedEvent, row.item, extraction, { now, id });
        const resolution = typeof entityResolver?.resolve === "function"
          ? await entityResolver.resolve(candidate)
          : { status: "new_entity", existingCompanyId: "", confidence: 0.8 };
        if (resolution.status === "ambiguous") {
          candidate = markCandidateEntityAmbiguous(candidate, { now: now() });
        }
        if (resolution.status === "linked_existing") {
          candidate.existingCompanyId = resolution.existingCompanyId;
          candidate.existingCompanyName = resolution.existingCompanyName;
          candidate.existingCompanyMatch = resolution;
        }
        const entity = createDiscoveryEntityCandidate({
          ...candidate,
          id: resolution.entityCandidateId || undefined,
          entityKey: resolution.entityKey || undefined,
          status: resolution.status,
          resolution,
          eventKey: ownedEvent.eventKey,
          sourceUrls: [ownedEvent.sourceUrl]
        }, { now, id });
        entities.push(entity);
        summary.candidates.push(candidate);
      }
      const resolved = transitionDiscoveryEvent(extracted, "entity_resolved", {
        resolvedAt: now()
      });
      if (typeof store.resolveDiscoveryEventEntities === "function") {
        if (typeof store.resolveDiscoveryEventEntitiesOwned === "function") {
          const saved = await store.resolveDiscoveryEventEntitiesOwned(
            ownedEvent.eventKey,
            ownedEvent.processingAttemptId,
            resolved,
            entities
          );
          if (!saved) throw ownerConflict();
        } else {
          await store.resolveDiscoveryEventEntities(ownedEvent.eventKey, resolved, entities);
        }
      } else {
        await updateOwnedEvent(ownedEvent, extracted);
        for (const entity of entities) await store.upsertDiscoveryEntityCandidate(entity);
        await updateOwnedEvent(ownedEvent, resolved);
      }
      summary.processed += 1;
    } catch (error) {
      const attemptCount = Math.max(1, Number(ownedEvent.attemptCount || 1));
      const maxAttempts = Math.max(1, Number(options.maxAttempts || 5));
      const targetStatus = attemptCount >= maxAttempts ? "rejected" : "failed";
      const failed = transitionDiscoveryEvent(ownedEvent, targetStatus, {
        failedAt: now(),
        lastError: error?.message || String(error),
        nextRetryAt: targetStatus === "failed" ? nextRetryAt(attemptCount, now) : "",
        retryExhausted: targetStatus === "rejected"
      });
      try {
        await persistProcessingState(ownedEvent, failed);
      } catch (persistenceError) {
        summary.persistenceFailed += 1;
        summary.errors.push({
          eventKey: ownedEvent.eventKey,
          error: error?.message || String(error),
          persistenceError: persistenceError?.message || String(persistenceError)
        });
      }
      if (targetStatus === "failed") summary.failed += 1;
      else summary.rejected += 1;
    }
  }

  const persistProcessingState = withRetry(
    (event, patch) => updateOwnedEvent(event, patch),
    { maxAttempts: 2, baseDelayMs: 50, maxDelayMs: 50 }
  );

  async function updateOwnedEvent(event, patch) {
    if (typeof store.updateDiscoveryEventProcessingOwned === "function") {
      const saved = await store.updateDiscoveryEventProcessingOwned(event.eventKey, event.processingAttemptId, patch);
      if (!saved) throw ownerConflict();
      return saved;
    }
    return store.updateDiscoveryEventProcessing(event.eventKey, patch);
  }

  return { processPending };
}

function resultError(result, fallback) {
  return Object.assign(new Error(result?.error || fallback), {
    code: result?.code,
    retryable: result?.retryable !== false
  });
}

function ownerConflict() {
  return Object.assign(new Error("US discovery event execution no longer owns the event"), {
    code: "US_DISCOVERY_EVENT_OWNER_CONFLICT",
    retryable: false
  });
}

function buildRadarCandidate(sourceEvent, extractedEvent, extraction, { now, id }) {
  const observedAt = now();
  return {
    id: id("us_company_candidate"),
    status: "discovered",
    nameEn: extractedEvent.companyName,
    companyAliases: extractedEvent.aliases,
    website: extractedEvent.website,
    domain: extractedEvent.domain,
    headquartersText: extractedEvent.country,
    fundingAmount: extractedEvent.fundingAmount,
    fundingAmountScope: extractedEvent.fundingAmountScope,
    fundingRound: extractedEvent.fundingRound,
    investors: extractedEvent.investors.join(", "),
    fundingEvents: [{
      date: extractedEvent.fundingDate,
      round: extractedEvent.fundingRound,
      amount: extractedEvent.fundingAmount,
      amountScope: extractedEvent.fundingAmountScope,
      investors: extractedEvent.investors,
      sourceUrl: sourceEvent.sourceUrl,
      sourceTitle: sourceEvent.sourceTitle
    }],
    sourceUrl: sourceEvent.sourceUrl,
    sourceTitle: sourceEvent.sourceTitle,
    sourceExcerpt: sourceSummary(sourceEvent),
    sourcePublishedAt: sourceEvent.sourcePublishedAt,
    relevantSourceUrls: [sourceEvent.sourceUrl].filter(Boolean),
    evidence: extractedEvent.evidence,
    confidence: extractedEvent.confidence,
    isChineseCompany: extraction.isChineseCompany,
    chinaCompanyConfidence: extraction.chinaCompanyConfidence,
    discoveryEventKey: sourceEvent.eventKey,
    discoveredAt: observedAt,
    updatedAt: observedAt
  };
}

function sourceSummary(event = {}) {
  return (event.evidence || []).find((item) => item?.field === "source_summary")?.quote || "";
}

function rejectionReasons(extraction = {}) {
  const reasons = [extraction.reasonZh].filter(Boolean);
  for (const event of extraction.events || []) {
    reasons.push(...assessExtractedDiscoveryEvent(event, extraction).reasons);
  }
  return Array.from(new Set(reasons)).slice(0, 12);
}

function nextRetryAt(attemptCount, now) {
  const nowValue = typeof now === "function" ? now() : now;
  const baseMs = Date.parse(nowValue) || Date.now();
  const delayMinutes = Math.min(24 * 60, 5 * (2 ** Math.min(8, Math.max(0, attemptCount - 1))));
  return new Date(baseMs + delayMinutes * 60 * 1000).toISOString();
}

function defaultId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

module.exports = {
  DEFAULT_SOURCE_FAIR_SHARE,
  DEFAULT_SOURCE_OUTCOME_WINDOW_DAYS,
  buildRadarCandidate,
  createUsCompanyDiscoveryEventProcessingService,
  nextRetryAt
};
