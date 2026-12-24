const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/financing-radar-view-model.js");

test("financing radar view model derives fallback render state", () => {
  const vm = create({
    getState: () => ({
      financingRadar: {
        candidates: [{ id: "candidate_1" }],
        runs: [{ id: "run_1" }]
      }
    }),
    getRuntimeConfig: () => ({ financingRadar: { enabled: "1" } })
  });

  const renderState = vm.getRenderState();
  assert.equal(renderState.status.config.enabled, "1");
  assert.equal(renderState.status.candidates.length, 1);
  assert.equal(renderState.status.runs.length, 1);
  assert.equal(renderState.hydrating, false);
  assert.equal(vm.shouldHydrate({ currentView: "radar", apiBase: "/api" }), true);
});

test("financing radar view model owns hydration and action state", () => {
  let runtimeConfig = { financingRadar: { enabled: "0" } };
  const vm = create({
    getRuntimeConfig: () => runtimeConfig,
    setRuntimeConfig: (next) => { runtimeConfig = next; }
  });

  vm.beginHydration();
  assert.equal(vm.getRenderState().hydrating, true);
  assert.equal(vm.getHydrationResource().status, "loading");
  vm.applyHydratedStatus({ config: { enabled: "1" }, candidates: [], runs: [], metrics: {} });
  assert.equal(vm.getHydrationResource().status, "ready");
  assert.equal(vm.getRenderState().status.config.enabled, "1");
  assert.equal(runtimeConfig.financingRadar.enabled, "1");
  assert.equal(vm.shouldHydrate({ currentView: "radar", apiBase: "/api" }), false);

  vm.beginAction("scan");
  assert.deepEqual(vm.getRenderState().actionResult, { pending: true, action: "scan" });
  vm.applyActionStatus({ config: { enabled: "1" }, message: "扫描完成" });
  assert.deepEqual(vm.getRenderState().actionResult, { ok: true, message: "扫描完成" });
  vm.failAction(new Error("失败"));
  assert.deepEqual(vm.getRenderState().actionResult, { ok: false, error: "失败" });
});

test("financing radar view model accepts blocked filter", () => {
  const vm = create();

  vm.setRadarFilter("blocked");

  assert.equal(vm.getRenderState().radarFilter, "blocked");
});
test("committed action with status refresh warning preserves the previous candidate list", () => {
  const vm = create();
  vm.applyHydratedStatus({ candidates: [{ id: "existing" }], runs: [], config: {} });
  vm.applyActionStatus({ ok: true, message: "来源已保存", receipt: { id: "receipt" },
    warnings: [{ code: "MANUAL_EVIDENCE_STATUS_REFRESH_FAILED" }] });
  const result = vm.getRenderState();
  assert.equal(result.status.candidates[0].id, "existing");
  assert.equal(result.actionResult.ok, true); assert.match(result.actionResult.message, /列表暂保留上次结果/);
});
