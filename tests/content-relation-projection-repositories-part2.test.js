/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
"use strict";

const assert = require("node:assert/strict");

const test = require("node:test");

const {
  createPostgresRelationProjectionTaskRepository
} = require("../storage/postgres/content-relation/postgres-relation-projection-task-repository.js");

const {
  createPostgresRelationCandidateRepository
} = require("../storage/postgres/content-relation/postgres-relation-candidate-repository.js");

const {
  createPostgresRelationProjectionMonitorRepository
} = require("../storage/postgres/content-relation/postgres-relation-projection-monitor-repository.js");

function normalizeSql(sql) {
  return String(sql || "").replace(/\s+/g, " ").trim();
}

test("projection task repository claims runnable work with row locking", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      calls.push({ sql: normalizeSql(sql), params });
      if (/RETURNING task/.test(sql)) {
        return {
          rows: [{
            id: "task_1",
            owner_type: "wiki_entry",
            owner_id: "entry_1",
            projector_key: "authoritative_entry_v1",
            status: "running",
            attempts: 2,
            data: {}
          }]
        };
      }
      return { rows: [] };
    }
  };
  const repository = createPostgresRelationProjectionTaskRepository({
    postgresWikiStore: { withClient: async (fn) => fn(client) }
  });

  const tasks = await repository.claimProjectionTasks({
    limit: 4,
    now: new Date("2026-07-16T00:00:00.000Z")
  });

  assert.equal(tasks[0].status, "running");
  assert.equal(tasks[0].attempts, 2);
  assert(calls.some((call) => /FOR UPDATE SKIP LOCKED/.test(call.sql)));
  assert(calls.some((call) => /WHEN 'authoritative_entry_v1' THEN 0/.test(call.sql)));
  assert(calls.some((call) => /WHEN 'industry_research_graph_v1' THEN 2/.test(call.sql)));
  assert(calls.some((call) => /WHEN 'ai_relation_extraction_v1' THEN 3/.test(call.sql)));
  assert.equal(calls.find((call) => /RETURNING task/.test(call.sql)).params[2], true);
  assert.equal(calls.find((call) => /RETURNING task/.test(call.sql)).params[3], true);
  assert.equal(calls.at(-1).sql, "COMMIT");
});

test("projection task repository finds stale industry research graphs", async () => {
  let captured = null;
  const repository = createPostgresRelationProjectionTaskRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        captured = { sql: normalizeSql(sql), params };
        return { rows: [{ id: "task_graph", owner_id: "report_1" }] };
      }
    }
  });

  const result = await repository.enqueueMissingResearchGraphProjectionTasks({ limit: 25 });

  assert.equal(result.enqueued, 1);
  assert.match(captured.sql, /graph\.updated_at < entry\.updated_at/);
  assert.match(captured.sql, /'industry_research_graph_v1'/);
  assert.deepEqual(captured.params, [25]);
});

test("projection monitor repository exposes deferred runs by projector", async () => {
  const repository = createPostgresRelationProjectionMonitorRepository({
    postgresWikiStore: {
      query: async () => ({
        rows: [
          {
            status: "completed",
            projector_key: "authoritative_entry_v1",
            total: 4,
            latest_at: new Date("2026-07-31T00:00:00.000Z")
          },
          {
            status: "deferred",
            projector_key: "content_connection_planner_v1",
            total: 2,
            latest_at: "2026-07-31T01:00:00.000Z"
          }
        ]
      })
    }
  });

  const snapshot = await repository.readProjectionRunSnapshot();

  assert.equal(snapshot.completed, 4);
  assert.equal(snapshot.deferred, 2);
  assert.deepEqual(snapshot.byProjector.content_connection_planner_v1, {
    deferred: 2,
    latestAt: "2026-07-31T01:00:00.000Z"
  });
});

test("projection task repository requeues extraction when extractor version changes", async () => {
  let captured = null;
  const repository = createPostgresRelationProjectionTaskRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        captured = { sql: normalizeSql(sql), params };
        return { rows: [] };
      }
    }
  });

  await repository.enqueueMissingEntryExtractionTasks({
    limit: 25,
    extractorVersion: "content_relation_v2"
  });

  assert.match(captured.sql, /run\.data->>'extractorVersion'/);
  assert.match(captured.sql, /entry\.entry_type = '公司'/);
  assert.deepEqual(captured.params, [25, "content_relation_v2"]);
});

test("projection task repository reconciles content connections by source and planner version", async () => {
  let captured = null;
  const repository = createPostgresRelationProjectionTaskRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        captured = { sql: normalizeSql(sql), params };
        return { rows: [{ id: "task_connection", owner_id: "report_1" }] };
      }
    }
  });

  const result = await repository.enqueueMissingContentConnectionTasks({
    limit: 25,
    plannerVersion: "content_connection_v1"
  });

  assert.equal(result.enqueued, 1);
  assert.match(captured.sql, /run\.source_revision = COALESCE\(entry\.content_hash/);
  assert.match(captured.sql, /run\.data->>'plannerVersion'/);
  assert.match(captured.sql, /targetEntryRevision/);
  assert.match(captured.sql, /content_connection_planner_v1/);
  assert.deepEqual(captured.params, [25, "content_connection_v1"]);
});

test("candidate repository supersedes old pending candidates even when extraction is empty", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      calls.push({ sql: normalizeSql(sql), params });
      return { rows: [] };
    }
  };
  const repository = createPostgresRelationCandidateRepository({
    postgresWikiStore: { withClient: async (fn) => fn(client) }
  });

  const result = await repository.saveCandidates([], {
    ownerType: "wiki_entry",
    ownerId: "report_1",
    projectorKey: "ai_relation_extraction_v1",
    sourceRevision: "rev_2"
  });

  assert.equal(result.ok, true);
  assert(calls.some((call) => /SET status = 'superseded'/.test(call.sql)));
  assert.equal(calls.at(-1).sql, "COMMIT");
});

test("candidate repository rejects stale confirmations with a typed result", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      const normalized = normalizeSql(sql);
      calls.push({ sql: normalized, params });
      if (/FROM content_relation_candidates/.test(normalized)) {
        return {
          rows: [{
            id: "candidate_1",
            owner_type: "wiki_entry",
            owner_id: "entry_1",
            status: "pending",
            data: { ownerUpdatedAt: "2026-07-16T00:00:00.000Z" }
          }]
        };
      }
      if (/SELECT id FROM wiki_entries/.test(normalized)) return { rows: [] };
      return { rows: [] };
    }
  };
  const repository = createPostgresRelationCandidateRepository({
    postgresWikiStore: { withClient: async (fn) => fn(client) }
  });

  const result = await repository.reviewCandidate("candidate_1", {
    fromStatus: "pending",
    status: "confirmed",
    reviewedBy: "关系自动审核",
    reviewedAt: "2026-07-16T01:00:00.000Z",
    acceptanceMode: "auto_accepted"
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "SOURCE_SNAPSHOT_STALE");
  assert.equal(calls.at(-1).sql, "ROLLBACK");
});

test("candidate repository rejects a stale target snapshot with a typed result", async () => {
  let wikiReadCount = 0;
  const client = {
    query: async (sql) => {
      const normalized = normalizeSql(sql);
      if (/FROM content_relation_candidates/.test(normalized)) {
        return {
          rows: [{
            id: "candidate_1",
            owner_type: "wiki_entry",
            owner_id: "report_1",
            status: "pending",
            data: {
              ownerUpdatedAt: "2026-07-16T00:00:00.000Z",
              targetEntryId: "report_2",
              targetUpdatedAt: "2026-07-15T00:00:00.000Z"
            }
          }]
        };
      }
      if (/SELECT id FROM wiki_entries/.test(normalized)) {
        wikiReadCount += 1;
        return { rows: wikiReadCount === 1 ? [{ id: "report_1" }] : [] };
      }
      return { rows: [] };
    }
  };
  const repository = createPostgresRelationCandidateRepository({
    postgresWikiStore: { withClient: async (fn) => fn(client) }
  });

  const result = await repository.reviewCandidate("candidate_1", {
    fromStatus: "pending",
    status: "confirmed",
    reviewedBy: "关系自动审核",
    reviewedAt: "2026-07-16T01:00:00.000Z",
    acceptanceMode: "auto_accepted"
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "TARGET_SNAPSHOT_STALE");
});
