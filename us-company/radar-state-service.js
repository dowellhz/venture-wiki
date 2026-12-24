"use strict";

const { createLocalUsCompanyRadarStateAdapter } = require("../storage/local/us-company-radar-state-adapter.js");
const { US_COMPANY_RADAR_STATE_CONTRACT } = require("./radar-state-contract.js");
const { normalizeConfig } = require("./radar-config-service.js");
const {
  hasDedicatedRadarState,
  readUsCompanyRadarState,
  writeUsCompanyRadarState
} = require("./radar-state-repository-adapter.js");

function createUsCompanyRadarStateService({
  readState,
  writeState,
  postgresWikiStore = null,
  appendAuditEvent = async () => {},
  localRadarStateAdapter = readState && writeState
    ? createLocalUsCompanyRadarStateAdapter({ readState, writeState, appendAuditEvent, normalizeRadarState })
    : null
} = {}) {
  async function readRadarState(options) {
    if (usesPostgresRadarState(postgresWikiStore)) return normalizeRadarState(
      await readUsCompanyRadarState({ store: postgresWikiStore, options })
    );
    return requireLocalRadarStateAdapter(localRadarStateAdapter).readRadarState();
  }

  async function writeRadarState(usCompanyRadar) {
    const next = normalizeRadarState(usCompanyRadar);
    if (usesPostgresRadarState(postgresWikiStore)) {
      const result = await writeUsCompanyRadarState({ store: postgresWikiStore, radar: next });
      if (result?.ok === false || result?.conflict) throw Object.assign(new Error(result.error || "Radar snapshot write rejected"), { code: "conflict" });
      return next;
    }
    return requireLocalRadarStateAdapter(localRadarStateAdapter).writeRadarState(next);
  }

  return US_COMPANY_RADAR_STATE_CONTRACT.bind({
    readRadarState,
    writeRadarState
  }, usesPostgresRadarState(postgresWikiStore) ? "Postgres" : "local file");
}

function usesPostgresRadarState(store) {
  return Boolean(
    store?.isEnabled?.() === true
    || typeof store?.readUsCompanyRadarState === "function"
    || typeof store?.writeUsCompanyRadarState === "function"
  );
}

function requireLocalRadarStateAdapter(localRadarStateAdapter) {
  if (!localRadarStateAdapter) throw new Error("localRadarStateAdapter is required when US radar Postgres state is unavailable");
  return localRadarStateAdapter;
}

function normalizeRadarState(radar = {}) {
  return {
    ...radar,
    config: normalizeConfig(radar.config),
    configUpdatedAt: radar.configUpdatedAt || "",
    candidates: Array.isArray(radar.candidates) ? radar.candidates : [],
    runs: Array.isArray(radar.runs) ? radar.runs : [],
    sourceResults: Array.isArray(radar.sourceResults) ? radar.sourceResults : []
  };
}

module.exports = {
  createUsCompanyRadarStateService,
  hasDedicatedRadarState,
  normalizeRadarState
};
