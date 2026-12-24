const path = require("node:path");
const { Result } = require("../shared/result.js");
const { buildReportGraph } = require("./research-graph-builder.js");
const { EXTRACTOR_VERSION } = require("./research-graph-constants.js");
const {
  extractCompanyTerms,
  extractMetricTerms,
  extractPendingReferences,
  extractStandardTerms,
  extractTechnologyTerms,
  isIndustryReportEntry
} = require("./research-graph-extractor.js");
const { createResearchGraphIndustryService } = require("./research-graph-industry-service.js");
const { createResearchGraphKnowledgeService } = require("./research-graph-knowledge-service.js");
const { createResearchGraphKnowledgeRepository } = require("./research-graph-knowledge-repository.js");
const { loadKnowledgeBase } = require("./research-graph-knowledge-store.js");
const { deterministicId } = require("./research-graph-model.js");

function createResearchGraphService({
  runtimePort = null,
  knowledgeConfigPath = path.join(__dirname, "..", "config", "research-graph-knowledge.json"),
  investmentFieldTaxonomy = [],
  writesEnabled = true,
  id = deterministicId,
  now = () => new Date().toISOString()
} = {}) {
  const knowledgeBase = loadKnowledgeBase(knowledgeConfigPath);
  const repository = runtimePort?.createRepository?.({ investmentFieldTaxonomy, now })
    || runtimePort?.repository
    || null;
  const knowledgeRepository = createResearchGraphKnowledgeRepository({
    stateStore: runtimePort,
    knowledgeConfigPath,
    liveKnowledgeBase: knowledgeBase
  });
  const industryService = createResearchGraphIndustryService({
    repository,
    loadKnowledgeBase: knowledgeRepository.readKnowledgeBase
  });
  const knowledgeService = createResearchGraphKnowledgeService({
    repository,
    appendAuditEvent: runtimePort?.appendAuditEvent,
    readKnowledgeBase: knowledgeRepository.readKnowledgeBase,
    readKnowledgeBaseSnapshot: knowledgeRepository.readKnowledgeBaseSnapshot,
    writeKnowledgeBase: knowledgeRepository.writeKnowledgeBase,
    now
  });

  function isEnabled() {
    return Boolean(repository && runtimePort?.isEnabled?.());
  }

  function isWriteEnabled() {
    return writesEnabled === true;
  }

  async function rebuildReportGraph(entryId, options = {}) {
    const reportEntryId = String(entryId || "").trim();
    if (!reportEntryId) return Result.fail("entryId is required");
    if (!isEnabled()) return Result.fail("Research graph requires Postgres");
    if (!isWriteEnabled()) {
      return Result.ok({
        skipped: true,
        reason: "legacy-research-graph-writes-disabled",
        entryId: reportEntryId
      });
    }
    const entry = await runtimePort.readEntryById(reportEntryId);
    if (!isIndustryReportEntry(entry)) return Result.fail("Entry is not an industry research report");
    const sourceIds = Array.isArray(entry.sourceIds) ? entry.sourceIds : [];
    const sources = sourceIds.length && runtimePort.readSourcesByIds
      ? await runtimePort.readSourcesByIds(sourceIds)
      : [];
    const graph = buildReportGraph(entry, sources, { id, now, actor: options.actor || "" });
    const saved = await repository.writeReportGraph(reportEntryId, graph, {
      relationExecution: options.relationExecution, ownerUpdatedAt: entry.updatedAt
    });
    if (saved?.ok === false) return saved;
    return {
      ok: true,
      entryId: reportEntryId,
      nodes: graph.nodes.length,
      edges: graph.edges.length,
      mentions: graph.mentions.length
    };
  }

  async function getReportGraph(entryId, options = {}) {
    const reportEntryId = String(entryId || "").trim();
    if (!reportEntryId) return Result.fail("entryId is required", { nodes: [], edges: [] });
    if (!isEnabled()) return Result.fail("Research graph requires Postgres", { nodes: [], edges: [] });
    const graph = await repository.readReportGraph(reportEntryId, options);
    return { ok: true, entryId: reportEntryId, ...graph };
  }

  async function getIndustryReportGraph(options = {}) {
    if (!isEnabled()) return Result.fail("Research graph requires Postgres", { nodes: [], edges: [] });
    return industryService.getIndustryReportGraph(options);
  }

  async function getKnowledgeRelationCandidates(options = {}) {
    if (!isEnabled()) return Result.fail("Research graph requires Postgres", { candidates: [] });
    return knowledgeService.getKnowledgeRelationCandidates(options);
  }

  async function confirmKnowledgeRelationCandidate(candidate = {}, options = {}) {
    if (!isEnabled()) return Result.fail("Research graph requires Postgres");
    return knowledgeService.confirmKnowledgeRelationCandidate(candidate, options);
  }

  async function ignoreKnowledgeRelationCandidate(candidate = {}, options = {}) {
    if (!isEnabled()) return Result.fail("Research graph requires Postgres");
    return knowledgeService.ignoreKnowledgeRelationCandidate(candidate, options);
  }

  return {
    isEnabled,
    isWriteEnabled,
    rebuildReportGraph,
    getReportGraph,
    getIndustryReportGraph,
    getKnowledgeRelationCandidates,
    confirmKnowledgeRelationCandidate,
    ignoreKnowledgeRelationCandidate,
    buildReportGraph
  };
}

module.exports = {
  createResearchGraphService,
  buildReportGraph,
  extractCompanyTerms,
  extractMetricTerms,
  extractPendingReferences,
  extractTechnologyTerms,
  extractStandardTerms,
  EXTRACTOR_VERSION
};
