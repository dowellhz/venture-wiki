"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createPostgresLegacyResearchGraphMigrationRepository,
  mapLegacyEdge
} = require("../storage/postgres/content-relation/postgres-legacy-research-graph-migration-repository.js");

test("legacy graph migration repository lists unmatched reports with bounded paging", async () => {
  const calls = [];
  const repository = createPostgresLegacyResearchGraphMigrationRepository({
    postgresWikiStore: {
      query: async (sql, params) => {
        calls.push({ sql, params });
        return { rows: [{ report_entry_id: "report_1" }] };
      }
    }
  });
  assert.deepEqual(await repository.listUnmatchedReportIds({ limit: 5000, offset: -3 }), ["report_1"]);
  assert.deepEqual(calls[0].params, [1000, 0]);
  assert.match(calls[0].sql, /NOT EXISTS/);
});

test("legacy graph migration repository maps report and edge input", async () => {
  const repository = createPostgresLegacyResearchGraphMigrationRepository({
    postgresWikiStore: {
      query: async (sql) => sql.includes("FROM wiki_entries")
        ? { rows: [{ id: "report_1", title: "报告", updated_at: "now" }] }
        : { rows: [{
            id: "edge_1",
            edge_type: "report_mentions_standard",
            evidence_text: "支持 NVMe。",
            object_label: "NVMe",
            object_normalized_key: "nvme"
          }] }
    }
  });
  const input = await repository.readReportMigrationInput("report_1");
  assert.equal(input.report.id, "report_1");
  assert.equal(input.edges[0].edgeType, "report_mentions_standard");
  assert.equal(mapLegacyEdge({ confidence: "0.8" }).confidence, 0.8);
});
