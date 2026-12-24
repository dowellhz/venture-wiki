const assert = require("node:assert/strict");
const test = require("node:test");
const { create: createAdminVm } = require("../frontend/admin-view-model.js");
const { create: createAdminActions } = require("../frontend/admin-action-controller.js");

test("admin action controller saves company taxonomy", () => {
  let state = { companyTaxonomy: [] };
  let saved = null;
  let rendered = false;
  const adminViewModel = createAdminVm({
    getState: () => state,
    setState: (next) => { state = next; }
  });
  const controller = createAdminActions({
    getState: () => state,
    setState: (next) => { state = next; },
    adminViewModel,
    runtimeConfigController: {},
    readCompanyTaxonomyText: () => JSON.stringify([{ level1: "AI", level2: ["模型"] }]),
    normalizeCompanyTaxonomy: (value) => value,
    saveState: () => { saved = true; },
    render: () => { rendered = true; }
  });

  controller.saveCompanyTaxonomy();

  assert.deepEqual(state.companyTaxonomy, [{ level1: "AI", level2: ["模型"] }]);
  assert.equal(adminViewModel.getTaxonomyEditorMessage(), "已保存 1 个一级类目");
  assert.equal(saved, true);
  assert.equal(rendered, true);
});

test("admin action controller records taxonomy parse failures", () => {
  let renderedAdmin = false;
  const adminViewModel = createAdminVm();
  const controller = createAdminActions({
    adminViewModel,
    runtimeConfigController: {},
    readCompanyTaxonomyText: () => "{bad",
    renderAdmin: () => { renderedAdmin = true; }
  });

  controller.saveCompanyTaxonomy();

  assert.match(adminViewModel.getTaxonomyEditorMessage(), /^保存失败：/);
  assert.equal(renderedAdmin, true);
});

test("admin action controller runs wiki lint and refreshes status", async () => {
  let state = { lintFindings: [{ id: "old" }] };
  let auditHydrated = false;
  let lintHydrated = false;
  let renderedAdminCount = 0;
  const adminViewModel = createAdminVm({
    getState: () => state,
    setState: (next) => { state = next; }
  });
  const controller = createAdminActions({
    apiBase: "http://localhost",
    apiClient: {
      async postJson(route, body) {
        assert.equal(route, "/api/wiki-lint/run");
        assert.deepEqual(body, { actor: "前端手动检查" });
        return {
          findings: [{ id: "new" }],
          state: {
            lintExecutions: [{ id: "exec" }],
            lintRuns: [{ id: "run" }]
          }
        };
      }
    },
    getState: () => state,
    setState: (next) => { state = next; },
    adminViewModel,
    runtimeConfigController: {},
    hydrateAuditEvents: async () => { auditHydrated = true; },
    hydrateWikiLintStatus: async () => { lintHydrated = true; },
    renderAdmin: () => { renderedAdminCount += 1; }
  });

  await controller.runWikiLint();

  assert.deepEqual(state.lintFindings, [{ id: "new" }]);
  assert.deepEqual(state.lintExecutions, [{ id: "exec" }]);
  assert.deepEqual(state.lintRuns, [{ id: "run" }]);
  assert.equal(auditHydrated, true);
  assert.equal(lintHydrated, true);
  assert.equal(renderedAdminCount, 2);
});

test("admin action controller saves wiki lint remediation config with existing fields", async () => {
  let state = {
    lintConfig: {
      mode: "review-first",
      autoApplyKinds: ["rebuild_citations"],
      remediationEnabled: false,
      remediationAutoApply: false
    }
  };
  let posted = null;
  let rendered = false;
  let auditHydrated = false;
  const adminViewModel = createAdminVm({
    getState: () => state,
    setState: (next) => { state = next; }
  });
  const controller = createAdminActions({
    apiBase: "http://localhost",
    apiClient: {
      async postJson(route, body) {
        posted = { route, body };
        return { lintConfig: { ...body, actor: undefined } };
      }
    },
    getState: () => state,
    setState: (next) => { state = next; },
    adminViewModel,
    runtimeConfigController: {},
    hydrateAuditEvents: async () => { auditHydrated = true; },
    render: () => { rendered = true; }
  });

  await controller.setWikiLintRemediationConfig("remediationEnabled", "1");

  assert.equal(posted.route, "/api/wiki-lint/config");
  assert.deepEqual(posted.body, {
    mode: "review-first",
    autoApplyKinds: ["rebuild_citations"],
    remediationEnabled: true,
    remediationAutoApply: false,
    actor: "前端配置"
  });
  assert.equal(state.lintConfig.remediationEnabled, true);
  assert.equal(auditHydrated, true);
  assert.equal(rendered, true);
});

test("admin action controller applies wiki lint finding candidate", async () => {
  let state = { lintFindings: [{ id: "finding1" }] };
  let posted = null;
  let auditHydrated = false;
  let lintHydrated = false;
  let rendered = false;
  const adminViewModel = createAdminVm({
    getState: () => state,
    setState: (next) => { state = next; }
  });
  const controller = createAdminActions({
    apiBase: "http://localhost",
    apiClient: {
      async postJson(route, body) {
        posted = { route, body };
        return { state: { lintFindings: [{ id: "finding1", status: "resolved" }] } };
      }
    },
    getState: () => state,
    setState: (next) => { state = next; },
    adminViewModel,
    runtimeConfigController: {},
    hydrateAuditEvents: async () => { auditHydrated = true; },
    hydrateWikiLintStatus: async () => { lintHydrated = true; },
    render: () => { rendered = true; }
  });

  await controller.applyWikiLintFinding("finding1", "rebuild_citations");

  assert.deepEqual(posted, {
    route: "/api/wiki-lint/apply",
    body: { findingId: "finding1", candidateId: "rebuild_citations", actor: "前端手动应用" }
  });
  assert.equal(state.lintFindings[0].status, "resolved");
  assert.equal(auditHydrated, true);
  assert.equal(lintHydrated, true);
  assert.equal(rendered, true);
});

test("admin action controller applies wiki lint remediation patch", async () => {
  let state = { lintFindings: [{ id: "finding1" }] };
  let posted = null;
  let auditHydrated = false;
  let lintHydrated = false;
  let rendered = false;
  const adminViewModel = createAdminVm({
    getState: () => state,
    setState: (next) => { state = next; }
  });
  const controller = createAdminActions({
    apiBase: "http://localhost",
    apiClient: {
      async postJson(route, body) {
        posted = { route, body };
        return { state: { lintFindings: [{ id: "finding1", status: "resolved" }] } };
      }
    },
    getState: () => state,
    setState: (next) => { state = next; },
    adminViewModel,
    runtimeConfigController: {},
    hydrateAuditEvents: async () => { auditHydrated = true; },
    hydrateWikiLintStatus: async () => { lintHydrated = true; },
    render: () => { rendered = true; }
  });

  await controller.applyWikiLintRemediation("finding1");

  assert.deepEqual(posted, {
    route: "/api/wiki-lint/remediation/apply",
    body: { findingId: "finding1", actor: "前端应用 AI 修补" }
  });
  assert.equal(state.lintFindings[0].status, "resolved");
  assert.equal(auditHydrated, true);
  assert.equal(lintHydrated, true);
  assert.equal(rendered, true);
});

test("admin action controller subscribes weekly financing email from clicked form", async () => {
  const originalDocument = global.document;
  const adminViewModel = createAdminVm();
  let posted = null;
  let renderedAdmin = false;
  const scopedInput = { value: "reader@example.com" };
  const staleInput = { value: "" };
  const button = {
    textContent: "订阅",
    disabled: false,
    closest: () => ({ querySelector: () => scopedInput })
  };
  global.document = { querySelector: () => staleInput };
  const controller = createAdminActions({
    apiBase: "http://localhost",
    apiClient: {
      async postJson(route, body) {
        posted = { route, body };
        return { ok: true, email: body.email };
      }
    },
    adminViewModel,
    runtimeConfigController: {},
    renderAdmin: () => { renderedAdmin = true; }
  });

  try {
    await controller.subscribeWeeklyFinancingEmail(button);
  } finally {
    global.document = originalDocument;
  }

  assert.deepEqual(posted, {
    route: "/api/weekly-financing/subscribe",
    body: { email: "reader@example.com", source: "weekly-directory" }
  });
  assert.equal(scopedInput.value, "");
  assert.equal(adminViewModel.getModelTestResult().message, "已订阅速递：reader@example.com");
  assert.equal(renderedAdmin, true);
});

test("fact audit review submits the rendered version and refreshes a conflicting result without claiming success", async () => {
  const calls = [];
  const adminViewModel = createAdminVm();
  const controller = createAdminActions({ apiBase: "http://local", apiClient: { postJson: async (url, body) => {
    calls.push({ url, body }); return { ok: false, error: "审计发现已变化" };
  } }, adminViewModel, runtimeConfigController: {}, hydrateWikiLintStatus: async () => calls.push("refresh") });
  await controller.reviewFactAuditFinding({ dataset: { factAuditReview: "lint_fact_audit_e", action: "acknowledge", jobId: "rendered-job", inputRevision: "rendered-input", reviewVersion: "2" },
    closest: () => ({ querySelector: () => ({ value: "核对来源" }) }) });
  assert.equal(calls[0].url, "/api/wiki-lint/fact-audit/review");
  assert.deepEqual(calls[0].body.expected, { jobId: "rendered-job", inputRevision: "rendered-input", reviewVersion: 2 });
  assert.equal(calls[1], "refresh");
  assert.equal(adminViewModel.getModelTestResult().ok, false);
});

test("audit page controller uses keyset cursor and preserves lint findings", async () => {
  let state = { lintFindings: [{ id: "existing" }] };
  const adminViewModel = createAdminVm({ getState: () => state, setState: value => { state = value; } });
  const page = { items: [{ entryId: "next" }], observedAt: "observed", hasMore: false };
  const controller = createAdminActions({ apiBase: "local", adminViewModel, runtimeConfigController: {}, apiClient: {
    requestJson: async url => { assert.equal(url, "/api/wiki-lint/status?auditAfterEntryId=e%26x"); return { ok: true, factAudit: page }; }
  } });
  await controller.loadFactAuditPage("e&x");
  assert.deepEqual(state.factAudit, page);
  assert.deepEqual(state.lintFindings, [{ id: "existing" }]);
});

test("repair pagination preserves findings and audit state and retains its previous page on read failure", async () => {
  let state = { lintFindings: [{ id: "existing" }], factAudit: { items: ["audit"] } }, fail = false;
  const adminViewModel = createAdminVm({ getState: () => state, setState: value => { state = value; } });
  const page = { items: [{ findingId: "next" }], observedAt: "observed", hasMore: false };
  const controller = createAdminActions({ apiBase: "local", adminViewModel, runtimeConfigController: {}, apiClient: {
    requestJson: async url => {
      assert.equal(url, "/api/wiki-lint/status?repairAfterFindingId=f%26x");
      if (fail) throw new Error("offline");
      return { ok: true, remediation: page };
    }
  } });
  await controller.loadRemediationPage("f&x"); fail = true; await controller.loadRemediationPage("f&x");
  assert.deepEqual(state.remediation, page); assert.deepEqual(state.factAudit, { items: ["audit"] });
  assert.deepEqual(state.lintFindings, [{ id: "existing" }]);
});
