"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresResearchGraphKnowledgeStore
} = require("../storage/postgres/content-relation/postgres-research-graph-knowledge-store.js");

test("postgres research graph knowledge store reads dedicated revisioned state", async () => {
  const store = createPostgresResearchGraphKnowledgeStore({
    query: async (sql, params) => {
      assert.match(sql, /FROM wiki_research_graph_knowledge_state/);
      assert.deepEqual(params, ["default"]);
      return { rows: [{
        knowledge: { concepts: [{ id: "robotics" }] },
        revision: "7",
        updated_at: "2026-10-06T01:02:03.000Z"
      }] };
    }
  });

  assert.deepEqual(await store.readResearchGraphKnowledgeState(), {
    knowledgeBase: { concepts: [{ id: "robotics" }] },
    revision: 7,
    updatedAt: "2026-10-06T01:02:03.000Z"
  });
});

test("postgres research graph knowledge store fences creates and updates by expected revision", async () => {
  const calls = [];
  const store = createPostgresResearchGraphKnowledgeStore({
    query: async (sql, params) => {
      calls.push([sql, params]);
      return { rows: [{ knowledge: JSON.parse(params[1]), revision: "4" }] };
    }
  });
  const knowledgeBase = { concepts: [], relations: [], ignoredCandidates: [] };

  const result = await store.writeResearchGraphKnowledgeState(knowledgeBase, {
    expectedRevision: 3
  });

  assert.equal(result.ok, true);
  assert.equal(result.revision, 4);
  assert.deepEqual(calls[0][1], ["default", JSON.stringify(knowledgeBase), 3]);
  assert.match(calls[0][0], /SELECT \$1, \$2::jsonb, 1, now\(\)/);
  assert.match(calls[0][0], /WHERE \$3 = 0/);
  assert.match(calls[0][0], /ON CONFLICT \(state_key\) DO UPDATE/);
  assert.match(calls[0][0], /wiki_research_graph_knowledge_state\.revision = \$3/);
});

test("postgres research graph knowledge store returns a typed conflict after a lost CAS", async () => {
  const store = createPostgresResearchGraphKnowledgeStore({
    query: async () => ({ rows: [] })
  });

  const result = await store.writeResearchGraphKnowledgeState({}, { expectedRevision: 2 });

  assert.equal(result.ok, false);
  assert.equal(result.code, "knowledge_revision_conflict");
  assert.match(result.error, /changed concurrently/);
});
