const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildAutoIngestBlock,
  createFinancingRadarAdminService
} = require("../radar-company/admin-service.js");
const { parseEvidenceUrls } = require("../radar-company/manual-evidence-url-service.js");

test("local admin refuses data actions before fetching, model evaluation or state mutation", async () => {
  const forbidden = () => assert.fail("local action must not start expensive work or write");
  const service = createFinancingRadarAdminService({
    readState: forbidden, stateUpdateService: { updateState: forbidden },
    crawlerService: { fetchPublicPage: forbidden }, manualEvidenceEvaluator: { evaluate: forbidden },
    getEditableRuntimeConfig: forbidden, getRuntimeCrawlerConfig: forbidden, updateRuntimeEnvConfig: forbidden
  });
  for (const action of ["scan", "start", "retry-candidate", "retry-failed", "retry-recovery", "reset-stuck",
    "submit-evidence-urls", "reevaluate-evidence", "restore-deleted-candidate", "clear-failed",
    "preview-historical-recovery", "grant-historical-recovery", "preview-evidence-recovery", "confirm-evidence-recovery-review", "read-retained-evidence", "list-retained-evidence",
    "preview-source-recovery-retry", "grant-source-recovery-retry"]) {
    assert.equal((await service.runAction({ action, candidateId: "one" })).code, "RADAR_LOCAL_READ_ONLY");
  }
});

test("enabled Postgres admin status never falls back to a local snapshot when the reader is missing", async () => {
  const service = createFinancingRadarAdminService({ postgresWikiStore: { isEnabled: () => true },
    readState: () => assert.fail("must not read historical local state") });
  await assert.rejects(service.getStatus(), { code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE" });
});

test("financing radar admin exposes workflow evidence exhaustion as a visible block", () => {
  const block = buildAutoIngestBlock({
    companyName: "测试公司",
    autoIngestStatus: "failed",
    workflow: {
      stage: "evidence_pending",
      outcome: "blocked",
      blockingCode: "source_evidence_exhausted",
      nextAction: "await_new_evidence"
    }
  });

  assert.equal(block.blocked, true);
  assert.equal(block.code, "source_evidence_exhausted");
  assert.equal(block.label, "待新证据");
  assert.equal(block.nextAction, "await_new_evidence");

  const retainedDraft = buildAutoIngestBlock({
    autoIngestStatus: "failed",
    workflow: {
      stage: "draft_recoverable",
      outcome: "blocked",
      blockingCode: "generation-incomplete",
      nextAction: "repair_retained_draft"
    }
  });
  assert.equal(retainedDraft.label, "草稿待修复");
  assert.equal(retainedDraft.code, "generation-incomplete");
});

test("financing radar admin audits full state status fallback", async () => {
  const audits = [];
  const service = createFinancingRadarAdminService({
    readState: async () => ({
      entries: [],
      financingRadar: {
        updatedAt: "2026-01-01T00:00:00.000Z",
        candidates: [],
        runs: []
      }
    }),
    stateUpdateService: {
      updateState: async () => ({ ok: true, state: { entries: [], financingRadar: {} } })
    },
    getEditableRuntimeConfig: (config) => config,
    getRuntimeCrawlerConfig: () => ({ financingRadar: { enabled: "0" } }),
    updateRuntimeEnvConfig: async () => ({ updatedKeys: [] }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });

  const result = await service.getStatus({ candidateLimit: 5, runLimit: 3 });

  assert.equal(result.ok, true);
  assert.equal(audits[0].type, "state.full_state_read_fallback");
  assert.equal(audits[0].detail.scope, "financing.radar.status");
  assert.equal(audits[0].detail.candidateLimit, 5);
  assert.equal(audits[0].detail.runLimit, 3);
});

test("financing radar admin explicitly restores an entry-deletion suppression", async () => {
  let radar = {
    candidates: [{
      id: "candidate_1",
      companyName: "Acme",
      sourceUrl: "https://example.com/acme",
      status: "已归档",
      autoIngestStatus: "suppressed",
      autoIngestSuppression: { blocked: true, code: "entry-deleted" },
      autoIngestBlock: { blocked: true, code: "entry-deleted" }
    }],
    autoIngestSuppressions: {
      "https://example.com/acme": { blocked: true, code: "entry-deleted" }
    },
    runs: []
  };
  const service = createFinancingRadarAdminService({
    readState: async () => ({ entries: [], financingRadar: radar }),
    stateUpdateService: {
      updateState: async () => ({ ok: true, state: { entries: [], financingRadar: radar } })
    },
    postgresWikiStore: {
      readFinancingRadarState: async () => radar,
      commitFinancingRadarMutation: async ({ nextRadar }) => {
        radar = nextRadar;
        return { ok: true };
      },
      readFinancingRadarStatusState: async () => ({
        financingRadarStatusPrecomputed: true,
        financingRadar: radar,
        financingRadarPage: { candidates: { total: radar.candidates.length }, runs: { total: 0 } },
        entries: []
      }),
      readIngestJobSummaries: async () => []
    },
    getEditableRuntimeConfig: (config) => config,
    getRuntimeCrawlerConfig: () => ({ financingRadar: { enabled: "1" } }),
    updateRuntimeEnvConfig: async () => ({ updatedKeys: [] }),
    appendAuditEvent: async () => {}
  });

  const result = await service.runAction({
    action: "restore-deleted-candidate",
    candidateId: "candidate_1",
    actor: "admin"
  });

  assert.equal(result.ok, true);
  assert.equal(radar.candidates[0].autoIngestStatus, "");
  assert.equal(radar.candidates[0].autoIngestSuppression, undefined);
  assert.deepEqual(radar.autoIngestSuppressions, {});
});

test("financing radar admin hydrates candidate company ingest job progress", async () => {
  const service = createFinancingRadarAdminService({
    readState: async () => ({ entries: [], financingRadar: { candidates: [], runs: [] } }),
    stateUpdateService: {
      updateState: async () => ({ ok: true, state: { entries: [], financingRadar: {} } })
    },
    postgresWikiStore: {
      readFinancingRadarStatusState: async () => ({
        financingRadarStatusPrecomputed: true,
        financingRadar: {
          candidates: [{
            id: "candidate_1",
            companyName: "钠创新能源",
            autoIngestStatus: "running",
            autoIngestJobId: "job_financing_radar_1"
          }],
          runs: []
        },
        financingRadarMetrics: { totalCandidates: 1 },
        financingRadarPage: { candidates: { total: 1 }, runs: { total: 0 } },
        entries: []
      }),
      readIngestJobSummaries: async () => [],
      findJob: async (jobId) => jobId === "job_financing_radar_1" ? {
        id: "job_financing_radar_1",
        type: "ingest-materials",
        status: "running",
        payload: { entryType: "公司", companyName: "钠创新能源", channel: "融资雷达" },
        progress: {
          stage: "field-update",
          status: "pending",
          message: "正在生成「风险与观点」。",
          updatedAt: "2026-07-03T15:48:16.468Z"
        }
      } : null
    },
    getEditableRuntimeConfig: (config) => config,
    getRuntimeCrawlerConfig: () => ({ financingRadar: { enabled: "1" } }),
    updateRuntimeEnvConfig: async () => ({ updatedKeys: [] }),
    appendAuditEvent: async () => {}
  });

  const result = await service.getStatus({ candidateLimit: 5, runLimit: 3 });

  assert.equal(result.candidates[0].autoIngestJob.displayMode, "company-ingest");
  assert.equal(result.candidates[0].autoIngestJob.progress.stage, "field-update");
  assert.equal(result.candidates[0].autoIngestJob.progress.message, "正在生成「风险与观点」。");
});

test("financing radar admin marks candidates blocked by auto ingest admission", async () => {
  const service = createFinancingRadarAdminService({
    readState: async () => ({ entries: [], financingRadar: { candidates: [], runs: [] } }),
    stateUpdateService: {
      updateState: async () => ({ ok: true, state: { entries: [], financingRadar: {} } })
    },
    postgresWikiStore: {
      readFinancingRadarStatusState: async () => ({
        financingRadarStatusPrecomputed: true,
        financingRadar: {
          candidates: [{
            id: "candidate_1",
            companyName: "星河智能",
            status: "新公司，待入库",
            sourceUrl: "https://example.com/news",
            round: "A轮融资",
            amount: "数千万元",
            investors: "测试资本"
          }],
          runs: []
        },
        financingRadarPage: { candidates: { total: 1 }, runs: { total: 0 } },
        entries: []
      }),
      readIngestJobSummaries: async () => []
    },
    getEditableRuntimeConfig: (config) => config,
    getRuntimeCrawlerConfig: () => ({ financingRadar: { enabled: "1", lookbackDays: "30" } }),
    updateRuntimeEnvConfig: async () => ({ updatedKeys: [] }),
    appendAuditEvent: async () => {}
  });

  const result = await service.getStatus({ candidateLimit: 5, runLimit: 3 });

  assert.equal(result.candidates[0].autoIngestBlock.blocked, true);
  assert.equal(result.candidates[0].autoIngestBlock.code, "source-evidence-not-ready");
  assert.equal(result.candidates[0].autoIngestBlock.label, "待补证据");
  assert.equal(result.metrics.autoIngestBlocked, 1);
});

test("financing radar admin exposes recent company ingest jobs", async () => {
  const service = createFinancingRadarAdminService({
    readState: async () => ({ entries: [], financingRadar: { candidates: [], runs: [] } }),
    stateUpdateService: {
      updateState: async () => ({ ok: true, state: { entries: [], financingRadar: {} } })
    },
    postgresWikiStore: {
      readFinancingRadarStatusState: async () => ({
        financingRadarStatusPrecomputed: true,
        financingRadar: { candidates: [], runs: [] },
        financingRadarMetrics: { totalCandidates: 0 },
        financingRadarPage: { candidates: { total: 0 }, runs: { total: 0 } },
        entries: []
      }),
      readIngestJobSummaries: async () => [{
        id: "job_financing_radar_1",
        type: "ingest-materials",
        status: "completed",
        payload: { entryType: "公司", companyName: "已入库公司", channel: "融资雷达" },
        result: { ok: true, entryId: "entry_1", entryTitle: "已入库公司" },
        completedAt: "2026-07-04T01:00:00.000Z"
      }]
    },
    getEditableRuntimeConfig: (config) => config,
    getRuntimeCrawlerConfig: () => ({ financingRadar: { enabled: "1" } }),
    updateRuntimeEnvConfig: async () => ({ updatedKeys: [] }),
    appendAuditEvent: async () => {}
  });

  const result = await service.getStatus({ candidateLimit: 5, runLimit: 3 });

  assert.equal(result.ingestJobs.length, 1);
  assert.equal(result.ingestJobs[0].payload.companyName, "已入库公司");
  assert.equal(result.ingestJobs[0].result.entryId, "entry_1");
});

test("financing radar admin accepts manual evidence urls for blocked candidates", async () => {
  const audits = [];
  let latestState = {
    entries: [],
    financingRadar: {
      candidates: [{
        id: "candidate_1",
        companyName: "星河智能",
        status: "新公司，待入库",
        sourceUrl: "https://old.example/news",
        round: "A轮融资",
        amount: "数千万元",
        investors: "测试资本",
        autoIngestStatus: "failed",
        autoIngestError: "证据不足"
      }],
      runs: []
    }
  };
  const service = createFinancingRadarAdminService({
    readState: async () => latestState,
    manualEvidenceSourceStore: async (_candidate, text) => {
      const digest = require("node:crypto").createHash("sha256").update(text).digest("hex");
      const ref = `financing-radar-sources/${"b".repeat(24)}-${digest}.txt`;
      return { ref, truncated: false, snapshot: { version: 1, ref, digest, byteSize: Buffer.byteLength(text) } };
    },
    manualEvidenceWorkService: { run: async (candidateId, operation) => {
      assert.equal(candidateId, "candidate_1");
      const context = { persistPreparedEvidence: async prepared => {
        latestState.financingRadar.candidates[0] = prepared;
        context.modelCallBudget = { marker: true };
        return { ok: true };
      } };
      const result = await operation(latestState.financingRadar.candidates[0], context);
      if (result.ok) latestState.financingRadar.candidates[0] = result.candidate;
      return result;
    } },
    postgresWikiStore: {
      readFinancingRadarState: async () => structuredClone(latestState.financingRadar),
      commitFinancingRadarMutation: async ({ expectedRadar, nextRadar }) => {
        assert.deepEqual(expectedRadar, latestState.financingRadar);
        latestState = { ...latestState, financingRadar: nextRadar };
        return { ok: true };
      }
    },
    stateUpdateService: {
      updateState: async (_reason, mutator) => {
        const result = await mutator(latestState);
        if (!result?.skipWrite) latestState = result.state;
        return { ok: true, state: latestState, result };
      }
    },
    crawlerService: {
      fetchPublicPage: async (url) => ({
        url,
        title: url.includes("business") ? "星河智能公司业务" : "星河智能融资",
        text: url.includes("business")
          ? "星河智能是一家提供机器人解决方案的公司，专注研发智能制造系统和平台。".repeat(3)
          : "2026年7月，星河智能完成A轮融资，金额数千万元，由测试资本领投。".repeat(3)
      })
    },
    manualEvidenceEvaluator: {
      evaluate: async (_candidate, pages, _config, context) => {
        assert(context.modelCallBudget);
        return ({
        version: 1,
        status: "succeeded",
        method: "ai",
        model: "mock",
        evaluatedAt: "2026-07-15T00:00:00.000Z",
        companyMatch: true,
        businessDefinition: { supported: true, fact: "机器人解决方案公司", evidence: "星河智能是一家提供机器人解决方案的公司", sourceUrl: pages[0].url },
        financingFacts: {
          date: { supported: true, value: "2026年7月", evidence: "2026年7月完成融资", sourceUrl: pages[1].url },
          round: { supported: true, value: "A轮", evidence: "完成A轮融资", sourceUrl: pages[1].url },
          amount: { supported: true, value: "数千万元", evidence: "金额数千万元", sourceUrl: pages[1].url },
          investors: { supported: true, value: "测试资本", evidence: "测试资本领投", sourceUrl: pages[1].url }
        },
        financingFactCount: 4,
        supportingSourceUrls: pages.map((page) => page.url),
        rejectedSources: [],
        missing: [],
        confidence: 0.95,
        ready: true
      }); }
    },
    getEditableRuntimeConfig: (config) => config,
    getRuntimeCrawlerConfig: () => ({ financingRadar: { enabled: "1", lookbackDays: "30", candidateSourcePreviewChars: 1000 } }),
    updateRuntimeEnvConfig: async () => ({ updatedKeys: [] }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });

  const result = await service.runAction({
    action: "submit-evidence-urls",
    candidateId: "candidate_1",
    urlText: "https://example.com/business\nhttps://example.com/financing"
  });

  assert.equal(result.ok, true);
  assert.match(result.message, /重新进入自动入库队列/);
  assert.equal(latestState.financingRadar.candidates[0].autoIngestStatus, "");
  assert.equal(latestState.financingRadar.candidates[0].autoIngestError, "");
  assert.equal(latestState.financingRadar.candidates[0].sourceUrl, "https://example.com/business");
  assert.equal(latestState.financingRadar.candidates[0].financingDate, "2026年7月");
  assert.equal(latestState.financingRadar.candidates[0].round, "A轮");
  assert.equal(latestState.financingRadar.candidates[0].amount, "数千万元");
  assert.equal(latestState.financingRadar.candidates[0].investors, "测试资本");
  assert.equal(latestState.financingRadar.candidates[0].manualEvidenceUrls.length, 2);
  assert.match(latestState.financingRadar.candidates[0].sourceText, /机器人解决方案/);
  assert.match(latestState.financingRadar.candidates[0].sourceText, /融资轮次：A轮/);
  assert.equal(audits.some((event) => event.type === "financing.radar.manual_evidence_urls" && event.detail.ready), true);
});

test("parseEvidenceUrls normalizes and caps multiple urls", () => {
  assert.deepEqual(parseEvidenceUrls(" https://a.example/x\nftp://bad.example https://a.example/x，http://b.example/y ", { maxUrls: 2 }), [
    "https://a.example/x",
    "http://b.example/y"
  ]);
});

test("clear-failed archives candidates and retains their body and task references", async () => {
  let radar = { candidates: [{ storageKey: "failed", companyName: "失败公司", autoIngestStatus: "failed",
    autoIngestJobId: "finished-job", autoIngestDraftId: "retained-body", autoIngestAttempts: 3 }] };
  const service = createFinancingRadarAdminService({
    postgresWikiStore: {
      readFinancingRadarState: async () => radar,
      commitFinancingRadarMutation: async ({ nextRadar }) => { radar = nextRadar; return { ok: true }; },
      readFinancingRadarStatusState: async () => ({ financingRadarStatusPrecomputed: true, financingRadar: radar }),
      readIngestJobSummaries: async () => []
    },
    getEditableRuntimeConfig: config => config,
    getRuntimeCrawlerConfig: () => ({ financingRadar: {} })
  });
  const result = await service.runAction({ action: "clear-failed" });
  assert.equal(result.ok, true);
  assert.equal(radar.candidates.length, 1);
  assert.equal(radar.candidates[0].workflow.outcome, "archived");
  assert.equal(radar.candidates[0].autoIngestDraftId, "retained-body");
  assert.equal(radar.candidates[0].autoIngestJobId, "finished-job");
  assert.equal(radar.candidates[0].autoIngestAttempts, 3);
});

test("admin conflict is returned without a successful retry audit or status response", async () => {
  const service = createFinancingRadarAdminService({
    postgresWikiStore: {
      readFinancingRadarState: async () => ({ candidates: [{ id: "candidate", autoIngestStatus: "failed" }] }),
      commitFinancingRadarMutation: async () => ({ ok: false, code: "RADAR_CANDIDATE_WRITE_CONFLICT", error: "refresh" }),
      readFinancingRadarStatusState: async () => assert.fail("must return failure first")
    },
    appendAuditEvent: async () => assert.fail("must not audit successful retry")
  });
  const result = await service.runAction({ action: "retry-candidate", candidateId: "candidate" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "RADAR_CANDIDATE_WRITE_CONFLICT");
});

test("manual retry preserves past attempts and reports exhausted candidates without resetting them", async () => {
  let radar = { candidates: [
    { id: "available", companyName: "可重试公司", autoIngestStatus: "failed", autoIngestAttempts: 1, autoIngestDraftId: "body-a" },
    { id: "exhausted", companyName: "预算耗尽公司", autoIngestStatus: "failed", autoIngestAttempts: 2, autoIngestDraftId: "body-b" }
  ] };
  let commits = 0;
  let maxAttempts = 2;
  const service = createFinancingRadarAdminService({
    postgresWikiStore: {
      readFinancingRadarState: async () => radar,
      commitFinancingRadarMutation: async ({ nextRadar }) => { commits += 1; radar = nextRadar; return { ok: true }; },
      readFinancingRadarStatusState: async () => ({ financingRadarStatusPrecomputed: true, financingRadar: radar }),
      readIngestJobSummaries: async () => []
    },
    getEditableRuntimeConfig: config => config,
    getRuntimeCrawlerConfig: () => ({ financingRadar: { autoIngestMaxAttempts: maxAttempts } })
  });
  const result = await service.runAction({ action: "retry-failed" });
  assert.equal(result.ok, true);
  assert.equal(radar.candidates[0].autoIngestAttempts, 1);
  assert.equal(radar.candidates[0].autoIngestStatus, "");
  assert.equal(radar.candidates[0].autoIngestDraftId, "body-a");
  assert.equal(radar.candidates[1].autoIngestStatus, "failed");
  assert.equal(radar.candidates[1].autoIngestDraftId, "body-b");
  assert.equal(result.budgetBlocked[0].candidateId, "exhausted");
  const exhausted = await service.runAction({ action: "retry-candidate", candidateId: "exhausted" });
  assert.equal(exhausted.ok, false);
  assert.equal(exhausted.code, "RADAR_ATTEMPT_BUDGET_EXHAUSTED");
  assert.equal(commits, 1);
  maxAttempts = 3;
  assert.equal((await service.runAction({ action: "retry-candidate", candidateId: "exhausted" })).ok, true);
  assert.equal(radar.candidates[1].autoIngestAttempts, 2);
  assert.equal(commits, 2);
});


test("admin historical recovery exposes preview then a single conditional grant", async () => {
  let radar = { candidates: [{ id: "historical", storageKey: "key", autoIngestAttempts: 2, autoIngestStatus: "failed",
    workflow: { stage: "terminal_failed", outcome: "failed", blockingCode: "queue-stalled" } }] };
  let writes = 0;
  const service = createFinancingRadarAdminService({ postgresWikiStore: { isEnabled: () => true,
    readFinancingRadarState: async () => structuredClone(radar),
    commitFinancingRadarMutation: async ({ expectedRadar, nextRadar }) => {
      assert.deepEqual(expectedRadar, radar); writes++; radar = nextRadar; return { ok: true };
    } }, getEditableRuntimeConfig: () => ({ financingRadar: {} }) });
  const preview = await service.runAction({ action: "preview-historical-recovery", candidateId: "historical" });
  assert.equal(preview.ok, true); assert.equal(writes, 0);
  const granted = await service.runAction({ action: "grant-historical-recovery", candidateId: "historical",
    expectedSnapshotHash: preview.snapshotHash, evidence: "cohort-report" });
  assert.equal(granted.ok, true); assert.equal(writes, 1);
  assert.equal(radar.candidates[0].autoIngestAttempts, 2);
});
