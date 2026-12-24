"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { buildMigrationReport } = require("../content-relation/relation-migration-audit-service.js");
const { parseArgs, runAudit } = require("../scripts/audit-content-relation-migration.js");
const {
  createPostgresContentRelationMigrationAudit
} = require("../storage/postgres/content-relation/postgres-content-relation-migration-audit.js");

test("migration audit requires uniqueness, coverage, and a quiet legacy write window", () => {
  const report = buildMigrationReport({
    legacyReportCount: 100,
    matchedReportCount: 98,
    activeAssertionCount: 200,
    evidenceCoveredAssertionCount: 198,
    duplicateCanonicalRefCount: 0,
    legacyWritesLast24h: 0
  });

  assert.equal(report.readyToStopLegacyWrites, true);
  assert.equal(report.coverage.reportCoverage, 0.98);
  assert.equal(report.coverage.evidenceCoverage, 0.99);
});

test("migration audit fails closed while old graph writes continue", () => {
  const report = buildMigrationReport({
    legacyReportCount: 10,
    matchedReportCount: 10,
    activeAssertionCount: 10,
    evidenceCoveredAssertionCount: 10,
    duplicateCanonicalRefCount: 0,
    legacyWritesLast24h: 1
  });

  assert.equal(report.readyToStopLegacyWrites, false);
  assert.equal(report.gates.legacyWriteQuiet, false);
});

test("migration audit fails closed when a legacy graph exists without relation projections", () => {
  const report = buildMigrationReport({
    legacyNodeCount: 12,
    legacyEdgeCount: 20,
    legacyReportCount: 0,
    relationNodeCount: 0,
    activeAssertionCount: 0,
    duplicateCanonicalRefCount: 0,
    legacyWritesLast24h: 0
  });

  assert.equal(report.readyToStopLegacyWrites, false);
  assert.equal(report.gates.relationNodesPresent, false);
  assert.equal(report.gates.relationAssertionsPresent, false);
});

test("migration audit reports whole-entry and US funding coverage instead of only legacy reports", () => {
  const report = buildMigrationReport({
    relationEntryCount: 100,
    projectedEntryCount: 100,
    usCompanyCount: 12,
    canonicalFundingCompanyCount: 0,
    projectedUsCompanyCount: 0,
    activeAssertionCount: 10,
    evidenceCoveredAssertionCount: 10
  });

  assert.equal(report.coverage.entryProjectionCoverage, 1);
  assert.equal(report.coverage.usFundingModelCoverage, 0);
  assert.equal(report.coverage.usRelationProjectionCoverage, 0);
  assert.equal(report.gates.usFundingModelCoverage, false);
  assert.equal(report.readyToStopLegacyWrites, false);
});

test("migration audit CLI defaults to observation and can enforce readiness", async () => {
  assert.deepEqual(parseArgs([]), {
    assertReady: false,
    minimumReportCoverage: 0.95,
    minimumEvidenceCoverage: 0.95,
    minimumEntryProjectionCoverage: 0.95,
    minimumUsFundingModelCoverage: 0.95
  });
  const result = await runAudit({
    service: {
      inspect: async () => ({ ok: true, readyToStopLegacyWrites: false })
    },
    options: { assertReady: true },
    output: () => {}
  });

  assert.equal(result.ok, false);
});

test("migration audit repository maps Postgres snake case metrics", async () => {
  let capturedSql = "";
  let capturedParams = [];
  const repository = createPostgresContentRelationMigrationAudit({
    projectionVersion: "authoritative_v4",
    postgresWikiStore: {
      query: async (sql, params) => {
        capturedSql = String(sql).replace(/\s+/g, " ");
        capturedParams = params;
        return {
          rows: [{
            legacy_node_count: "12",
            legacy_edge_count: "20",
            legacy_report_count: "8",
            relation_node_count: "15",
            active_assertion_count: "18",
            relation_entry_count: "100",
            projected_entry_count: "97",
            us_company_count: "12",
            canonical_funding_company_count: "10",
            projected_us_company_count: "9",
            evidence_covered_assertion_count: "17",
            matched_report_count: "7",
            duplicate_canonical_ref_count: "1",
            legacy_writes_last24h: "2"
          }]
        };
      }
    }
  });

  const metrics = await repository.readMigrationMetrics();

  assert.equal(metrics.legacyNodeCount, 12);
  assert.equal(metrics.activeAssertionCount, 18);
  assert.equal(metrics.matchedReportCount, 7);
  assert.equal(metrics.projectedEntryCount, 97);
  assert.equal(metrics.canonicalFundingCompanyCount, 10);
  assert.equal(metrics.legacyWritesLast24h, 2);
  assert.match(capturedSql, /projectionVersion/);
  assert.deepEqual(capturedParams, ["authoritative_v4"]);
});
