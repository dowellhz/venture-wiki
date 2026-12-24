"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createPostgresContentRelationRepository } = require("../storage/postgres/content-relation/postgres-content-relation-repository.js");

test("content relation repository replaces only one owner projector transactionally", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      calls.push({ sql: normalizeSql(sql), params });
      if (/SELECT id FROM wiki_entries/.test(normalizeSql(sql))) {
        return { rows: [{ id: "entry_1" }] };
      }
      if (/SELECT id FROM content_relation_assertions/.test(normalizeSql(sql))) {
        return { rows: [{ id: "old_assertion" }] };
      }
      return { rows: [] };
    }
  };
  const repository = createPostgresContentRelationRepository({
    postgresWikiStore: {
      withClient: async (fn) => fn(client)
    }
  });

  const result = await repository.replaceProjection({
    ownerType: "wiki_entry",
    ownerId: "entry_1",
    projectorKey: "company_industry_v1",
    sourceRevision: "rev_1",
    projectedAt: "2026-07-16T00:00:00.000Z",
    nodes: [{
      id: "node_1",
      displayType: "company",
      canonicalRefType: "wiki_entry",
      canonicalRefId: "entry_1",
      label: "测试公司",
      normalizedKey: "测试公司",
      resolutionStatus: "resolved",
      lifecycleStatus: "active",
      data: {}
    }],
    assertions: [],
    evidence: []
  });

  assert.equal(result.ok, true);
  assert(calls.some((call) => /FROM wiki_entries/.test(call.sql) && /FOR KEY SHARE/.test(call.sql)));
  assert(calls.some((call) => /DELETE FROM content_relation_evidence/.test(call.sql)));
  assert(calls.some((call) => /DELETE FROM content_relation_assertions/.test(call.sql)));
  assert(calls.some((call) => /INSERT INTO content_relation_nodes/.test(call.sql)));
  assert(calls.some((call) => /INSERT INTO content_relation_projection_runs/.test(call.sql)));
  assert.equal(calls.at(-1).sql, "COMMIT");
});

test("content relation repository reads incoming and outgoing rows with evidence", async () => {
  const repository = createPostgresContentRelationRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        assert.match(sql, /content_relation_evidence/);
        assert.match(sql, /item\.lifecycle_status = 'active'/);
        assert.match(sql, /display_type NOT IN \('source', 'radar_candidate'\)/);
        assert.match(sql, /'financing_radar_candidate'/);
        assert.match(sql, /subject\.lifecycle_status = 'active'/);
        assert.match(sql, /object\.lifecycle_status = 'active'/);
        assert.deepEqual(params, ["wiki_entry", "entry_1", false, 25]);
        return {
          rows: [{
            id: "assertion_1",
            predicate: "report_mentions_company",
            owner_type: "wiki_entry",
            owner_id: "entry_1",
            projector_key: "ai_relation_extraction_v1",
            source_revision: "rev_1",
            trust_tier: "authoritative",
            acceptance_mode: "auto_accepted",
            lifecycle_status: "active",
            confidence: "1",
            subject_node_id: "entry_node",
            subject_display_type: "company",
            subject_label: "测试公司",
            subject_ref_type: "wiki_entry",
            subject_ref_id: "entry_1",
            subject_lifecycle_status: "active",
            object_node_id: "company_node",
            object_display_type: "company",
            object_label: "测试公司",
            object_ref_type: "wiki_entry",
            object_ref_id: "company_1",
            object_lifecycle_status: "active",
            evidence: [{ sourceId: "source_1" }],
            data: {}
          }]
        };
      }
    }
  });

  const relations = await repository.readEntityRelations({
    refType: "wiki_entry",
    refId: "entry_1",
    limit: 25
  });

  assert.equal(relations.length, 1);
  assert.equal(relations[0].object.refId, "company_1");
  assert.equal(relations[0].evidence[0].sourceId, "source_1");
});

test("content relation repository counts aggregated edges instead of raw assertions", async () => {
  let capturedSql = "";
  const repository = createPostgresContentRelationRepository({
    postgresWikiStore: {
      query: async (sql) => {
        capturedSql = normalizeSql(sql);
        return { rows: [{ total: 4 }] };
      }
    }
  });

  const total = await repository.countEntityRelationGroups({
    refType: "wiki_entry",
    refId: "entry_1"
  });

  assert.equal(total, 4);
  assert.match(capturedSql, /GROUP BY assertion\.subject_node_id/);
  assert.match(capturedSql, /person_current_role_at_company/);
  assert.match(capturedSql, /subject\.lifecycle_status = 'active'/);
  assert.match(capturedSql, /object\.lifecycle_status = 'active'/);
});

test("content relation repository retracts assertions only after all source evidence is invalid", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      const normalized = normalizeSql(sql);
      calls.push({ sql: normalized, params });
      if (/UPDATE content_relation_evidence/.test(normalized)) {
        return { rows: [{ assertion_id: "assertion_1" }] };
      }
      if (/UPDATE content_relation_assertions assertion/.test(normalized)) {
        return {
          rows: [{
            id: "assertion_1",
            owner_type: "wiki_entry",
            owner_id: "entry_1"
          }]
        };
      }
      return { rows: [] };
    }
  };
  const repository = createPostgresContentRelationRepository({
    postgresWikiStore: { withClient: async (fn) => fn(client) }
  });

  const result = await repository.setSourceEvidenceStatus("source_1", "invalid");

  assert.equal(result.ok, true);
  assert.equal(result.evidenceChanged, 1);
  assert.equal(result.assertionsChanged, 1);
  assert.deepEqual(result.owners, [{ ownerType: "wiki_entry", ownerId: "entry_1" }]);
  assert(calls.some((call) => /NOT EXISTS/.test(call.sql)
    && /item\.lifecycle_status = 'active'/.test(call.sql)));
});

test("content relation repository restores only assertions retracted by source invalidation", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      const normalized = normalizeSql(sql);
      calls.push({ sql: normalized, params });
      if (/UPDATE content_relation_evidence/.test(normalized)) {
        return { rows: [{ assertion_id: "assertion_1" }] };
      }
      if (/UPDATE content_relation_assertions assertion/.test(normalized)) {
        return { rows: [] };
      }
      return { rows: [] };
    }
  };
  const repository = createPostgresContentRelationRepository({
    postgresWikiStore: { withClient: async (fn) => fn(client) }
  });

  const result = await repository.setSourceEvidenceStatus("source_1", "active");

  assert.equal(result.status, "active");
  assert(calls.some((call) => /assertion\.data->>'sourceInvalidated' = 'true'/.test(call.sql)));
  assert(calls.some((call) => /assertion\.data - 'sourceInvalidated'/.test(call.sql)));
});

test("content relation repository finds reports by an exact active concept assertion", async () => {
  let captured = null;
  const repository = createPostgresContentRelationRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        captured = { sql: normalizeSql(sql), params };
        return { rows: [{ entry_id: "report_1" }, { entry_id: "report_2" }] };
      }
    }
  });

  const entryIds = await repository.readReportEntryIdsByConcept({
    displayType: "technology",
    normalizedKey: "world model",
    predicate: "report_mentions_technology",
    limit: 30
  });

  assert.deepEqual(entryIds, ["report_1", "report_2"]);
  assert.match(captured.sql, /assertion\.lifecycle_status = 'active'/);
  assert.match(captured.sql, /object\.normalized_key = \$2/);
  assert.deepEqual(captured.params, ["technology", "world model", "report_mentions_technology", 30]);
});

function normalizeSql(sql) {
  return String(sql || "").replace(/\s+/g, " ").trim();
}
