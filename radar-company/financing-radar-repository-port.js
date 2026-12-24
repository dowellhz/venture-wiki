"use strict";

async function readFinancingRadarState({ store } = {}) {
  requireStore(store);
  if (typeof store.readFinancingRadarState === "function") {
    return await store.readFinancingRadarState() || {};
  }
  throw new Error("Financing radar repository reader is required");
}

async function writeFinancingRadarState({ store, radar } = {}) {
  requireStore(store);
  if (typeof store.writeFinancingRadarState === "function") {
    return store.writeFinancingRadarState(radar);
  }
  throw new Error("Financing radar repository writer is required");
}

function usesFinancingRadarRepository(store) {
  return Boolean(
    store?.isEnabled?.() === true
    || typeof store?.readFinancingRadarState === "function"
    || typeof store?.writeFinancingRadarState === "function"
  );
}

function requireStore(store) {
  if (!store) throw new Error("store is required");
}

module.exports = {
  readFinancingRadarState,
  usesFinancingRadarRepository,
  writeFinancingRadarState
};
