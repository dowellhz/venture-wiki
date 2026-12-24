const test = require("node:test");
const assert = require("node:assert/strict");

const { createLocalWikiLintStateAdapter } = require("../storage/local/wiki-lint-state-adapter.js");
const { compactLintScanEntry } = require("../storage/postgres/postgres-lint-utils.js");

test("wiki lint local reads expose only the lint work-state projection", async () => {
  const events = [];
  const adapter = createLocalWikiLintStateAdapter({
    readState: async () => ({
      entries: [{ id: "entry1" }],
      sources: [{ id: "source1" }],
      drafts: [{ id: "draft1" }],
      jobs: [{ id: "job1" }],
      financingRadar: { candidates: [{ id: "candidate1" }] },
      lintConfig: { mode: "review-first" },
      lintFindings: [{ id: "finding1" }],
      lintExecutions: [],
      lintRuns: [],
      lintHealth: { score: 97 },
      lintScanPage: { entries: { total: 1 } }
    }),
    appendAuditEvent: async (type, detail) => events.push({ type, detail })
  });

  const state = await adapter.readScanState({ force: true, scanBatchSize: 20 });

  assert.deepEqual(Object.keys(state).sort(), [
    "entries", "lintConfig", "lintExecutions", "lintFindings", "lintHealth",
    "lintRuns", "lintScanPage", "sources"
  ]);
  assert.equal(state.drafts, undefined);
  assert.equal(state.jobs, undefined);
  assert.equal(state.financingRadar, undefined);
  assert.equal(events[0].type, "wiki.lint.local_work_state_read");
  assert.equal(events[0].detail.scope, "wiki.lint.scan.read");
});

test("lint scan repair preserves published metadata and unedited long content on write", async () => {
  const original = {
    id: "entry1", type: "公司", status: "已发布", title: "示例公司",
    summary: "原摘要", companyIntro: "简介".repeat(7000),
    sections: { 财务与经营数据: "", 核心业务: "完整正文".repeat(4000) },
    formattedSections: { 融资历史: { rounds: [{ round: "A轮" }] } },
    clearedSections: ["财务与经营数据"],
    fieldEvidence: { 核心业务: { sourceIds: ["source1"] } },
    data: { operationsTargetedRepair: { warnings: ["缺少经营指标"] } }
  };
  const scanned = compactLintScanEntry(original, "hash1");
  scanned.summary = "清理后摘要";
  let saved;
  const adapter = createLocalWikiLintStateAdapter({
    commitLintRepairTargets: async ({ state }) => { saved = structuredClone(state.entries[0]); },
    requireTargetedRunPersistence: true
  });
  await adapter.persistLintRunState({ entries: [scanned] }, {
    entityChanged: true,
    changedTargets: [{ targetType: "entry", targetId: original.id }]
  });
  assert.equal(saved.summary, "清理后摘要");
  for (const key of ["companyIntro", "sections", "formattedSections", "clearedSections", "fieldEvidence", "data"]) {
    assert.deepEqual(saved[key], original[key], key);
  }
  assert.equal(saved.status, original.status);
  assert.equal(saved.lintContentHash, "hash1");
});

test("wiki lint run persists changed entry and source with one atomic targeted commit", async () => {
  const calls = [];
  const adapter = createLocalWikiLintStateAdapter({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    commitLintRepairTargets: async (payload) => calls.push(payload)
  });

  await adapter.persistLintRunState({
    entries: [{ id: "entry1", companyIntro: "clean intro" }],
    sources: [{ id: "src1", parsedText: "clean source" }],
    lintFindings: [{ id: "finding1", status: "resolved" }],
    lintExecutions: [{ id: "exec1" }],
    lintRuns: [{ id: "run1" }],
    lintHealth: { score: 100 }
  }, {
    entityChanged: true,
    changedTargets: [
      { targetType: "entry", targetId: "entry1" },
      { targetType: "source", targetId: "src1" },
      { targetType: "entry", targetId: "entry1" }
    ]
  });

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].changedTargets, [
    { targetType: "entry", targetId: "entry1" },
    { targetType: "source", targetId: "src1" }
  ]);
  assert.deepEqual(calls[0].lintState, {
      lintFindings: [{ id: "finding1", status: "resolved" }],
      lintExecutions: [{ id: "exec1" }],
      lintRuns: [{ id: "run1" }],
      lintHealth: { score: 100 }
  });
});

test("wiki lint run prefers one atomic targeted repair commit", async () => {
  const calls = [];
  const adapter = createLocalWikiLintStateAdapter({
    writeLintState: async () => { throw new Error("separate lint state write should not run"); },
    commitLintRepairTargets: async (payload) => calls.push(payload),
    requireTargetedRunPersistence: true,
    actor: "maintenance-worker"
  });
  const state = {
    entries: [{ id: "entry1" }],
    sources: [{ id: "src1" }],
    lintFindings: [{ id: "finding1" }],
    lintExecutions: [],
    lintRuns: [{ id: "run1" }],
    lintHealth: { score: 96 }
  };

  await adapter.persistLintRunState(state, {
    entityChanged: true,
    changedTargets: [
      { targetType: "entry", targetId: "entry1" },
      { targetType: "entry", targetId: "entry1" },
      { targetType: "source", targetId: "src1" }
    ]
  });

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    state,
    changedTargets: [
      { targetType: "entry", targetId: "entry1" },
      { targetType: "source", targetId: "src1" }
    ],
    lintState: {
      lintFindings: [{ id: "finding1" }],
      lintExecutions: [],
      lintRuns: [{ id: "run1" }],
      lintHealth: { score: 96 }
    },
    actor: "maintenance-worker"
  });
});

test("wiki lint local run merges declared targets into the latest snapshot", async () => {
  const events = [];
  let wroteState = null;
  const latestState = {
    entries: [
      { id: "entry1", summary: "old" },
      { id: "entry2", summary: "concurrent" }
    ],
    financingRadar: { feishuNotifyClaims: [{ jobId: "job_1" }] }
  };
  const adapter = createLocalWikiLintStateAdapter({
    readState: async () => latestState,
    writeState: async (state) => {
      wroteState = state;
      return state;
    },
    writeLintState: async () => {
      throw new Error("writeLintState should not be called");
    },
    appendAuditEvent: async (type, detail) => events.push({ type, detail })
  });
  const state = {
    entries: [{ id: "entry1", summary: "repaired" }],
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  };

  await adapter.persistLintRunState(state, {
    entityChanged: true,
    changedTargets: [{ targetType: "entry", targetId: "entry1" }]
  });

  assert.deepEqual(wroteState.entries, [
    { id: "entry1", summary: "repaired" },
    { id: "entry2", summary: "concurrent" }
  ]);
  assert.deepEqual(wroteState.financingRadar, latestState.financingRadar);
  assert.equal(events[0].type, "wiki.lint.local_targeted_commit");
  assert.deepEqual(events[0].detail.targets, [{ targetType: "entry", targetId: "entry1" }]);
  assert.equal(events.some((event) => event.type === "state.full_state_write_fallback"), false);
});

test("wiki lint local run rejects a target missing from the latest snapshot", async () => {
  let fullStateWrites = 0;
  const adapter = createLocalWikiLintStateAdapter({
    readState: async () => ({ entries: [] }),
    writeState: async () => { fullStateWrites += 1; }
  });

  await assert.rejects(() => adapter.persistLintRunState({
    entries: [{ id: "entry1", summary: "repaired" }],
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  }, {
    entityChanged: true,
    changedTargets: [{ targetType: "entry", targetId: "entry1" }]
  }), /target entry1 is unavailable.*refusing stale snapshot write/i);
  assert.equal(fullStateWrites, 0);
});

test("wiki lint local config and remediation writes preserve unrelated latest state", async () => {
  let state = {
    entries: [{ id: "entry1", summary: "concurrent" }],
    financingRadar: { feishuNotifyClaims: [{ jobId: "job_1" }] },
    lintConfig: { mode: "review-first" },
    lintFindings: []
  };
  const events = [];
  const adapter = createLocalWikiLintStateAdapter({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async (type, detail) => events.push({ type, detail })
  });

  await adapter.writeConfigState({ lintConfig: { mode: "trust-ai" } });
  await adapter.writeRemediationPrepareState({
    entries: [{ id: "entry1", summary: "stale" }],
    lintFindings: [{ id: "finding1" }],
    lintExecutions: [{ id: "execution1" }],
    lintRuns: [],
    lintHealth: { score: 97 }
  });

  assert.deepEqual(state.entries, [{ id: "entry1", summary: "concurrent" }]);
  assert.deepEqual(state.financingRadar.feishuNotifyClaims, [{ jobId: "job_1" }]);
  assert.deepEqual(state.lintConfig, { mode: "trust-ai" });
  assert.deepEqual(state.lintFindings, [{ id: "finding1" }]);
  assert.deepEqual(events.map((event) => event.type), [
    "wiki.lint.local_projection_commit",
    "wiki.lint.local_projection_commit"
  ]);
  assert.equal(events.some((event) => event.type === "state.full_state_write_fallback"), false);
});

test("wiki lint local run persists explicit config overrides without reference aliasing", async () => {
  let state = {
    lintConfig: { mode: "review-first", remediationEnabled: false },
    lintFindings: []
  };
  const adapter = createLocalWikiLintStateAdapter({
    readState: async () => structuredClone(state),
    writeState: async (next) => { state = structuredClone(next); }
  });

  await adapter.persistLintRunState({
    lintConfig: { mode: "review-first", remediationEnabled: true },
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [{ id: "run1" }],
    lintHealth: { score: 100 }
  });

  assert.equal(state.lintConfig.remediationEnabled, true);
  assert.deepEqual(state.lintRuns, [{ id: "run1" }]);
});

test("wiki lint local run persists consumed sources as declared targets", async () => {
  let state = {
    sources: [{ id: "source1", consumedAt: "" }],
    lintFindings: []
  };
  const adapter = createLocalWikiLintStateAdapter({
    readState: async () => structuredClone(state),
    writeState: async (next) => { state = structuredClone(next); }
  });

  await adapter.persistLintRunState({
    sources: [{ id: "source1", consumedAt: "2026-10-05T00:00:00.000Z" }],
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  }, {
    entityChanged: true,
    changedTargets: [{ targetType: "source", targetId: "source1" }]
  });

  assert.equal(state.sources[0].consumedAt, "2026-10-05T00:00:00.000Z");
});

test("wiki lint local apply commits only the declared entity target", async () => {
  let state = {
    entries: [
      { id: "entry1", summary: "old" },
      { id: "entry2", summary: "concurrent" }
    ],
    sources: [{ id: "source1", summary: "concurrent source" }],
    lintFindings: []
  };
  const adapter = createLocalWikiLintStateAdapter({
    readState: async () => state,
    writeState: async (next) => { state = next; }
  });

  await adapter.writeApplyState({
    entries: [
      { id: "entry1", summary: "repaired" },
      { id: "entry2", summary: "stale" }
    ],
    sources: [{ id: "source1", summary: "stale source" }],
    lintFindings: [{ id: "finding1", status: "resolved" }],
    lintExecutions: [{ id: "execution1" }],
    lintRuns: [],
    lintHealth: { score: 100 }
  }, {
    entityChanged: true,
    targetType: "entry",
    targetId: "entry1"
  });

  assert.deepEqual(state.entries, [
    { id: "entry1", summary: "repaired" },
    { id: "entry2", summary: "concurrent" }
  ]);
  assert.deepEqual(state.sources, [{ id: "source1", summary: "concurrent source" }]);
  assert.equal(state.lintFindings[0].status, "resolved");
});

test("wiki lint run refuses full-state fallback when targeted persistence is required", async () => {
  let fullStateWrites = 0;
  const adapter = createLocalWikiLintStateAdapter({
    readState: async () => ({}),
    writeState: async () => { fullStateWrites += 1; },
    writeLintState: async () => {},
    requireTargetedRunPersistence: true
  });

  await assert.rejects(() => adapter.persistLintRunState({
    entries: [{ id: "entry1" }],
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  }, {
    entityChanged: true,
    changedTargets: [{ targetType: "entry", targetId: "entry1" }]
  }), /targeted entity writers are required.*refusing full-state/i);
  assert.equal(fullStateWrites, 0);
});

test("wiki lint adapter fails explicitly when authoritative mode has no full-state access", async () => {
  const adapter = createLocalWikiLintStateAdapter({
    readLintApplyState: async () => ({ lintFindings: [] }),
    writeLintState: async () => {},
    requireTargetedRunPersistence: true
  });

  await assert.rejects(
    () => adapter.readRemediationApplyState({ findingId: "finding1" }),
    { code: "WIKI_LINT_FULL_STATE_FALLBACK_DISABLED", retryable: false }
  );
  await assert.rejects(
    () => adapter.writeFullApplyState({}),
    { code: "WIKI_LINT_FULL_STATE_FALLBACK_DISABLED", retryable: false }
  );
});

test("targeted lint persistence preserves concurrent financing radar notification claims", async () => {
  const latestRadar = {
    feishuNotifyClaims: [{ jobId: "job_1", status: "notified" }]
  };
  let persistedRadar = latestRadar;
  const adapter = createLocalWikiLintStateAdapter({
    readState: async () => ({ financingRadar: persistedRadar }),
    writeState: async (state) => { persistedRadar = state.financingRadar; },
    writeLintState: async () => {},
    requireTargetedRunPersistence: true
  });

  await adapter.persistLintRunState({
    financingRadar: {},
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [{ id: "run1" }],
    lintHealth: { score: 100 }
  }, { entityChanged: false });

  assert.equal(persistedRadar, latestRadar);
  assert.deepEqual(persistedRadar.feishuNotifyClaims, [{ jobId: "job_1", status: "notified" }]);
});
