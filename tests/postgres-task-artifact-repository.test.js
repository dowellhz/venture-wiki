"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresTaskArtifactRepository } = require("../storage/postgres/task-artifacts/postgres-task-artifact-repository.js");

test("artifact repository rejects invalid policy and references before any storage access", async () => {
  const withOwnedTask = () => assert.fail("must not access storage");
  assert.throws(() => createPostgresTaskArtifactRepository({ withOwnedTask, limits: { maxArtifactBytes: 2, maxTaskBytes: 1, maxArtifacts: 1 } }), /limits/);
  const repo = createPostgresTaskArtifactRepository({ withOwnedTask });
  assert.equal((await repo.read({ taskId: "a" }, { kind: "task-artifact-v1", taskId: "b", digest: "a".repeat(64), bytes: 1 })).ok, false);
  assert.equal((await repo.read({ taskId: "a" }, { kind: "task-artifact-v1", taskId: "a", digest: "a".repeat(64), bytes: NaN })).ok, false);
});

test("artifact capacity is checked against frozen owner policy before insertion", async () => {
  const statements = [];
  const repo = createPostgresTaskArtifactRepository({ withOwnedTask: async (_identity, run) => run({ query: async sql => {
    statements.push(sql);
    if (sql.startsWith("SELECT *")) return { rows: [{ max_artifact_bytes: 100, max_task_bytes: 100, max_artifacts: 1, used_bytes: 99, used_count: 1 }] };
    return { rows: [] };
  } }) });
  const result = await repo.write({ taskId: "a" }, { body: "new" });
  assert.equal(result.ok, false);
  assert.match(result.error, /capacity/);
  assert.equal(statements.some(sql => sql.startsWith("INSERT INTO wiki_task_artifacts(")), false);
});

test("artifact read verifies both digest and byte length after authorized lookup", async () => {
  const repo = createPostgresTaskArtifactRepository({ withOwnedTask: async (_identity, run) => run({ query: async () => ({ rows: [{ payload: '{}', byte_size: 2 }] }) }) });
  const result = await repo.read({ taskId: "a" }, { kind: "task-artifact-v1", taskId: "a", digest: "a".repeat(64), bytes: 2 });
  assert.equal(result.ok, false);
  assert.match(result.error, /integrity/);
});


test("unserializable artifacts fail without entering an owned transaction", async () => {
  const repo = createPostgresTaskArtifactRepository({ withOwnedTask: () => assert.fail("must not access storage") });
  const circular = {}; circular.self = circular;
  assert.equal((await repo.write({ taskId: "a" }, circular)).ok, false);
});

test("lowered deployment policy does not invalidate an already frozen owner capacity", async () => {
  let inserts = 0;
  const repo = createPostgresTaskArtifactRepository({ limits: { maxArtifactBytes: 10, maxTaskBytes: 10, maxArtifacts: 1 },
    withOwnedTask: async (_identity, run) => run({ query: async sql => {
      if (sql.startsWith("SELECT *")) return { rows: [{ max_artifact_bytes: 1000, max_task_bytes: 1000, max_artifacts: 4, used_bytes: 0, used_count: 0, used_bindings: 0 }] };
      if (sql.startsWith("INSERT INTO wiki_task_artifacts(")) inserts++;
      return { rows: [] };
    } }) });
  assert.equal((await repo.write({ taskId: "original" }, { body: "a".repeat(100) })).ok, true);
  assert.equal(inserts, 1);
});
