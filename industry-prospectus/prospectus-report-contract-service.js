"use strict";

const {
  normalizeProspectusAnalysisHeadings,
  repairProspectusReferences
} = require("./prospectus-analysis-report-builder.js");
const { assembleProspectusStructuredSections } = require("./prospectus-structured-section-assembler.js");
const { normalizeProspectusFundamentalStance } = require("./prospectus-stance-policy.js");
const {
  applySafeProspectusValuationTable,
  completeProspectusValuationScenarioTable
} = require("./prospectus-valuation-table-builder.js");
const {
  reconcileProspectusCitations
} = require("./prospectus-citation-integrity-service.js");
const {
  sanitizeUnverifiedAnonymousEntities
} = require("./prospectus-anonymous-entity-guard-service.js");
const {
  assembleProspectusExternalInsights
} = require("./prospectus-external-insight-assembler.js");

function prepareProspectusAnalysisEvidence(analysisResult = {}, acquired = {}) {
  const referenceSources = [...(analysisResult.externalSources || []), ...(analysisResult.sources || [])];
  const researchDossier = analysisResult.researchDossier?.version ? analysisResult.researchDossier : null;
  const prepared = prepareProspectusAnalysisReport({
    report: analysisResult.report,
    acquired,
    referenceSources,
    researchDossier
  });
  const generation = {
    ...(analysisResult.generation || {}),
    inputSourceCount: Math.max(
      Number(analysisResult.generation?.inputSourceCount || 0),
      referenceSources.length
    ),
    reportContract: summarizeContractAssembly(prepared.contractAssembly)
  };
  return {
    referenceSources,
    researchDossier,
    analysisReport: prepared.report,
    contractAssembly: prepared.contractAssembly,
    generation
  };
}

function prepareProspectusAnalysisReport({ report = "", acquired = {}, referenceSources = [], researchDossier = null } = {}) {
  const normalized = repairProspectusReferences(normalizeProspectusAnalysisHeadings(report), acquired, referenceSources);
  const contractAssembly = assembleProspectusStructuredSections(normalized, { researchDossier: researchDossier || {} });
  const supplement = assembleProspectusExternalInsights(contractAssembly.report, researchDossier || {});
  const anonymousEntities = sanitizeUnverifiedAnonymousEntities(supplement.report, researchDossier || {});
  const citations = reconcileProspectusCitations(anonymousEntities.report, acquired, referenceSources);
  const publication = normalizeProspectusPublicationReport(citations.report, researchDossier || {});
  if (publication.changed) {
    contractAssembly.report = publication.report;
    contractAssembly.changed = true;
  } else contractAssembly.report = citations.report;
  if (supplement.changed || anonymousEntities.changed) contractAssembly.changed = true;
  contractAssembly.normalizedStance = publication.normalizedStance;
  contractAssembly.normalizedValuation = publication.normalizedValuation;
  contractAssembly.citationMetrics = citations.metrics;
  contractAssembly.externalInsightMetrics = {
    acceptedExternalInsightCount: (researchDossier?.externalInsights || []).filter((item) => item.accepted).length,
    insertedExternalInsightCount: supplement.insertedInsightCount
  };
  contractAssembly.anonymousEntityMetrics = {
    blockedMappingCount: anonymousEntities.blockedMappingCount,
    removedUnverifiedNameCount: anonymousEntities.removedNames.length,
    removedUnverifiedNames: anonymousEntities.removedNames
  };
  return { report: contractAssembly.report, contractAssembly };
}

function normalizeProspectusPublicationReport(report = "", researchDossier = {}) {
  const stance = normalizeProspectusFundamentalStance(report);
  const valuation = Number(researchDossier.version || 0) >= 5
    ? { ok: false }
    : completeProspectusValuationScenarioTable(stance.report);
  const completedReport = valuation.ok ? valuation.report : stance.report;
  const authoritativeValuation = applySafeProspectusValuationTable(completedReport, researchDossier);
  return {
    report: authoritativeValuation.ok ? authoritativeValuation.report : completedReport,
    changed: stance.changed || Boolean(valuation.ok && valuation.changed)
      || Boolean(authoritativeValuation.ok && authoritativeValuation.report !== completedReport),
    normalizedStance: stance.changed,
    normalizedValuation: Boolean((valuation.ok && valuation.changed) || authoritativeValuation.ok)
  };
}

function reportProspectusContractAssemblyProgress(jobContext, assembly = {}, { repairAttempt = 0 } = {}) {
  const findingCount = assembly.findings?.length || 0;
  jobContext?.reportProgress?.({
    stage: "prospectus-report-contract",
    stageIndex: 4,
    status: findingCount ? "warning" : "success",
    message: findingCount ? "招股书结构化报告契约仍有待修复项。" : "招股书结构化报告契约装配完成。",
    detail: `插入 ${assembly.insertedBlocks?.length || 0} 个区块；外部洞察落地 ${assembly.externalInsightMetrics?.insertedExternalInsightCount || 0} 项；正文引用 ${assembly.citationMetrics?.citedExternalSourceCount || 0}/${assembly.citationMetrics?.availableExternalSourceCount || 0} 条；匿名实名清理 ${assembly.anonymousEntityMetrics?.removedUnverifiedNameCount || 0} 项；待修复 ${findingCount} 项。`,
    monitor: {
      kind: "prospectus",
      activity: "report_contract_assembly",
      insertedBlockCount: assembly.insertedBlocks?.length || 0,
      relocatedBlockCount: assembly.relocatedBlocks?.length || 0,
      removedDuplicateBlockCount: assembly.removedDuplicateBlocks?.length || 0,
      normalizedBlockCount: assembly.normalizedBlocks?.length || 0,
      normalizedStance: Boolean(assembly.normalizedStance),
      normalizedValuation: Boolean(assembly.normalizedValuation),
      availableExternalSourceCount: assembly.citationMetrics?.availableExternalSourceCount || 0,
      citedExternalSourceCount: assembly.citationMetrics?.citedExternalSourceCount || 0,
      danglingCitationCount: assembly.citationMetrics?.danglingCitationIds?.length || 0,
      acceptedExternalInsightCount: assembly.externalInsightMetrics?.acceptedExternalInsightCount || 0,
      insertedExternalInsightCount: assembly.externalInsightMetrics?.insertedExternalInsightCount || 0,
      removedUnverifiedNameCount: assembly.anonymousEntityMetrics?.removedUnverifiedNameCount || 0,
      findingCount,
      repairAttempt
    }
  });
}

function summarizeContractAssembly(assembly = {}) {
  return {
    insertedBlocks: assembly.insertedBlocks || [],
    relocatedBlocks: assembly.relocatedBlocks || [],
    removedDuplicateBlocks: assembly.removedDuplicateBlocks || [],
    normalizedBlocks: assembly.normalizedBlocks || [],
    normalizedStance: Boolean(assembly.normalizedStance),
    normalizedValuation: Boolean(assembly.normalizedValuation),
    citationMetrics: assembly.citationMetrics || {},
    externalInsightMetrics: assembly.externalInsightMetrics || {},
    anonymousEntityMetrics: assembly.anonymousEntityMetrics || {},
    findingCodes: (assembly.findings || []).map((item) => item.code),
    warningCount: assembly.warnings?.length || 0
  };
}

module.exports = {
  normalizeProspectusPublicationReport,
  prepareProspectusAnalysisEvidence,
  prepareProspectusAnalysisReport,
  reportProspectusContractAssemblyProgress,
  summarizeContractAssembly
};
