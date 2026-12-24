"use strict";

const { STATE_KEY } = require("../../weekly-financing/subscription-service.js");
const {
  WEEKLY_FINANCING_SUBSCRIPTION_STORE_CONTRACT
} = require("../../weekly-financing/subscription-store-contract.js");

function createWeeklyFinancingStateAdapter({
  readState,
  writeState
} = {}) {
  async function readSubscriptions() {
    const state = await readState({});
    return state?.[STATE_KEY] || [];
  }

  async function writeSubscriptions(subscriptions = []) {
    if (typeof writeState !== "function") throw new Error("weekly financing subscription store is read-only");
    const state = await readState({});
    await writeState({ ...state, [STATE_KEY]: subscriptions });
  }

  async function readInput() {
    const state = await readState({});
    return {
      entries: state.entries || [],
      sources: state.sources || [],
      financingRadar: state.financingRadar || {},
      usCompanyRadar: state.usCompanyRadar || state.usCompaniesRadar || {},
      usCompanies: state.usCompanies || state.usCompanyEntries || []
    };
  }

  return {
    ...WEEKLY_FINANCING_SUBSCRIPTION_STORE_CONTRACT.bind({
      readSubscriptions,
      writeSubscriptions
    }, "local file"),
    readInput
  };
}

module.exports = {
  createWeeklyFinancingStateAdapter
};
