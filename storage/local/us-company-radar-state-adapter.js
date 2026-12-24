"use strict";

const { createStateUpdateService } = require("../state/state-update-service.js");
const { US_COMPANY_RADAR_STATE_CONTRACT } = require("../../us-company/radar-state-contract.js");

function createLocalUsCompanyRadarStateAdapter({
  readState,
  writeState,
  appendAuditEvent = async () => {},
  normalizeRadarState = (radar) => radar || {}
} = {}) {
  if (!readState || !writeState) throw new Error("readState and writeState are required");
  const stateUpdateService = createStateUpdateService({ readState, writeState, appendAuditEvent });

  async function readRadarState() {
    const state = await readState();
    return normalizeRadarState(state?.usCompanyRadar || {});
  }

  async function writeRadarState(usCompanyRadar) {
    const next = normalizeRadarState(usCompanyRadar);
    const update = await stateUpdateService.updateState("us_company.radar.update", (state) => ({
      state: { ...state, usCompanyRadar: next }
    }), { actor: "US radar" });
    return update.state?.usCompanyRadar || next;
  }

  return US_COMPANY_RADAR_STATE_CONTRACT.bind({ readRadarState, writeRadarState }, "local file");
}

module.exports = {
  createLocalUsCompanyRadarStateAdapter
};
