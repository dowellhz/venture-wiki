const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createStateStore } = require("../storage/state/state-store.js");
const { createPostgresBackedStateAccess } = require("../storage/postgres/postgres-backed-state-access.js");

test("postgres-backed state reads Postgres as primary even when file has more rows", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wiki-state-primary-"));
  const stateStore = createStateStore({
    dataDir: dir,
    stateFile: path.join(dir, "state.json"),
    auditFile: path.join(dir, "audit-log.jsonl"),
    id: (prefix) => `${prefix}_1`
  });
  const fileState = {
    schemaVersion: "editable-company-taxonomy-v1",
    entries: [{ id: "entry1" }, { id: "entry2" }],
    drafts: [{ id: "draft1" }],
    sources: [{ id: "src1" }],
    pipeline: [{ id: "pipe1" }]
  };
  const postgresState = {
    schemaVersion: "editable-company-taxonomy-v1",
    entries: [{ id: "pg_entry" }],
    drafts: [],
    sources: [{ id: "pg_src" }],
    pipeline: []
  };
  await stateStore.writeState(fileState);
  const syncCalls = [];
  const access = createPostgresBackedStateAccess({
    stateStore,
    postgresWikiStore: {
      isEnabled: () => true,
      readClientState: async () => postgresState,
      syncState: async (state) => {
        syncCalls.push(state);
        return { ok: true };
      }
    },
    appendAuditEvent: async () => {}
  });

  const result = await access.readState();

  assert.deepEqual(result.entries.map((entry) => entry.id), ["pg_entry"]);
  assert.equal(syncCalls.length, 0);
});

test("postgres-backed state does not inspect the file when snapshot maintenance is disabled", async () => {
  const postgresState = {
    entries: [{ id: "pg_entry" }],
    drafts: [],
    sources: [{ id: "pg_source" }],
    pipeline: []
  };
  const access = createPostgresBackedStateAccess({
    stateStore: {
      readState: async () => {
        throw new Error("state file should not be read");
      },
      writeState: async () => {
        throw new Error("state file should not be written");
      }
    },
    postgresWikiStore: {
      isEnabled: () => true,
      readClientState: async () => postgresState
    },
    appendAuditEvent: async () => {},
    fileSnapshotEnabled: false
  });

  const result = await access.readState();

  assert.equal(result, postgresState);
});

test("authoritative reads can save an explicitly enabled snapshot without reverse synchronization", async () => {
  const state = { entries: [{ id: "live" }], drafts: [], sources: [], pipeline: [] };
  const writes = [];
  const access = createPostgresBackedStateAccess({
    stateStore: { readState: async () => ({ entries: [] }), writeState: async (...args) => writes.push(args) },
    postgresWikiStore: { isEnabled: () => true, readClientState: async () => state, syncState: () => assert.fail("no reverse write") },
    fileSnapshotEnabled: true, fileSnapshotIntervalMs: 600000
  });
  assert.equal(await access.readState(), state);
  assert.deepEqual(writes, [[state, { skipAfterWrite: true }]]);
});

test("legacy write and mirror flags cannot enable Postgres full-state writes", async () => {
  for (const allowFullStateWrite of [undefined, false, true, "1"]) {
    const access = createPostgresBackedStateAccess({
      stateStore: { readState: () => assert.fail("no file read"), writeState: () => assert.fail("no file write") },
      postgresWikiStore: { isEnabled: () => true, readClientState: () => assert.fail("no database read"), syncState: () => assert.fail("no database write") },
      allowFullStateWrite, fileMirrorWriteEnabled: true, fileMirrorWriteIntervalMs: 0
    });
    await assert.rejects(access.writeState({ entries: [] }), { code: "POSTGRES_FULL_STATE_WRITE_DISABLED", retryable: false });
  }
});

test("postgres-backed state blocks file fallback when authoritative state is unavailable", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wiki-state-no-file-fallback-"));
  const stateStore = createStateStore({
    dataDir: dir,
    stateFile: path.join(dir, "state.json"),
    auditFile: path.join(dir, "audit-log.jsonl"),
    id: (prefix) => `${prefix}_1`
  });
  await stateStore.writeState({
    schemaVersion: "editable-company-taxonomy-v1",
    entries: [{ id: "file_entry" }],
    drafts: [],
    sources: [],
    pipeline: []
  });
  const audits = [];
  const access = createPostgresBackedStateAccess({
    stateStore,
    postgresWikiStore: {
      isEnabled: () => true,
      readClientState: async () => null,
      syncState: async () => ({ ok: true })
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });

  await assert.rejects(() => access.readState(), /file state fallback is disabled/);
  assert.ok(audits.some((event) => event.type === "postgres.state_unavailable_file_fallback_blocked"));
});

test("retired fallback options cannot expose stale files after database failure", async () => {
  for (const readState of [async () => null, async () => ({}), async () => { throw new Error("database offline"); }]) {
    const access = createPostgresBackedStateAccess({
      stateStore: { readState: () => assert.fail("no stale fallback"), writeState: () => assert.fail("no file write") },
      postgresWikiStore: { isEnabled: () => true, readClientState: readState, syncState: () => assert.fail("no implicit import") },
      allowFileFallback: true, allowFileBootstrap: true,
      fileSnapshotEnabled: false
    });
    await assert.rejects(access.readState, { code: "POSTGRES_AUTHORITATIVE_STATE_UNAVAILABLE" });
  }
});

test("empty authoritative state does not bootstrap local data even with legacy options", async () => {
  const state = { entries: [], drafts: [], sources: [], pipeline: [] };
  const access = createPostgresBackedStateAccess({
    stateStore: { readState: () => assert.fail("no bootstrap read"), writeState: () => assert.fail("no file write") },
    postgresWikiStore: { isEnabled: () => true, readClientState: async () => state, syncState: () => assert.fail("no bootstrap write") },
    allowFileFallback: true, allowFileBootstrap: true, fileSnapshotEnabled: false
  });
  assert.equal(await access.readState(), state);
});

test("explicit local mode retains local reads without contacting Postgres", async () => {
  const state = { entries: [{ id: "local" }] };
  const fallback = { entries: [] };
  const access = createPostgresBackedStateAccess({
    stateStore: { readState: async (value) => { assert.equal(value, fallback); return state; } },
    postgresWikiStore: { isEnabled: () => false, readClientState: () => assert.fail("database disabled") }
  });
  assert.equal(await access.readState(fallback), state);
});

test("a stale snapshot cannot overwrite a newer authoritative version", async () => {
  const current = { entries: [{ id: "entry", title: "new" }], drafts: [], sources: [], pipeline: [] };
  const access = createPostgresBackedStateAccess({
    stateStore: { writeState: () => assert.fail("no file change") },
    postgresWikiStore: { isEnabled: () => true, readClientState: async () => structuredClone(current), syncState: () => assert.fail("no overwrite") },
    allowFullStateWrite: true, fileSnapshotEnabled: false
  });
  const stale = await access.readState();
  current.entries[0].title = "later edit";
  stale.entries[0].title = "old worker";
  await assert.rejects(access.writeState(stale), { code: "POSTGRES_FULL_STATE_WRITE_DISABLED" });
  assert.equal(current.entries[0].title, "later edit");
});

test("local writes still delegate to the file store and preserve its errors", async () => {
  const state = { entries: [] };
  const failure = new Error("local guard refused");
  const calls = [];
  const access = createPostgresBackedStateAccess({
    stateStore: { writeState: async (value) => { calls.push(value); if (calls.length > 1) throw failure; return value; } },
    postgresWikiStore: { isEnabled: () => false, syncState: () => assert.fail("database disabled") }
  });
  assert.equal(await access.writeState(state), state);
  await assert.rejects(access.writeState(state), error => error === failure);
  assert.deepEqual(calls, [state, state]);
});

test("audit failure cannot permit a prohibited write", async () => {
  const access = createPostgresBackedStateAccess({
    stateStore: { writeState: () => assert.fail("no write") },
    postgresWikiStore: { isEnabled: () => true, syncState: () => assert.fail("no write") },
    appendAuditEvent: async () => { throw new Error("audit unavailable"); }, allowFullStateWrite: true
  });
  await assert.rejects(access.writeState({}), { code: "POSTGRES_FULL_STATE_WRITE_DISABLED" });
});

test("postgres-backed state blocks ordinary production full-state writes by default", async () => {
  let syncCalls = 0;
  const audits = [];
  const access = createPostgresBackedStateAccess({
    stateStore: { writeState: async () => {} },
    postgresWikiStore: {
      isEnabled: () => true,
      syncState: async () => { syncCalls += 1; return { ok: true }; }
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });

  await assert.rejects(() => access.writeState({ entries: [] }), /full-state writes are disabled/);
  assert.equal(syncCalls, 0);
  assert.equal(audits.at(-1).type, "postgres.full_state_write.blocked");
});
