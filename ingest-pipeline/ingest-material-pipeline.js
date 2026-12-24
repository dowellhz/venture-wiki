"use strict";

const { Pipeline, PipelineStep } = require("../shared/pipeline.js");

class PrepareMaterialsStep extends PipelineStep {
  constructor({ process }) {
    super("prepare-materials");
    this.run = process;
  }

  async process(context) {
    return this.run(context);
  }
}

class PublicEnrichmentStep extends PipelineStep {
  constructor({ process }) {
    super("public-enrichment");
    this.run = process;
  }

  async process(context) {
    return this.run(context);
  }
}

class AnalyzeDraftStep extends PipelineStep {
  constructor({ process }) {
    super("analyze-draft");
    this.run = process;
  }

  async process(context) {
    return this.run(context);
  }
}

class ArchiveIndexStep extends PipelineStep {
  constructor({ process }) {
    super("archive-index");
    this.run = process;
  }

  async process(context) {
    return this.run(context);
  }
}

function createIngestMaterialPipeline(steps = []) {
  return new Pipeline(steps);
}

module.exports = {
  PrepareMaterialsStep,
  PublicEnrichmentStep,
  AnalyzeDraftStep,
  ArchiveIndexStep,
  createIngestMaterialPipeline
};
