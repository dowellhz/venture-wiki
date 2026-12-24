const test = require("node:test");
const assert = require("node:assert/strict");

global.window = global;
const { create: createStatusViewModel } = require("../frontend/status-view-model.js");
const { create: createStatusController } = require("../frontend/status-controller.js");

test("status controller hydrates status page data and rerenders current status view", async () => {
  const renders = [];
  const auditRenders = [];
  const requested = [];
  const viewModel = createStatusViewModel({ nowIso: () => "2026-06-26T10:00:00.000Z" });
  const controller = createStatusController({
    apiBase: "http://localhost:1234",
    apiClient: {
      async requestJson(route) {
        requested.push(route);
        if (route === "/api/system-status") return { process: { pid: 1 } };
        if (route === "/api/operations?limit=100") return { runs: [] };
        throw new Error(`unexpected route ${route}`);
      }
    },
    statusViewModel: viewModel,
    statusView: {
      renderStatusView(payload) {
        renders.push(payload);
      }
    },
    adminView: {
      renderAuditTrail(payload) {
        auditRenders.push(payload);
      }
    },
    getAuditEvents: () => [{ type: "state.write" }],
    getCurrentView: () => "status"
  });

  await controller.hydrate();

  assert.deepEqual(requested, [
    "/api/system-status",
    "/api/operations?limit=100"
  ]);
  assert.equal(renders.length, 2);
  assert.equal(renders[0].loading, true);
  assert.equal(renders[1].loading, false);
  assert.deepEqual(renders[1].status, { process: { pid: 1 } });
  assert.deepEqual(renders[1].operations, { runs: [] });
  assert.equal(auditRenders.length, 1);
  assert.deepEqual(auditRenders[0].auditEvents, [{ type: "state.write" }]);
});

test("status controller renders failure state when status hydration fails", async () => {
  const renders = [];
  const viewModel = createStatusViewModel();
  const controller = createStatusController({
    apiBase: "http://localhost:1234",
    apiClient: {
      async requestJson(_route) {
        throw new Error("status unavailable");
      }
    },
    statusViewModel: viewModel,
    statusView: {
      renderStatusView(payload) {
        renders.push(payload);
      }
    },
    getCurrentView: () => "status"
  });

  await controller.hydrate();

  assert.equal(renders.at(-1).loading, false);
  assert.equal(renders.at(-1).error, "status unavailable");
});

test("status controller uses adaptive refresh only while status view is active", async () => {
  const timers = [];
  const requests = [];
  let currentView = "status";
  const viewModel = createStatusViewModel();
  const controller = createStatusController({
    apiBase: "http://localhost:1234",
    apiClient: {
      async requestJson(route) {
        requests.push(route);
        if (route === "/api/system-status") return { ok: true };
        return { runs: [{ id: "job:1", state: "running" }] };
      }
    },
    statusViewModel: viewModel,
    statusView: { renderStatusView() {} },
    getCurrentView: () => currentView,
    setTimer: (callback, delay) => {
      const timer = { callback, delay };
      timers.push(timer);
      return timer;
    },
    clearTimer: () => {}
  });

  await controller.hydrate();

  assert.equal(timers.at(-1).delay, 5000);
  await timers.at(-1).callback();
  assert.equal(requests.filter((route) => route === "/api/operations?limit=100").length, 2);

  currentView = "wiki";
  await timers.at(-1).callback();
  assert.equal(requests.filter((route) => route === "/api/operations?limit=100").length, 2);
});

test("status controller treats a resident worker process as idle polling", () => {
  const timers = [];
  const viewModel = createStatusViewModel();
  viewModel.applyPayload({
    status: { ok: true },
    operations: {
      runs: [{
        id: "financing_radar:worker-1",
        kind: "worker_process",
        state: "running"
      }]
    }
  });
  const controller = createStatusController({
    apiBase: "http://localhost:1234",
    apiClient: { requestJson: async () => ({}) },
    statusViewModel: viewModel,
    statusView: { renderStatusView() {} },
    getCurrentView: () => "status",
    setTimer: (callback, delay) => {
      timers.push({ callback, delay });
      return timers.at(-1);
    },
    clearTimer: () => {}
  });

  controller.render();

  assert.equal(timers.at(-1).delay, 30000);
});

test("status controller loads an authoritative operation detail once", async () => {
  const requested = [];
  const replaced = [];
  const viewModel = createStatusViewModel();
  viewModel.applyPayload({
    status: { ok: true },
    operations: { runs: [{ id: "job:job_1", state: "completed" }] }
  });
  const controller = createStatusController({
    apiBase: "http://localhost:1234",
    apiClient: {
      async requestJson(route) {
        requested.push(route);
        return {
          run: {
            id: "job:job_1",
            state: "completed",
            events: [{ message: "完整事件" }]
          }
        };
      }
    },
    statusViewModel: viewModel,
    statusView: {
      renderStatusView() {},
      replaceOperationRun(payload) {
        replaced.push(payload.run);
      }
    },
    getCurrentView: () => "status"
  });

  await controller.loadOperationDetail("job:job_1");
  await controller.loadOperationDetail("job:job_1");

  assert.deepEqual(requested, ["/api/operations/job%3Ajob_1"]);
  assert.equal(replaced.length, 1);
  assert.equal(viewModel.getState().operations.runs[0].detailLoaded, true);
  assert.equal(viewModel.getState().operations.runs[0].events[0].message, "完整事件");
});

test("status controller updates operation filters without refetching", () => {
  const renders = [];
  const viewModel = createStatusViewModel();
  const controller = createStatusController({
    statusViewModel: viewModel,
    statusView: { renderStatusView: (payload) => renders.push(payload) }
  });

  controller.setOperationFilter("source", "wiki_lint");
  controller.setOperationFilter("state", "attention");

  assert.deepEqual(viewModel.getState().operationFilter, {
    source: "wiki_lint",
    state: "attention"
  });
  assert.equal(renders.length, 2);
});

test("status controller confirms and requests safe job cancellation", async () => {
  const posted = [];
  const confirmations = [];
  const replaced = [];
  const timers = [];
  const viewModel = createStatusViewModel();
  viewModel.applyPayload({
    status: { ok: true },
    operations: {
      runs: [{
        id: "job:job_1",
        title: "知识入库 · 示例公司",
        state: "running",
        actions: [{
          id: "cancel_job:job_1",
          type: "cancel_job",
          targetId: "job_1",
          label: "终止任务"
        }]
      }]
    }
  });
  const controller = createStatusController({
    apiBase: "http://localhost:1234",
    apiClient: {
      async postJson(route, body) {
        posted.push({ route, body });
        return { ok: true, state: "cancel_requested" };
      }
    },
    statusViewModel: viewModel,
    statusView: {
      renderStatusView() {},
      replaceOperationRun(payload) {
        replaced.push(payload.run);
      }
    },
    getCurrentView: () => "status",
    confirmAction: (message) => {
      confirmations.push(message);
      return true;
    },
    setTimer: (callback, delay) => {
      timers.push({ callback, delay });
      return timers.at(-1);
    },
    clearTimer: () => {}
  });

  const result = await controller.cancelOperation("job:job_1");

  assert.equal(result.ok, true);
  assert.match(confirmations[0], /已持久化内容和检查点会保留/);
  assert.deepEqual(posted, [{
    route: "/api/operations/job%3Ajob_1/cancel",
    body: {}
  }]);
  assert.equal(replaced.length, 2);
  assert.equal(timers.at(-1).delay, 1000);
  assert.deepEqual(viewModel.getState().operations.runs[0].actionState, {
    actionId: "cancel_job:job_1",
    status: "success",
    message: "终止请求已发送，正在等待任务安全收尾。"
  });
});

test("status controller keeps cancellation errors visible and respects confirmation", async () => {
  let confirmed = false;
  let posts = 0;
  const viewModel = createStatusViewModel();
  viewModel.applyPayload({
    status: { ok: true },
    operations: {
      runs: [{
        id: "job:job_1",
        title: "后台任务",
        state: "running",
        actions: [{
          id: "cancel_job:job_1",
          type: "cancel_job",
          targetId: "job_1"
        }]
      }]
    }
  });
  const controller = createStatusController({
    apiBase: "http://localhost:1234",
    apiClient: {
      async postJson() {
        posts += 1;
        return { ok: false, error: "任务已经结束" };
      }
    },
    statusViewModel: viewModel,
    statusView: { renderStatusView() {}, replaceOperationRun() {} },
    getCurrentView: () => "status",
    confirmAction: () => confirmed
  });

  assert.equal(await controller.cancelOperation("job:job_1"), null);
  assert.equal(posts, 0);

  confirmed = true;
  assert.equal(await controller.cancelOperation("job:job_1"), null);
  assert.equal(posts, 1);
  assert.deepEqual(viewModel.getState().operations.runs[0].actionState, {
    actionId: "cancel_job:job_1",
    status: "error",
    message: "任务已经结束"
  });
});
