"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createPostgresFinancingClassificationStore
} = require("../storage/postgres/financing-classification/postgres-financing-classification-store.js");

test("Postgres financing classification store reads current assessments", async () => {
  const calls = [];
  const store = createPostgresFinancingClassificationStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return {
        rows: [{
          id: "fta_1",
          event_id: "event_1",
          topic: "ai",
          decision: "included",
          confidence: 0.94,
          evidence: ["主营 AI Agent"],
          source_revision: "rev",
          taxonomy_version: "tax",
          classifier_version: "classifier",
          assessed_at: "2026-08-02T00:00:00.000Z"
        }]
      };
    }
  });

  const rows = await store.readCurrentAssessments({ eventIds: ["event_1"], topics: ["ai"] });

  assert.match(calls[0].sql, /DISTINCT ON \(event_id, topic\)/);
  assert.deepEqual(calls[0].params, [["event_1"], ["ai"]]);
  assert.equal(rows[0].included, true);
  assert.equal(rows[0].sourceRevision, "rev");
});

test("Postgres financing classification store bulk-upserts JSON records", async () => {
  const calls = [];
  const store = createPostgresFinancingClassificationStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rowCount: 1, rows: [] };
    }
  });

  const result = await store.upsertAssessments([{
    id: "fta_1",
    eventId: "event_1",
    topic: "healthcare",
    decision: "uncertain",
    sourceRevision: "rev",
    taxonomyVersion: "tax",
    classifierVersion: "classifier",
    assessedAt: "2026-08-02T00:00:00.000Z"
  }]);
  const payload = JSON.parse(calls[0].params[0]);

  assert.equal(result.changed, 1);
  assert.match(calls[0].sql, /jsonb_to_recordset/);
  assert.match(calls[0].sql, /ON CONFLICT \(event_id, topic, source_revision, taxonomy_version, classifier_version\)/);
  assert.equal(payload[0].event_id, "event_1");
  assert.equal(payload[0].decision, "uncertain");
});

test("Postgres financing classification store persists report manifest metadata", async () => {
  const calls = [];
  const store = createPostgresFinancingClassificationStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{
        id: params[0],
        revision: params[1],
        report_kind: params[2],
        topic: params[3],
        from_date: params[4],
        to_date: params[5],
        input_count: params[6],
        selected_count: params[7],
        uncertain_count: params[8],
        event_ids: JSON.parse(params[9]),
        assessments: JSON.parse(params[10]),
        warnings: JSON.parse(params[11]),
        generated_at: params[12],
        updated_at: params[12]
      }] };
    }
  });

  const saved = await store.upsertReportManifest({
    id: "frm_1",
    revision: "revision_1",
    reportKind: "weekly",
    topic: "ai",
    from: "2026-07-27",
    to: "2026-08-02",
    inputCount: 2,
    selectedCount: 1,
    uncertainCount: 1,
    eventIds: ["event_1"],
    assessments: [{ eventId: "event_1" }],
    warnings: [],
    generatedAt: "2026-08-02T00:00:00.000Z"
  });

  assert.match(calls[0].sql, /ON CONFLICT \(revision\)/);
  assert.equal(saved.selectedCount, 1);
  assert.deepEqual(saved.eventIds, ["event_1"]);
});
