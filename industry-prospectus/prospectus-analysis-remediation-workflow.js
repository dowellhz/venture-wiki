"use strict";

const { inspectProspectusAnalysisQuality } = require("./prospectus-analysis-quality-service.js");
const { auditPassingProspectusReport } = require("./prospectus-fact-audit-runner.js");
const { runFinalClaimIsolation } = require("./prospectus-report-remediation-service.js");
const { decideProspectusQuality } = require("./prospectus-quality-decision-service.js");
const { createProspectusRepairController } = require("./prospectus-repair-policy-service.js");
const {
  prepareProspectusAnalysisReport,
  reportProspectusContractAssemblyProgress
} = require("./prospectus-report-contract-service.js");
const { resolveActiveFactAudit } = require("./prospectus-review-disposition-service.js");
const { reportProspectusQualityProgress } = require("./prospectus-quality-progress-service.js");
const { mergeFactAuditIntoQuality } = require("./prospectus-workflow-analysis-state.js");

async function inspectAndRemediateProspectusAnalysis(runtime, context, parsed, evidence) {
  const initial = await inspectInitialAnalysis(runtime, context, parsed, evidence);
  if (initial.quality.ok) return initial;
  let state = initial;
  const repairController = createProspectusRepairController();
  let exhaustionReason = "repair_service_unavailable";
  if (typeof runtime.analysisService.repairProspectusAnalysis === "function") {
    ({ state, exhaustionReason } = await runRepairPlans(
      runtime,
      context,
      parsed,
      evidence,
      state,
      repairController
    ));
  }
  if (!state.quality.ok) {
    await runtime.repairObservability?.recordRepairExhausted(context, exhaustionReason, repairController.snapshot());
  }
  if (state.quality.ok) return pickAnalysisCheckState(state);
  return isolateRemainingFindings(runtime, context, evidence, state);
}

async function inspectInitialAnalysis(runtime, context, parsed, evidence) {
  const analysisReport = evidence.analysisReport;
  let quality = inspectProspectusAnalysisQuality(analysisReport, qualityOptions(evidence));
  reportProspectusQualityProgress(context, quality, { phase: "initial_report" });
  let factAudit = await auditPassingProspectusReport({
    analysisService: runtime.analysisService,
    parsed,
    analysisReport,
    researchDossier: evidence.researchDossier,
    quality
  }, context.jobContext);
  if (factAudit) {
    factAudit = resolveActiveFactAudit(factAudit, analysisReport);
    quality = mergeFactAuditIntoQuality(quality, factAudit);
    reportProspectusQualityProgress(context, quality, { phase: "initial_fact_audit" });
  }
  return {
    analysisReport,
    quality,
    factAudit,
    contractAssembly: evidence.contractAssembly,
    repairAttemptCount: 0,
    repairSucceeded: false
  };
}

async function runRepairPlans(runtime, context, parsed, evidence, initialState, repairController) {
  let state = initialState;
  let exhaustionReason = "repair_service_unavailable";
  while (!state.quality.ok) {
    const plan = repairController.next(state);
    if (plan.kind === "none") return { state, exhaustionReason: plan.reason };
    await runtime.repairObservability?.recordRepairStarted(context, plan);
    const previousReport = state.analysisReport;
    state = await repairAnalysisOnce(runtime, context, parsed, evidence, state, plan);
    await runtime.repairObservability?.recordRepairCompleted(context, plan, {
      succeeded: state.lastRepairSucceeded,
      reportChanged: previousReport !== state.analysisReport
    });
    if (!state.lastRepairSucceeded) {
      exhaustionReason = "repair_did_not_produce_output";
      break;
    }
  }
  return { state, exhaustionReason };
}

async function repairAnalysisOnce(runtime, context, parsed, evidence, state, plan) {
  const repairAttempt = plan.repairAttempt;
  const repaired = await runtime.analysisService.repairProspectusAnalysis({
    metadata: parsed.metadata,
    parsedProspectus: parsed,
    draftReport: state.analysisReport,
    quality: buildRepairQuality(state, plan),
    repairAttempt,
    externalSources: evidence.referenceSources,
    researchDossier: evidence.researchDossier
  }, context.jobContext);
  if (!repaired.ok) {
    return {
      ...state,
      repairAttemptCount: repairAttempt,
      repairSucceeded: Boolean(state.repairSucceeded),
      lastRepairSucceeded: false
    };
  }
  const prepared = prepareProspectusAnalysisReport({
    report: repaired.report,
    acquired: context.acquired,
    referenceSources: evidence.referenceSources,
    researchDossier: evidence.researchDossier
  });
  reportProspectusContractAssemblyProgress(context.jobContext, prepared.contractAssembly, { repairAttempt });
  const analysisReport = prepared.report;
  let quality = inspectProspectusAnalysisQuality(analysisReport, qualityOptions(evidence));
  reportProspectusQualityProgress(context, quality, { phase: "repaired_report", repairAttempt });
  await runtime.repairObservability?.recordReauditTriggered(context, plan);
  let factAudit = await auditPassingProspectusReport({
    analysisService: runtime.analysisService,
    parsed,
    analysisReport,
    researchDossier: evidence.researchDossier,
    quality,
    targetFindings: plan.targetFindings
  }, context.jobContext);
  if (factAudit) {
    factAudit = resolveActiveFactAudit(factAudit, analysisReport);
    quality = mergeFactAuditIntoQuality(quality, factAudit);
    reportProspectusQualityProgress(context, quality, { phase: "repaired_fact_audit", repairAttempt });
  }
  return {
    ...state,
    analysisReport,
    quality,
    factAudit,
    contractAssembly: prepared.contractAssembly,
    repairAttemptCount: repairAttempt,
    repairSucceeded: true,
    lastRepairSucceeded: true
  };
}

async function isolateRemainingFindings(runtime, context, evidence, state) {
  if (!state.factAudit?.blockingFindings?.length) return pickAnalysisCheckState(state);
  const isolatedState = await runFinalClaimIsolation({ initialState: state }, {
    transformReport: (report) => prepareProspectusAnalysisReport({
      report,
      acquired: context.acquired,
      referenceSources: evidence.referenceSources,
      researchDossier: evidence.researchDossier
    }).report,
    inspectQuality: (report) => inspectProspectusAnalysisQuality(report, qualityOptions(evidence)),
    mergeAudit: mergeFactAuditIntoQuality,
    decideQuality: decideProspectusQuality,
    recordIsolation: (result, accepted) => runtime.repairObservability?.recordIsolation(context, result, accepted),
    reportProgress: context.jobContext?.reportProgress,
    reportQuality: (quality) => reportProspectusQualityProgress(context, quality, {
      phase: "claim_isolation",
      repairAttempt: state.repairAttemptCount
    })
  });
  return pickAnalysisCheckState(isolatedState);
}

function buildRepairQuality(state = {}, plan = {}) {
  if (plan.kind !== "fact") return state.quality;
  const targetCodes = new Set((plan.targetFindings || []).map((finding) => String(finding.code || "fact_audit_finding")));
  const factAudit = {
    ...(state.factAudit || {}),
    ok: false,
    findings: (state.factAudit?.findings || []).filter((finding) => targetCodes.has(String(finding.code || "fact_audit_finding"))),
    blockingFindings: plan.targetFindings || []
  };
  return { ...state.quality, factAudit };
}

function pickAnalysisCheckState(state = {}) {
  return {
    analysisReport: state.analysisReport,
    quality: state.quality,
    factAudit: state.factAudit,
    contractAssembly: state.contractAssembly,
    claimIsolation: state.claimIsolation,
    repairAttemptCount: state.repairAttemptCount || 0,
    repairSucceeded: Boolean(state.repairSucceeded)
  };
}

function qualityOptions(evidence = {}) {
  return { researchDossier: evidence.researchDossier, generation: evidence.generation };
}

module.exports = {
  buildRepairQuality,
  inspectAndRemediateProspectusAnalysis
};
