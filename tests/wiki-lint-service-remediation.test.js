const { createPatchInputBinding } = require("../quality/wiki-lint-patch-input-binding.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiLintService } = require("../quality/wiki-lint-service.js");

function createRemediationState({ lintConfig } = {}) {
  return {
    ...(lintConfig ? { lintConfig } : {}),
    entries: [{
      id: "entry1",
      title: "测试公司",
      type: "公司",
      status: "已发布",
      summary: "测试公司提供软件服务。",
      companyIntro: "测试公司提供软件服务。",
      sections: {},
      sourceIds: ["src1"]
    }],
    drafts: [],
    sources: [{ id: "src1", title: "官网", parsedText: "测试公司提供软件服务。" }],
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  };
}

test("wiki lint remediation is disabled by default", async () => {
  let called = 0;
  let state = createRemediationState();
  const service = createWikiLintService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    remediationService: {
      remediateFindings: async () => {
        called += 1;
        return {};
      }
    },
    cleanPublicPageText: (value) => String(value || ""),
    id: (prefix) => `${prefix}_rem_disabled`,
    now: () => "2026-06-16T00:00:00.000Z",
    minParsedTextLength: 5
  });

  const result = await service.runLint({ force: true, autoApply: false });

  assert.equal(called, 0);
  assert.equal(result.remediation.executions.length, 0);
  assert.equal(result.summary.remediation.planned, 0);
});

test("wiki lint remediation records executions and run summary when enabled", async () => {
  const audits = [];
  let state = createRemediationState({
    lintConfig: { remediationEnabled: true }
  });
  const service = createWikiLintService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    remediationService: {
      remediateFindings: async ({ findings, actor }) => ({
        plans: [{ findingId: findings[0].id }],
        executions: [{
          id: "rem_exec_1",
          mode: "auto_remediation",
          findingId: findings[0].id,
          targetId: findings[0].targetId,
          targetField: "sections.CEO",
          category: findings[0].category,
          stage: "applied",
          status: "succeeded",
          strategy: "web_research",
          actor,
          effects: [{
            path: "sections.CEO",
            storagePath: "sections.CEO",
            before: "",
            after: "张三",
            changed: true
          }]
        }],
        summary: {
          planned: 1,
          researchSucceeded: 1,
          patchGenerated: 1,
          qualityPassed: 1,
          autoApplied: 1,
          queuedReview: 0,
          rejected: 0,
          failed: 0
        }
      })
    },
    cleanPublicPageText: (value) => String(value || ""),
    id: (prefix) => `${prefix}_rem_enabled`,
    now: () => "2026-06-16T00:00:00.000Z",
    minParsedTextLength: 5
  });

  const result = await service.runLint({ force: true, autoApply: false, actor: "测试" });

  assert.equal(result.remediation.summary.planned, 1);
  assert.equal(result.summary.remediation.autoApplied, 1);
  assert.equal(state.lintExecutions[0].id, "rem_exec_1");
  assert.equal(state.lintExecutions[0].effects[0].storagePath, "sections.CEO");
  assert.equal(state.lintRuns[0].summary.remediation.patchGenerated, 1);
  const runAudit = audits.find((audit) => audit.type === "wiki.lint.run");
  assert.equal(runAudit.detail.appliedRemediation[0].storagePath, "sections.CEO");
  assert.equal(runAudit.detail.appliedRemediation[0].after, "张三");
});

test("wiki lint remediation honors explicit worker payload overrides", async () => {
  let received = null;
  let state = createRemediationState({
    lintConfig: { mode: "review-first", remediationEnabled: false, remediationAutoApply: false }
  });
  const service = createWikiLintService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    remediationService: {
      remediateFindings: async ({ findings, allowMediumRiskAutoApply }) => {
        received = { findings: findings.length, allowMediumRiskAutoApply };
        return {
          executions: [],
          summary: {
            planned: 1,
            researchSucceeded: 0,
            patchGenerated: 0,
            qualityPassed: 0,
            autoApplied: 0,
            queuedReview: 0,
            rejected: 0,
            failed: 0
          }
        };
      }
    },
    cleanPublicPageText: (value) => String(value || ""),
    id: (prefix) => `${prefix}_rem_payload`,
    now: () => "2026-06-16T00:00:00.000Z",
    minParsedTextLength: 5
  });

  const result = await service.runLint({
    force: true,
    autoApply: false,
    remediate: true,
    remediationAutoApply: true,
    actor: "worker"
  });

  assert.equal(received.allowMediumRiskAutoApply, true);
  assert.equal(received.findings > 0, true);
  assert.equal(result.summary.remediation.planned, 1);
  assert.equal(state.lintConfig.remediationEnabled, true);
  assert.equal(state.lintConfig.remediationAutoApply, true);
});

test("wiki lint applies stored remediation patches", async () => {
  let state = {
    entries: [{ id: "entry1", summary: "旧摘要", sections: {} }],
    lintFindings: [{
      id: "finding1",
      status: "awaiting_review",
      targetId: "entry1",
      category: "company_field_gap",
      detail: { remediation: { patch: { targetId: "entry1", operations: [{ op: "replace", path: "summary", before: "旧摘要", after: "新摘要" }] } } }
    }],
    lintExecutions: []
  };
  state.lintFindings[0].detail.remediation.patch.inputBinding = createPatchInputBinding(state.entries[0]);
  const service = createWikiLintService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    id: (prefix) => `${prefix}_stored_rem`,
    now: () => "2026-07-05T00:00:00.000Z"
  });

  const result = await service.applyRemediationPatch({ findingId: "finding1" });

  assert.equal(result.ok, true);
  assert.equal(state.entries[0].summary, "新摘要");
  assert.equal(state.lintFindings[0].status, "resolved");
});

test("a worker run forwards generated source dependencies through final entry persistence", async () => {
  const { createPostgresLintEntryWriter } = require("../storage/postgres/postgres-lint-entry-writer.js");
  const state = createRemediationState();
  state.entries[0].entryRevision = 4;
  const binding = createPatchInputBinding(state.entries[0], {}, state.sources);
  let writes = 0;
  const service = createWikiLintService({ readLintScanState: async () => state,
    writeEntryRecord: createPostgresLintEntryWriter({ commitLintApplyTarget: async command => {
      writes++;
      assert.deepEqual(command.expectedSourceVersions, binding.sourceVersions);
      assert.equal(command.expectedRevision, 4);
      return { ok: true, entryRevision: 5 };
    } }), writeLintState: async () => {}, requireTargetedRunPersistence: true,
    remediationService: { remediateFindings: async () => ({ executions: [{ id: "r", targetId: "entry1", stage: "applied",
      status: "succeeded", patch: { inputBinding: binding } }], summary: { autoApplied: 1 } }) } });
  await service.runLint({ force: true, aiReview: false, autoApply: false, remediate: true });
  assert.equal(writes, 1);
});

test("lint remediation accepts only the separately supplied server execution context", async () => {
  const state = createRemediationState();
  const executionContext = { marker: "server", checkpoint: async () => ({ ok: true }) };
  const received = [];
  const service = createWikiLintService({ readLintScanState: async () => state, writeLintState: async () => {},
    remediationService: { remediateFindings: async input => {
      received.push(input.executionContext);
      return { executions: [], summary: { autoApplied: 0 } };
    } } });
  const payload = { force: true, remediate: true, aiReview: false, autoApply: false, executionContext: { marker: "forged" } };
  await service.runLint(payload, executionContext);
  await service.runLint(payload);
  assert.equal(received[0], executionContext);
  assert.deepEqual(received[1], {});
});

test("scan dispatches deferred repairs only after confirmed persistence and retries on unchanged content", async () => {
  for (const fail of [false, true]) {
    const state = createRemediationState({ lintConfig: { remediationEnabled: true } });
    const calls = [];
    let persistedState = state;
    const service = createWikiLintService({ readState: async () => persistedState,
      writeState: async (next) => { calls.push("persist"); if (fail) throw new Error("persist failed"); persistedState = next; return next; },
      cleanPublicPageText: text => text, appendAuditEvent: async () => {},
      remediationService: { remediateFindings: async () => ({ plans: [], executions: [], deferred: [{ findingId: "f" }], summary: {} }),
        dispatchDeferred: async result => { calls.push("dispatch"); assert.equal(result.deferred[0].findingId, "f"); return [{ ok: true, queued: true }]; },
        resumeDeferred: async () => { calls.push("resume"); return { scheduled: [{ ok: true }] }; } } });
    const run = service.runLint({ force: true, autoApply: false, aiReview: false });
    if (fail) { await assert.rejects(run, /persist failed/); assert.deepEqual(calls, ["persist"]); }
    else {
      assert.equal((await run).remediation.scheduled[0].queued, true);
      assert.deepEqual(calls, ["persist", "dispatch"]);
      await service.runLint({ autoApply: false, aiReview: false });
      assert.deepEqual(calls.slice(-2), ["persist", "resume"]);
    }
  }
});
