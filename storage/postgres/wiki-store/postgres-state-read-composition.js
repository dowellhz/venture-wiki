"use strict";

const { createPostgresStateReadStore } = require("../postgres-state-read-store.js");

function createStateReadApi({
  getPool,
  ensureSchema,
  radarStore,
  directoryAccess,
  authStateStore,
  lintStore
} = {}) {
  const store = createPostgresStateReadStore({
    getPool,
    ensureSchema,
    readFinancingRadarState: radarStore.readFinancingRadarState,
    readFinancingRadarMeta: radarStore.readFinancingRadarMeta,
    readCompanyDirectoryTaxonomy: directoryAccess.readDirectoryTaxonomy,
    readAuthState: authStateStore.readAuthState,
    readLintState: lintStore.readLintState,
    readLintCompactState: lintStore.readLintCompactState
  });
  return {
    readState: store.readState.bind(store),
    readClientState: store.readClientState.bind(store),
    readClientStateCore: store.readClientStateCore.bind(store)
  };
}

module.exports = { createStateReadApi };
