"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createRelationLintCommandService
} = require("../content-relation/relation-lint-command-service.js");

test("relation lint repair retracts only named entry edges and queues both rebuild paths", async () => {
  const calls = [];
  const service = createRelationLintCommandService({
    repository: {
      retractEntryAssertionsByIds: async (options) => {
        calls.push({ type: "retract", options });
        return { ok: true, retracted: 1 };
      },
      enqueueProjectionTask: async (options) => {
        calls.push({ type: "enqueue", options });
        return { ok: true, task: { id: `task_${options.projectorKey}` } };
      }
    },
    now: () => "2026-07-31T00:00:00.000Z"
  });

  const result = await service.executeLintRelationCommand({
    entryId: "entry_1",
    kind: "repair_content_relations",
    relationIds: ["relation_1"],
    actor: "test"
  });

  assert.equal(result.ok, true);
  assert.equal(result.retracted, 1);
  assert.deepEqual(calls.map((item) => item.type), ["retract", "enqueue", "enqueue"]);
  assert.deepEqual(calls.slice(1).map((item) => item.options.projectorKey), [
    "authoritative_entry_v1",
    "content_connection_planner_v1"
  ]);
});
