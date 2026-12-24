"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createPostgresRelationProjectionMonitorRepository
} = require("../storage/postgres/content-relation/postgres-relation-projection-monitor-repository.js");

test("projection monitor reads bounded recent tasks through repository boundary", async () => {
  const calls = [];
  const repository = createPostgresRelationProjectionMonitorRepository({
    postgresWikiStore: {
      async query(sql, params) {
        calls.push({ sql, params });
        return {
          rows: [{
            id: "crt_1",
            owner_type: "wiki_entry",
            owner_id: "entry_1",
            projector_key: "authoritative_entry_v1",
            status: "failed",
            attempts: 2,
            lease_expires_at: "2026-09-29T00:02:00Z",
            execution_deadline: "2026-09-29T00:15:00Z",
            next_attempt_at: "2026-07-31T10:05:00.000Z",
            error: "temporary",
            data: {},
            created_at: "2026-07-31T09:00:00.000Z",
            updated_at: "2026-07-31T10:00:00.000Z"
          }]
        };
      }
    }
  });

  const tasks = await repository.readRecentProjectionTasks({ limit: 5000 });

  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /FROM content_relation_projection_tasks/);
  assert.deepEqual(calls[0].params, [200]);
  assert.equal(tasks[0].ownerId, "entry_1");
  assert.equal(tasks[0].attempts, 2);
  assert.equal(tasks[0].leaseExpiresAt, "2026-09-29T00:02:00Z");
  assert.equal(tasks[0].executionDeadline, "2026-09-29T00:15:00Z");
});
