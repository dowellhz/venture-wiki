const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const workerRuntimeDepsPath = path.join(__dirname, "../scripts/ingest-worker-runtime-deps.js");
const workerServiceCompositionPath = path.join(__dirname, "../scripts/ingest-worker-service-composition.js");

test("ingest worker injects the targeted Postgres ingest repository", () => {
  const source = fs.readFileSync(workerServiceCompositionPath, "utf8");

  assert.match(
    source,
    /const \{ createIngestStateRepository \} = require\("\.\.\/ingest\/ingest-state-repository\.js"\);/
  );
  assert.match(
    source,
    /const ingestStateRepository = createIngestStateRepository\(\{\s*wikiRepositoryV2,\s*readResponseState: readClientState\s*\}\);/
  );
  assert.match(source, /const ingestService = createIngestService\(\{\s*ingestStateRepository,/);
});

test("ingest worker wires structured industry evidence audit before source hydration", () => {
  const runtimeSource = fs.readFileSync(workerRuntimeDepsPath, "utf8");
  const compositionSource = fs.readFileSync(workerServiceCompositionPath, "utf8");

  assert.match(runtimeSource, /const structuredJsonModelService = createStructuredJsonModelService\(\{/);
  assert.match(
    runtimeSource,
    /const services = await createWorkerServices\(\{[\s\S]*?stateStore,\s*structuredJsonModelService,\s*vectorStore,/
  );
  assert.match(compositionSource, /const industryResearchAuditService = createIndustryResearchAuditService\(\{\s*structuredJsonModelService,/);
  assert.match(compositionSource, /const industryResearchPlanService = createIndustryResearchPlanService\(\{\s*structuredJsonModelService,/);
  assert.match(compositionSource, /createIndustryResearchSourceService\(\{[\s\S]*researchAuditService: industryResearchAuditService,/);
  assert.match(compositionSource, /createIndustryResearchService\(\{[\s\S]*researchPlanService: industryResearchPlanService,/);
});

test("ingest worker keeps infrastructure bootstrap separate from service composition", () => {
  const runtimeSource = fs.readFileSync(workerRuntimeDepsPath, "utf8");
  const compositionSource = fs.readFileSync(workerServiceCompositionPath, "utf8");

  assert.match(runtimeSource, /createWorkerServices/);
  assert.doesNotMatch(runtimeSource, /function createWorkerServices/);
  assert.match(compositionSource, /async function createWorkerServices/);
  assert.doesNotMatch(compositionSource, /createIngestWorkerCoreRuntime/);
});
