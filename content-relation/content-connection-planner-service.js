"use strict";

const { Result } = require("../shared/result.js");
const { contentRevision } = require("./relation-projection-service.js");
const {
  buildContentConnectionMaterial
} = require("./content-connection-entry-material.js");
const {
  normalizeContentConnectionPlans
} = require("./content-connection-normalizer.js");
const { isConnectableEntry } = require("./content-connection-candidate-service.js");

const PLANNER_KEY = "content_connection_planner_v1";
const PLANNER_VERSION = "content_connection_v1";

function createContentConnectionPlannerService({
  postgresWikiStore,
  repository,
  candidateService,
  aiService,
  enabled = true,
  now = () => new Date().toISOString()
} = {}) {
  function isEnabled() {
    return Boolean(
      enabled
      && postgresWikiStore?.isEnabled?.()
      && aiService?.isEnabled?.()
      && candidateService?.recall
    );
  }

  async function planEntry(entryId, options = {}) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId is required");
    if (!isEnabled()) {
      return Result.ok({ skipped: true, reason: "content-connection-planner-disabled", entryId: id });
    }
    const entry = await postgresWikiStore.readEntryById(id);
    if (!entry) return Result.fail("Entry not found");
    if (!isConnectableEntry(entry)) {
      return Result.ok({ skipped: true, reason: "entry-type-not-connectable", entryId: id });
    }
    if (!String(entry.updatedAt || "").trim()) {
      return Result.fail("Entry snapshot timestamp is missing");
    }
    const owner = buildContentConnectionMaterial(entry);
    const sourceRevision = String(options.sourceRevision || entry.contentHash || "").trim() || contentRevision({
      plannerVersion: PLANNER_VERSION,
      owner
    });
    const recalled = await candidateService.recall(entry, options);
    if (recalled.ok === false) return recalled;
    if (!recalled.candidates.length && (!recalled.vectorReady || recalled.channelErrors?.length)) {
      const deferred = await repository.recordProjectionRun({
        relationExecution: options.relationExecution,
        ownerUpdatedAt: entry.updatedAt,
        ownerType: "wiki_entry",
        ownerId: entry.id,
        projectorKey: PLANNER_KEY,
        sourceRevision,
        status: "deferred",
        projectedAt: now(),
        data: {
          plannerVersion: PLANNER_VERSION,
          reason: recalled.channelErrors?.length
            ? "candidate_channel_unavailable"
            : "search_index_not_ready",
          channels: recalled.channels,
          channelErrors: recalled.channelErrors || []
        }
      });
      if (deferred.ok === false) return deferred;
      return Result.ok({
        deferred: true,
        reason: recalled.channelErrors?.length
          ? "candidate-channel-unavailable"
          : "search-index-not-ready",
        entryId: entry.id,
        sourceRevision
      });
    }
    const planned = recalled.candidates.length
      ? await aiService.planConnections({
          owner,
          candidates: recalled.candidates.map(toPlannerCandidate)
        }, options)
      : Result.ok({ model: "", connections: [] });
    if (planned.ok === false) return planned;
    const candidates = normalizeContentConnectionPlans({
      owner,
      candidates: recalled.candidates,
      plans: planned.connections,
      sourceRevision,
      plannerKey: PLANNER_KEY,
      plannerVersion: PLANNER_VERSION,
      model: planned.model || "",
      actor: options.actor || "内容关联 AI"
    });
    const retracted = await repository.retractStaleProjectionAssertions({
      relationExecution: options.relationExecution,
      ownerUpdatedAt: entry.updatedAt,
      ownerType: "wiki_entry",
      ownerId: entry.id,
      projectorKey: PLANNER_KEY,
      sourceRevision
    });
    if (retracted.ok === false) return retracted;
    const saved = await repository.saveCandidates(candidates, {
      relationExecution: options.relationExecution,
      ownerUpdatedAt: entry.updatedAt,
      ownerType: "wiki_entry",
      ownerId: entry.id,
      projectorKey: PLANNER_KEY,
      sourceRevision
    });
    if (saved.ok === false) return saved;
    const recorded = await repository.recordProjectionRun({
      relationExecution: options.relationExecution,
      ownerUpdatedAt: entry.updatedAt,
      ownerType: "wiki_entry",
      ownerId: entry.id,
      projectorKey: PLANNER_KEY,
      sourceRevision,
      projectedAt: now(),
      data: {
        plannerVersion: PLANNER_VERSION,
        recalled: recalled.candidates.length,
        channels: recalled.channels,
        channelErrors: recalled.channelErrors || [],
        planned: planned.connections?.length || 0,
        candidates: saved.saved || 0,
        model: planned.model || ""
      }
    });
    if (recorded.ok === false) return recorded;
    return Result.ok({
      entryId: entry.id,
      sourceRevision,
      recalled: recalled.candidates.length,
      planned: planned.connections?.length || 0,
      candidates: saved.saved || 0,
      candidateIds: saved.candidateIds || []
    });
  }

  return {
    isEnabled,
    planEntry,
    plannerVersion: PLANNER_VERSION
  };
}

function toPlannerCandidate(candidate = {}) {
  return {
    targetEntryId: candidate.id,
    title: candidate.title,
    entryType: candidate.entryType,
    displayType: candidate.material?.displayType || "",
    researchTemplate: candidate.researchTemplate,
    retrievalMethods: candidate.retrievalMethods || [],
    retrievalRanks: candidate.rrfRanks || {},
    sections: candidate.material?.sections || {}
  };
}

module.exports = {
  PLANNER_KEY,
  PLANNER_VERSION,
  createContentConnectionPlannerService
};
