"use strict";

const { Result } = require("../shared/result.js");
const { localRadarWriteError } = require("./financing-radar-storage-capabilities.js");

function createRadarStateUpdater({ postgresWikiStore }) {
  return async function updateRadarState(reason, mutator) {
    if (!postgresWikiStore?.readFinancingRadarState) {
      if (postgresWikiStore?.readAppStateValue || postgresWikiStore?.isEnabled?.()) {
        return Result.fail("Postgres 雷达管理缺少条件更新接口");
      }
      const error = localRadarWriteError(reason);
      return Result.fail(error, { code: error.code, retryable: false });
    }
    if (postgresWikiStore.isEnabled?.() === false) {
      const error = localRadarWriteError(reason);
      return Result.fail(error, { code: error.code, retryable: false });
    }
    if (!postgresWikiStore.commitFinancingRadarMutation) return Result.fail("Postgres 雷达管理缺少条件更新接口");
    const financingRadar = await postgresWikiStore.readFinancingRadarState();
    const expectedRadar = structuredClone(financingRadar || {});
    const state = { financingRadar: financingRadar || {} };
    const result = await mutator(state);
    if (result?.skipWrite) return Result.ok({ state, result });
    const nextState = result?.state || state;
    const committed = await postgresWikiStore.commitFinancingRadarMutation({ expectedRadar, nextRadar: nextState.financingRadar || {} });
    if (!committed.ok) return committed;
    return Result.ok({ state: nextState, result });
  };
}

module.exports = { createRadarStateUpdater };
