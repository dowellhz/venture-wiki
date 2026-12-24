"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  ENTRY_REGENERATION_JOB_TYPE,
  runEntryRegenerationJob
} = require("../entry/entry-regeneration-job.js");

test("entry regeneration job delegates publication versioning and runs lint after auto publication", async () => {
  const calls = [];
  const result = await runEntryRegenerationJob({
    job: {
      type: ENTRY_REGENERATION_JOB_TYPE,
      payload: { entryId: "entry_1", actor: "tester" }
    },
    entryWorkflowService: {
      regenerateEntryDraft: async (payload) => {
        calls.push(["regenerate", payload]);
        return { ok: true, autoApproved: true, entryId: "entry_1" };
      }
    },
    wikiLintService: { runLint: async (payload) => { calls.push(["lint", payload]); return { ok: true }; } },
    readClientState: async () => ({ entries: [{ id: "entry_1" }] })
  });
  assert.equal(result.ok, true);
  assert.equal(result.state.entries[0].id, "entry_1");
  assert.deepEqual(calls.map((item) => item[0]), ["regenerate", "lint"]);
  assert.equal(calls[0][1].autoApprove, true);
  assert.equal(calls[0][1].versionSource, "regenerate_resume");
});

test("entry regeneration job retains a generated draft without publication side effects", async () => {
  let sideEffects = 0;
  const result = await runEntryRegenerationJob({
    job: { type: ENTRY_REGENERATION_JOB_TYPE, payload: { entryId: "entry_1" } },
    entryWorkflowService: {
      regenerateEntryDraft: async () => ({ ok: true, autoApproved: false, draftId: "draft_1" })
    },
    wikiLintService: { runLint: async () => { sideEffects += 1; } }
  });
  assert.equal(result.draftId, "draft_1");
  assert.equal(sideEffects, 0);
});
