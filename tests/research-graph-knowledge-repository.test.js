"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createResearchGraphKnowledgeRepository
} = require("../report/research-graph-knowledge-repository.js");

test("research graph knowledge repository persists revision-fenced dedicated state", async () => {
  let state = {
    knowledgeBase: {
      concepts: [{ name: "机器人", terms: ["机器人"] }],
      relations: [],
      ignoredCandidates: []
    },
    revision: 3
  };
  const writes = [];
  const repository = createResearchGraphKnowledgeRepository({
    stateStore: {
      isEnabled: () => true,
      readResearchGraphKnowledgeState: async () => state,
      writeResearchGraphKnowledgeState: async (knowledgeBase, options) => {
        writes.push({ knowledgeBase, options });
        state = { knowledgeBase, revision: state.revision + 1 };
        return { ok: true, ...state };
      }
    }
  });

  const snapshot = await repository.readKnowledgeBaseSnapshot();
  const current = snapshot.knowledgeBase;
  const result = await repository.writeKnowledgeBase({
    concepts: [...current.concepts, { name: "人形机器人", terms: ["人形机器人"] }],
    relations: [{
      from: "机器人",
      to: "人形机器人",
      relation: "contains",
      weight: 0.8,
      reason: "人工确认"
    }],
    ignoredCandidates: []
  }, { expectedRevision: snapshot.revision });

  assert.equal(result.ok, true);
  assert.equal(result.storage, "postgres");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].options.expectedRevision, 3);
  assert.equal(writes[0].knowledgeBase.relations[0].to, "人形机器人");
  assert.equal(result.revision, 4);
  assert.equal((await repository.readKnowledgeBase()).relations[0].to, "人形机器人");
});

test("research graph knowledge repository fails closed when enabled Postgres lacks its owner methods", async () => {
  const repository = createResearchGraphKnowledgeRepository({
    stateStore: { isEnabled: () => true }
  });

  await assert.rejects(() => repository.readKnowledgeBase(), /repository unavailable/);
  const result = await repository.writeKnowledgeBase({ concepts: [] });
  assert.equal(result.ok, false);
});
