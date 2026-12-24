const test = require("node:test");
const assert = require("node:assert/strict");
const {
  isUsableWikiState,
  isPostgresFileMirrorWriteEnabled,
  isPostgresFileSnapshotEnabled,
  isWorkerPostgresFileSnapshotEnabled,
  snapshotStateFromPostgres,
  stateCounts
} = require("../storage/postgres/postgres-state-snapshot.js");

test("snapshotStateFromPostgres writes a local snapshot without triggering sync back", async () => {
  const writes = [];
  const audits = [];
  const fileState = { entries: [{ id: "file" }], drafts: [], sources: [], pipeline: [] };
  const postgresState = { entries: [{ id: "pg" }, { id: "pg2" }], drafts: [], sources: [{ id: "src" }], pipeline: [{ id: "pipe" }], jobs: [{ id: "job_1" }] };

  const result = await snapshotStateFromPostgres({
    actor: "test",
    enabled: true,
    stateStore: {
      readState: async () => fileState,
      writeState: async (state, options) => writes.push({ state, options })
    },
    postgresWikiStore: {
      isEnabled: () => true,
      readState: async () => postgresState
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });

  assert.equal(result.ok, true);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0], {
    state: { entries: postgresState.entries, drafts: [], sources: postgresState.sources, pipeline: postgresState.pipeline },
    options: { skipAfterWrite: true }
  });
  assert.equal(audits[0].type, "state.snapshot_from_postgres");
  assert.deepEqual(audits[0].detail.postgresCounts, { entries: 2, drafts: 0, sources: 1, pipeline: 1 });
});

test("snapshotStateFromPostgres keeps file snapshot when Postgres state is unusable", async () => {
  const writes = [];
  const audits = [];

  const result = await snapshotStateFromPostgres({
    actor: "test",
    enabled: true,
    stateStore: {
      readState: async () => ({ entries: [{ id: "file" }], sources: [{ id: "src" }] }),
      writeState: async (state, options) => writes.push({ state, options })
    },
    postgresWikiStore: {
      isEnabled: () => true,
      readState: async () => ({ entries: [] })
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, "postgres-unavailable");
  assert.equal(writes.length, 0);
  assert.equal(audits[0].type, "state.postgres_primary_unavailable");
});

test("snapshotStateFromPostgres skips all stores for a non-owner worker", async () => {
  const result = await snapshotStateFromPostgres({
    actor: "test-worker",
    enabled: false,
    stateStore: {
      readState: async () => {
        throw new Error("state file should not be read");
      }
    },
    postgresWikiStore: {
      isEnabled: () => {
        throw new Error("postgres store should not be inspected");
      }
    },
    appendAuditEvent: async () => {
      throw new Error("skip should not emit an audit event");
    }
  });

  assert.deepEqual(result, { ok: true, skipped: true, reason: "not-snapshot-owner" });
});

test("worker snapshot policy requires an explicit emergency override", () => {
  assert.equal(isPostgresFileMirrorWriteEnabled({ getRuntimeEnvValue: () => undefined }), false);
  assert.equal(isPostgresFileMirrorWriteEnabled({ getRuntimeEnvValue: () => "1" }), true);
  assert.equal(isPostgresFileSnapshotEnabled({ getRuntimeEnvValue: () => undefined }), false);
  assert.equal(isPostgresFileSnapshotEnabled({ getRuntimeEnvValue: () => "0" }), false);
  assert.equal(isPostgresFileSnapshotEnabled({ getRuntimeEnvValue: () => "1" }), true);
  assert.equal(isWorkerPostgresFileSnapshotEnabled({ getRuntimeEnvValue: () => undefined }), false);
  assert.equal(isWorkerPostgresFileSnapshotEnabled({
    getRuntimeEnvValue: (key) => key === "WIKI_POSTGRES_FILE_SNAPSHOT_ENABLED" ? "1" : "0"
  }), false);
  assert.equal(isWorkerPostgresFileSnapshotEnabled({ getRuntimeEnvValue: () => "1" }), true);
});

test("stateCounts and isUsableWikiState expose snapshot invariants", () => {
  assert.deepEqual(stateCounts({ entries: [1], drafts: [1, 2], sources: [], pipeline: [1] }), {
    entries: 1,
    drafts: 2,
    sources: 0,
    pipeline: 1
  });
  assert.equal(isUsableWikiState({ entries: [], sources: [] }), true);
  assert.equal(isUsableWikiState({ entries: [] }), false);
});
