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

test("projection task repository reconciles stale projections and preserves matching dead letters", async () => {
  let capturedSql = "";
  const repository = createPostgresRelationProjectionTaskRepository({
    postgresWikiStore: {
      query: async (sql) => {
        capturedSql = normalizeSql(sql);
        return { rows: [{ id: "task_1", owner_id: "entry_1" }] };
      }
    }
  });

  const result = await repository.enqueueMissingEntryProjectionTasks({
    limit: 25,
    projectorKeys: [
      "person_company_v1",
      "company_person_v1",
      "company_industry_v1",
      "paper_report_v1",
      "prospectus_report_company_v1",
      "report_industry_v1",
      "weekly_financing_v1"
    ],
    projectionVersion: "authoritative_v2"
  });

  assert.equal(result.ok, true);
  assert.equal(result.enqueued, 1);
  assert.match(capturedSql, /run\.projected_at >= COALESCE\(entry\.updated_at/);
  assert.match(capturedSql, /run\.projector_key = ANY\(\$3::text\[\]\)/);
  assert.match(capturedSql, /< cardinality\(\$3::text\[\]\)/);
  assert.match(capturedSql, /run\.data->>'projectionVersion'/);
  assert.match(capturedSql, /ON CONFLICT \(owner_type, owner_id, projector_key\)/);
  assert.match(capturedSql, /WHERE content_relation_projection_tasks.status = 'completed' OR \(content_relation_projection_tasks.status = 'dead_letter' AND content_relation_projection_tasks.source_revision <> EXCLUDED.source_revision\)/);
});

test("projection task repository reconciles US canonical funding projections", async () => {
  let capturedSql = "";
  const repository = createPostgresRelationProjectionTaskRepository({
    postgresWikiStore: {
      query: async (sql) => {
        capturedSql = normalizeSql(sql);
        return { rows: [{ id: "task_us_1", owner_id: "us_company_1" }] };
      }
    }
  });

  const result = await repository.enqueueMissingUsCompanyProjectionTasks({ limit: 25 });

  assert.equal(result.enqueued, 1);
  assert.match(capturedSql, /FROM wiki_us_companies company/);
  assert.match(capturedSql, /projection\.projection_type = 'funding'/);
  assert.match(capturedSql, /'us_company_funding_v1'/);
  assert.match(capturedSql, /GREATEST/);
});

test("projection task repository deduplicates a completed matching source revision", async () => {
  const calls = [];
  const repository = createPostgresRelationProjectionTaskRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        calls.push({ sql: normalizeSql(sql), params });
        if (/INSERT INTO content_relation_projection_tasks/.test(sql)) return { rows: [] };
        return {
          rows: [{
            id: "task_1",
            owner_type: "wiki_entry",
            owner_id: "entry_1",
            projector_key: "authoritative_entry_v1",
            source_revision: "hash_1",
            status: "completed"
          }]
        };
      }
    }
  });

  const result = await repository.enqueueProjectionTask({
    ownerType: "wiki_entry",
    ownerId: "entry_1",
    projectorKey: "authoritative_entry_v1",
    sourceRevision: "hash_1"
  });

  assert.equal(result.ok, true);
  assert.equal(result.deduplicated, true);
  assert.equal(result.task.status, "completed");
  assert.match(calls[0].sql, /source_revision <> EXCLUDED\.source_revision/);
  assert.match(calls[0].sql, /status NOT IN \('running', 'pending', 'failed'\)/);
  assert.match(calls[0].sql, /status = 'completed'/);
  assert.doesNotMatch(calls[0].sql, /status IN \('failed', 'dead_letter'\)/);
  assert.equal(calls[0].params[6], false);
});

test("projection task repository can explicitly requeue a completed revision", async () => {
  let captured = null;
  const repository = createPostgresRelationProjectionTaskRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        captured = { sql: normalizeSql(sql), params };
        return {
          rows: [{
            id: "task_1",
            owner_type: "wiki_entry",
            owner_id: "entry_1",
            projector_key: "content_connection_planner_v1",
            source_revision: "hash_1",
            status: "pending"
          }]
        };
      }
    }
  });

  const result = await repository.enqueueProjectionTask({
    ownerType: "wiki_entry",
    ownerId: "entry_1",
    projectorKey: "content_connection_planner_v1",
    sourceRevision: "hash_1",
    requeueCompleted: true
  });

  assert.equal(result.deduplicated, false);
  assert.equal(captured.params[6], true);
  assert.match(captured.sql, /NOT \$7::boolean/);
});

test("projection monitor repository summarizes backlog and dead letters by projector", async () => {
  const repository = createPostgresRelationProjectionMonitorRepository({
    postgresWikiStore: {
      query: async () => ({
        rows: [
          { status: "pending", projector_key: "authoritative_entry_v1", total: 2 },
          { status: "dead_letter", projector_key: "industry_research_graph_v1", total: 1 }
        ]
      })
    }
  });

  const snapshot = await repository.readProjectionTaskSnapshot();

  assert.equal(snapshot.pending, 2);
  assert.equal(snapshot.deadLetter, 1);
  assert.deepEqual(snapshot.byProjector.industry_research_graph_v1, { deadLetter: 1 });
});

test("projection task repository fans target revisions out to incoming connection owners", async () => {
  let captured = null;
  const repository = createPostgresRelationProjectionTaskRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        captured = { sql: normalizeSql(sql), params };
        return { rows: [{ id: "task_connection", owner_id: "report_1" }] };
      }
    }
  });

  const result = await repository.enqueueIncomingContentConnectionTasks({
    targetEntryId: "report_2",
    limit: 80
  });

  assert.equal(result.enqueued, 1);
  assert.match(captured.sql, /target\.canonical_ref_id = \$1/);
  assert.match(captured.sql, /target_revision_changed/);
  assert.match(captured.sql, /WHERE content_relation_projection_tasks.status = 'completed' RETURNING/);
  assert.deepEqual(captured.params, ["report_2", 80]);
});

test("candidate repository scopes pending review by projector", async () => {
  let captured = null;
  const repository = createPostgresRelationCandidateRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        captured = { sql: normalizeSql(sql), params };
        return { rows: [] };
      }
    }
  });

  await repository.listCandidates({
    status: "pending",
    ownerType: "wiki_entry",
    ownerId: "report_1",
    projectorKey: "content_connection_planner_v1",
    limit: 20
  });

  assert.match(captured.sql, /projector_key = \$4/);
  assert.deepEqual(captured.params, [
    "pending",
    "wiki_entry",
    "report_1",
    "content_connection_planner_v1",
    [],
    20
  ]);
});

test("candidate repository can reject a stale-source candidate without reading the owner", async () => {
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
      if (/UPDATE content_relation_candidates/.test(normalized)) {
        return {
          rows: [{
            id: "candidate_1",
            owner_type: "wiki_entry",
            owner_id: "entry_1",
            status: "rejected"
          }]
        };
      }
      return { rows: [] };
    }
  };
  const repository = createPostgresRelationCandidateRepository({
    postgresWikiStore: { withClient: async (fn) => fn(client) }
  });

  const result = await repository.reviewCandidate("candidate_1", {
    fromStatus: "pending",
    status: "rejected",
    reviewedBy: "关系自动审核",
    reviewedAt: "2026-07-16T01:00:00.000Z",
    acceptanceMode: "auto_accepted"
  });

  assert.equal(result.ok, true);
  assert.equal(result.candidate.status, "rejected");
  assert.equal(calls.some((call) => /SELECT id FROM wiki_entries/.test(call.sql)), false);
  assert.equal(calls.at(-1).sql, "COMMIT");
});
