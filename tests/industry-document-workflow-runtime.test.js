"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  createIndustryDocumentWorkflowRuntime
} = require("../industry-document/workflow-runtime-service.js");

test("industry document runtime assembles paper and prospectus workflows from explicit ports", () => {
  const runtime = createIndustryDocumentWorkflowRuntime({
    repository: null,
    documentExtractionService: { extract: async () => ({ text: "" }) },
    deepResearchClient: null,
    draftStore: {},
    publishPort: {},
    crawlerService: {},
    wikiSearchService: {},
    audit: async () => {},
    getModelConfig: () => ({}),
    signalWithTimeout: async (_timeout, task) => task()
  });

  assert.equal(typeof runtime.paperWorkflowService.createPaperAnalysis, "function");
  assert.equal(typeof runtime.prospectusWorkflowService.resumeProspectusAnalysis, "function");
  assert.equal(runtime.paperWorkflowService, runtime.paperRuntime.workflowService);
  assert.equal(runtime.prospectusWorkflowService, runtime.prospectusRuntime.workflowService);
});

test("industry document runtime depends on the narrow Entry publish port", () => {
  const workflowSource = fs.readFileSync(
    path.join(__dirname, "..", "industry-document", "workflow-runtime-service.js"),
    "utf8"
  );
  const paperSource = fs.readFileSync(
    path.join(__dirname, "..", "industry-paper", "paper-runtime.js"),
    "utf8"
  );

  assert.doesNotMatch(workflowSource, /entryWorkflowService/);
  assert.doesNotMatch(paperSource, /entryWorkflowService/);
  assert.match(workflowSource, /publishPort/);
  assert.match(paperSource, /publishPort/);
});

test("production API registers one industry document runtime behind Content Generation contracts", () => {
  const routeRuntimeSource = fs.readFileSync(
    path.join(__dirname, "..", "routes", "api-route-runtime-factory.js"),
    "utf8"
  );
  const paperRoutesSource = fs.readFileSync(
    path.join(__dirname, "..", "routes", "industry-paper-routes.js"),
    "utf8"
  );

  assert.match(routeRuntimeSource, /runtimeRefs\.industryDocumentRuntime = industryDocumentRuntime/);
  assert.match(routeRuntimeSource, /createIndustryDocumentContractAdapter/);
  assert.match(routeRuntimeSource, /paperWorkflowService:\s*industryDocumentApi\.paperWorkflowService/);
  assert.match(routeRuntimeSource, /prospectusWorkflowService:\s*industryDocumentApi\.prospectusWorkflowService/);
  assert.match(paperRoutesSource, /await isAnalysisReady\(paperWorkflowService\)/);
});
