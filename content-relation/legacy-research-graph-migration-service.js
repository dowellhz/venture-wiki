"use strict";

const { Result } = require("../shared/result.js");
const {
  projectLegacyResearchGraphRelations
} = require("./projectors/legacy-research-graph-relation-projector.js");
const { contentRevision, validateProjection } = require("./relation-projection-service.js");

const MIGRATION_VERSION = "legacy_research_graph_v1";

function createLegacyResearchGraphMigrationService({
  migrationRepository,
  relationRepository,
  now = () => new Date().toISOString()
} = {}) {
  async function listTargets(options = {}) {
    return migrationRepository.listUnmatchedReportIds(options);
  }

  async function previewReport(reportEntryId) {
    const prepared = await prepare(reportEntryId);
    if (prepared.ok === false) return prepared;
    return Result.ok(summary(prepared));
  }

  async function migrateReport(reportEntryId) {
    const prepared = await prepare(reportEntryId);
    if (prepared.ok === false) return prepared;
    const result = await relationRepository.replaceProjection({
      ownerType: "wiki_entry",
      ownerId: prepared.report.id,
      sourceRevision: prepared.sourceRevision,
      projectionVersion: MIGRATION_VERSION,
      projectedAt: now(),
      ...prepared.projection
    });
    if (result?.ok === false) return result;
    return Result.ok({ ...summary(prepared), written: result });
  }

  async function prepare(reportEntryId) {
    const input = await migrationRepository.readReportMigrationInput(reportEntryId);
    if (!input?.report) return Result.fail("Legacy report migration input not found");
    const sourceRevision = contentRevision({
      migrationVersion: MIGRATION_VERSION,
      report: input.report,
      edges: input.edges
    });
    const projection = projectLegacyResearchGraphRelations(input.report, input.edges, {
      sourceRevision,
      contentRevision
    });
    if (!projection.assertions.length) {
      return Result.fail("Legacy report has no evidence-backed supported relations");
    }
    const validation = validateProjection(projection);
    if (validation.ok === false) return validation;
    return Result.ok({
      report: input.report,
      sourceRevision,
      projection
    });
  }

  return {
    listTargets,
    migrateReport,
    previewReport
  };
}

function summary(prepared) {
  return {
    entryId: prepared.report.id,
    title: prepared.report.title,
    sourceRevision: prepared.sourceRevision,
    nodes: prepared.projection.nodes.length,
    assertions: prepared.projection.assertions.length,
    evidence: prepared.projection.evidence.length
  };
}

module.exports = {
  MIGRATION_VERSION,
  createLegacyResearchGraphMigrationService
};
