"use strict";

function createLocalRadarIngestJobStateStore({ stateStore } = {}) {
  if (!stateStore) throw new Error("stateStore is required");

  async function readJobs() {
    const state = await stateStore.readState();
    return Array.isArray(state?.jobs) ? structuredClone(state.jobs) : [];
  }

  return { readJobs };
}

module.exports = {
  createLocalRadarIngestJobStateStore
};
