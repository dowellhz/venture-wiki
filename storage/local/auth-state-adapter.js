const { AUTH_STATE_STORE_CONTRACT } = require("../../auth/auth-state-store-contract.js");

function createLocalAuthStateAdapter({ stateStore } = {}) {
  if (!stateStore) throw new Error("stateStore is required");

  async function readAuthState() {
    return pickAuthState(await stateStore.readState());
  }

  async function writeAuthState(state) {
    const authState = pickAuthState(state);
    const fileState = await stateStore.readState();
    fileState.users = authState.users;
    fileState.authSessions = authState.authSessions;
    await stateStore.writeState(fileState, { skipAfterWrite: true });
    return authState;
  }

  return AUTH_STATE_STORE_CONTRACT.bind({ readAuthState, writeAuthState }, "local file");
}

function pickAuthState(state = {}) {
  return {
    users: Array.isArray(state?.users) ? state.users : [],
    authSessions: Array.isArray(state?.authSessions) ? state.authSessions : [],
    revision: Math.max(0, Number(state?.revision) || 0)
  };
}

module.exports = {
  createLocalAuthStateAdapter,
  pickAuthState
};
