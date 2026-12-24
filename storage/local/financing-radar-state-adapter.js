"use strict";

const {
  appendFullStateReadFallback
} = require("../../shared/state-fallback-audit-service.js");
const { localRadarWriteError } = require("../../radar-company/financing-radar-storage-capabilities.js");

function createLocalFinancingRadarStateAdapter({
  stateAccess,
  appendAuditEvent = async () => {},
  actor = "financing-radar-worker"
} = {}) {
  if (!stateAccess?.readState) throw new Error("stateAccess with readState is required");

  async function readRuntimeState() {
    return readStateWithAudit("financing.radar.worker.runtime_state");
  }

  async function readStateWithAudit(scope) {
    await appendFullStateReadFallback(appendAuditEvent, {
      actor,
      scope,
      reason: "financing radar store unavailable"
    });
    return structuredClone(await stateAccess.readState());
  }

  async function writeRadarState() { throw localRadarWriteError("writeRadarState"); }

  async function findEntryById(entryId) {
    const id = String(entryId || "").trim();
    if (!id) return null;
    const state = await readStateWithAudit("financing.radar.worker.entry_by_id");
    return (state.entries || []).find((entry) => entry.id === id) || null;
  }

  async function readDraftById(draftId) {
    const id = String(draftId || "").trim();
    if (!id) return null;
    const state = await readStateWithAudit("financing.radar.worker.draft_by_id");
    return (Array.isArray(state.drafts) ? state.drafts : [])
      .find((draft) => String(draft?.id || "") === id) || null;
  }

  async function readLatestCompanyDraftByTitle(title, qualityProfile = "") {
    const normalizedTitle = String(title || "").trim();
    const normalizedProfile = String(qualityProfile || "").trim();
    if (!normalizedTitle) return null;
    const state = await readStateWithAudit("financing.radar.worker.company_draft_by_title");
    return (Array.isArray(state.drafts) ? state.drafts : [])
      .filter((draft) => draft?.type === "公司" && String(draft.title || "").trim() === normalizedTitle)
      .filter((draft) => !normalizedProfile || String(draft.qualityProfile || "").trim() === normalizedProfile)
      .sort((left, right) => draftTimestamp(right) - draftTimestamp(left))[0] || null;
  }

  async function readSourcesByIds(sourceIds = []) {
    const ids = new Set((sourceIds || []).map((id) => String(id || "").trim()).filter(Boolean));
    if (!ids.size) return [];
    const state = await readStateWithAudit("financing.radar.worker.sources_by_ids");
    return (Array.isArray(state.sources) ? state.sources : [])
      .filter((source) => ids.has(String(source?.id || "")));
  }

  async function writeDraftRecord() { throw localRadarWriteError("writeDraftRecord"); }

  return {
    findEntryById,
    readDraftById,
    readLatestCompanyDraftByTitle,
    readSourcesByIds,
    readRuntimeState,
    writeDraftRecord,
    writeRadarState
  };
}

function draftTimestamp(draft = {}) {
  const value = Date.parse(draft.updatedAt || draft.createdAt || "");
  return Number.isFinite(value) ? value : 0;
}

module.exports = {
  createLocalFinancingRadarStateAdapter
};
