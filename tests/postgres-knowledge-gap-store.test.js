"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresKnowledgeGapStore,
  mapKnowledgeGapRow
} = require("../storage/postgres/knowledge-operations/postgres-knowledge-gap-store.js");

test("postgres knowledge gap store uses a fingerprint upsert and repeat escalation", async () => {
  const calls = [];
  const store = createPostgresKnowledgeGapStore({
    query: async (sql, params) => {
      calls.push([sql, params]);
      return { rows: [{
        id: "gap_1",
        fingerprint: "fp",
        status: "evidence_pending",
        occurrences: 3,
        escalation_level: "evidence_pending",
        next_action: "await_new_evidence"
      }] };
    }
  });
  const result = await store.upsertKnowledgeGapWorkItem({
    id: "gap_1",
    fingerprint: "fp",
    kind: "qa_evidence_gap",
    status: "open",
    severity: "high",
    question: "问题",
    firstSeenAt: "2026-08-01T00:00:00.000Z",
    nextActionAt: "2026-08-01T00:00:00.000Z",
    repeatThreshold: 3
  });

  assert.equal(result.ok, true);
  assert.equal(result.workItem.status, "evidence_pending");
  assert.match(calls[0][0], /ON CONFLICT \(fingerprint\)/);
  assert.match(calls[0][0], /occurrences \+ 1/);
  assert.equal(calls[0][1][18], 3);
});

test("postgres knowledge gap store maps JSON and timestamps", () => {
  const mapped = mapKnowledgeGapRow({
    id: "gap_1",
    intents: '["financials"]',
    evidence_requirements: ["财务指标"],
    missing_evidence: "bad-json",
    data: '{"coverage":0.2}',
    first_seen_at: "2026-08-01T00:00:00.000Z"
  });
  assert.deepEqual(mapped.intents, ["financials"]);
  assert.deepEqual(mapped.evidenceRequirements, ["财务指标"]);
  assert.deepEqual(mapped.missingEvidence, []);
  assert.equal(mapped.data.coverage, 0.2);
  assert.equal(mapped.firstSeenAt, "2026-08-01T00:00:00.000Z");
});

test("postgres knowledge gap store claims and completes directed research atomically", async () => {
  const calls = [];
  const store = createPostgresKnowledgeGapStore({
    query: async (sql, params) => {
      calls.push([sql, params]);
      return { rows: [{
        id: "gap_1",
        fingerprint: "fp",
        entry_id: "entry_1",
        status: sql.includes("automatic_attempts = automatic_attempts + 1") ? "researching" : "resolved",
        automatic_attempts: 1
      }] };
    }
  });

  const claimed = await store.claimKnowledgeGapResearch({
    id: "gap_1",
    claimedAt: "2026-08-01T00:00:00.000Z"
  });
  const completed = await store.completeKnowledgeGapResearch({
    id: "gap_1",
    status: "resolved",
    nextAction: "none",
    completedAt: "2026-08-01T00:01:00.000Z",
    result: { entryId: "entry_1", autoApproved: true }
  });

  assert.equal(claimed.workItem.status, "researching");
  assert.match(calls[0][0], /FOR UPDATE|UPDATE wiki_knowledge_gap_work_items/);
  assert.match(calls[0][0], /next_action = 'research_evidence'/);
  assert.equal(completed.workItem.status, "resolved");
  assert.match(calls[1][0], /lastResearchResult/);
});
