"use strict";

function createRegenerateEntryCommandService({ entryWorkflowService, readEntrySnapshot, reportProgress }) {
  if (!entryWorkflowService?.regenerateEntryDraft) throw new TypeError("entryWorkflowService is required");
  if (typeof readEntrySnapshot !== "function") throw new TypeError("readEntrySnapshot is required");

  async function execute({ entryId, actor = "system", autoApprove = true }) {
    const progressEvents = [];
    const context = {
      reportProgress(event) {
        progressEvents.push(event);
        reportProgress?.(event);
      }
    };
    const result = await entryWorkflowService.regenerateEntryDraft({ entryId, actor, autoApprove }, context);
    const state = await readEntrySnapshot();
    return buildCommandResult({ entryId, result, state, progressEvents });
  }

  return { execute };
}

function buildCommandResult({ entryId, result, state, progressEvents }) {
  const resolvedEntryId = result.entryId || entryId;
  const entry = state.entries.find((item) => item.id === resolvedEntryId);
  const sources = (entry?.sourceIds || [])
    .map((sourceId) => state.sources.find((source) => source.id === sourceId))
    .filter(Boolean);
  return {
    ok: result.ok,
    error: result.error || "",
    entryId: resolvedEntryId,
    title: entry?.title || "",
    sourceIds: entry?.sourceIds || [],
    sourceCount: sources.length,
    sourceSummaries: sources.map((source) => ({
      id: source.id,
      title: source.title,
      channel: source.channel,
      sourcePriority: source.sourcePriority,
      publicPages: source.publicPages?.length || 0
    })),
    financingHistory: entry?.sections?.融资历史 || "",
    currentFinancing: entry?.sections?.本轮融资 || "",
    supplementalAuditEvents: progressEvents.filter((event) => /补搜|字段质量不足|后期融资/.test(`${event.message || ""}\n${event.detail || ""}`)).length
  };
}

module.exports = { createRegenerateEntryCommandService };
