"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createProjectionTaskLifecycleRepository,
  mapTaskRow
} = require("../storage/postgres/content-relation/postgres-relation-projection-task-lifecycle-repository.js");

test("projection task lifecycle repository enqueues and maps a task", async () => {
  const calls = [];
  const repository = createProjectionTaskLifecycleRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        calls.push({ sql, params });
        return {
          rows: [{
            id: "crt_1",
            owner_type: "wiki_entry",
            owner_id: "entry_1",
            projector_key: "authoritative_entry_v1",
            source_revision: "hash_1",
            status: "pending",
            attempts: 0,
            data: { actor: "tester" }
          }]
        };
      }
    }
  });

  const result = await repository.enqueueProjectionTask({
    ownerType: "wiki_entry",
    ownerId: "entry_1",
    projectorKey: "authoritative_entry_v1",
    sourceRevision: "hash_1",
    actor: "tester"
  });

  assert.equal(result.ok, true);
  assert.equal(result.task.ownerId, "entry_1");
  assert.equal(result.deduplicated, false);
  assert.match(calls[0].sql, /content_relation_projection_tasks/);
});

test("projection task row mapper normalizes empty and persisted values", () => {
  assert.deepEqual(mapTaskRow(), {
    id: "",
    ownerType: "",
    ownerId: "",
    projectorKey: "",
    sourceRevision: "",
    status: "",
    attempts: 0,
    nextAttemptAt: null,
    leaseExpiresAt: null,
    executionDeadline: null,
    error: "",
    data: {},
    createdAt: null,
    updatedAt: null
  });
});
