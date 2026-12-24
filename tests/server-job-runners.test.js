"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createServerJobRunnerFactory } = require("../server/server-job-runners.js");

test("server job runner leaves industry documents to the dedicated worker", () => {
  const factory = createServerJobRunnerFactory({
    runtimeRefs: {}
  });
  const job = { id: "job_prospectus_resume_1", type: "industry-prospectus-analysis", payload: { companyName: "星辰天合" } };
  assert.equal(factory.createPersistedJobRunner(job), null);
});

test("server job runner restores meeting prep jobs through the Feishu connector", async () => {
  const calls = [];
  const factory = createServerJobRunnerFactory({
    runtimeRefs: {},
    feishuConnector: {
      resumeMeetingPrepJob: async (job, context) => {
        calls.push({ job, context });
        return { ok: true, resumed: true };
      }
    }
  });
  const job = {
    id: "job_meeting_prep_1",
    type: "meeting-prep",
    payload: { prompt: "研究 xLLM", messageId: "message-1" }
  };
  const context = { checkpointData: { openDeepResearch: { threadId: "thread-1" } } };

  const runner = factory.createPersistedJobRunner(job);
  assert.equal(typeof runner, "function");
  assert.deepEqual(await runner(context), { ok: true, resumed: true });
  assert.deepEqual(calls, [{ job, context }]);
});

test("server job runner restores meeting sum jobs through the Feishu connector", async () => {
  const calls = [];
  const factory = createServerJobRunnerFactory({
    runtimeRefs: {},
    feishuConnector: {
      resumeMeetingSumJob: async (job, context) => {
        calls.push({ job, context });
        return { ok: true, resumed: true };
      }
    }
  });
  const job = {
    id: "job_meeting_sum_1",
    type: "meeting-sum",
    payload: { messageId: "message-1", meetingDocument: { fileKey: "file-1" } }
  };
  const context = { checkpointData: { meetingSum: { reportId: "report-1" } } };

  const runner = factory.createPersistedJobRunner(job);
  assert.equal(typeof runner, "function");
  assert.deepEqual(await runner(context), { ok: true, resumed: true });
  assert.deepEqual(calls, [{ job, context }]);
});

test("publication effects run in the server with registered domain subscribers", async () => {
  const calls = [];
  const factory = createServerJobRunnerFactory({ runtimeRefs: { entryWorkflowService: {
    runPublicationEffects: async payload => { calls.push(payload); return { ok: true }; }
  } } });
  const job = { id: "effects", type: "entry-publication-effects", payload: { version: 1, entryId: "entry" } };
  const context = { checkpointData: {} };
  assert.equal((await factory.createPersistedJobRunner(job)(context)).ok, true);
  assert.deepEqual(calls, [{ job, context }]);
});

test("resumed regeneration only checks the committed entry without another AI or repair pass", async () => {
  const { createWikiLintService } = require("../quality/wiki-lint-service.js");
  const scans = [], context = { checkpointData: { generated: true }, modelCallBudget: { original: true } };
  const forbidden = () => assert.fail("post-publication check must not run a model or remediation");
  const lint = createWikiLintService({
    readLintScanState: async payload => {
      scans.push(payload);
      assert.deepEqual(payload.entryIds, ["committed-entry"]);
      return { entries: [{ id: "committed-entry", type: "公司", title: "测试公司", status: "已发布", sourceIds: [] }],
        sources: [], lintFindings: [], lintConfig: { aiReviewEnabled: true, remediationEnabled: true } };
    },
    writeLintState: async () => ({ ok: true }),
    aiReviewService: { reviewCompanyFactConflicts: forbidden },
    remediationService: { remediateFindings: forbidden, resumeDeferred: forbidden }
  });
  const factory = createServerJobRunnerFactory({ readClientState: async () => ({ entries: [] }), runtimeRefs: {
    entryWorkflowService: { regenerateEntryDraft: async (payload, received) => {
      assert.equal(received, context);
      assert.equal(payload.autoApprove, true);
      return { ok: true, autoApproved: true, entryId: "committed-entry" };
    } }, wikiLintService: lint
  } });
  const result = await factory.createPersistedJobRunner({ type: "entry-regenerate", payload: { entryId: "original-entry" } })(context);
  assert.equal(result.ok, true);
  assert.equal(result.lint.ok, true);
  assert.equal(scans.length, 1);
  assert.equal(scans[0].aiReview, false);
  assert.equal(scans[0].skipRemediation, true);
});

test("resumed regeneration never turns a missing entry identity into a full lint scan", async () => {
  const factory = createServerJobRunnerFactory({ readClientState: async () => ({}), runtimeRefs: {
    entryWorkflowService: { regenerateEntryDraft: async () => ({ ok: true, autoApproved: true }) },
    wikiLintService: { runLint: async () => assert.fail("missing identity must not scan every entry") }
  } });
  const result = await factory.createPersistedJobRunner({ type: "entry-regenerate", payload: {} })({});
  assert.equal(result.ok, true, "committed publication is not reported as failed");
  assert.equal(result.lint.ok, false);
  assert.equal(result.lint.code, "POST_PUBLISH_ENTRY_ID_REQUIRED");
});

test("resumed regeneration uses its persisted target only when no merged target is returned", async () => {
  const calls = [];
  const factory = createServerJobRunnerFactory({ readClientState: async () => ({}), runtimeRefs: {
    entryWorkflowService: { regenerateEntryDraft: async () => ({ ok: true, autoApproved: true }) },
    wikiLintService: { runLint: async payload => { calls.push(payload); return { ok: true }; } }
  } });
  await factory.createPersistedJobRunner({ type: "entry-regenerate", payload: { entryId: "original" } })({});
  assert.deepEqual(calls, [{ actor: "entry.regenerate.resume", entryIds: ["original"], aiReview: false, skipRemediation: true }]);
});

test("resumed regeneration does not perform post-publication work for retained or failed drafts", async () => {
  for (const result of [{ ok: false, error: "blocked", draftId: "retained" }, { ok: true, autoApproved: false, draftId: "retained" }]) {
    const factory = createServerJobRunnerFactory({ readClientState: () => assert.fail("no publication response refresh"), runtimeRefs: {
      entryWorkflowService: { regenerateEntryDraft: async () => result },
      wikiLintService: { runLint: () => assert.fail("no publication scan") }
    } });
    assert.equal(await factory.createPersistedJobRunner({ type: "entry-regenerate", payload: { entryId: "original" } })({}), result);
  }
});
