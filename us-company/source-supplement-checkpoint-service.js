"use strict";

const { createDurablePipelineService } = require("../shared/durable-pipeline-service.js");
const { buildPipelineInputRevision } = require("../shared/pipeline-stage-checkpoint-service.js");

function createUsCompanySourceSupplementPipeline({ checkpointStore, company, urls, sources, modelRevision, steps, config = {} }) {
  return createDurablePipelineService({
    store: checkpointStore, namespace: "sourceSupplement", ownerId: company.id,
    inputRevision: buildPipelineInputRevision({ company, urls: [...urls].sort(), sources }),
    modelRevision, steps,
    maxAttempts: config.maxAttempts,
    maxDurationMs: config.maxDurationMs,
    retentionMs: config.retentionMs
  });
}

module.exports = { createUsCompanySourceSupplementPipeline };
