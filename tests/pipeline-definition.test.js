"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  assertPipelineImplementation,
  definePipelineDefinition
} = require("../workflow-runtime/pipeline-definition.js");
const {
  MEETING_PREP_PIPELINE_DEFINITION
} = require("../meeting-prep/meeting-prep-pipeline-definition.js");
const {
  MEETING_SUM_PIPELINE_DEFINITION
} = require("../meeting-sum/meeting-sum-pipeline-definition.js");
const {
  PUBLIC_ENRICHMENT_PIPELINE_DEFINITION
} = require("../ingest-pipeline/public-enrichment-pipeline-definition.js");
const {
  US_COMPANY_PUBLISH_PIPELINE_DEFINITION
} = require("../us-company/us-company-publish-pipeline-definition.js");
const {
  PERSON_CEO_ENRICHMENT_PIPELINE_DEFINITION
} = require("../person/ceo/person-ceo-enrichment-pipeline-definition.js");
const {
  PAPER_FINALIZATION_PIPELINE_DEFINITION,
  PAPER_RESEARCH_PIPELINE_DEFINITION
} = require("../industry-paper/paper-pipeline-definitions.js");
const {
  PROSPECTUS_RESEARCH_PIPELINE_DEFINITION
} = require("../industry-prospectus/prospectus-research-pipeline-definition.js");
const {
  PROSPECTUS_WORKFLOW_PIPELINE_DEFINITION
} = require("../industry-prospectus/prospectus-workflow-pipeline-definition.js");
const {
  INDUSTRY_RESEARCH_PIPELINE_DEFINITION
} = require("../report/industry-research-pipeline-definition.js");

test("pipeline definition exposes ordered checkpoint and external effect stages", () => {
  assert.equal(MEETING_PREP_PIPELINE_DEFINITION.owner, "content-generation");
  assert.equal(MEETING_PREP_PIPELINE_DEFINITION.terminalStage, "completed");
  assert.equal(MEETING_PREP_PIPELINE_DEFINITION.checkpointStages.includes("evidence-normalized"), true);
  assert.equal(MEETING_PREP_PIPELINE_DEFINITION.externalEffectStages.includes("resources-collected"), true);
  assert.equal(Object.isFrozen(MEETING_PREP_PIPELINE_DEFINITION.stages), true);
});

test("meeting pipelines share definition invariants without sharing domain stages", () => {
  assert.equal(MEETING_SUM_PIPELINE_DEFINITION.owner, "content-generation");
  assert.equal(MEETING_SUM_PIPELINE_DEFINITION.checkpointStages.includes("data-verified"), true);
  assert.equal(MEETING_PREP_PIPELINE_DEFINITION.checkpointStages.includes("data-verified"), false);
  assert.equal(MEETING_SUM_PIPELINE_DEFINITION.externalEffectStages.includes("report-synthesized"), true);
});

test("company public enrichment declares independent search effects and a bundle terminal stage", () => {
  assert.equal(PUBLIC_ENRICHMENT_PIPELINE_DEFINITION.terminalStage, "evidence-normalized");
  assert.deepEqual(PUBLIC_ENRICHMENT_PIPELINE_DEFINITION.externalEffectStages, [
    "profile-first", "fallback-public-info", "ai-research", "financing-supplement"
  ]);
});

test("overseas profile keeps evidence separate from profile generation and publication", () => {
  assert.deepEqual(US_COMPANY_PUBLISH_PIPELINE_DEFINITION.checkpointStages, [
    "sources", "evidence", "profile", "review", "classify", "publish", "identity"
  ]);
  assert.equal(US_COMPANY_PUBLISH_PIPELINE_DEFINITION.owner, "overseas-profile");
});

test("person enrichment checkpoints evidence before semantic fact extraction", () => {
  const stages = PERSON_CEO_ENRICHMENT_PIPELINE_DEFINITION.checkpointStages;
  assert.ok(stages.indexOf("sources_collected") < stages.indexOf("evidence_normalized"));
  assert.ok(stages.indexOf("evidence_normalized") < stages.indexOf("facts_extracted"));
});

test("industry paper research and finalization remain separately resumable definitions", () => {
  assert.equal(PAPER_RESEARCH_PIPELINE_DEFINITION.terminalStage, "researched");
  assert.equal(PAPER_FINALIZATION_PIPELINE_DEFINITION.terminalStage, "finalized");
  assert.notEqual(
    PAPER_RESEARCH_PIPELINE_DEFINITION.designVersion,
    PAPER_FINALIZATION_PIPELINE_DEFINITION.designVersion
  );
});

test("prospectus dossier checkpoint declares its evidence bundle boundary", () => {
  assert.deepEqual(PROSPECTUS_RESEARCH_PIPELINE_DEFINITION.checkpointStages, ["evidence_ready"]);
  assert.equal(PROSPECTUS_RESEARCH_PIPELINE_DEFINITION.budget.maxResearchQueries, 14);
});

test("prospectus workflow declares every expensive and side-effecting stage", () => {
  assert.deepEqual(PROSPECTUS_WORKFLOW_PIPELINE_DEFINITION.stages.map((stage) => stage.name), [
    "prospectus-submit",
    "prospectus-fetch",
    "prospectus-parse",
    "prospectus-analysis",
    "prospectus-quality",
    "prospectus-persist",
    "prospectus-publish"
  ]);
  assert.equal(PROSPECTUS_WORKFLOW_PIPELINE_DEFINITION.budget.maxAttempts, 3);
  assert.equal(PROSPECTUS_WORKFLOW_PIPELINE_DEFINITION.terminalStage, "prospectus-publish");
  assert.equal(PROSPECTUS_WORKFLOW_PIPELINE_DEFINITION.externalEffectStages.includes("prospectus-publish"), true);
});

test("industry report research terminates in a canonical evidence stage", () => {
  assert.equal(INDUSTRY_RESEARCH_PIPELINE_DEFINITION.terminalStage, "evidence-normalized");
  assert.equal(INDUSTRY_RESEARCH_PIPELINE_DEFINITION.owner, "content-generation");
});

test("pipeline definition rejects duplicate stages and unbounded budget keys", () => {
  const base = {
    name: "test.pipeline",
    owner: "test-owner",
    version: 1,
    designVersion: "v1",
    inputRevisionVersion: "v1"
  };
  assert.throws(() => definePipelineDefinition({ ...base, stages: ["one", "one"] }), /unique/);
  assert.throws(() => definePipelineDefinition({ ...base, stages: ["one"], budget: { retries: 2 } }), /maximum or deadline/);
});

test("pipeline implementation guard requires all stages and idempotent checkpointed effects", () => {
  const definition = definePipelineDefinition({
    name: "test.pipeline",
    owner: "test-owner",
    version: 1,
    designVersion: "v1",
    inputRevisionVersion: "v1",
    stages: [{ name: "fetch", externalEffect: true, idempotencyKey: "job:fetch" }, "done"]
  });
  assert.equal(assertPipelineImplementation(definition, { stages: ["fetch", "done"] }), true);
  assert.throws(() => assertPipelineImplementation(definition, { stages: ["fetch"] }), /missing stages: done/);
  assert.throws(() => assertPipelineImplementation(definition, { stages: ["done", "fetch"] }), /stage order/);
  assert.throws(() => assertPipelineImplementation(definition, { stages: ["fetch", "fetch"] }), /must be unique/);
  const invalid = {
    ...definition,
    stages: [{ ...definition.stages[0], checkpoint: false }, definition.stages[1]]
  };
  assert.throws(() => assertPipelineImplementation(invalid, { stages: ["fetch", "done"] }), /must be checkpointed/);
});
