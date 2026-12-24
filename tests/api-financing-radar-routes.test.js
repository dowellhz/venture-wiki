const assert = require("node:assert/strict");
const test = require("node:test");
const { createMockResponse } = require("./helpers/http.js");
const {
  createFinancingRadarRouter,
  handleFinancingRadarAction,
  handleFinancingRadarStatus
} = require("./helpers/financing-radar-route-fixtures.js");

test("api router financing radar status can use lightweight state", async () => {
  let lightweightCalled = false;
  const router = createFinancingRadarRouter({
    postgresWikiStore: {
      readFinancingRadarStatusState: async () => {
        lightweightCalled = true;
        return {
          entries: [{ id: "entry_1", title: "已存在公司", type: "公司" }],
          financingRadar: {
            candidates: [{
              id: "candidate_1",
              companyName: "新公司",
              status: "新公司，待入库",
              entryId: "",
              entryTitle: "",
              autoIngestEntryId: "",
              autoIngestStatus: ""
            }],
            runs: [],
            updatedAt: "2026-06-24T00:00:00.000Z"
          }
        };
      }
    }
  });
  const { res, payload } = await handleFinancingRadarStatus(router);
  assert.equal(res.statusCode, 200);
  assert.equal(lightweightCalled, true);
  assert.equal(payload.candidates.length, 1);
});

test("api router allows readers to inspect radar status but rejects radar mutations", async () => {
  const router = createFinancingRadarRouter({
    authService: { requireAuth: async () => ({ username: "reader", role: "user" }) },
    postgresWikiStore: {
      readFinancingRadarStatusState: async () => ({
        entries: [],
        financingRadar: { candidates: [], runs: [] }
      })
    }
  });

  const status = await handleFinancingRadarStatus(router);
  const action = await handleFinancingRadarAction(router);

  assert.equal(status.res.statusCode, 200);
  assert.equal(action.res.statusCode, 403);
  assert.equal(action.payload.requiredPermission, "radar.manage");
});

test("recovery summaries are readable but retry still requires radar management permission", async () => {
  let writes = 0;
  const router = createFinancingRadarRouter({
    authService: { requireAuth: async () => ({ username: "reader", role: "user" }) },
    readBodyJson: async () => ({ action: "retry-recovery", taskId: "task", expectedRevision: 8 }),
    postgresWikiStore: {
      isEnabled: () => true,
      readFinancingRadarStatusState: async () => ({ entries: [], financingRadar: { candidates: [], runs: [] } }),
      readRadarRecoveryStatus: async () => ({ available: true, records: [{ taskId: "task", status: "waiting", revision: 8 }], counts: [] }),
      retryRadarJobRecovery: async () => { writes += 1; return { ok: true }; }
    }
  });
  const status = await handleFinancingRadarStatus(router);
  assert.equal(status.payload.recoveries.records[0].status, "waiting");
  const action = await handleFinancingRadarAction(router);
  assert.equal(action.res.statusCode, 403);
  assert.equal(writes, 0);
});

test("late artifact metadata is reader-visible while content requires radar management permission", async () => {
  const late = { taskId: "task", requestKey: "a".repeat(64), artifactKind: "model-response" };
  const readerRouter = createFinancingRadarRouter({
    authService: { requireAuth: async () => ({ username: "reader", role: "user" }) },
    postgresWikiStore: {
      isEnabled: () => true,
      readFinancingRadarStatusState: async () => ({ entries: [], financingRadar: { candidates: [], runs: [] } }),
      readLateRadarModelArtifacts: async () => ({ ok: true, items: [late], hasMore: false, nextCursor: null }),
      readLateRadarModelArtifact: async () => assert.fail("reader must not read late content")
    }
  });
  const status = await handleFinancingRadarStatus(readerRouter);
  assert.deepEqual(status.payload.lateArtifacts.items, [late]);
  const denied = createMockResponse();
  await readerRouter.handle({ method: "GET", headers: {} }, denied,
    new URL(`http://localhost/api/financing-radar/late-artifact?taskId=task&requestKey=${"a".repeat(64)}`));
  assert.equal(denied.statusCode, 403);

  const adminRouter = createFinancingRadarRouter({ postgresWikiStore: {
    isEnabled: () => true,
    readLateRadarModelArtifact: async selector => ({ ok: true, ...selector, value: { body: "retained" }, readOnly: true })
  } });
  const allowed = createMockResponse();
  await adminRouter.handle({ method: "GET", headers: {} }, allowed,
    new URL(`http://localhost/api/financing-radar/late-artifact?taskId=task&requestKey=${"a".repeat(64)}`));
  const content = JSON.parse(allowed.body);
  assert.equal(content.value.body, "retained");
  assert.equal(content.readOnly, true);
});

test("api router financing radar status paginates candidates", async () => {
  const candidates = Array.from({ length: 5 }, (_, index) => ({
    id: `candidate_${index + 1}`,
    companyName: `新公司${index + 1}`,
    status: "新公司，待入库"
  }));
  let statusOptions = null;
  const router = createFinancingRadarRouter({
    postgresWikiStore: {
      readFinancingRadarStatusState: async (options) => {
        statusOptions = options;
        return {
          entries: [],
          financingRadar: {
            candidates,
            runs: [{ id: "run_1" }, { id: "run_2" }],
            updatedAt: "2026-06-24T00:00:00.000Z"
          }
        };
      },
      writeFinancingRadarState: async () => ({ ok: true })
    }
  });
  const { res, payload } = await handleFinancingRadarStatus(router, "/api/financing-radar/status?candidateLimit=2&runLimit=1");
  assert.equal(res.statusCode, 200);
  assert.equal(payload.candidates.length, 2);
  assert.equal(payload.runs.length, 1);
  assert.equal(payload.pagination.candidates.total, 5);
  assert.equal(payload.pagination.candidates.hasMore, true);
  assert.equal(payload.metrics.totalCandidates, 5);
  assert.deepEqual(statusOptions, { candidateLimit: 2, runLimit: 1 });
});

test("api router financing radar status does not reconcile precomputed paged state", async () => {
  let writes = 0;
  const router = createFinancingRadarRouter({
    postgresWikiStore: {
      readFinancingRadarStatusState: async () => ({
        financingRadarStatusPrecomputed: true,
        entries: [],
        financingRadar: {
          candidates: [{
            id: "candidate_1",
            companyName: "分页候选",
            status: "已存在，已入库",
            entryId: "entry_missing",
            autoIngestStatus: "succeeded"
          }],
          runs: [],
          updatedAt: "2026-06-24T00:00:00.000Z"
        },
        financingRadarMetrics: { totalCandidates: 10, newCompanies: 3 },
        financingRadarPage: {
          candidates: { total: 10 },
          runs: { total: 0 }
        }
      }),
      writeFinancingRadarState: async () => {
        writes += 1;
        return { ok: true };
      }
    }
  });
  const { res, payload } = await handleFinancingRadarStatus(router, "/api/financing-radar/status?candidateLimit=1");
  assert.equal(res.statusCode, 200);
  assert.equal(writes, 0);
  assert.equal(payload.candidates[0].entryId, "entry_missing");
  assert.equal(payload.pagination.candidates.total, 10);
  assert.equal(payload.metrics.totalCandidates, 10);
});

test("api router financing radar action uses the guarded radar mutation interface", async () => {
  let radar = {
    candidates: [{
      id: "candidate_1",
      companyName: "失败公司",
      status: "新公司，待入库",
      autoIngestStatus: "failed",
      autoIngestError: "失败"
    }],
    runs: [{ id: "run_1" }]
  };
  const writes = [];
  const router = createFinancingRadarRouter({
    readBodyJson: async () => ({ action: "retry-failed", actor: "tester" }),
    getEditableRuntimeConfig: () => ({ financingRadar: {} }),
    postgresWikiStore: {
      readFinancingRadarState: async () => radar,
      commitFinancingRadarMutation: async ({ nextRadar }) => {
        writes.push(nextRadar);
        radar = nextRadar;
        return { ok: true };
      },
      readFinancingRadarStatusState: async () => ({ financingRadar: radar, entries: [] })
    }
  });
  const { res, payload } = await handleFinancingRadarAction(router);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(writes.length >= 1, true);
  assert.equal(radar.candidates[0].autoIngestStatus, "");
  assert.deepEqual(radar.runs, [{ id: "run_1" }]);
});

test("api router financing radar requeue ignores candidates that will continue automatically", async () => {
  let radar = {
    candidates: [{
      id: "candidate_retrying",
      companyName: "等待公司",
      status: "新公司，待入库",
      autoIngestStatus: "retrying",
      autoIngestError: "等待再次入库",
      autoIngestAttempts: 1
    }]
  };
  const router = createFinancingRadarRouter({
    readBodyJson: async () => ({ action: "retry-candidate", candidateId: "candidate_retrying", actor: "tester" }),
    getEditableRuntimeConfig: () => ({ financingRadar: {} }),
    postgresWikiStore: {
      readFinancingRadarState: async () => radar,
      commitFinancingRadarMutation: async () => assert.fail("automatically retrying candidates must not be changed"),
      readFinancingRadarStatusState: async () => ({ financingRadar: radar, entries: [] })
    }
  });
  const { res, payload } = await handleFinancingRadarAction(router);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(radar.candidates[0].autoIngestStatus, "retrying");
  assert.match(payload.message, /没有可重新排队/);
});

test("api router financing radar config and action preserve admin service contracts", async () => {
  const router = createFinancingRadarRouter({
    readBodyJson: async (req) => req.body,
    readState: async () => ({ entries: [], financingRadar: { candidates: [], runs: [] } }),
    writeState: async () => {},
    getEditableRuntimeConfig: () => ({ financingRadar: { enabled: "1" } }),
    updateRuntimeEnvConfig: async (payload) => ({ ok: true, updatedKeys: Object.keys(payload.financingRadar || {}) })
  });

  const configRes = createMockResponse();
  await router.handle({
    method: "POST",
    headers: {},
    body: { financingRadar: { enabled: "1", intervalHours: "2" } }
  }, configRes, new URL("http://localhost/api/financing-radar/config"));
  const configPayload = JSON.parse(configRes.body);
  assert.equal(configPayload.ok, true);
  assert.deepEqual(configPayload.updatedKeys, ["enabled", "intervalHours"]);

  const actionRes = createMockResponse();
  await router.handle({
    method: "POST",
    headers: {},
    body: { action: "stop" }
  }, actionRes, new URL("http://localhost/api/financing-radar/action"));
  const actionPayload = JSON.parse(actionRes.body);
  assert.equal(actionPayload.ok, true);
  assert.equal(actionPayload.action, "stop");
  assert.equal(actionPayload.config.enabled, "1");
});

test("api router financing radar status reconciles its response without writing app state", async () => {
  let radar = {
    candidates: [{
      id: "candidate_1",
      companyName: "新公司",
      status: "已存在，已入库",
      entryId: "stale_entry",
      entryTitle: "旧公司",
      autoIngestEntryId: "stale_entry",
      autoIngestStatus: "succeeded"
    }],
    runs: [],
    updatedAt: "2026-06-24T00:00:00.000Z"
  };
  let writes = 0;
  const router = createFinancingRadarRouter({
    postgresWikiStore: {
      readFinancingRadarStatusState: async () => ({ financingRadar: radar, entries: [] }),
      writeAppStateValue: async (key, value) => {
        assert.equal(key, "financingRadar");
        writes += 1;
        radar = value;
        return { ok: true };
      }
    }
  });
  const { res, payload } = await handleFinancingRadarStatus(router);

  assert.equal(res.statusCode, 200);
  assert.equal(writes, 0);
  assert.equal(radar.candidates[0].entryId, "stale_entry");
  assert.equal(radar.candidates[0].autoIngestStatus, "succeeded");
  assert.equal(payload.candidates[0].entryId, "");
  assert.equal(payload.candidates[0].autoIngestStatus, "");
  assert.equal(payload.candidates[0].status, "新公司，待入库");
});

test("api router financing radar retry refuses unsafe legacy app-state replacement", async () => {
  let radar = {
    candidates: [{
      id: "candidate_1",
      companyName: "失败公司",
      status: "新公司，待入库",
      entryId: "",
      entryTitle: "",
      autoIngestEntryId: "",
      autoIngestAt: "",
      autoIngestStatus: "failed",
      autoIngestError: "失败"
    }]
  };
  const router = createFinancingRadarRouter({
    readBodyJson: async () => ({ action: "retry-failed", actor: "tester" }),
    getEditableRuntimeConfig: () => ({ financingRadar: {} }),
    postgresWikiStore: {
      readAppStateValue: async (key) => key === "financingRadar" ? radar : null,
      writeAppStateValue: async () => assert.fail("must not replace legacy aggregate"),
      readFinancingRadarStatusState: async () => ({ financingRadar: radar, entries: [] })
    }
  });
  const { res, payload } = await handleFinancingRadarAction(router);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, false);
  assert.equal(radar.candidates[0].autoIngestStatus, "failed");
  assert.equal(radar.candidates[0].autoIngestError, "失败");
  assert.match(payload.error, /条件更新接口/);
});

test("evidence review confirmation requires manager permission and records the authenticated actor", async () => {
  const input = { action: "confirm-evidence-recovery-review", candidateId: "c", expectedSnapshotHash: "a".repeat(64),
    evidence: "report:record-1", conclusion: "history-unresolved", actor: "forged" };
  for (const role of ["user", "admin"]) {
    let recorded;
    const router = createFinancingRadarRouter({
      authService: { requireAuth: async () => ({ username: "authenticated", role }) }, readBodyJson: async () => input,
      postgresWikiStore: { isEnabled: () => true, confirmManualEvidenceRecoveryReview: async record => {
        recorded = record; return { ok: true, budgetChanged: false };
      } }
    });
    const result = await handleFinancingRadarAction(router);
    if (role === "user") { assert.equal(result.res.statusCode, 403); assert.equal(recorded, undefined); }
    else { assert.equal(result.payload.ok, true); assert.equal(recorded.actor, "authenticated"); }
  }
});

test("notification reconciliation uses the authenticated manager and observed revision", async () => {
  let reconciled;
  const router = createFinancingRadarRouter({
    authService: { requireAuth: async () => ({ username: "authenticated", role: "admin" }) },
    readBodyJson: async () => ({
      action: "retry-notification-after-verification",
      notifyKey: "job:one",
      expectedRevision: 6,
      actor: "forged"
    }),
    postgresWikiStore: {
      isEnabled: () => true,
      reconcileFinancingRadarNotification: async input => {
        reconciled = input;
        return { ok: true, claim: { notifyKey: input.notifyKey, status: "retryable" } };
      },
      readFinancingRadarStatusState: async () => ({
        financingRadarStatusPrecomputed: true,
        financingRadar: { candidates: [], runs: [] }
      }),
      readFinancingRadarNotificationStatus: async () => ({ available: true, counts: {}, records: [] }),
      readIngestJobSummaries: async () => []
    }
  });
  const result = await handleFinancingRadarAction(router);
  assert.equal(result.payload.ok, true);
  assert.equal(reconciled.actor, "authenticated");
  assert.equal(reconciled.expectedRevision, 6);
});
