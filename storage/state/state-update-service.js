const { withRetry } = require("../../shared/retry.js");

function createStateUpdateService({
  readState,
  writeState,
  appendAuditEvent = async () => {},
  maxRetries = 1
}) {
  function isStaleStateWriteError(error) {
    return /State changed during long-running task; refusing stale content overwrite/i.test(error?.message || String(error || ""));
  }

  async function updateState(reason, mutator, options = {}) {
    const maxRetryCount = Math.max(0, Number(options.maxRetries ?? maxRetries) || 0);
    const runWithRetry = withRetry(async () => {
      const state = await readState();
      const result = await mutator(state);
      if (result?.skipWrite) return { ok: true, state, result };
      const nextState = result?.state || state;
      await writeState(nextState);
      return { ok: true, state: nextState, result };
    }, {
      maxAttempts: maxRetryCount + 1,
      baseDelayMs: 0,
      shouldRetry: isStaleStateWriteError,
      onRetry: async ({ attempt }) => {
        await appendAuditEvent("state.update.stale_retry", {
          actor: options.actor || "state-update-service",
          reason,
          attempt
        }).catch(() => {});
      }
    });
    return runWithRetry();
  }

  return { updateState };
}

module.exports = { createStateUpdateService };
