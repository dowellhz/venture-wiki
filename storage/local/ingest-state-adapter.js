"use strict";

const {
  cloneSnapshot,
  mergeIngestStateTargets
} = require("./ingest-target-state-merge.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");

function createLocalIngestStateAdapter({
  readState: readSnapshot,
  writeState: writeSnapshot,
  readClientState: readResponseSnapshot = null,
  appendAuditEvent = async () => {},
  actor = "ingest-service"
} = {}) {
  const baselines = new WeakMap();
  const audit = createAuditRecorder(appendAuditEvent);

  async function loadContext(detail = {}) {
    return readWorkingState("ingest.context.read", detail);
  }

  async function reloadState(detail = {}) {
    return readWorkingState("ingest.stale_retry.read", detail);
  }

  async function saveState(state, detail = {}) {
    const baseline = baselines.get(state);
    if (!baseline) throw new Error("Local ingest state baseline is unavailable; refusing full-state write.");
    const latestSnapshot = await readSnapshot();
    const latest = cloneSnapshot(latestSnapshot);
    const merged = mergeIngestStateTargets({ baseline, current: state, latest });
    await audit.record("materials.ingest.local_targeted_commit", {
      actor,
      targets: merged.targets,
      ...detail
    });
    await writeSnapshot(merged.state);
    if (latestSnapshot && typeof latestSnapshot === "object") {
      replaceWorkingState(latestSnapshot, merged.state);
    }
    replaceWorkingState(state, merged.state);
    baselines.set(state, cloneSnapshot(merged.state));
    return merged.state;
  }

  async function readResponseState(state) {
    return typeof readResponseSnapshot === "function" ? readResponseSnapshot() : state;
  }

  async function readWorkingState(scope, detail) {
    const snapshot = await readSnapshot();
    const state = cloneSnapshot({
      entries: Array.isArray(snapshot?.entries) ? snapshot.entries : [],
      drafts: Array.isArray(snapshot?.drafts) ? snapshot.drafts : [],
      sources: Array.isArray(snapshot?.sources) ? snapshot.sources : [],
      pipeline: Array.isArray(snapshot?.pipeline) ? snapshot.pipeline : [],
      companyTaxonomy: Array.isArray(snapshot?.companyTaxonomy) ? snapshot.companyTaxonomy : [],
      draftCount: Number.isFinite(snapshot?.draftCount)
        ? snapshot.draftCount
        : (Array.isArray(snapshot?.drafts) ? snapshot.drafts.length : 0)
    });
    baselines.set(state, cloneSnapshot(state));
    await audit.record("materials.ingest.local_work_state_read", {
      actor,
      scope,
      fields: Object.keys(state).sort(),
      ...detail
    });
    return state;
  }

  return {
    mode: "local",
    loadContext,
    prepareApprovalState: async (state) => state,
    refreshContext: async (state) => state,
    readResponseState,
    reloadState,
    saveState
  };
}

function replaceWorkingState(target, next) {
  for (const key of Object.keys(target || {})) delete target[key];
  Object.assign(target, cloneSnapshot(next));
}

module.exports = {
  createLocalIngestStateAdapter
};
