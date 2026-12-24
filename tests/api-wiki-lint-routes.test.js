const assert = require("node:assert/strict");
const test = require("node:test");
const { createApiRouter } = require("../routes/api-router.js");
const { createMockResponse } = require("./helpers/http.js");
const { createApiRouteTestbed } = require("./helpers/api-route.js");

test("api router pages wiki lint status", async () => {
  const testbed = createApiRouteTestbed({
    readState: async () => ({
      lintFindings: [{ id: "f1" }, { id: "f2" }, { id: "f3" }],
      lintExecutions: [{ id: "e1" }, { id: "e2" }],
      lintRuns: [{ id: "r1" }, { id: "r2" }],
      lintConfig: { mode: "review-first" },
      lintHealth: { score: 90 }
    })
  });
  const { payload, res } = await testbed.handle("/api/wiki-lint/status?findingsLimit=2&findingsOffset=1&executionsLimit=1&runsLimit=1");

  assert.equal(res.statusCode, 200);
  assert.deepEqual(payload.lintFindings, [{ id: "f2" }, { id: "f3" }]);
  assert.deepEqual(payload.lintExecutions, [{ id: "e1" }]);
  assert.deepEqual(payload.lintRuns, [{ id: "r1" }]);
  assert.deepEqual(payload.lintPage.findings, { total: 3, limit: 2, offset: 1, hasMore: false });
  assert.equal(payload.lintPage.executions.hasMore, true);
  assert.equal(payload.lintPage.runs.hasMore, true);
});

test("api router reads wiki lint status through postgres store boundary", async () => {
  let readStateCalled = false;
  let storeOptions = null;
  const testbed = createApiRouteTestbed({
    readState: async () => {
      readStateCalled = true;
      return {};
    },
    postgresWikiStore: {
      readLintStatus: async (options) => {
        storeOptions = options;
        return {
          ok: true,
          lintFindings: [{ id: "pg-finding" }],
          lintExecutions: [],
          lintRuns: [],
          lintConfig: {},
          lintHealth: {},
          lintPage: { findings: { total: 1, limit: options.findingsLimit, offset: options.findingsOffset, hasMore: false } }
        };
      }
    }
  });
  const { payload, res } = await testbed.handle("/api/wiki-lint/status?limit=25&offset=5");

  assert.equal(res.statusCode, 200);
  assert.equal(readStateCalled, false);
  assert.deepEqual(storeOptions, { findingsLimit: 25, findingsOffset: 5, executionsLimit: 20, runsLimit: 20 });
  assert.deepEqual(payload.lintFindings, [{ id: "pg-finding" }]);
});

test("api router lets readers inspect lint status but rejects repair actions", async () => {
  let runCalled = false;
  const router = createApiRouter({
    readBodyJson: async () => ({}),
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "reader", role: "user" }) },
    wikiLintService: {
      runLint: async () => {
        runCalled = true;
        return { ok: true };
      }
    }
  });

  const res = createMockResponse();
  await router.handle({ method: "POST", headers: {}, body: {} }, res, new URL("http://localhost/api/wiki-lint/run"));

  assert.equal(res.statusCode, 403);
  assert.equal(JSON.parse(res.body).requiredPermission, "data_repair.manage");
  assert.equal(runCalled, false);
});

test("api router wiki lint run/apply/config routes preserve service contracts", async () => {
  const calls = [];
  const router = createApiRouter({
    readBodyJson: async (req) => req.body,
    readClientState: async () => ({ entries: [] }),
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "admin", role: "admin" }) },
    wikiLintService: {
      runLint: async (payload) => {
        calls.push(["run", payload]);
        return { ok: true, health: { score: 88 }, findings: [] };
      },
      applyFinding: async (payload) => {
        calls.push(["apply", payload]);
        return { ok: true, execution: { id: "lint_exec_1" } };
      },
      applyRemediationPatch: async (payload) => {
        calls.push(["apply-remediation", payload]);
        return { ok: true, execution: { id: "lint_remediation_1", targetId: "entry1" } };
      },
      prepareRemediationPatch: async (payload) => {
        calls.push(["prepare-remediation", payload]);
        return { ok: true, executions: [{ id: "lint_remediation_prepare_1" }] };
      },
      updateConfig: async (payload) => {
        calls.push(["config", payload]);
        return { ok: true, config: payload };
      }
    }
  });

  const runRes = createMockResponse();
  await router.handle({ method: "POST", headers: {}, body: { force: true } }, runRes, new URL("http://localhost/api/wiki-lint/run"));
  assert.equal(JSON.parse(runRes.body).health.score, 88);

  const applyRes = createMockResponse();
  await router.handle({ method: "POST", headers: {}, body: { findingId: "finding_1" } }, applyRes, new URL("http://localhost/api/wiki-lint/apply"));
  const applyPayload = JSON.parse(applyRes.body);
  assert.equal(applyPayload.ok, true);
  assert.equal(applyPayload.execution.id, "lint_exec_1");
  assert.equal(applyPayload.lint.health.score, 88);
  assert.deepEqual(applyPayload.state.entries, []);
  assert.deepEqual(applyPayload.state.personDuplicateReviewQueue, []);
  assert.equal(applyPayload.state.personDuplicateReviewSummary, null);
  assert.equal(applyPayload.state.__core, true);

  const applyRemediationRes = createMockResponse();
  await router.handle({ method: "POST", headers: {}, body: { findingId: "finding_2" } }, applyRemediationRes, new URL("http://localhost/api/wiki-lint/remediation/apply"));
  assert.equal(JSON.parse(applyRemediationRes.body).execution.id, "lint_remediation_1");

  const prepareRemediationRes = createMockResponse();
  await router.handle({ method: "POST", headers: {}, body: { findingId: "finding_3" } }, prepareRemediationRes, new URL("http://localhost/api/wiki-lint/remediation/prepare"));
  assert.equal(JSON.parse(prepareRemediationRes.body).executions[0].id, "lint_remediation_prepare_1");

  const configRes = createMockResponse();
  await router.handle({ method: "POST", headers: {}, body: { mode: "review-first" } }, configRes, new URL("http://localhost/api/wiki-lint/config"));
  assert.deepEqual(JSON.parse(configRes.body).config, { mode: "review-first" });

  assert.deepEqual(calls, [
    ["run", { force: true }],
    ["apply", { findingId: "finding_1" }],
    ["run", { actor: "wiki.lint.apply" }],
    ["apply-remediation", { findingId: "finding_2" }],
    ["run", { actor: "wiki.lint.remediation.apply", aiReview: false, remediate: false, entryIds: ["entry1"] }],
    ["prepare-remediation", { findingId: "finding_3" }],
    ["config", { mode: "review-first" }]
  ]);
});

test("fact audit review route checks manage permission and uses the authenticated actor", async () => {
  let called = 0;
  for (const role of ["user", "admin"]) {
    const bed = createApiRouteTestbed({ authService: { requireAuth: async () => ({ username: "actual", role }) }, readBodyJson: async req => req.body,
      wikiLintService: { reviewFactAuditFinding: async (payload, context) => {
        called++;
        assert.equal(context.actor, "actual");
        assert.equal(payload.action, "acknowledge");
        return { ok: true };
      } } });
    const result = await bed.handle("/api/wiki-lint/fact-audit/review", { method: "POST", body: { action: "acknowledge", actor: "forged" } });
    assert.equal(result.res.statusCode, role === "admin" ? 200 : 403);
  }
  assert.equal(called, 1);
});

test("lint status carries bounded audit observations and propagates observation failure", async () => {
  let fail = false;
  const bed = createApiRouteTestbed({ authService: { requireAuth: async () => ({ username: "reader", role: "user" }) },
    postgresWikiStore: { readLintStatus: async () => ({ ok: true }), readFactAuditStatusSnapshot: async options => {
      assert.deepEqual(options, { afterEntryId: "entry", limit: 100 });
      if (fail) throw new Error("observation unavailable");
      return { observedAt: "2026-09-29T00:00:00Z", items: [], hasMore: false, nextCursor: "" };
    } } });
  const result = await bed.handle("/api/wiki-lint/status?auditAfterEntryId=entry&auditLimit=999");
  assert.deepEqual(result.payload.factAudit.items, []);
  fail = true;
  await assert.rejects(bed.handle("/api/wiki-lint/status?auditAfterEntryId=entry&auditLimit=999"), /observation unavailable/);
});

test("lint status exposes bounded repair observations and propagates read failures", async () => {
  let fail = false;
  const bed = createApiRouteTestbed({ authService: { requireAuth: async () => ({ username: "reader", role: "user" }) },
    postgresWikiStore: { readLintStatus: async () => ({ ok: true }), readRemediationStatusSnapshot: async options => {
      assert.deepEqual(options, { afterFindingId: "f", limit: 20 });
      if (fail) throw new Error("repair observation unavailable");
      return { observedAt: "2026-09-29T00:00:00Z", enabled: false, items: [], hasMore: false, nextCursor: "" };
    } } });
  const result = await bed.handle("/api/wiki-lint/status?repairAfterFindingId=f&repairLimit=99");
  assert.equal(result.payload.remediation.enabled, false); assert.deepEqual(result.payload.remediation.items, []);
  fail = true;
  await assert.rejects(bed.handle("/api/wiki-lint/status?repairAfterFindingId=f&repairLimit=99"), /repair observation unavailable/);
});
