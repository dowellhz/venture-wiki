"use strict";

const { deterministicId } = require("./relation-model.js");
const { getPredicateDefinition } = require("./relation-predicate-registry.js");

function createRelationLintSnapshotService({ repository } = {}) {
  async function readSnapshot({ entries = [] } = {}) {
    const published = entries.filter((entry) => entry?.id && entry.status === "已发布");
    const records = await repository.readLintRelationRecords({
      entryIds: published.map((entry) => entry.id)
    });
    const entryById = new Map(published.map((entry) => [entry.id, entry]));
    const byEntryId = Object.fromEntries(published.map((entry) => [entry.id, emptyEntrySnapshot()]));
    for (const relation of records.relations || []) {
      inspectRelation(relation, { byEntryId, entryById });
    }
    for (const candidate of records.candidates || []) {
      if (candidate.candidateType !== "editorial_connection") continue;
      const snapshot = byEntryId[candidate.ownerId];
      if (!snapshot || !candidate.data?.targetEntryId) continue;
      snapshot.strongCandidates.push({
        id: candidate.id,
        predicate: candidate.predicate,
        targetEntryId: candidate.data.targetEntryId,
        reason: candidate.reason || ""
      });
    }
    return {
      available: true,
      byEntryId,
      revision: deterministicId("lint_rel", JSON.stringify({
        relations: (records.relations || []).map(relationRevisionItem),
        candidates: (records.candidates || []).map(candidateRevisionItem)
      }))
    };
  }

  return { readSnapshot };
}

function inspectRelation(relation, { byEntryId, entryById }) {
  const definition = getPredicateDefinition(relation.predicate);
  const endpoints = [relation.subject, relation.object];
  for (const endpoint of endpoints) {
    if (endpoint.refType !== "wiki_entry" || !byEntryId[endpoint.refId]) continue;
    const snapshot = byEntryId[endpoint.refId];
    snapshot.activeRelationCount += 1;
    if (definition?.relationClass === "editorial") snapshot.editorialCount += 1;
    else snapshot.factCount += 1;
    const other = endpoint === relation.subject ? relation.object : relation.subject;
    if (other.lifecycleStatus !== "active") {
      snapshot.broken.push({ relationId: relation.id, predicate: relation.predicate, target: other });
    }
    if (isStaleEditorialRelation(relation, definition, entryById)) {
      snapshot.stale.push({ relationId: relation.id, predicate: relation.predicate, target: other });
    }
  }
}

function isStaleEditorialRelation(relation, definition, entryById) {
  if (definition?.lifecyclePolicy !== "owner_and_target_revision") return false;
  const owner = entryById.get(relation.ownerId);
  const targetId = relation.object?.refType === "wiki_entry" ? relation.object.refId : "";
  const target = entryById.get(targetId);
  const ownerRevision = entryRevision(owner);
  const targetRevision = entryRevision(target);
  return Boolean(
    (ownerRevision && relation.sourceRevision && ownerRevision !== relation.sourceRevision)
    || (targetRevision && relation.data?.targetEntryRevision
      && targetRevision !== relation.data.targetEntryRevision)
  );
}

function entryRevision(entry = {}) {
  return String(entry?.contentHash || entry?.lintContentHash || entry?.updatedAt || "").trim();
}

function emptyEntrySnapshot() {
  return {
    activeRelationCount: 0,
    factCount: 0,
    editorialCount: 0,
    broken: [],
    stale: [],
    strongCandidates: []
  };
}

function relationRevisionItem(item = {}) {
  return [
    item.id,
    item.sourceRevision,
    item.lifecycleStatus,
    item.subject?.lifecycleStatus,
    item.object?.lifecycleStatus,
    item.data?.targetEntryRevision
  ];
}

function candidateRevisionItem(item = {}) {
  return [item.id, item.sourceRevision, item.updatedAt];
}

module.exports = {
  createRelationLintSnapshotService,
  emptyEntrySnapshot,
  entryRevision,
  isStaleEditorialRelation
};
