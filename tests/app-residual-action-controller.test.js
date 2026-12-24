const test = require("node:test");
const assert = require("node:assert/strict");
const { create } = require("../frontend/app-residual-action-controller.js");

test("app residual action controller opens person ingest form", () => {
  let focused = "";
  let switched = "";
  let rendered = false;
  const elements = {
    "#personNameIngestInput": {
      value: "旧姓名",
      focus() {
        focused = "person";
      }
    },
    "#companyNameIngestInput": {
      value: "旧公司",
      focus() {
        focused = "company";
      }
    },
    "#researchReportNameInput": {
      value: "旧行业",
      focus() {
        focused = "industry";
      }
    }
  };
  const controller = create({
    $: (selector) => elements[selector] || null,
    syncIngestForms: () => {},
    switchView: (view) => {
      switched = view;
    },
    render: () => {
      rendered = true;
    }
  });

  controller.openIngestForType("人物");

  assert.equal(elements["#personNameIngestInput"].value, "");
  assert.equal(elements["#companyNameIngestInput"].value, "旧公司");
  assert.equal(switched, "ingest");
  assert.equal(rendered, true);
  assert.equal(focused, "person");
});

test("residual action controller prepares wiki lint remediation instead of ingest research", async () => {
  let posted = null;
  let backendAvailable = null;
  let lintApplied = null;
  let invalidated = false;
  let hydrated = false;
  let rendered = false;
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {},
    appViewModel: { setBackendAvailable: (value) => { backendAvailable = value; } },
    adminViewModel: {
      applyWikiLintStatus: (payload, options) => { lintApplied = { payload, options }; },
      invalidateWikiLintStatus: () => { invalidated = true; },
      setModelTestResult: () => {}
    },
    postJsonWithNetworkRetry: async (route, body) => {
      posted = { route, body };
      return { ok: true, state: { lintFindings: [{ id: "finding1", status: "awaiting_review" }] } };
    },
    hydrateWikiLintStatus: async () => { hydrated = true; },
    render: () => { rendered = true; }
  });

  await controller.researchWikiLintFinding("finding1");

  assert.deepEqual(posted, {
    route: "/api/wiki-lint/remediation/prepare",
    body: { findingId: "finding1", actor: "前端 AI 补全" }
  });
  assert.equal(lintApplied.payload.lintFindings[0].id, "finding1");
  assert.equal(lintApplied.options.replaceState, true);
  assert.equal(invalidated, true);
  assert.equal(hydrated, true);
  assert.equal(backendAvailable, true);
  assert.equal(rendered, true);
});


test("repair UI distinguishes queued work and admission failures without reporting the backend offline", async () => {
  for (const [payload, ok, phrase] of [
    [{ scheduled: [{ ok: true, queued: true }] }, true, "已排队"],
    [{ scheduled: [{ ok: false, error: "需要恢复历史任务" }] }, false, "未能排队"],
    [{ scheduled: [{ ok: true, reason: "retry_exhausted" }] }, false, "重试上限"],
    [{ blocked: [{ reason: "routing_unavailable" }] }, false, "核验"]
  ]) {
    let message, available;
    const controller = create({ apiBase: "/", apiClient: {},
      appViewModel: { setBackendAvailable: value => { available = value; } },
      adminViewModel: { setModelTestResult: value => { message = value; } },
      postJsonWithNetworkRetry: async () => ({ ok: true, ...payload }), hydrateWikiLintStatus: async () => {}, render: () => {} });
    await controller.researchWikiLintFinding("f");
    assert.equal(available, true); assert.equal(message.ok, ok); assert.ok((message.message || message.error).includes(phrase));
  }
});
