"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRadarReadonlyStateWriteGuard } = require("../storage/local/radar-readonly-state-write-guard.js");
const { createStateStore } = require("../storage/state/state-store.js");

const prepare = createRadarReadonlyStateWriteGuard({ isPostgresEnabled: () => false });
const radar = () => ({ candidates: [{ id: "candidate-1", status: "published" }], runs: [{ id: "scan-1" }] });

test("local full-state writes allow other domains and capture a detached snapshot", async () => {
  const state = { financingRadar: radar(), entries: [{ id: "entry-2" }], users: [{ id: "user-1" }] };
  const saved = await prepare(state, { readCurrentState: async () => ({ financingRadar: radar(), entries: [] }) });
  assert.deepEqual(saved, state);
  saved.financingRadar.candidates.length = 0;
  assert.equal(state.financingRadar.candidates.length, 1);
});

for (const [label, next] of [
  ["candidate mutation", { financingRadar: { candidates: [{ id: "candidate-1", status: "queued" }] } }],
  ["omitted projection", {}],
  ["empty projection", { financingRadar: {} }],
  ["null projection", { financingRadar: null }]
]) {
  test(`local full-state writes reject ${label}`, async () => {
    await assert.rejects(prepare(next, { readCurrentState: async () => ({ financingRadar: radar() }) }), {
      code: "RADAR_LOCAL_READ_ONLY", operation: "full-state-write", retryable: false
    });
  });
}

test("local full-state writes cannot introduce a new radar projection", async () => {
  await assert.rejects(prepare({ financingRadar: radar() }, { readCurrentState: async () => null }), {
    code: "RADAR_LOCAL_READ_ONLY"
  });
  assert.deepEqual(await prepare({ entries: [] }, { readCurrentState: async () => null }), { entries: [] });
});

test("read failure propagates instead of permitting an overwrite", async () => {
  const failure = new Error("unreadable file");
  await assert.rejects(prepare({}, { readCurrentState: async () => { throw failure; } }), (error) => error === failure);
});

test("caller changes during an asynchronous read cannot modify the approved snapshot", async () => {
  const state = { financingRadar: radar() };
  const saved = await prepare(state, { readCurrentState: async () => {
    state.financingRadar.candidates[0].status = "queued";
    return { financingRadar: radar() };
  } });
  assert.equal(saved.financingRadar.candidates[0].status, "published");
});

test("Postgres snapshots bypass the local projection restriction without reading the file", async () => {
  const pgPrepare = createRadarReadonlyStateWriteGuard({ isPostgresEnabled: () => true });
  const state = { financingRadar: radar() };
  const snapshot = await pgPrepare(state, { skipAfterWrite: true, readCurrentState: async () => assert.fail("unexpected read") });
  assert.deepEqual(snapshot, state);
  assert.notEqual(snapshot, state);
});

test("state store runs its guard before any IO, including skipAfterWrite and reset", async () => {
  const refusal = new Error("guard refused");
  const calls = [];
  const store = createStateStore({
    prepareStateWrite: async (state, context) => {
      calls.push(state);
      assert.equal(typeof context.readCurrentState, "function");
      throw refusal;
    },
    afterWrite: async () => assert.fail("must not call hook"),
    sourceContentStore: { write: async () => assert.fail("must not externalize") }
  });
  await assert.rejects(store.writeState({ entries: [] }), (error) => error === refusal);
  await assert.rejects(store.writeState({}, { skipAfterWrite: true }), (error) => error === refusal);
  await assert.rejects(store.resetAll(), (error) => error === refusal);
  assert.equal(calls.length, 3);
});


test("Postgres business writes fail before reading files, externalizing, or calling hooks", async () => {
  const guard = createRadarReadonlyStateWriteGuard({ isPostgresEnabled: () => true });
  for (const skipAfterWrite of [undefined, false, "true", 1]) {
    await assert.rejects(guard({}, { skipAfterWrite, readCurrentState: () => assert.fail("no file read") }), {
      code: "POSTGRES_FILE_BUSINESS_WRITE_DISABLED", retryable: false
    });
  }
  const store = createStateStore({
    prepareStateWrite: guard,
    afterWrite: () => assert.fail("no database hook"),
    sourceContentStore: { write: () => assert.fail("no externalizing") }
  });
  await assert.rejects(store.writeState({ entries: [] }), { code: "POSTGRES_FILE_BUSINESS_WRITE_DISABLED" });
  await assert.rejects(store.resetAll(), { code: "POSTGRES_FILE_BUSINESS_WRITE_DISABLED" });
});

test("snapshot intent reaches the guard as a strict boolean", async () => {
  const refusal = new Error("stop before IO");
  const seen = [];
  const store = createStateStore({ prepareStateWrite: async (_state, context) => {
    seen.push(context.skipAfterWrite);
    throw refusal;
  } });
  for (const skipAfterWrite of [true, "true", false, undefined]) {
    await assert.rejects(store.writeState({}, { skipAfterWrite }), (error) => error === refusal);
  }
  assert.deepEqual(seen, [true, false, false, false]);
});
