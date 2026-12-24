const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiLintService, flushFindings, computeLintContentFingerprint } = require("../quality/wiki-lint-service.js");
const {
  createLintFinding,

} = require("./helpers/wiki-lint.js");


test("flushFindings keeps awaiting_review findings stable", () => {
  const state = {
    lintFindings: [createLintFinding({
      status: "awaiting_review",
      detail: {
        research: { addedDrafts: 1 },
        remediation: { patch: { operations: [{ path: "summary" }] } },
        remediationFailureCount: 1
      }
    })]
  };

  flushFindings(state, [createLintFinding({
    id: "lint_new",
    status: "open",
    createdAt: "2026-01-02T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z"
  })], () => "2026-01-02T00:00:00.000Z");

  assert.equal(state.lintFindings[0].id, "lint_old");
  assert.equal(state.lintFindings[0].status, "awaiting_review");
  assert.deepEqual(state.lintFindings[0].detail.research, { addedDrafts: 1 });
  assert.equal(state.lintFindings[0].detail.remediation.patch.operations[0].path, "summary");
  assert.equal(state.lintFindings[0].detail.remediationFailureCount, 1);
});

test("flushFindings does not resolve findings that were only absent from current scan", () => {
  const state = {
    lintFindings: [createLintFinding({
      fingerprint: "old-fingerprint",
      category: "cross_page_contradiction",
      title: "Architect Labs",
      message: "公司内容与来源冲突"
    })]
  };

  const summary = flushFindings(state, [], () => "2026-01-02T00:00:00.000Z");

  assert.equal(state.lintFindings[0].status, "open");
  assert.equal(state.lintFindings[0].resolvedAt, "");
  assert.equal(state.lintFindings[0].detail.notSeenInCurrentScan, true);
  assert.equal(state.lintFindings[0].detail.notSeenSince, "2026-01-02T00:00:00.000Z");
  assert.equal(state.lintFindings[0].detail.notSeenCount, 1);
  assert.equal(summary.open, 1);
  assert.equal(summary.resolved, 0);
  assert.equal(summary.notSeen, 1);
});

test("content fingerprint skips unchanged lint and stale pending sources auto-expire", async () => {
  let counter = 0;
  let state = {
    entries: [],
    drafts: [],
    sources: [{
      id: "src_old",
      title: "旧来源",
      createdAt: "2026-01-01T00:00:00.000Z",
      parsedText: "旧来源正文足够长，用于测试过期未引用来源淘汰。",
      usedBy: []
    }],
    lintFindings: [],
    lintExecutions: [],
    lintHealth: {}
  };
  const audit = [];
  const service = createWikiLintService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async (type, detail) => audit.push({ type, detail }),
    cleanPublicPageText: (value) => String(value || ""),
    id: (prefix) => `${prefix}_${++counter}`,
    now: () => "2026-06-16T00:00:00.000Z",
    minParsedTextLength: 5
  });

  const first = await service.runLint();
  assert.equal(first.autoApplied.some((execution) => execution.candidateKind === "expire_pending_source"), true);
  assert.equal(state.sources[0].ignoredForIngest, true);

  const second = await service.runLint();
  assert.equal(second.skipped, true);
  assert.equal(second.reason, "content-unchanged");
  assert.equal(audit.at(-1).type, "wiki.lint.skip");
});

test("content fingerprint tracks large text changes through hashes", () => {
  const baseState = {
    entries: [{
      id: "entry1",
      title: "测试公司",
      type: "公司",
      updatedAt: "2026-06-25T00:00:00.000Z",
      summary: "摘要",
      companyIntro: "A".repeat(10000),
      sections: { 核心业务: "业务内容" },
      sourceIds: ["src1"]
    }],
    sources: [{
      id: "src1",
      title: "测试来源",
      parsedText: "B".repeat(10000),
      publicPages: [{ url: "https://example.com", rawText: "C".repeat(10000), rawMarkdown: "D".repeat(10000) }]
    }]
  };
  const changedState = JSON.parse(JSON.stringify(baseState));
  changedState.sources[0].publicPages[0].rawText = `${"C".repeat(9999)}E`;

  assert.notEqual(computeLintContentFingerprint(baseState), computeLintContentFingerprint(changedState));
});

test("content fingerprint tracks compact postgres source hashes", () => {
  const baseState = {
    entries: [],
    sources: [{
      id: "src1",
      title: "测试来源",
      lintContentHash: "hash-a",
      parsedText: "same compact preview"
    }]
  };
  const changedState = JSON.parse(JSON.stringify(baseState));
  changedState.sources[0].lintContentHash = "hash-b";

  assert.notEqual(computeLintContentFingerprint(baseState), computeLintContentFingerprint(changedState));
});

test("content fingerprint tracks compact postgres entry hashes", () => {
  const baseState = {
    entries: [{
      id: "entry1",
      title: "测试公司",
      type: "公司",
      lintContentHash: "entry-hash-a",
      summary: "same compact summary",
      sourceIds: []
    }],
    sources: []
  };
  const changedState = JSON.parse(JSON.stringify(baseState));
  changedState.entries[0].lintContentHash = "entry-hash-b";

  assert.notEqual(computeLintContentFingerprint(baseState), computeLintContentFingerprint(changedState));
});

test("records lint run summaries and structured skip runs", async () => {
  let counter = 0;
  let state = {
    entries: [],
    drafts: [],
    sources: [{
      id: "src1",
      title: "脏网页",
      createdAt: "2026-01-01T00:00:00.000Z",
      parsedText: "首页 新闻 产品 %E6%B5%8B%E8%AF%95%E5%85%AC%E5%8F%B8 正文内容",
      usedBy: []
    }],
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  };
  const service = createWikiLintService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    cleanPublicPageText: (value) => String(value || "").replace(/首页 新闻 产品/g, "").trim(),
    id: (prefix) => `${prefix}_${++counter}`,
    now: () => "2026-06-16T00:00:00.000Z",
    minParsedTextLength: 5
  });

  const first = await service.runLint();
  assert.equal(first.run.status, "succeeded");
  assert.equal(first.run.summary.autoApplyAttempted >= 1, true);
  assert.equal(typeof first.run.summary.healthScore, "number");
  assert.deepEqual(first.run.summary.remediation, {
    planned: 0,
    researchSucceeded: 0,
    patchGenerated: 0,
    qualityPassed: 0,
    autoApplied: 0,
    queuedReview: 0,
    rejected: 0,
    failed: 0
  });
  assert.equal(state.lintRuns[0].id, first.run.id);

  const second = await service.runLint();
  assert.equal(second.skipped, true);
  assert.equal(second.run.status, "skipped");
  assert.equal(second.run.reason, "content-unchanged");
  assert.equal(state.lintRuns[0].id, second.run.id);
});
