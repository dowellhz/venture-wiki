"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildKnowledgeGapFromQaAudit
} = require("../qa/knowledge-gap-model.js");
const { createKnowledgeGapService } = require("../qa/knowledge-gap-service.js");

test("knowledge gap model creates deterministic actionable evidence work", () => {
  const detail = {
    question: "测试公司的 CEO 是谁？",
    entryId: "entry_1",
    intents: ["directors"],
    expectedEvidence: ["董事或高管姓名", "职务或身份"],
    missingEvidence: ["董事或高管姓名"],
    warnings: ["证据覆盖不足"],
    coverage: 0.5,
    contexts: 2,
    citations: 1,
    engine: "deepseek"
  };
  const first = buildKnowledgeGapFromQaAudit(detail, { now: () => "2026-08-01T00:00:00.000Z" });
  const second = buildKnowledgeGapFromQaAudit(detail, { now: () => "2026-08-02T00:00:00.000Z" });

  assert.equal(first.fingerprint, second.fingerprint);
  assert.equal(first.triggerReason, "evidence_coverage_gap");
  assert.equal(first.nextAction, "research_evidence");
  assert.deepEqual(first.evidenceRequirements, ["董事或高管姓名", "职务或身份"]);
});

test("knowledge gap model skips a sufficiently evidenced answer", () => {
  const gap = buildKnowledgeGapFromQaAudit({
    question: "测试公司的业务是什么？",
    contexts: 3,
    citations: 2,
    coverage: 1,
    expectedEvidence: ["业务或产品说明"],
    missingEvidence: []
  });
  assert.equal(gap, null);
});

test("knowledge gap service persists and audits a deduplicated work item", async () => {
  const calls = [];
  const service = createKnowledgeGapService({
    repository: {
      async upsertKnowledgeGapWorkItem(item) {
        calls.push(["upsert", item]);
        return { ok: true, workItem: { ...item, occurrences: 2 } };
      }
    },
    appendAuditEvent: async (type, detail) => calls.push([type, detail]),
    now: () => "2026-08-01T00:00:00.000Z"
  });
  const result = await service.recordFromQaAudit({
    question: "融资来源是什么？",
    intents: ["citation_provenance"],
    expectedEvidence: ["可核验外部证据"],
    missingEvidence: ["可核验外部证据"],
    coverage: 0,
    contexts: 0,
    citations: 0,
    requiresExternalEvidence: true
  });

  assert.equal(result.ok, true);
  assert.equal(result.workItem.occurrences, 2);
  assert.equal(calls[0][0], "upsert");
  assert.equal(calls[1][0], "qa.knowledge_gap.recorded");
});

test("knowledge gap service keeps the candidate visible when persistence is unavailable", async () => {
  const audits = [];
  const service = createKnowledgeGapService({
    appendAuditEvent: async (type, detail) => audits.push([type, detail])
  });
  const result = await service.recordFromQaAudit({
    question: "完全没有资料的问题",
    contexts: 0,
    citations: 0,
    coverage: 0
  });

  assert.equal(result.ok, false);
  assert.equal(result.contentRetained, true);
  assert.equal(result.workItem.question, "完全没有资料的问题");
  assert.equal(audits[0][0], "qa.knowledge_gap.persistence_unavailable");
});

test("knowledge gap service atomically claims and queues entry-bound research", async () => {
  const calls = [];
  const service = createKnowledgeGapService({
    repository: {
      async upsertKnowledgeGapWorkItem(item) {
        return { ok: true, workItem: { ...item, id: "gap_1", entryId: "entry_1" } };
      },
      async claimKnowledgeGapResearch({ id }) {
        calls.push(["claim", id]);
        return {
          ok: true,
          workItem: {
            id,
            fingerprint: "abcdef0123456789abcdef0123456789",
            entryId: "entry_1",
            question: "CEO 是谁？",
            intents: ["directors"],
            automaticAttempts: 1
          }
        };
      }
    },
    enqueuePersistedJob: async (jobId, metadata) => {
      calls.push(["enqueue", jobId, metadata]);
      return { ok: true, queued: true };
    },
    appendAuditEvent: async (type, detail) => calls.push([type, detail]),
    now: () => "2026-08-01T00:00:00.000Z"
  });

  const result = await service.recordFromQaAudit({
    entryId: "entry_1",
    question: "CEO 是谁？",
    intents: ["directors"],
    contexts: 0,
    citations: 0,
    coverage: 0
  });

  assert.equal(result.ok, true);
  assert.equal(result.researchJob.status, "queued");
  assert.equal(calls.some((call) => call[0] === "claim"), true);
  assert.equal(calls.some((call) => call[0] === "enqueue"), true);
  assert.equal(calls.some((call) => call[0] === "qa.knowledge_gap.research_queued"), true);
});
