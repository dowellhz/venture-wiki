"use strict";

const { Result } = require("../shared/result.js");
const {
  candidateKindsForHandler
} = require("../shared/wiki-lint-candidate-registry.js");

const RELATION_LINT_COMMAND_KINDS = new Set(candidateKindsForHandler("relation-command"));

function createRelationLintCommandService({ repository, now = () => new Date().toISOString() } = {}) {
  async function executeLintRelationCommand({ entryId, kind, relationIds = [], actor = "wiki.lint" } = {}) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId is required");
    if (!RELATION_LINT_COMMAND_KINDS.has(kind)) {
      return Result.fail(`unsupported relation lint command: ${kind || ""}`);
    }
    let retracted = 0;
    if (kind === "repair_content_relations") {
      const result = await repository.retractEntryAssertionsByIds({
        entryId: id,
        assertionIds: relationIds
      });
      if (result.ok === false) return result;
      retracted = result.retracted || 0;
    }
    const projectorKeys = kind === "rebuild_authoritative_relations"
      ? ["authoritative_entry_v1"]
      : kind === "add_content_connection"
        ? ["content_connection_planner_v1"]
        : ["authoritative_entry_v1", "content_connection_planner_v1"];
    const tasks = [];
    for (const projectorKey of projectorKeys) {
      const queued = await repository.enqueueProjectionTask({
        ownerType: "wiki_entry",
        ownerId: id,
        projectorKey,
        sourceRevision: "",
        actor
      });
      if (queued.ok === false) return queued;
      tasks.push(queued.task);
    }
    return Result.ok({
      entryId: id,
      kind,
      retracted,
      tasks,
      queuedAt: now()
    });
  }

  return { executeLintRelationCommand };
}

module.exports = {
  RELATION_LINT_COMMAND_KINDS,
  createRelationLintCommandService
};
