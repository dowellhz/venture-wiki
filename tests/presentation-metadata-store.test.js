"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPresentationMetadataStore } = require("../storage/presentation/presentation-metadata-store.js");
const {
  ENTRY_PRESENTATION_STORE_METHODS,
  createEntryPresentationRepository
} = require("../storage/presentation/entry-presentation-repository.js");
const {
  createPostgresEntryPresentationStore
} = require("../storage/postgres/presentation/postgres-entry-presentation-store.js");

test("local presentation metadata store persists one atomic record per artifact", async () => {
  const files = new Map();
  const fs = {
    mkdir: async () => {},
    writeFile: async (file, value) => files.set(file, String(value)),
    rename: async (from, to) => { files.set(to, files.get(from)); files.delete(from); },
    readFile: async (file) => {
      if (!files.has(file)) throw Object.assign(new Error("missing"), { code: "ENOENT" });
      return files.get(file);
    },
    readdir: async () => []
  };
  const store = createPresentationMetadataStore({ dataDir: "/data", fs });
  const record = {
    id: "artifact_1", artifactId: "artifact_1", entryId: "entry_1",
    contentRevision: "hash_1", designVersion: "v1", status: "queued"
  };

  await store.upsertEntryPresentation(record);

  assert.deepEqual(await store.readEntryPresentation(record), record);
  assert.equal(files.size, 1);
});

test("presentation repository selects Postgres when enabled and filesystem otherwise", async () => {
  const calls = [];
  const postgresStore = completeStore({
    isEnabled: () => false,
    readEntryPresentation: async () => calls.push("postgres")
  });
  const localStore = completeStore({
    readEntryPresentation: async () => { calls.push("local"); return { id: "a1" }; }
  });
  const repository = createEntryPresentationRepository({ postgresStore, localStore });

  assert.equal((await repository.readEntryPresentation({})).id, "a1");
  assert.deepEqual(calls, ["local"]);
});

test("Postgres and file presentation stores implement the same port", () => {
  const postgres = createPostgresEntryPresentationStore({ query: async () => ({ rows: [] }) });
  const local = createPresentationMetadataStore({ dataDir: "/data", fs: {} });

  for (const store of [postgres, local]) {
    assert.deepEqual(Object.keys(store).sort(), [...ENTRY_PRESENTATION_STORE_METHODS].sort());
  }
});

test("presentation repository fails closed when the selected authoritative adapter is incomplete", () => {
  assert.throws(() => createEntryPresentationRepository({
    postgresStore: { isEnabled: () => true, readEntryPresentation: async () => null },
    localStore: completeStore()
  }), /Postgres presentation store is incomplete/);
  assert.throws(() => createEntryPresentationRepository({
    postgresStore: { isEnabled: () => false },
    localStore: null
  }), /local file presentation store is incomplete/);
});

function completeStore(overrides = {}) {
  return {
    markEntryPresentationsStale: async () => ({ ok: true, changed: 0 }),
    readEntryPresentation: async () => null,
    readEntryPresentationCandidates: async () => [],
    readLatestEntryPresentation: async () => null,
    upsertEntryPresentation: async (record) => record,
    ...overrides
  };
}
