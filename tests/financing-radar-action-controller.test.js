const assert = require("node:assert/strict");
const test = require("node:test");
const { create: createViewModel } = require("../frontend/financing-radar-view-model.js");
const { create: createController } = require("../frontend/financing-radar-action-controller.js");

test("recovery action submits its task identity and observed revision", async () => {
  let body;
  const controller = createController({
    apiBase: "http://localhost", financingRadarViewModel: createViewModel(),
    apiClient: { postJson: async (_path, payload) => { body = payload; return { ok: true }; } }
  });
  await controller.runFinancingRadarAction("retry-recovery", "", { taskId: "recovery-id", expectedRevision: 8 });
  assert.equal(body.taskId, "recovery-id");
  assert.equal(body.expectedRevision, 8);
  assert.equal(body.action, "retry-recovery");
});

test("a recovery conflict returned with HTTP success is shown as failure", async () => {
  const viewModel = createViewModel();
  const controller = createController({
    apiBase: "http://localhost", financingRadarViewModel: viewModel,
    apiClient: { postJson: async () => ({ ok: false, error: "恢复记录已变化，请刷新" }) }
  });
  await controller.runFinancingRadarAction("retry-recovery", "", { taskId: "recovery-id", expectedRevision: 0 });
  assert.equal(viewModel.getRenderState().actionResult.ok, false);
  assert.match(viewModel.getRenderState().actionResult.error, /请刷新/);
});

test("notification reconciliation submits the observed durable record version", async () => {
  let body;
  const controller = createController({
    apiBase: "http://localhost", financingRadarViewModel: createViewModel(),
    apiClient: { postJson: async (_path, payload) => { body = payload; return { ok: true }; } }
  });
  await controller.runFinancingRadarAction("retry-notification-after-verification", "", {
    notifyKey: "job:one", expectedRevision: 4
  });
  assert.equal(body.notifyKey, "job:one");
  assert.equal(body.expectedRevision, 4);
  assert.equal(body.action, "retry-notification-after-verification");
});

test("financing radar action controller saves config", async () => {
  let runtimeConfig = {};
  let posted = null;
  let auditHydrated = false;
  let renderCount = 0;
  const viewModel = createViewModel({
    getRuntimeConfig: () => runtimeConfig,
    setRuntimeConfig: (next) => { runtimeConfig = next; }
  });
  const controller = createController({
    apiBase: "http://localhost",
    apiClient: {
      async postJson(route, body) {
        posted = { route, body };
        return { config: { enabled: true }, message: "ok" };
      }
    },
    financingRadarViewModel: viewModel,
    hydrateAuditEvents: async () => { auditHydrated = true; },
    renderFinancingRadar: () => { renderCount += 1; },
    readInputValue: (selector) => selector === "#radarEnabledInput"
  });

  await controller.saveFinancingRadarConfig();

  assert.equal(posted.route, "/api/financing-radar/config");
  assert.equal(posted.body.financingRadar.enabled, true);
  assert.equal(runtimeConfig.financingRadar.enabled, true);
  assert.equal(auditHydrated, true);
  assert.equal(renderCount, 2);
});

test("financing radar action controller runs candidate action", async () => {
  let posted = null;
  const viewModel = createViewModel();
  const controller = createController({
    apiBase: "http://localhost",
    apiClient: {
      async postJson(route, body) {
        posted = { route, body };
        return { ok: true };
      }
    },
    financingRadarViewModel: viewModel,
    hydrateAuditEvents: async () => {},
    renderFinancingRadar: () => {}
  });

  await controller.runFinancingRadarAction("retry-candidate", "candidate_1");

  assert.deepEqual(posted, {
    route: "/api/financing-radar/action",
    body: { actor: "融资雷达管理页", action: "retry-candidate", candidateId: "candidate_1" }
  });
});

test("financing radar action controller submits manual evidence urls", async () => {
  let posted = null;
  const viewModel = createViewModel();
  const textarea = { value: "https://example.com/a\nhttps://example.com/b" };
  const root = {
    querySelector(selector) {
      return selector === '[data-radar-evidence-urls="candidate_1"]' ? textarea : null;
    }
  };
  const originalDocument = global.document;
  global.document = {
    querySelector(selector) {
      return selector === "#financingRadarView" ? root : null;
    }
  };
  try {
    const controller = createController({
      apiBase: "http://localhost",
      apiClient: {
        async postJson(route, body) {
          posted = { route, body };
          return { ok: true };
        }
      },
      financingRadarViewModel: viewModel,
      hydrateAuditEvents: async () => {},
      renderFinancingRadar: () => {}
    });

    await controller.runFinancingRadarAction("submit-evidence-urls", "candidate_1");
  } finally {
    global.document = originalDocument;
  }

  assert.deepEqual(posted, {
    route: "/api/financing-radar/action",
    body: {
      actor: "融资雷达管理页",
      action: "submit-evidence-urls",
      candidateId: "candidate_1",
      urlText: "https://example.com/a\nhttps://example.com/b"
    }
  });
});

test("financing radar action controller requests reevaluation without resubmitting urls", async () => {
  let posted = null;
  const controller = createController({
    apiBase: "http://localhost",
    apiClient: {
      async postJson(route, body) {
        posted = { route, body };
        return { ok: true };
      }
    },
    financingRadarViewModel: createViewModel(),
    hydrateAuditEvents: async () => {},
    renderFinancingRadar: () => {}
  });

  await controller.runFinancingRadarAction("reevaluate-evidence", "candidate_1");

  assert.deepEqual(posted, {
    route: "/api/financing-radar/action",
    body: { actor: "融资雷达管理页", action: "reevaluate-evidence", candidateId: "candidate_1" }
  });
});
