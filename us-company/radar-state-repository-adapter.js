"use strict";

const LEGACY_RADAR_STATE_KEY = "usCompanyRadar";

async function readUsCompanyRadarState({ store, options, allowLegacyFallback = true } = {}) {
  if (!store) return {};
  if (typeof store.readUsCompanyRadarState === "function") {
    const dedicated = await store.readUsCompanyRadarState(options) || {};
    if (hasDedicatedRadarState(dedicated) || !allowLegacyFallback || isPostgresEnabled(store)) return dedicated;
  } else if (isPostgresEnabled(store)) {
    throw new Error("US company radar repository reader is required");
  }

  if (!allowLegacyFallback || typeof store.readAppStateValue !== "function") return {};
  return await store.readAppStateValue(LEGACY_RADAR_STATE_KEY, {}) || {};
}

async function readUsCompanyRadarConfig(store) {
  const radar = await readUsCompanyRadarState({ store, options: { configOnly: true } });
  return radar.config || {};
}

async function writeUsCompanyRadarState({ store, radar } = {}) {
  requireStore(store);
  if (typeof store.writeUsCompanyRadarState === "function") {
    return store.writeUsCompanyRadarState(radar);
  }
  if (isPostgresEnabled(store)) {
    throw new Error("US company radar repository writer is required");
  }
  if (typeof store.writeAppStateValue !== "function") {
    throw new Error("US company radar storage is required");
  }
  return store.writeAppStateValue(LEGACY_RADAR_STATE_KEY, radar);
}

function hasDedicatedRadarState(radar = {}) {
  if (!radar || typeof radar !== "object") return false;
  return Boolean(
    Object.keys(radar.config || {}).length
    || (Array.isArray(radar.candidates) && radar.candidates.length)
    || (Array.isArray(radar.runs) && radar.runs.length)
    || radar.updatedAt
    || radar.configUpdatedAt
  );
}

function isPostgresEnabled(store) {
  return typeof store?.isEnabled === "function" && store.isEnabled() === true;
}

function requireStore(store) {
  if (!store) throw new Error("store is required");
}

module.exports = {
  hasDedicatedRadarState,
  LEGACY_RADAR_STATE_KEY,
  readUsCompanyRadarConfig,
  readUsCompanyRadarState,
  writeUsCompanyRadarState
};
