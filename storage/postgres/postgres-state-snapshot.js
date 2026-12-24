async function snapshotStateFromPostgres({
  stateStore,
  postgresWikiStore,
  appendAuditEvent,
  actor,
  enabled = false
}) {
  if (!enabled) return { ok: true, skipped: true, reason: "not-snapshot-owner" };
  if (!postgresWikiStore?.isEnabled?.()) return { ok: true, skipped: true, reason: "postgres-disabled" };
  const fileState = await stateStore.readState();
  const postgresState = await postgresWikiStore.readState().catch(() => null);
  if (!isUsableWikiState(postgresState)) {
    await appendAuditEvent("state.postgres_primary_unavailable", {
      actor,
      fileCounts: stateCounts(fileState),
      reason: "Postgres state unavailable; keeping local snapshot only"
    });
    return { ok: false, skipped: true, reason: "postgres-unavailable", fileCounts: stateCounts(fileState) };
  }
  await stateStore.writeState(withoutRuntimeJobs(postgresState), { skipAfterWrite: true });
  const counts = {
    fileCounts: stateCounts(fileState),
    postgresCounts: stateCounts(postgresState)
  };
  await appendAuditEvent("state.snapshot_from_postgres", {
    actor,
    ...counts
  });
  return { ok: true, skipped: false, ...counts };
}

function isPostgresFileSnapshotEnabled({ getRuntimeEnvValue } = {}) {
  return getRuntimeEnvValue?.("WIKI_POSTGRES_FILE_SNAPSHOT_ENABLED") === "1";
}

function isPostgresFileMirrorWriteEnabled({ getRuntimeEnvValue } = {}) {
  return getRuntimeEnvValue?.("WIKI_POSTGRES_FILE_MIRROR_WRITE_ENABLED") === "1";
}

function isWorkerPostgresFileSnapshotEnabled({ getRuntimeEnvValue } = {}) {
  return isPostgresFileSnapshotEnabled({ getRuntimeEnvValue })
    && getRuntimeEnvValue?.("WIKI_WORKER_POSTGRES_FILE_SNAPSHOT_ENABLED") === "1";
}

function isUsableWikiState(state) {
  return Boolean(state && Array.isArray(state.entries) && Array.isArray(state.sources));
}

function stateCounts(state = {}) {
  return {
    entries: Array.isArray(state.entries) ? state.entries.length : 0,
    drafts: Array.isArray(state.drafts) ? state.drafts.length : 0,
    sources: Array.isArray(state.sources) ? state.sources.length : 0,
    pipeline: Array.isArray(state.pipeline) ? state.pipeline.length : 0
  };
}

function withoutRuntimeJobs(state = {}) {
  const { jobs, ...snapshot } = state || {};
  return snapshot;
}

module.exports = {
  snapshotStateFromPostgres,
  isPostgresFileMirrorWriteEnabled,
  isPostgresFileSnapshotEnabled,
  isWorkerPostgresFileSnapshotEnabled,
  stateCounts,
  isUsableWikiState,
  withoutRuntimeJobs
};
