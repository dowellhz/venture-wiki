"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  MIGRATION_VERSION,
  createLegacyResearchGraphMigrationService
} = require("../content-relation/legacy-research-graph-migration-service.js");

test("legacy graph migration previews and replaces one report projection", async () => {
  const writes = [];
  const service = createLegacyResearchGraphMigrationService({
    migrationRepository: {
      listUnmatchedReportIds: async () => ["report_1"],
      readReportMigrationInput: async () => ({
        report: { id: "report_1", title: "行业报告", updatedAt: "2026-07-19" },
        edges: [{
          id: "edge_1",
          edgeType: "report_mentions_technology",
          objectLabel: "HBF",
          evidenceText: "HBF 提供高带宽闪存能力。",
          confidence: 0.9
        }]
      })
    },
    relationRepository: {
      replaceProjection: async (input) => {
        writes.push(input);
        return { ok: true, nodes: input.nodes.length, assertions: input.assertions.length, evidence: input.evidence.length };
      }
    },
    now: () => "2026-07-19T00:00:00.000Z"
  });

  assert.deepEqual(await service.listTargets(), ["report_1"]);
  const preview = await service.previewReport("report_1");
  assert.equal(preview.ok, true);
  assert.equal(preview.assertions, 1);
  assert.equal(writes.length, 0);

  const migrated = await service.migrateReport("report_1");
  assert.equal(migrated.ok, true);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].projectionVersion, MIGRATION_VERSION);
  assert.equal(writes[0].projectorKey, "legacy_research_graph_migration_v1");
});

test("legacy graph migration rejects reports without supported evidence", async () => {
  const service = createLegacyResearchGraphMigrationService({
    migrationRepository: {
      readReportMigrationInput: async () => ({
        report: { id: "report_1", title: "行业报告" },
        edges: [{ edgeType: "report_uses_source", objectLabel: "来源", evidenceText: "正文" }]
      })
    },
    relationRepository: {}
  });
  const result = await service.previewReport("report_1");
  assert.equal(result.ok, false);
  assert.match(result.error, /no evidence-backed supported relations/);
});
