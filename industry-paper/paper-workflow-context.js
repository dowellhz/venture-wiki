"use strict";

function createPaperWorkflowContext({
  payload = {},
  runtime = {},
  context = {},
  actions = {},
  initialPaper = null
} = {}) {
  return {
    payload,
    runtime,
    jobContext: context,
    actions,
    paper: initialPaper,
    industryEntry: null,
    earlyMetadata: {},
    acquired: null,
    paperSource: null,
    parsed: null,
    metadata: {},
    enriched: {},
    researchReport: "",
    analysisSources: [],
    analysisGeneration: null,
    analysisReport: "",
    quality: null,
    sourceRecord: null,
    draft: null,
    pipelineItem: null,
    publishResult: null,
    finalResult: null,
    shouldStop: false,
    timings: {},
    progress: []
  };
}

function recordStepTiming(context = {}, step, startedAt = Date.now(), now = () => new Date().toISOString()) {
  const timings = { ...(context.timings || {}) };
  timings[step] = {
    startedAt: context.currentStepStartedAt || "",
    finishedAt: now(),
    elapsedMs: Math.max(0, Date.now() - startedAt)
  };
  return { ...context, timings };
}

module.exports = {
  createPaperWorkflowContext,
  recordStepTiming
};
