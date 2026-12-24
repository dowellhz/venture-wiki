"use strict";

const { Result } = require("../shared/result.js");
const {
  loadKnowledgeBase,
  normalizeKnowledgeBase,
  writeKnowledgeBase
} = require("./research-graph-knowledge-store.js");

function createResearchGraphKnowledgeRepository({
  stateStore,
  knowledgeConfigPath,
  liveKnowledgeBase = null
} = {}) {
  const postgresEnabled = Boolean(stateStore?.isEnabled?.());
  const hasPersistentState = Boolean(
    stateStore?.readResearchGraphKnowledgeState
    && stateStore?.writeResearchGraphKnowledgeState
  );
  let localRevision = 0;

  async function readKnowledgeBaseSnapshot() {
    if (!hasPersistentState) {
      if (postgresEnabled) throw new Error("Research graph knowledge repository unavailable");
      return {
        knowledgeBase: loadKnowledgeBase(knowledgeConfigPath),
        revision: localRevision,
        storage: "file"
      };
    }
    const stored = await stateStore.readResearchGraphKnowledgeState();
    return stored?.knowledgeBase && typeof stored.knowledgeBase === "object"
      ? {
          knowledgeBase: normalizeKnowledgeBase(stored.knowledgeBase),
          revision: Math.max(0, Number(stored.revision) || 0),
          storage: "postgres"
        }
      : {
          knowledgeBase: loadKnowledgeBase(knowledgeConfigPath),
          revision: 0,
          storage: "postgres"
        };
  }

  async function readKnowledgeBase() {
    return (await readKnowledgeBaseSnapshot()).knowledgeBase;
  }

  async function writeKnowledgeBaseState(next, { expectedRevision = localRevision } = {}) {
    if (!hasPersistentState) {
      if (postgresEnabled) return Result.fail("Research graph knowledge repository unavailable");
      if (Number(expectedRevision) !== localRevision) {
        return Result.fail("research graph knowledge changed concurrently", {
          code: "knowledge_revision_conflict"
        });
      }
      localRevision += 1;
      return Result.ok({
        knowledgeBase: writeKnowledgeBase(knowledgeConfigPath, next, liveKnowledgeBase),
        revision: localRevision,
        storage: "file"
      });
    }
    const normalized = normalizeKnowledgeBase(next);
    const result = await stateStore.writeResearchGraphKnowledgeState(normalized, {
      expectedRevision
    });
    if (result?.ok === false) return result;
    syncLiveKnowledgeBase(liveKnowledgeBase, normalized);
    return Result.ok({
      knowledgeBase: normalized,
      revision: Number(result.revision || Number(expectedRevision) + 1),
      storage: "postgres"
    });
  }

  return {
    readKnowledgeBase,
    readKnowledgeBaseSnapshot,
    writeKnowledgeBase: writeKnowledgeBaseState
  };
}

function syncLiveKnowledgeBase(target, source) {
  if (!target) return;
  target.concepts = source.concepts;
  target.relations = source.relations;
  target.ignoredCandidates = source.ignoredCandidates;
}

module.exports = {
  createResearchGraphKnowledgeRepository
};
