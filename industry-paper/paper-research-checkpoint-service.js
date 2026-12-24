"use strict";

const {
  buildPipelineInputRevision,
  createPipelineStageCheckpointService
} = require("../shared/pipeline-stage-checkpoint-service.js");
const { PAPER_INTERPRETATION_CONTRACT_VERSION } = require("./paper-interpretation-contract.js");
const {
  PAPER_RESEARCH_PIPELINE_DEFINITION
} = require("./paper-pipeline-definitions.js");

const PAPER_RESEARCH_DESIGN_VERSION = PAPER_RESEARCH_PIPELINE_DEFINITION.designVersion;

function createPaperResearchCheckpointService({
  input = {},
  context = {},
  modelRevision = "configured-open-deep-research",
  now = () => new Date().toISOString()
} = {}) {
  return createPipelineStageCheckpointService({
    context,
    namespace: "paperResearch",
    taskId: input.paperId || context.jobId || "paper",
    inputRevision: buildPipelineInputRevision({
      industryTitle: input.industryTitle || "",
      paperMetadata: input.paperMetadata || {},
      parsedPaper: input.parsedPaper || {},
      citationStatus: input.citationStatus || "",
      userFocus: input.userFocus || ""
    }),
    modelRevision,
    designVersion: PAPER_RESEARCH_DESIGN_VERSION,
    promptVersion: PAPER_INTERPRETATION_CONTRACT_VERSION,
    stages: PAPER_RESEARCH_PIPELINE_DEFINITION.checkpointStages,
    budget: PAPER_RESEARCH_PIPELINE_DEFINITION.budget,
    now,
    compactArtifacts: compactResearchArtifacts
  });
}

function compactResearchArtifacts(artifacts = {}) {
  return {
    report: String(artifacts.report || ""),
    sources: compactSources(artifacts.sources),
    threadId: String(artifacts.threadId || ""),
    assistantId: String(artifacts.assistantId || ""),
    model: String(artifacts.model || ""),
    evidenceBundle: artifacts.evidenceBundle || undefined,
    evidenceArtifactRef: artifacts.evidenceArtifactRef || undefined
  };
}

function compactSources(sources = []) {
  return (Array.isArray(sources) ? sources : []).slice(0, 40).map((source = {}) => ({
    title: String(source.title || source.name || "").trim(),
    url: String(source.url || source.href || source.link || "").trim(),
    searchSummary: String(source.searchSummary || source.summary || "").trim().slice(0, 500)
  })).filter((source) => source.title || source.url || source.searchSummary);
}

module.exports = {
  PAPER_RESEARCH_DESIGN_VERSION,
  compactResearchArtifacts,
  createPaperResearchCheckpointService
};
