const test = require("node:test");
const assert = require("node:assert/strict");

global.window = global;
const { create } = require("../frontend/status-view-model.js");

test("status view model owns hydration state", () => {
  const viewModel = create({ nowIso: () => "2026-06-26T10:00:00.000Z" });

  assert.equal(viewModel.shouldHydrate({ apiBase: "http://localhost:1234" }), true);

  viewModel.beginHydration();
  assert.equal(viewModel.getHydrationResource().status, "loading");
  assert.deepEqual(viewModel.getState(), {
    status: null,
    operations: null,
    operationFilter: { source: "", state: "" },
    loading: true,
    error: "",
    hydratedAt: ""
  });
  assert.equal(viewModel.shouldHydrate({ apiBase: "http://localhost:1234" }), false);

  viewModel.applyPayload({
    status: { ok: true },
    operations: { runs: [] }
  });
  assert.equal(viewModel.getHydrationResource().status, "ready");

  assert.deepEqual(viewModel.getState(), {
    status: { ok: true },
    operations: { runs: [] },
    operationFilter: { source: "", state: "" },
    loading: false,
    error: "",
    hydratedAt: "2026-06-26T10:00:00.000Z"
  });
  assert.equal(viewModel.shouldHydrate({ apiBase: "http://localhost:1234" }), false);
  assert.equal(viewModel.shouldHydrate({ apiBase: "http://localhost:1234", refresh: true }), true);
});

test("status view model records hydration errors without dropping previous data", () => {
  const viewModel = create({ nowIso: () => "2026-06-26T10:00:00.000Z" });
  viewModel.applyPayload({ status: { ok: true }, operations: { runs: [] } });
  viewModel.beginHydration();
  viewModel.failHydration(new Error("network failed"));

  assert.equal(viewModel.getState().status.ok, true);
  assert.equal(viewModel.getHydrationResource().status, "error");
  assert.equal(viewModel.getState().loading, false);
  assert.equal(viewModel.getState().error, "network failed");
});

test("status view model owns operation filters and preserves loaded details", () => {
  const viewModel = create();
  viewModel.applyPayload({
    status: { ok: true },
    operations: {
      runs: [{ id: "job:1", state: "running", events: [], metrics: {} }]
    }
  });
  viewModel.setOperationFilter({ source: "job", state: "active" });
  viewModel.applyOperationRun({
    id: "job:1",
    state: "running",
    events: [{ message: "完整进度" }],
    metrics: { version: 2 }
  });
  viewModel.setOperationActionState("job:1", {
    actionId: "cancel_job:1",
    status: "success",
    message: "终止请求已发送"
  });
  viewModel.applyPayload({
    status: { ok: true },
    operations: {
      runs: [{ id: "job:1", state: "completed", events: [], metrics: {} }]
    }
  });

  const state = viewModel.getState();
  assert.deepEqual(state.operationFilter, { source: "job", state: "active" });
  assert.equal(state.operations.runs[0].state, "completed");
  assert.equal(state.operations.runs[0].detailLoaded, true);
  assert.deepEqual(state.operations.runs[0].events, [{ message: "完整进度" }]);
  assert.deepEqual(state.operations.runs[0].metrics, { version: 2 });
  assert.deepEqual(state.operations.runs[0].actionState, {
    actionId: "cancel_job:1",
    status: "success",
    message: "终止请求已发送"
  });
});
