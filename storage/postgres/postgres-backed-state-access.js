const { getRuntimeEnvValue } = require("../../shared/runtime-config.js");
const {
  isPostgresFileSnapshotEnabled,
  isUsableWikiState,
  stateCounts
} = require("./postgres-state-snapshot.js");
const { createStateAccessObserver, measureStateAccess } = require("../state/state-access-observer.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");

function createPostgresBackedStateAccess({
  stateStore,
  postgresWikiStore,
  appendAuditEvent = async () => {},
  actor = "postgres-backed-state",
  fileSnapshotEnabled = isPostgresFileSnapshotEnabled({ getRuntimeEnvValue }),
  fileSnapshotIntervalMs = readNonNegativeInt(getRuntimeEnvValue("WIKI_POSTGRES_FILE_SNAPSHOT_INTERVAL_MS"), 10 * 60 * 1000),
  stateAccessObserver = createStateAccessObserver()
}) {
  const audit = createAuditRecorder(appendAuditEvent);
  let lastFileSnapshotAt = Date.now();

  // Legacy full-state read facade. Postgres is primary when enabled, but this
  // still materializes the whole wiki state for old workflows. New workflows
  // should use repository-level reads instead.
  async function readState(fallback) {
    const startedAt = Date.now();
    if (!postgresWikiStore?.isEnabled?.()) return stateStore.readState(fallback);
    let postgresReadError = null;
    const postgresState = await postgresWikiStore.readClientState().catch((error) => {
      postgresReadError = error;
      audit.record("postgres.state_read.failure", {
        actor,
        reason: error.message || String(error)
      }).catch(() => {});
      return null;
    });
    if (isUsableWikiState(postgresState)) {
      const postgresCounts = stateCounts(postgresState);
      await writeFileSnapshotIfDue(postgresState, { postgresCounts, reason: "postgres-primary-read" });
      measureStateAccess({
        observer: stateAccessObserver,
        operation: "readState",
        backend: "postgres-full-state",
        start: startedAt,
        state: postgresState,
        reason: "postgres-primary"
      });
      return postgresState;
    }

    const error = new Error(postgresReadError?.message || "Postgres state is unavailable; file state fallback is disabled.");
    error.code = "POSTGRES_AUTHORITATIVE_STATE_UNAVAILABLE";
    await audit.record("postgres.state_unavailable_file_fallback_blocked", {
      actor,
      reason: error.message
    }).catch(() => {});
    throw error;
  }

  // File mode delegates to its guarded store. Postgres writes require domain transactions.
  async function writeState(state) {
    if (!postgresWikiStore?.isEnabled?.()) return stateStore.writeState(state);
    const error = Object.assign(new Error(
      "Postgres full-state writes are disabled; use a domain repository transaction."
    ), { code: "POSTGRES_FULL_STATE_WRITE_DISABLED", retryable: false });
    await audit.record("postgres.full_state_write.blocked", {
      actor, reason: error.message, counts: stateCounts(state)
    }).catch(() => {});
    throw error;
  }

  async function writeFileSnapshot(state, context = {}) {
    const currentFile = await stateStore.readState(null).catch(() => null);
    const fileCounts = stateCounts(currentFile || {});
    if (JSON.stringify(fileCounts) === JSON.stringify(stateCounts(state || {}))) return;
    await stateStore.writeState(state, { skipAfterWrite: true });
    await audit.record("state.snapshot_from_postgres", {
      actor,
      fileCounts,
      ...context
    }).catch(() => {});
  }

  async function writeFileSnapshotIfDue(state, context = {}) {
    if (!fileSnapshotEnabled) return;
    if (!await shouldWriteFileState(state)) return;
    await writeFileSnapshot(state, context);
  }

  async function shouldWriteFileState(state) {
    const now = Date.now();
    if (fileSnapshotIntervalMs <= 0 || now - lastFileSnapshotAt >= fileSnapshotIntervalMs) {
      lastFileSnapshotAt = now;
      return true;
    }
    const currentFile = await stateStore.readState(null).catch(() => null);
    return JSON.stringify(stateCounts(currentFile || {})) !== JSON.stringify(stateCounts(state || {}));
  }

  return { readState, writeState };
}

function readNonNegativeInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

module.exports = { createPostgresBackedStateAccess };
