"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  KNOWLEDGE_GAP_RESEARCH_JOB_TYPE,
  buildKnowledgeGapResearchJob,
  enqueueKnowledgeGapResearchJob,
  resolveKnowledgeGapTargetFields,
  runKnowledgeGapResearchJob
} = require("../qa/knowledge-gap-research-job.js");
const { createEntryRegenerationPort } = require("../entry/entry-regeneration-port.js");

test("knowledge gap research maps evidence intents to authoritative company sections", () => {
  assert.deepEqual(resolveKnowledgeGapTargetFields({
    intents: ["directors", "funding"],
    missingEvidence: ["CEO 姓名", "本轮融资投资方"]
  }), ["CEO", "本轮融资", "融资历史"]);
});

test("knowledge gap research job uses a stable attempt-scoped identity", async () => {
  const queued = [];
  const workItem = {
    id: "gap_1",
    fingerprint: "abcdef0123456789abcdef0123456789",
    entryId: "entry_1",
    question: "CEO 是谁？",
    intents: ["directors"],
    automaticAttempts: 2
  };
  const job = buildKnowledgeGapResearchJob(workItem);
  const result = await enqueueKnowledgeGapResearchJob({
    workItem,
    enqueuePersistedJob: async (jobId, metadata) => {
      queued.push([jobId, metadata]);
      return { ok: true, queued: true };
    }
  });

  assert.equal(job.type, KNOWLEDGE_GAP_RESEARCH_JOB_TYPE);
  assert.equal(job.jobId, "job_knowledge_gap_abcdef0123456789abcdef01_2");
  assert.deepEqual(job.payload.targetFields, ["CEO"]);
  assert.equal(result.ok, true);
  assert.equal(queued[0][1].type, KNOWLEDGE_GAP_RESEARCH_JOB_TYPE);
});

test("knowledge gap research regenerates through the quality-gated workflow and resolves", async () => {
  const calls = [];
  const result = await runKnowledgeGapResearchJob({
    job: {
      payload: {
        workItemId: "gap_1",
        fingerprint: "fp",
        entryId: "entry_1",
        question: "融资来源是什么？",
        evidenceRequirements: ["投资方"],
        targetFields: ["本轮融资"],
        automaticAttempt: 1
      }
    },
    entryRegenerationPort: createEntryRegenerationPort({
      async regenerateEntryDraft(payload) {
        calls.push(["regenerate", payload]);
        return { ok: true, draftId: "draft_1", entryId: "entry_1", autoApproved: true };
      }
    }),
    repository: {
      async completeKnowledgeGapResearch(payload) {
        calls.push(["complete", payload]);
        return { ok: true };
      }
    },
    appendAuditEvent: async (type, detail) => calls.push([type, detail]),
    now: () => "2026-08-01T00:00:00.000Z"
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "resolved");
  assert.equal(calls[0][1].autoApprove, true);
  assert.equal(calls[0][1].bypassQualityGate, false);
  assert.deepEqual(calls[0][1].targetFields, ["本轮融资"]);
  assert.equal(calls[1][1].status, "resolved");
  assert.equal(calls[2][0], "qa.knowledge_gap.research_resolved");
});

test("knowledge gap research retains a failed draft and waits for evidence", async () => {
  const completions = [];
  let attempts = 0;
  const result = await runKnowledgeGapResearchJob({
    job: { payload: { workItemId: "gap_1", entryId: "entry_1", automaticAttempt: 1 } },
    entryRegenerationPort: createEntryRegenerationPort({
      async regenerateEntryDraft() {
        attempts += 1;
        return { ok: false, error: "关键证据冲突", draftId: "draft_kept", contentRetained: true };
      }
    }),
    repository: {
      async completeKnowledgeGapResearch(payload) {
        completions.push(payload);
      }
    },
    maxRegenerationAttempts: 2
  });

  assert.equal(attempts, 2);
  assert.equal(result.ok, false);
  assert.equal(result.draftId, "draft_kept");
  assert.equal(result.contentRetained, true);
  assert.equal(completions[0].status, "evidence_pending");
  assert.equal(completions[0].nextAction, "await_new_evidence");
});

test("entry regeneration port fails closed and preserves transient context", async () => {
  const unavailable = await createEntryRegenerationPort().regenerateForEvidence({ entryId: "entry_1" });
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.contentRetained, true);

  const context = { signal: new AbortController().signal };
  let receivedContext = null;
  const result = await createEntryRegenerationPort({
    regenerateEntryDraft: async (_message, executionContext) => {
      receivedContext = executionContext;
      return { ok: true };
    }
  }).regenerateForEvidence({ entryId: "entry_1" }, context);
  assert.equal(result.ok, true);
  assert.equal(receivedContext, context);
});

test("QA knowledge gap job depends only on the narrow Entry regeneration port", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "..", "qa", "knowledge-gap-research-job.js"),
    "utf8"
  );
  assert.doesNotMatch(source, /entryWorkflowService/);
  assert.match(source, /entryRegenerationPort\.regenerateForEvidence/);
});
