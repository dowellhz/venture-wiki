const assert = require("node:assert/strict");
const test = require("node:test");
const { STATUS, createResourceState, createResourceStore, toLoadedStatus } = require("../frontend/async-resource-state.js");

test("async resource state normalizes lifecycle status", () => {
  assert.equal(createResourceState({}).status, STATUS.IDLE);
  assert.equal(createResourceState({ data: { ok: true } }).status, STATUS.READY);
  assert.equal(createResourceState({ error: new Error("boom") }).status, STATUS.ERROR);
  assert.equal(toLoadedStatus(createResourceState({ status: STATUS.READY })), "loaded");
  assert.equal(toLoadedStatus(createResourceState({ status: STATUS.STALE })), "loaded");
});

test("async resource store keeps stale data and ignores stale responses", () => {
  let tick = 0;
  const store = createResourceStore({ nowIso: () => `t${++tick}` });
  store.resolve("entries:company", { page: 1 }, { source: "remote" });

  const stale = store.begin("entries:company", { source: "cache" });
  assert.equal(stale.status, STATUS.STALE);
  assert.deepEqual(stale.data, { page: 1 });

  const fresh = store.begin("entries:company");
  assert.equal(fresh.status, STATUS.STALE);
  assert.equal(store.isCurrent("entries:company", stale.requestId), false);

  store.resolve("entries:company", { page: 2 }, { requestId: stale.requestId });
  assert.deepEqual(store.get("entries:company").data, { page: 1 });

  store.resolve("entries:company", { page: 3 }, { requestId: fresh.requestId });
  assert.equal(store.get("entries:company").status, STATUS.READY);
  assert.deepEqual(store.get("entries:company").data, { page: 3 });
});
