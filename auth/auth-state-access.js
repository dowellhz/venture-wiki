const { Result } = require("../shared/result.js");
const { withRetry } = require("../shared/retry.js");
const { createLocalAuthStateAdapter, pickAuthState } = require("../storage/local/auth-state-adapter.js");

function createAuthStateAccess({
  isPostgresStorageEnabled = () => false,
  postgresWikiStore = null,
  stateStore,
  localAuthStateAdapter = stateStore ? createLocalAuthStateAdapter({ stateStore }) : null
} = {}) {
  async function readAuthState() {
    if (isPostgresStorageEnabled()) {
      requireAuthStoreMethod("readAuthState");
      return pickAuthState(await postgresWikiStore.readAuthState() || {});
    }
    if (!localAuthStateAdapter) return pickAuthState();
    return localAuthStateAdapter.readAuthState();
  }

  async function writeAuthState(state, { expectedRevision = state?.revision } = {}) {
    const authState = pickAuthState(state);
    if (isPostgresStorageEnabled()) {
      requireAuthStoreMethod("writeAuthState");
      await assertNotClearingPersistedUsers(authState);
      const written = await postgresWikiStore.writeAuthState(authState, {
        expectedRevision: Math.max(0, Number(expectedRevision) || 0)
      });
      if (written?.ok === false) return written;
      return pickAuthState(written);
    }
    if (!localAuthStateAdapter) return authState;
    return localAuthStateAdapter.writeAuthState(authState);
  }

  async function mutateAuthState(mutator) {
    if (typeof mutator !== "function") throw new TypeError("auth state mutator is required");
    if (!isPostgresStorageEnabled()) {
      const current = await readAuthState();
      const next = await mutator(current);
      if (next?.ok === false) return next;
      return writeAuthState(next);
    }
    try {
      return await withRetry(async () => {
        const current = await readAuthState();
        const next = await mutator(current);
        if (next?.ok === false) return next;
        const result = await writeAuthState(next, { expectedRevision: current.revision });
        throwOnAuthConflict(result);
        return result;
      }, {
        maxAttempts: 3,
        baseDelayMs: 0,
        shouldRetry: (error) => error?.code === "auth_revision_conflict"
      })();
    } catch (error) {
      if (error?.code === "auth_revision_conflict") {
        return Result.fail(error, { code: error.code, retryExhausted: true });
      }
      throw error;
    }
  }

  async function assertNotClearingPersistedUsers(authState) {
    if (hasAuthUsers(authState)) return;
    requireAuthStoreMethod("readAuthState");
    const persisted = await postgresWikiStore.readAuthState();
    if (!hasAuthUsers(persisted)) return;
    throw new Error("Refusing to clear all auth users from the Postgres auth state.");
  }

  function requireAuthStoreMethod(name) {
    if (typeof postgresWikiStore?.[name] !== "function") {
      throw new Error(`Postgres auth repository method ${name} is required`);
    }
  }

  return { readAuthState, writeAuthState, mutateAuthState };
}

function hasAuthUsers(state = {}) {
  return Array.isArray(state?.users) && state.users.length > 0;
}

function throwOnAuthConflict(result) {
  if (result?.ok !== false || result?.code !== "auth_revision_conflict") return;
  const error = new Error(result.error || "auth state changed concurrently");
  error.code = result.code;
  throw error;
}

module.exports = {
  createAuthStateAccess,
  pickAuthState
};
