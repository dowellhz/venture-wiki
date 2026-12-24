const assert = require("node:assert/strict");
const test = require("node:test");
const { STATUS, EVENTS } = require("../frontend/page-resource-state-machine.js");
const { createPageResourceStore } = require("../frontend/page-resource-store.js");

test("page resource store ignores stale responses without changing current page", () => {
  let tick = 0;
  const store = createPageResourceStore({ nowIso: () => `t${++tick}` });
  const first = store.begin("company:1", { route: { type: "公司", page: 1 } });
  const second = store.begin("company:1", { route: { type: "公司", page: 1 } });

  assert.equal(store.isCurrent("company:1", first.requestId), false);
  assert.equal(store.isCurrent("company:1", second.requestId), true);

  const ignored = store.resolve("company:1", { total: 1, pageEntries: [{ id: "old" }] }, { requestId: first.requestId });
  assert.equal(ignored.lastEvent, EVENTS.REQUEST_IGNORED);
  assert.equal(store.get("company:1").status, STATUS.LOADING_WITHOUT_CACHE);

  store.resolve("company:1", { total: 1, pageEntries: [{ id: "new" }] }, { requestId: second.requestId });
  assert.equal(store.get("company:1").status, STATUS.READY);
  assert.equal(store.get("company:1").page.pageEntries[0].id, "new");
});
test("page resource store refreshes with cached page instead of loading", () => {
  const store = createPageResourceStore();
  const first = store.begin("company:1", { route: { type: "公司", page: 1 } });
  const page = { total: 1, pageEntries: [{ id: "cached" }] };
  store.resolve("company:1", page, { requestId: first.requestId });

  const refresh = store.begin("company:1", { route: { type: "公司", page: 1 } });

  assert.equal(refresh.status, STATUS.REFRESHING_WITH_CACHE);
  assert.equal(refresh.page, page);
});
