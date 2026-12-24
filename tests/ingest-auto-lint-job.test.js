"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildIngestAutoLintJobId, enqueueIngestAutoLintJob,
  prepareIngestAutoLintJob, runWikiLintJob
} = require("../ingest/ingest-auto-lint-job.js");

test("ingest auto lint job builds stable payloads and ids", () => {
  assert.equal(buildIngestAutoLintJobId({ entryId: "entry/中文 1" }), "job_wiki_lint_entry_1");
  assert.equal(buildIngestAutoLintJobId(), "job_wiki_lint_unknown");
  const prepared = prepareIngestAutoLintJob({
    draft: { id: "d1", title: "Acme" }, approval: { entryId: "e1", entryTitle: "Acme Entry" },
    options: { uploader: "Alice", reviewer: "Reviewer", channel: "web", origin: "ingest" }
  });
  assert.equal(prepared.jobId, "job_wiki_lint_e1");
  assert.equal(prepared.payload.actor, "Alice");
  assert.equal(prepared.payload.verifyActor, "Alice复检");
  assert.equal(prepared.payload.jobOrigin, "ingest");
});

test("ingest auto lint enqueue covers unavailable, malformed and duplicate jobs", async () => {
  assert.equal(await enqueueIngestAutoLintJob(), null);
  assert.equal(await enqueueIngestAutoLintJob({ enqueuePersistedJob: async () => ({ ok: true }), lint: { jobId: "missing-payload" } }), null);
  const audits = [];
  const result = await enqueueIngestAutoLintJob({
    enqueuePersistedJob: async (jobId, input) => ({ ok: true, accepted: true, duplicate: true, status: "running", jobId, input }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    draft: { id: "d1", title: "Acme" }, approval: { entryId: "e1" }, options: { actor: "Admin" }
  });
  assert.deepEqual(result, { ok: true, async: true, queued: true, duplicate: true, jobId: "job_wiki_lint_e1", status: "running" });
  assert.equal(audits[0].type, "wiki.lint.async_queued");
  assert.equal(audits[0].detail.actor, "Admin");
});

test("wiki lint job validates service and runs two summarized passes", async () => {
  await assert.rejects(runWikiLintJob(), /unavailable/);
  await assert.rejects(runWikiLintJob({
    job: { payload: {} },
    wikiLintService: { runLint: async () => ({ ok: true }) }
  }), /entryId is required/);
  const progress = [];
  const calls = [];
  const results = [
    { ok: true, health: { score: 90, open: 2 }, summary: { autoApplySucceeded: 3, autoApplyFailed: 1, open: 2, resolved: 3 } },
    { ok: true, skipped: true, reason: "clean" }
  ];
  const result = await runWikiLintJob({
    job: { payload: { actor: "Alice", verifyActor: "Bob", autoApply: false, entryId: "entry_acme", entryTitle: "Acme" } },
    wikiLintService: { runLint: async (input) => { calls.push(input); return results.shift(); } },
    context: { reportProgress: (event) => progress.push(event) }
  });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [
    { actor: "Alice", autoApply: false, reason: "ingest-auto-approval", entryIds: ["entry_acme"] },
    { actor: "Bob", autoApply: false, reason: "ingest-auto-approval-verify", entryIds: ["entry_acme"] }
  ]);
  assert.deepEqual(result.firstPass.health, { score: 90, open: 2 });
  assert.equal(result.verifyPass.reason, "clean");
  assert.deepEqual(progress.map(({ stageIndex }) => stageIndex), [1, 2, 3]);
  assert.match(progress[1].detail, /open=2/);
  assert.equal(progress[2].detail, "clean");
});

test("wiki lint job applies default actors and auto apply behavior", async () => {
  const calls = [];
  await runWikiLintJob({
    job: { payload: { entryId: "entry_default" } }, wikiLintService: { runLint: async (input) => { calls.push(input); return { ok: false, autoApplied: [1, 2] }; } }
  });
  assert.equal(calls[0].actor, "异步入库清洗");
  assert.equal(calls[1].actor, "异步入库清洗复检");
  assert.equal(calls[0].autoApply, true);
  assert.deepEqual(calls[0].entryIds, ["entry_default"]);
});

test("wiki lint job skips the verification pass when the targeted entry did not change", async () => {
  const calls = [];
  const result = await runWikiLintJob({
    job: { payload: { entryId: "entry_unchanged", actor: "Alice" } },
    wikiLintService: {
      runLint: async (input) => {
        calls.push(input);
        return { ok: true, summary: { autoApplySucceeded: 0, remediation: { autoApplied: 0 } } };
      }
    }
  });

  assert.equal(calls.length, 1);
  assert.equal(result.verifyPass.skipped, true);
  assert.equal(result.verifyPass.reason, "no-changes-to-verify");
});
