const assert = require("node:assert/strict");
const test = require("node:test");
const {
  STATUS,
  EVENTS,
  createPageResourceState,
  reducePageResourceState,
  hasDisplayPage,
  shouldRenderFullLoading
} = require("../frontend/page-resource-state-machine.js");

test("page resource state machine separates first load from refresh with cache", () => {
  const idle = createPageResourceState({ key: "company" });
  const firstLoad = reducePageResourceState(idle, { type: EVENTS.REQUEST_STARTED, requestId: "r1" });
  assert.equal(firstLoad.status, STATUS.LOADING_WITHOUT_CACHE);
  assert.equal(shouldRenderFullLoading(firstLoad), true);

  const ready = reducePageResourceState(firstLoad, {
    type: EVENTS.REQUEST_SUCCEEDED,
    requestId: "r1",
    page: { total: 1, pageEntries: [{ id: "entry_1" }] }
  });
  assert.equal(ready.status, STATUS.READY);

  const refresh = reducePageResourceState(ready, { type: EVENTS.REQUEST_STARTED, requestId: "r2" });
  assert.equal(refresh.status, STATUS.REFRESHING_WITH_CACHE);
  assert.equal(hasDisplayPage(refresh), true);
  assert.equal(shouldRenderFullLoading(refresh), false);
});

test("page resource state machine keeps cached page on request failure", () => {
  const ready = createPageResourceState({
    key: "company",
    page: { total: 1, pageEntries: [{ id: "entry_1" }] }
  });
  const failed = reducePageResourceState(ready, {
    type: EVENTS.REQUEST_FAILED,
    requestId: "r1",
    error: new Error("timeout")
  });

  assert.equal(failed.status, STATUS.ERROR_WITH_CACHE);
  assert.equal(failed.page.pageEntries[0].id, "entry_1");
  assert.equal(hasDisplayPage(failed), true);
});

test("page resource state machine marks empty result separately from loading", () => {
  const loaded = reducePageResourceState(createPageResourceState(), {
    type: EVENTS.REQUEST_SUCCEEDED,
    page: { total: 0, pageEntries: [] }
  });

  assert.equal(loaded.status, STATUS.EMPTY);
  assert.equal(shouldRenderFullLoading(loaded), false);
});
